"""Files attached to one chat: read to text, kept as text and page pictures, never stored as files.

A PDF with a text layer is read directly. A scan or an image goes through yomitoku, and only
when OCR is switched on (its weights are CC BY-NC-SA, see DECISION-LOG 19). The upload is
sniffed by its bytes, not its name, size-checked, written to a private temporary folder and
removed again; only the extracted text and one re-encoded JPEG per page (for the preview) are kept,
in the chat's own database rows. The upload's own bytes are never stored or served back.
"""
from __future__ import annotations

import io
import re
import tempfile
import unicodedata
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional

import pypdfium2 as pdfium

import readers
import rag_engine as rag

MAX_ATTACH_BYTES = 20 * 1024 * 1024
MAX_ATTACH_PAGES = 20  # a scan or photo: every page is read by OCR, which takes seconds per page
MAX_TEXT_PAGES = 60  # a file with a text layer: reading it is instant
MAX_PAGE_POINTS = 3000  # longest page side in PDF points (A3 is 1191)
MAX_IMAGE_PIXELS = 50_000_000  # refuse decompression bombs before decoding
OCR_LONG_EDGE = 2600  # larger images are scaled down: OCR time grows with pixels
MAX_ATTACH_CHARS = 200_000
PREVIEW_LONG_EDGE = 1400  # px, longest side of a preview picture
PREVIEW_QUALITY = 80
PENDING_EDGE = 1000  # a PDF that is not attached yet is shown smaller: all its pages travel in one response
PENDING_QUALITY = 70


class AttachmentError(ValueError):
    """A file that cannot be attached. `code` is stable for the UI; `status` is the HTTP status."""

    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def sniff(data: bytes) -> Optional[str]:
    """pdf, png or jpeg by magic bytes; None for anything else."""
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    return None


def _image_to_pdf(data: bytes) -> bytes:
    """A decoded, upright, size-bounded copy of the image as a one-page PDF (pixels only)."""
    from PIL import Image, ImageOps

    try:
        probe = Image.open(io.BytesIO(data))
        width, height = probe.size
        if width < 1 or height < 1 or width * height > MAX_IMAGE_PIXELS:
            raise AttachmentError("image_too_large", 413)
        image = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except AttachmentError:
        raise
    except Exception as exc:  # noqa: BLE001 - any decoder failure means: not a usable image
        raise AttachmentError("bad_file") from exc
    scale = OCR_LONG_EDGE / max(image.size)
    if scale < 1:
        image = image.resize((max(1, int(image.width * scale)), max(1, int(image.height * scale))))
    out = io.BytesIO()
    image.save(out, "PDF", resolution=200.0)
    return out.getvalue()


def _check_pdf(data: bytes) -> int:
    """Refuse a damaged, too long or too large PDF. Returns its page count."""
    try:
        doc = pdfium.PdfDocument(data)
    except Exception as exc:  # noqa: BLE001
        raise AttachmentError("bad_file") from exc
    try:
        count = len(doc)
        if count < 1:
            raise AttachmentError("bad_file")
        if count > MAX_TEXT_PAGES:
            raise AttachmentError("too_many_pages", 413)
        for i in range(count):
            width, height = doc[i].get_size()
            if max(width, height) > MAX_PAGE_POINTS:
                raise AttachmentError("page_too_large", 413)
        return count
    finally:
        doc.close()


def _render_previews(pdf_bytes: bytes, long_edge: int = PREVIEW_LONG_EDGE, quality: int = PREVIEW_QUALITY) -> List[bytes]:
    """One JPEG per page, drawn by pdfium from the checked PDF. Our own pixels (no metadata, no
    original bytes). Best effort: any failure gives [] and the preview falls back to the text."""
    out: List[bytes] = []
    try:
        doc = pdfium.PdfDocument(pdf_bytes)
        try:
            for i in range(len(doc)):
                width, height = doc[i].get_size()
                scale = min(long_edge / max(width, height), 4.0)
                image = doc[i].render(scale=scale).to_pil().convert("RGB")
                buf = io.BytesIO()
                image.save(buf, "JPEG", quality=quality, optimize=True)
                out.append(buf.getvalue())
        finally:
            doc.close()
    except Exception:  # noqa: BLE001
        return []
    return out


def preview_file(filename: str, data: bytes) -> Dict[str, Any]:
    """What the preview panel shows for a file that is picked but not attached yet: page pictures for a PDF,
    page texts for txt, md, json, csv and docx. Reads nothing into the chat, keeps nothing. Same size, type and
    page limits as an attachment; a scan may be shown, it is only drawn. A picture is shown by the browser itself.
    Raises AttachmentError."""
    if not data:
        raise AttachmentError("empty_file")
    if len(data) > MAX_ATTACH_BYTES:
        raise AttachmentError("too_large", 413)
    kind = sniff(data)
    if kind == "pdf":
        _check_pdf(data)
        images = _render_previews(data, PENDING_EDGE, PENDING_QUALITY)
        if not images:
            raise AttachmentError("bad_file")
        return {"kind": "pdf", "images": images, "texts": []}
    if kind is not None:
        raise AttachmentError("unsupported_type", 415)
    found = read_text_file(filename, data)
    return {"kind": found["kind"], "images": [], "texts": found["pages"]}


_BR = re.compile(r"<br\s*/?>", re.IGNORECASE)
_MD_ESCAPE = re.compile(r"\\([\\`*_{}\[\]()#+\-.!|~<>])")


def _plain_ocr(text: str) -> str:
    """OCR output is markdown: show <br> as a line break and drop the backslash escapes (R\\-001 -> R-001)."""
    return _MD_ESCAPE.sub(r"\1", _BR.sub("\n", text))


def _clean(text: str) -> str:
    return "".join(ch for ch in text if ch in "\n\t" or ch >= " ").strip()


_NAME_BAD = set('<>:"|?*')
_NAME_DROP = {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"}  # control, direction/zero-width, private use, unassigned, line breaks


def clean_name(filename: Optional[str]) -> str:
    """A name to show and store: Japanese and spaces kept, folders removed, characters that could hide or break
    things replaced by "_", at most 120 characters with the extension kept. Display only: what a file is comes
    from its content (or the extension allowlist), never from this."""
    base = re.split(r"[\\/]", str(filename or ""))[-1]
    out = []
    for ch in unicodedata.normalize("NFC", base):
        cat = unicodedata.category(ch)
        if cat == "Zs":
            out.append(" ")
        elif cat in _NAME_DROP or ch in _NAME_BAD:
            out.append("_")
        else:
            out.append(ch)
    name = re.sub(r" +", " ", "".join(out)).strip("._ ")
    ext = re.search(r"\.[A-Za-z0-9]{1,5}$", name)
    tail = ext.group() if ext else ""
    name = (name[: len(name) - len(tail)][: 120 - len(tail)].rstrip("._ ") + tail) if name else ""
    return name or "upload"


def extract(filename: str, data: bytes) -> Dict[str, Any]:
    """Read the file to page texts. Raises AttachmentError. Blocking (OCR can take minutes)."""
    if not data:
        raise AttachmentError("empty_file")
    if len(data) > MAX_ATTACH_BYTES:
        raise AttachmentError("too_large", 413)
    kind = sniff(data)  # what the bytes are wins over what the name says
    if kind is None:
        return _extract_text(filename, data)
    name = clean_name(filename)
    pdf_bytes = data if kind == "pdf" else _image_to_pdf(data)
    page_count = _check_pdf(pdf_bytes)
    images = _render_previews(pdf_bytes)

    with tempfile.TemporaryDirectory(prefix="jjda-att-") as tmp:  # 0700, removed on exit
        path = Path(tmp) / "in.pdf"
        path.write_bytes(pdf_bytes)
        pages = None
        if kind == "pdf":
            try:
                pages = rag.extract_text_layer(path)
            except rag.TextLayerTooLarge as exc:
                raise AttachmentError("too_much_text", 413) from exc
        method = "text"
        if pages is None:
            if not rag.ocr_enabled():
                raise AttachmentError("ocr_disabled", 409)
            method = "ocr"
            if page_count > MAX_ATTACH_PAGES:  # refused before the slow part, not after
                raise AttachmentError("too_many_pages", 413)
            try:
                pages = rag.ocr_pdf(path, out_dir=Path(tmp) / "md")
            except Exception as exc:  # noqa: BLE001 - weights missing, out of memory, bad page
                raise AttachmentError("ocr_failed", 500) from exc

    kept, truncated = _page_texts(pages, method)
    if not kept:
        raise AttachmentError("no_text", 422)
    return {"name": name, "kind": kind, "method": method, "pages": kept, "truncated": truncated, "images": images}


def read_text_file(filename: str, data: bytes) -> Dict[str, Any]:
    """txt, md, json, csv or docx to page texts. Raises AttachmentError. Nothing here is slow."""
    kind = readers.kind_for(filename, data)
    if kind is None:
        raise AttachmentError("unsupported_type", 415)
    try:
        pages, cut = readers.read(kind, data)
    except readers.ReadError as exc:
        raise AttachmentError(exc.code, exc.status) from exc
    kept, truncated = _page_texts(pages, "text")
    if not kept:
        raise AttachmentError("no_text", 422)
    return {"name": clean_name(filename), "kind": kind, "method": "text", "pages": kept,
            "truncated": truncated or cut, "images": []}


_extract_text = read_text_file


def _page_texts(pages: List[Dict[str, Any]], method: str) -> Any:
    """Clean the page texts and cap their total size. Returns (kept pages, truncated)."""
    kept: List[Dict[str, Any]] = []
    total = 0
    truncated = False
    for page in pages:
        raw = str(page.get("markdown", ""))
        text = _clean(_plain_ocr(raw) if method == "ocr" else raw)
        if not text:
            continue
        if total + len(text) > MAX_ATTACH_CHARS:
            text = text[: MAX_ATTACH_CHARS - total]
            truncated = True
        kept.append({"page": int(page["page"]), "text": text})
        total += len(text)
        if truncated:
            break
    return kept, truncated


def reocr(images: List[bytes]) -> Dict[str, Any]:
    """Read a kept file again: OCR over its stored page pictures (the upload itself is not kept, so this
    is the preview resolution), with contrast equalized so faint text is found. Raises AttachmentError.
    Blocking. Returns {pages, truncated}."""
    if not images:
        raise AttachmentError("no_pictures", 422)
    if not rag.ocr_enabled():
        raise AttachmentError("ocr_disabled", 409)
    from PIL import Image, ImageOps

    try:
        # Histogram equalization: faint text (a grey logo on a light page) gets contrast the detector can see.
        # A plain stretch does not help when a coloured title already spans the range. Body text stays readable
        # (checked on a real poster); markdown headings can come out as plain lines.
        pil = [ImageOps.equalize(Image.open(io.BytesIO(b)).convert("L")).convert("RGB") for b in images]
        pdf = io.BytesIO()
        pil[0].save(pdf, "PDF", save_all=True, append_images=pil[1:], resolution=150.0)
        pdf_bytes = pdf.getvalue()
    except Exception as exc:  # noqa: BLE001 - a damaged picture
        raise AttachmentError("bad_file") from exc
    _check_pdf(pdf_bytes)
    with tempfile.TemporaryDirectory(prefix="jjda-att-") as tmp:
        path = Path(tmp) / "in.pdf"
        path.write_bytes(pdf_bytes)
        try:
            pages = rag.ocr_pdf(path, out_dir=Path(tmp) / "md")
        except Exception as exc:  # noqa: BLE001
            raise AttachmentError("ocr_failed", 500) from exc
    kept, truncated = _page_texts(pages, "ocr")
    if not kept:
        raise AttachmentError("no_text", 422)
    return {"pages": kept, "truncated": truncated}


def build_zip(files: List[Dict[str, Any]]) -> bytes:
    """A zip of what is kept for each file: its page pictures and its extracted text.
    `files`: [{id, name, pages: [{page, text}], images: [(page, jpeg bytes)]}]. Entry names are built
    from the id and a character-allowlisted name, so nothing can climb out of the folder."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for f in files:
            safe = re.sub(r"[^\w.\-]+", "_", str(f.get("name", ""))).strip("._")[:80] or "file"
            folder = f"{int(f['id'])}_{safe}"
            for page, blob in f.get("images", []):
                z.writestr(f"{folder}/page-{int(page):02d}.jpg", blob, zipfile.ZIP_STORED)  # already compressed
            text = "\n\n".join(f"--- page {p.get('page')} ---\n{p.get('text', '')}" for p in f.get("pages", []))
            z.writestr(f"{folder}/text.txt", text.encode("utf-8"), zipfile.ZIP_DEFLATED)
    return out.getvalue()
