"""JJDA RAG — OCR, chunking, hybrid indexing and retrieval.

Pipeline: PDF text layer (yomitoku OCR only for scans) -> Markdown -> header-aware Japanese chunks
-> bge-m3 dense + sparse -> Qdrant (RRF fusion, prefetch 30/30, top 20)
-> bge-reranker-v2-m3 -> recency boost -> top 5.
"""

from __future__ import annotations

import gc
import hashlib
import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import pypdfium2 as pdfium
import streamlit as st
from qdrant_client import QdrantClient, models

from memory_db import cleanup_mps_memory, free_ollama_ram

# ---------------------------------------------------------------------------
# Anchored paths
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
# Model cache stays inside the project so the app never reaches outside it.
os.environ.setdefault("HF_HOME", str(BASE_DIR / "hf_cache"))
DATA_DIR = BASE_DIR / "data"
PDF_DIR = DATA_DIR / "pdfs"
MD_DIR = DATA_DIR / "markdown"
QDRANT_DIR = BASE_DIR / "qdrant_db"
REGISTRY_PATH = DATA_DIR / "ingested_registry.json"

COLLECTION_NAME = "jjda_incidents"
DENSE_VECTOR_NAME = "dense"
SPARSE_VECTOR_NAME = "sparse"
DENSE_DIM = 1024

EMBED_MODEL = "BAAI/bge-m3"
RERANK_MODEL = "BAAI/bge-reranker-v2-m3"

CHUNK_MIN = 600
CHUNK_MAX = 1000
CHUNK_OVERLAP = 120
SECTION_MIN = 200  # a heading section shorter than this merges into a neighbour
EMBED_BATCH = 16
PREFETCH_LIMIT = 30
CANDIDATE_LIMIT = 20
MAX_UPLOAD_BYTES = 200 * 1024 * 1024
MAX_PDF_PAGES = 1500

EMBED_NAMESPACE = uuid.NAMESPACE_DNS


def ensure_dirs() -> None:
    for directory in (DATA_DIR, PDF_DIR, MD_DIR):
        directory.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Cached singletons (one Qdrant client per local folder)
# ---------------------------------------------------------------------------
@st.cache_resource(show_spinner=False)
def get_qdrant() -> QdrantClient:
    ensure_dirs()
    QDRANT_DIR.mkdir(parents=True, exist_ok=True)
    return QdrantClient(path=str(QDRANT_DIR))


@st.cache_resource(show_spinner=False)
def get_embedder():
    from FlagEmbedding import BGEM3FlagModel

    return BGEM3FlagModel(EMBED_MODEL, use_fp16=True)


@st.cache_resource(show_spinner=False)
def get_reranker():
    from FlagEmbedding import FlagReranker

    return FlagReranker(RERANK_MODEL, use_fp16=True)


# ---------------------------------------------------------------------------
# Collection management
# ---------------------------------------------------------------------------
def ensure_collection(client: Optional[QdrantClient] = None) -> QdrantClient:
    qdrant = client or get_qdrant()
    existing = {c.name for c in qdrant.get_collections().collections}
    if COLLECTION_NAME not in existing:
        qdrant.create_collection(
            collection_name=COLLECTION_NAME,
            vectors_config={
                DENSE_VECTOR_NAME: models.VectorParams(
                    size=DENSE_DIM, distance=models.Distance.COSINE
                )
            },
            sparse_vectors_config={
                SPARSE_VECTOR_NAME: models.SparseVectorParams()
            },
        )
    return qdrant


def collection_count(client: Optional[QdrantClient] = None) -> int:
    qdrant = client or get_qdrant()
    try:
        return int(qdrant.count(COLLECTION_NAME, exact=True).count)
    except Exception:  # noqa: BLE001 - collection may not exist yet
        return 0


def upsert_points(client: QdrantClient, points: List[models.PointStruct]) -> None:
    if not points:
        return
    ensure_collection(client)
    client.upsert(collection_name=COLLECTION_NAME, points=points, wait=True)


def build_affected_party_filter(value: Optional[str]) -> Optional[models.Filter]:
    if not value or value == "all":
        return None
    return models.Filter(
        must=[
            models.FieldCondition(
                key="affected_party", match=models.MatchValue(value=value)
            )
        ]
    )


def search_qdrant(
    client: QdrantClient,
    dense_vec: List[float],
    sparse_vec: models.SparseVector,
    limit: int = CANDIDATE_LIMIT,
    payload_filter: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Dense 30 + sparse 30 -> RRF fusion. Returns plain dicts."""
    ensure_collection(client)
    response = client.query_points(
        collection_name=COLLECTION_NAME,
        prefetch=[
            models.Prefetch(
                query=dense_vec, using=DENSE_VECTOR_NAME, limit=PREFETCH_LIMIT
            ),
            models.Prefetch(
                query=sparse_vec, using=SPARSE_VECTOR_NAME, limit=PREFETCH_LIMIT
            ),
        ],
        query=models.FusionQuery(fusion=models.Fusion.RRF),
        query_filter=build_affected_party_filter(payload_filter),
        limit=limit,
        with_payload=True,
    )
    return [
        {"id": str(point.id), "score": float(point.score), "payload": point.payload or {}}
        for point in response.points
    ]


def delete_volume(
    volume: str, issue: Optional[str] = None, client: Optional[QdrantClient] = None
) -> None:
    qdrant = client or get_qdrant()
    ensure_collection(qdrant)
    conditions = [
        models.FieldCondition(key="volume", match=models.MatchValue(value=str(volume)))
    ]
    if issue:
        conditions.append(
            models.FieldCondition(key="issue", match=models.MatchValue(value=str(issue)))
        )
    qdrant.delete(
        collection_name=COLLECTION_NAME,
        points_selector=models.FilterSelector(
            filter=models.Filter(must=conditions)
        ),
        wait=True,
    )


def delete_file_points(
    file_hash: str, client: Optional[QdrantClient] = None
) -> None:
    qdrant = client or get_qdrant()
    ensure_collection(qdrant)
    qdrant.delete(
        collection_name=COLLECTION_NAME,
        points_selector=models.FilterSelector(
            filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="file_hash", match=models.MatchValue(value=str(file_hash))
                    )
                ]
            )
        ),
        wait=True,
    )


# ---------------------------------------------------------------------------
# Registry (atomic JSON)
# ---------------------------------------------------------------------------
def load_registry() -> Dict[str, Any]:
    ensure_dirs()
    if not REGISTRY_PATH.exists():
        return {"files": {}}
    try:
        data = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {"files": {}}
    if not isinstance(data, dict) or "files" not in data:
        return {"files": {}}
    return data


def save_registry(registry: Dict[str, Any]) -> None:
    ensure_dirs()
    tmp = REGISTRY_PATH.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    os.replace(tmp, REGISTRY_PATH)


def is_indexed(file_hash: str) -> bool:
    return str(file_hash) in load_registry().get("files", {})


def register_file(entry: Dict[str, Any]) -> None:
    registry = load_registry()
    registry.setdefault("files", {})[str(entry["file_hash"])] = entry
    save_registry(registry)


def remove_file(file_hash: str) -> None:
    registry = load_registry()
    registry.get("files", {}).pop(str(file_hash), None)
    save_registry(registry)


def registry_entries() -> List[Dict[str, Any]]:
    files = load_registry().get("files", {})
    entries = list(files.values())
    return sorted(
        entries,
        key=lambda e: (
            -int(str(e.get("volume", "0")) or 0),
            str(e.get("issue", "")),
            str(e.get("filename", "")),
        ),
    )


def remove_registry_volume(volume: str, issue: Optional[str] = None) -> int:
    registry = load_registry()
    files = registry.get("files", {})
    doomed = [
        key
        for key, entry in files.items()
        if str(entry.get("volume", "")) == str(volume)
        and (issue is None or str(entry.get("issue", "")) == str(issue))
    ]
    for key in doomed:
        files.pop(key, None)
    if doomed:
        save_registry(registry)
    return len(doomed)


def highest_indexed_volume() -> str:
    volumes: List[int] = []
    for entry in registry_entries():
        raw = str(entry.get("volume", "")).strip()
        if raw.isdigit():
            volumes.append(int(raw))
    return str(max(volumes)) if volumes else ""


def registry_volume_table() -> List[Dict[str, Any]]:
    rows = registry_entries()
    return [
        {
            "volume": row.get("volume", ""),
            "issue": row.get("issue", ""),
            "filename": row.get("filename", ""),
            "chunks": row.get("chunks", 0),
            "indexed_at": row.get("indexed_at", ""),
            "file_hash": row.get("file_hash", ""),
        }
        for row in rows
    ]


# ---------------------------------------------------------------------------
# Upload validation
# ---------------------------------------------------------------------------
def sanitize_filename(filename: str) -> str:
    base = Path(str(filename or "")).name
    cleaned = re.sub(r"[^0-9A-Za-z._\-()（）第巻号]", "_", base)
    cleaned = cleaned.strip("._") or "upload.pdf"
    return cleaned[:120]


def validate_and_store_pdf(filename: str, data: bytes) -> Tuple[Path, str, str]:
    """Return (stored_path, sha256, safe_filename). Raises ValueError (Japanese)."""
    ensure_dirs()
    safe_name = sanitize_filename(filename)
    if not safe_name.lower().endswith(".pdf"):
        raise ValueError("PDFファイル（.pdf）のみアップロードできます。")
    if not data:
        raise ValueError("ファイルが空です。")
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError("ファイルサイズが200MBを超えています。")
    if not data[:5].startswith(b"%PDF-"):
        raise ValueError("PDFの形式が正しくありません（%PDF- が見つかりません）。")
    try:
        document = pdfium.PdfDocument(data)
        page_count = len(document)
        document.close()
    except Exception as exc:  # noqa: BLE001 - any parser failure means: do not store
        raise ValueError(f"PDFを開けませんでした（壊れているか、PDFではありません）: {type(exc).__name__}") from exc
    if page_count < 1:
        raise ValueError("PDFにページがありません。")
    if page_count > MAX_PDF_PAGES:
        raise ValueError(f"PDFのページ数が上限（{MAX_PDF_PAGES}ページ）を超えています。")
    digest = hashlib.sha256(data).hexdigest()
    target = PDF_DIR / f"{digest}.pdf"
    if not target.exists():
        target.write_bytes(data)
    os.chmod(target, 0o600)
    return target, digest, safe_name


# ---------------------------------------------------------------------------
# Volume / issue and affected-party tagging
# ---------------------------------------------------------------------------
_VOL_FILENAME = re.compile(r"vol\s*(\d{1,3})[\s_\-]*no\s*(\d{1,3})", re.IGNORECASE)
_VOL_COVER = re.compile(r"第\s*(\d+)\s*巻\s*第\s*(\d+)\s*号")


def extract_volume_issue(filename: str, cover_text: str = "") -> Tuple[str, str]:
    match = _VOL_FILENAME.search(filename or "")
    if match:
        return str(int(match.group(1))), f"{int(match.group(2)):02d}"
    match = _VOL_COVER.search(cover_text or "")
    if match:
        return str(int(match.group(1))), f"{int(match.group(2)):02d}"
    return "", ""


PATIENT_KEYWORDS = (
    "患者", "抜歯", "根管", "窩洞", "充填", "義歯", "インプラント", "麻酔",
    "チェア", "診療台", "処方", "投薬", "鎮痛", "齲蝕", "歯周", "出血",
    "口腔", "抜糸", "印象", "咬合", "誤嚥", "転落", "アナフィラキシー",
)
VISITOR_KEYWORDS = (
    "来院者", "付き添い", "家族", "待合", "受付前", "廊下", "階段", "駐車場",
    "トイレ", "玄関", "スロープ", "ベビーカー", "施設", "転倒", "つまずき",
    "見学者", "業者", "院内事故", "設備",
)
STAFF_KEYWORDS = (
    "歯科医師", "歯科衛生士", "歯科助手", "受付", "スタッフ", "勤務者",
    "針刺し", "刺傷", "職業感染", "針", "切削", "腰痛", "交代", "スタッフ間",
)


def tag_affected_party(text: str) -> str:
    """Keyword rules -> patient / visitor / staff. Default: patient."""
    body = str(text or "")
    scores = {
        "patient": sum(body.count(word) for word in PATIENT_KEYWORDS),
        "visitor": sum(body.count(word) for word in VISITOR_KEYWORDS),
        "staff": sum(body.count(word) for word in STAFF_KEYWORDS),
    }
    best = max(scores, key=lambda key: scores[key])
    if scores[best] == 0:
        return "patient"
    return best


# ---------------------------------------------------------------------------
# Chunking
# ---------------------------------------------------------------------------
_HEADER = re.compile(r"^(#{1,6})\s+(.*)$")
_SENTENCE_END = "。！？"


def _split_section(text: str) -> List[str]:
    body = re.sub(r"\n{3,}", "\n\n", str(text or "")).strip()
    if not body:
        return []
    if len(body) <= CHUNK_MAX:
        return [body]

    chunks: List[str] = []
    start = 0
    length = len(body)
    while start < length:
        end = min(start + CHUNK_MAX, length)
        if end < length:
            window_start = start + CHUNK_MIN
            cut = -1
            for mark in _SENTENCE_END:
                pos = body.rfind(mark, window_start, end)
                cut = max(cut, pos)
            if cut == -1:
                pos = body.rfind("\n", window_start, end)
                cut = pos
            if cut > start:
                end = cut + 1
        piece = body[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= length:
            break
        start = max(end - CHUNK_OVERLAP, start + 1)
    return chunks


def chunk_markdown(
    markdown: str,
    volume: str,
    issue: str,
    page: int,
    source_file: str,
    file_hash: str,
    start_index: int = 0,
) -> List[Dict[str, Any]]:
    """Header-aware chunks carrying page, article title and affected party."""
    lines = str(markdown or "").splitlines()
    fallback_title = f"p.{page}"
    section_title = fallback_title
    buffer: List[str] = []
    heads: List[str] = []  # heading lines waiting for their body; they go into the chunk text
    sections: List[Tuple[str, str]] = []

    def flush() -> None:
        if buffer:
            body = "\n".join(buffer).strip()
            sections.append((section_title, "\n".join(heads + [body]) if heads else body))
            buffer.clear()
            heads.clear()

    for line in lines:
        header = _HEADER.match(line.strip())
        if header:
            flush()
            section_title = header.group(2).strip() or section_title
            if header.group(2).strip():
                heads.append(section_title)
            continue
        buffer.append(line)
    flush()

    # shortcut: a merged chunk keeps the first heading as its title; upgrade if
    # citations show the wrong title.
    merged: List[Tuple[str, str]] = []
    carry: Optional[Tuple[str, str]] = None
    for title, text in sections:
        if carry:
            # a headless lead (page-number title) takes the heading of what it merges into
            title, text = (title if carry[0] == fallback_title else carry[0]), carry[1] + "\n\n" + text
            carry = None
        if len(text) < SECTION_MIN:
            carry = (title, text)
        else:
            merged.append((title, text))
    if carry:
        if merged:
            merged[-1] = (merged[-1][0], merged[-1][1] + "\n\n" + carry[1])
        else:
            merged.append(carry)
    sections = merged

    chunks: List[Dict[str, Any]] = []
    for title, text in sections:
        effective_title = title
        if effective_title == f"p.{page}":
            first_line = next(
                (line.strip() for line in text.splitlines() if line.strip()), ""
            )
            if 0 < len(first_line) <= 60 and first_line[-1] not in _SENTENCE_END:
                effective_title = first_line  # a line ending a sentence is body text, not a title
        for piece in _split_section(text):
            chunks.append(
                {
                    "volume": str(volume),
                    "issue": str(issue),
                    "page": int(page),
                    "article_title": effective_title,
                    "source_file": source_file,
                    "file_hash": file_hash,
                    "chunk_index": start_index + len(chunks),
                    "affected_party": tag_affected_party(piece),
                    "text": piece,
                }
            )
    return chunks


# ---------------------------------------------------------------------------
# OCR
# ---------------------------------------------------------------------------
def ensure_yomitoku_offline_stub() -> None:
    """Work around an upstream yomitoku offline bug.

    yomitoku calls `from_pretrained` which probes `config.json`. That file does
    not exist in its HF repos; online the 404 is tolerated, but with
    HF_HUB_OFFLINE=1 the cache miss raises LocalEntryNotFoundError. When the
    weights are already cached we add an empty config.json stub inside the
    existing snapshot so the offline lookup succeeds. Only the yomitoku repos
    inside our own hf_cache are touched, and only when the stub is missing.
    """
    if not os.environ.get("HF_HUB_OFFLINE"):
        return
    hub = Path(os.environ.get("HF_HOME", str(BASE_DIR / "hf_cache"))) / "hub"
    if not hub.exists():
        return
    for repo_dir in hub.glob("models--KotaroKinoshita--yomitoku-*"):
        for snapshot in repo_dir.glob("snapshots/*"):
            config = snapshot / "config.json"
            if not config.exists() and (snapshot / "model.safetensors").exists():
                try:
                    config.write_text("{}\n", encoding="utf-8")
                except OSError:
                    continue


def _words_text(words: Any) -> str:
    """OCR words as plain text in reading order: grouped into lines by their vertical centre, each line
    left to right. Used when yomitoku's layout step drops the words (a poster or slide is read as
    "figures", and the markdown export skips figures)."""
    items = []
    for word in words or []:
        text = str(getattr(word, "content", "") or "").strip()
        points = getattr(word, "points", None)
        if not text or not points:
            continue
        ys = [p[1] for p in points]
        xs = [p[0] for p in points]
        items.append((sum(ys) / len(ys), max(ys) - min(ys), min(xs), text))
    if not items:
        return ""
    heights = sorted(h for _y, h, _x, _t in items)
    tolerance = 0.6 * max(1.0, heights[len(heights) // 2])
    items.sort(key=lambda it: it[0])
    rows: List[List[Any]] = []
    row_y = 0.0
    for item in items:
        if rows and abs(item[0] - row_y) <= tolerance:
            rows[-1].append(item)
            row_y = sum(i[0] for i in rows[-1]) / len(rows[-1])
        else:
            rows.append([item])
            row_y = item[0]
    return "\n".join(" ".join(i[3] for i in sorted(row, key=lambda it: it[2])) for row in rows)


def _pick_ocr_text(markdown: str, words: Any) -> str:
    """The structured markdown, unless it holds under half of what OCR read (then the plain words)."""
    plain = _words_text(words)
    if len(plain) > 2 * len(markdown) and len(plain) - len(markdown) >= 50:
        return plain
    return markdown


def ocr_pdf(pdf_path: Path, out_dir: Optional[Path] = None) -> List[Dict[str, Any]]:
    """yomitoku page by page. mps first, cpu fallback. Keeps page numbers.

    `out_dir` keeps the per-page markdown files somewhere else than the shared MD_DIR
    (chat attachments use a throwaway folder).
    """
    md_dir = Path(out_dir) if out_dir else MD_DIR
    ensure_yomitoku_offline_stub()
    from yomitoku import DocumentAnalyzer
    from yomitoku.data.functions import load_pdf

    pages = load_pdf(str(pdf_path))
    total = len(pages)
    analyzer = None
    device_used = "mps"
    try:
        analyzer = DocumentAnalyzer(configs={}, device="mps", visualize=False)
    except Exception:  # noqa: BLE001 - MPS may be unavailable
        analyzer = DocumentAnalyzer(configs={}, device="cpu", visualize=False)
        device_used = "cpu"

    md_dir.mkdir(parents=True, exist_ok=True)
    from yomitoku.export import export_markdown

    results: List[Dict[str, Any]] = []
    for page_index in range(total):
        page_no = page_index + 1
        try:
            analyzed, _ocr, _layout = analyzer(pages[page_index])
        except Exception:  # noqa: BLE001 - fall back to CPU once
            if device_used != "cpu":
                analyzer = DocumentAnalyzer(configs={}, device="cpu", visualize=False)
                device_used = "cpu"
                analyzed, _ocr, _layout = analyzer(pages[page_index])
            else:
                raise
        out_path = md_dir / f"{pdf_path.stem}_p{page_no:04d}.md"
        markdown = export_markdown(
            analyzed,
            str(out_path),
            export_figure=False,
            figure_dir=str(md_dir / "figures"),
        )
        results.append(
            {
                "page": page_no,
                "markdown": _pick_ocr_text(str(markdown or ""), getattr(analyzed, "words", None)),
                "device": device_used,
            }
        )
    return results


# Text-layer path: yomitoku weights are CC BY-NC-SA (non-commercial), so a PDF that
# already carries text must never reach OCR.
TEXT_PAGE_MIN_CHARS = 15  # below this a page is blank or a figure-only page
TEXT_LAYER_MIN_SHARE = 0.8  # share of pages with text before we trust the layer
HEADING_MIN_WEIGHT = 500  # font weight: body 420, captions 440-480, headings 520-660
HEADING_MAX_CHARS = 60
MAX_TEXT_LAYER_CHARS = 4_000_000  # per document; a real 1500-page volume is about 2M


class TextLayerTooLarge(ValueError):
    """The PDF's text layer is far larger than a journal volume."""
_TEXT_SENTENCE_END = "。．！？!?"
_D = "0-9０-９"
# Running header of 日本歯科医師会雑誌 pages, e.g. "40 448 日本歯科医師会雑誌 Vol. 79 No. 6 20２6－9"
# or "...20２6－9 447 39". pdfium glues it to the body, so it is cut out, not line-dropped.
# Every quantifier is bounded so a page of hostile digit runs stays linear.
_RUNNING_HEADER = re.compile(
    rf"(?:[{_D}]{{1,4}}\s{{1,3}}[{_D}]{{1,4}}\s{{1,3}})?日本歯科医師会雑誌\s{{0,3}}Vol\.\s{{0,3}}[{_D}]{{1,4}}"
    rf"\s{{0,3}}No\.\s{{0,3}}[{_D}]{{1,3}}\s{{0,3}}[{_D}]{{4}}\s{{0,3}}[－−‐-]\s{{0,3}}[{_D}]{{1,2}}"
    rf"(?:\s{{1,3}}[{_D}]{{1,4}}\s{{1,3}}[{_D}]{{1,4}})?"
)


def _lines_to_markdown(items: List[Tuple[str, Optional[float]]]) -> str:
    """items: (line, median char weight or None). Join column-wrapped lines, keep a
    break after each sentence end, and turn short bold lines into '## ' headings.

    shortcut: heading = bold + short + no sentence end; a bold label that fits that
    shape becomes a heading too. Upgrade if titles come out wrong.
    """
    out, head = "", ""

    def put_heading() -> None:
        nonlocal out, head
        if head:
            out = (out.rstrip("\n") + "\n" if out else "") + "## " + head + "\n"
            head = ""

    for line, weight in items:
        if (
            weight is not None
            and weight >= HEADING_MIN_WEIGHT
            and len(line) <= HEADING_MAX_CHARS
            and line[-1] not in _TEXT_SENTENCE_END
        ):
            head += line  # consecutive bold lines are one wrapped heading
            continue
        put_heading()
        if out and not out.endswith("\n") and out[-1].isascii() and line[0].isascii():
            out += " "  # keep spaces between Latin words wrapped across lines
        out += line + ("\n" if line[-1] in _TEXT_SENTENCE_END else "")
    put_heading()
    return out.strip()


def _join_wrapped(text: str) -> str:
    """Plain text (no weights): cut running headers, join wrapped lines."""
    lines = (ln.strip() for ln in _RUNNING_HEADER.sub("", text).splitlines())
    return _lines_to_markdown([(ln, None) for ln in lines if ln])


def _page_markdown(page: Any, budget: List[int]) -> str:
    """One page: chars inside the page box only, with per-line font weight for headings."""
    import ctypes
    from statistics import median

    import pypdfium2.raw as pdfium_raw

    tp = page.get_textpage()
    n = tp.count_chars()
    budget[0] -= n
    if budget[0] < 0:
        raise TextLayerTooLarge("PDFのテキスト量が上限を超えています。")
    txt = tp.get_text_range(0, n)
    left, bottom, right, top = page.get_bbox()  # visible box; CropBox may be offset
    # shortcut: chars beyond BMP shift pdfium's index, so weights are skipped then.
    weighted = len(txt) == n
    box = [ctypes.c_double() for _ in range(4)]
    items: List[Tuple[str, Optional[float]]] = []
    chars: List[str] = []
    weights: List[int] = []

    def flush() -> None:
        line = "".join(chars)
        w = weights
        keep = [True] * len(line)
        for m in _RUNNING_HEADER.finditer(line):
            for i in range(m.start(), m.end()):
                keep[i] = False
        pairs = [(c, x) for c, x, k in zip(line, w, keep) if k]
        text = "".join(c for c, _ in pairs).strip()
        if text:
            ws = [x for c, x in pairs if not c.isspace() and x > 0]
            items.append((text, median(ws) if (weighted and ws) else None))
        chars.clear()
        weights.clear()

    for i, ch in enumerate(txt):
        if ch in "\r\n":
            flush()
            continue
        if not pdfium_raw.FPDFText_GetCharBox(tp, i, *box):  # left, right, bottom, top
            continue  # no geometry, so we cannot show it is visible: skip
        cx, cy = (box[0].value + box[1].value) / 2, (box[2].value + box[3].value) / 2
        if not (left <= cx <= right and bottom <= cy <= top):
            continue  # off-page text is invisible to the reader: never index it
        chars.append(ch)
        weights.append(pdfium_raw.FPDFText_GetFontWeight(tp, i) if weighted else 0)
    flush()
    return _lines_to_markdown(items)


def extract_text_layer(pdf_path: Path) -> Optional[List[Dict[str, Any]]]:
    """Pages from the PDF's own text layer. None when it is a scan (or unreadable)."""
    pdf = None
    try:
        pdf = pdfium.PdfDocument(str(pdf_path))
        budget = [MAX_TEXT_LAYER_CHARS]
        texts = [_page_markdown(pdf[i], budget) for i in range(len(pdf))]
    except TextLayerTooLarge:
        raise  # ingest reports it; falling back to OCR would only be slower
    except Exception:  # noqa: BLE001 - OCR path reports unreadable files
        return None
    finally:
        if pdf is not None:
            pdf.close()
    with_text = [t for t in texts if len(t) >= TEXT_PAGE_MIN_CHARS]
    if not texts or len(with_text) / len(texts) < TEXT_LAYER_MIN_SHARE:
        return None
    return [
        {"page": i + 1, "markdown": t, "device": "text"}
        for i, t in enumerate(texts)
        if len(t) >= TEXT_PAGE_MIN_CHARS
    ]


class OcrDisabled(RuntimeError):
    """A scan needs OCR, and OCR is not enabled."""


OCR_DISABLED_MESSAGE = (
    "テキスト層のないPDF（スキャン）です。OCRに使う yomitoku は非商用ライセンス"
    "（CC BY-NC-SA 4.0）のため、既定では無効です。ライセンスを確認したうえで、"
    "設定の「プライバシーとネットワーク」でOCRを有効にするか、"
    "環境変数 JJDA_ALLOW_OCR=1 を付けてサーバーを再起動すると有効になります。"
)


_OCR_SETTING = False  # the Settings switch; the server loads it at start and on change


def set_ocr_setting(on: bool) -> None:
    global _OCR_SETTING
    _OCR_SETTING = bool(on)


def ocr_forced() -> bool:
    """Started with JJDA_ALLOW_OCR=1: on, and the Settings switch cannot turn it off."""
    return os.environ.get("JJDA_ALLOW_OCR") == "1"


def ocr_enabled() -> bool:
    """OCR (yomitoku, non-commercial licence) runs only when explicitly switched on."""
    return ocr_forced() or _OCR_SETTING


def load_pages(pdf_path: Path) -> List[Dict[str, Any]]:
    """Text layer first; OCR only for scans, and only when enabled."""
    pages = extract_text_layer(pdf_path)
    if pages is not None:
        return pages
    if not ocr_enabled():
        raise OcrDisabled(OCR_DISABLED_MESSAGE)
    return ocr_pdf(pdf_path)


# ---------------------------------------------------------------------------
# Embeddings and points
# ---------------------------------------------------------------------------
def _lexical_to_sparse(weights: Dict[Any, Any]) -> models.SparseVector:
    indices: List[int] = []
    values: List[float] = []
    for key, value in (weights or {}).items():
        try:
            indices.append(int(key))
            values.append(float(value))
        except (TypeError, ValueError):
            continue
    return models.SparseVector(indices=indices, values=values)


def embed_texts(texts: List[str]) -> Tuple[List[List[float]], List[models.SparseVector]]:
    model = get_embedder()
    output = model.encode(
        texts,
        batch_size=EMBED_BATCH,
        max_length=512,
        return_dense=True,
        return_sparse=True,
        return_colbert_vecs=False,
    )
    dense = [[float(x) for x in row] for row in output["dense_vecs"]]
    sparse = [_lexical_to_sparse(item) for item in output["lexical_weights"]]
    return dense, sparse


def embed_query(text: str) -> Tuple[List[float], models.SparseVector]:
    dense, sparse = embed_texts([text])
    return dense[0], sparse[0]


def point_id(file_hash: str, chunk_index: int) -> str:
    return str(uuid.uuid5(EMBED_NAMESPACE, f"{file_hash}_{chunk_index}"))


def build_points(
    chunks: List[Dict[str, Any]],
    dense: List[List[float]],
    sparse: List[models.SparseVector],
) -> List[models.PointStruct]:
    points: List[models.PointStruct] = []
    for chunk, dense_vec, sparse_vec in zip(chunks, dense, sparse):
        points.append(
            models.PointStruct(
                id=point_id(chunk["file_hash"], chunk["chunk_index"]),
                vector={DENSE_VECTOR_NAME: dense_vec, SPARSE_VECTOR_NAME: sparse_vec},
                payload={
                    "volume": chunk["volume"],
                    "issue": chunk["issue"],
                    "page": chunk["page"],
                    "article_title": chunk["article_title"],
                    "source_file": chunk["source_file"],
                    "file_hash": chunk["file_hash"],
                    "chunk_index": chunk["chunk_index"],
                    "affected_party": chunk["affected_party"],
                    "text": chunk["text"],
                },
            )
        )
    return points


# ---------------------------------------------------------------------------
# Retrieval
# ---------------------------------------------------------------------------
def rerank_hits(query: str, hits: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not hits:
        return []
    reranker = get_reranker()
    pairs = [[query, str(hit.get("payload", {}).get("text", ""))] for hit in hits]
    scores = reranker.compute_score(pairs, normalize=True)
    if isinstance(scores, (int, float)):
        scores = [float(scores)]
    for hit, score in zip(hits, scores):
        hit["rerank_score"] = float(score)
        hit["score"] = float(score)
    return hits


def hybrid_search(
    query: str,
    top_k: int = 5,
    affected_party_filter: str = "all",
    recency_boost: float = 0.0,
) -> List[Dict[str, Any]]:
    text = str(query or "").strip()
    if not text:
        return []
    client = get_qdrant()
    if collection_count(client) == 0:
        return []

    dense_vec, sparse_vec = embed_query(text)
    hits = search_qdrant(
        client, dense_vec, sparse_vec, limit=CANDIDATE_LIMIT, payload_filter=affected_party_filter
    )
    if not hits:
        return []

    hits = rerank_hits(text, hits)

    boost = max(0.0, min(float(recency_boost or 0.0), 0.30))
    newest_volume = highest_indexed_volume()
    if boost and newest_volume:
        for hit in hits:
            payload = hit.get("payload", {}) or {}
            if str(payload.get("volume", "")) == newest_volume:
                hit["score"] = float(hit["score"]) * (1.0 + boost)
                hit["boosted"] = True

    hits.sort(key=lambda item: float(item.get("score", 0.0)), reverse=True)
    return hits[: max(1, int(top_k))]


def build_followup_query(first_user_message: str, latest_user_message: str) -> str:
    first = str(first_user_message or "").strip()
    latest = str(latest_user_message or "").strip()
    if not first:
        return latest
    return f"{first}\n追加質問: {latest}"


# ---------------------------------------------------------------------------
# Ingestion
# ---------------------------------------------------------------------------
def _batch(items: List[Any], size: int) -> Iterable[List[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def ingest_pdf(
    pdf_path: Path,
    volume: str = "",
    issue: str = "",
    force: bool = False,
    source_filename: str = "",
) -> Iterable[Dict[str, Any]]:
    """Generator: yields progress dicts, ends with status done/error."""
    ensure_dirs()
    digest = hashlib.sha256(pdf_path.read_bytes()).hexdigest()
    display_name = source_filename or pdf_path.name

    if is_indexed(digest) and not force:
        yield {
            "status": "skipped",
            "message": f"{display_name} は既に登録済みです（再登録はForce Re-indexを選択）。",
            "file_hash": digest,
        }
        return

    free_ollama_ram()
    yield {"status": "progress", "stage": "ocr", "message": "Ollamaを停止し、本文の抽出を開始しました。"}

    try:
        ocr_pages = load_pages(pdf_path)
    except OcrDisabled as exc:
        yield {"status": "error", "code": "ocr_disabled", "message": str(exc)}
        return
    except Exception as exc:  # noqa: BLE001 - reported to staff in Japanese
        yield {"status": "error", "message": f"本文の抽出（OCR）に失敗しました: {exc}"}
        return

    cover_text = ocr_pages[0]["markdown"] if ocr_pages else ""
    auto_volume, auto_issue = extract_volume_issue(display_name, cover_text)
    volume = str(volume or auto_volume or "")
    issue = str(issue or auto_issue or "")

    chunks: List[Dict[str, Any]] = []
    for page in ocr_pages:
        chunks.extend(
            chunk_markdown(
                page["markdown"],
                volume=volume,
                issue=issue,
                page=int(page["page"]),
                source_file=display_name,
                file_hash=digest,
                start_index=len(chunks),
            )
        )
    yield {
        "status": "progress",
        "stage": "chunk",
        "message": f"{len(ocr_pages)}ページから{len(chunks)}チャンクを作成しました。",
        "chunks": len(chunks),
    }

    if not chunks:
        yield {"status": "error", "message": "本文を抽出できませんでした（空のPDFの可能性）。"}
        return

    client = get_qdrant()
    ensure_collection(client)
    if force:
        delete_file_points(digest, client=client)

    written = 0
    total_batches = (len(chunks) + EMBED_BATCH - 1) // EMBED_BATCH
    for batch_no, batch in enumerate(_batch(chunks, EMBED_BATCH), start=1):
        texts = [str(item["text"]) for item in batch]
        try:
            dense, sparse = embed_texts(texts)
        except Exception as exc:  # noqa: BLE001
            yield {"status": "error", "message": f"埋め込み計算に失敗しました: {exc}"}
            return
        upsert_points(client, build_points(batch, dense, sparse))
        written += len(batch)
        yield {
            "status": "progress",
            "stage": "embed",
            "message": f"埋め込み {batch_no}/{total_batches} バッチ（{written}/{len(chunks)}件）",
            "chunks": written,
        }

    register_file(
        {
            "file_hash": digest,
            "filename": display_name,
            "volume": volume,
            "issue": issue,
            "chunks": len(chunks),
            "indexed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    )

    pages_done = len(ocr_pages)
    chunk_count = len(chunks)
    del ocr_pages, chunks, client
    gc.collect()
    cleanup_mps_memory()

    yield {
        "status": "done",
        "message": f"{display_name} を登録しました（{pages_done}ページ・{chunk_count}チャンク）。",
        "file_hash": digest,
        "volume": volume,
        "issue": issue,
        "chunks": chunk_count,
    }
