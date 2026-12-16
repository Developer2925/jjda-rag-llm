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
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional

import pypdfium2 as pdfium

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


def _render_previews(pdf_bytes: bytes) -> List[bytes]:
    """One JPEG per page, drawn by pdfium from the checked PDF. Our own pixels (no metadata, no
    original bytes). Best effort: any failure gives [] and the preview falls back to the text."""
    out: List[bytes] = []
    try:
        doc = pdfium.PdfDocument(pdf_bytes)
        try:
            for i in range(len(doc)):
                width, height = doc[i].get_size()
                scale = min(PREVIEW_LONG_EDGE / max(width, height), 4.0)
                image = doc[i].render(scale=scale).to_pil().convert("RGB")
                buf = io.BytesIO()
                image.save(buf, "JPEG", quality=PREVIEW_QUALITY, optimize=True)
                out.append(buf.getvalue())
        finally:
            doc.close()
    except Exception:  # noqa: BLE001
        return []
    return out


_BR = re.compile(r"<br\s*/?>", re.IGNORECASE)
_MD_ESCAPE = re.compile(r"\\([\\`*_{}\[\]()#+\-.!|~<>])")


def _plain_ocr(text: str) -> str:
    """OCR output is markdown: show <br> as a line break and drop the backslash escapes (R\\-001 -> R-001)."""
    return _MD_ESCAPE.sub(r"\1", _BR.sub("\n", text))


def _clean(text: str) -> str:
    return "".join(ch for ch in text if ch in "\n\t" or ch >= " ").strip()


def extract(filename: str, data: bytes) -> Dict[str, Any]:
    """Read the file to page texts. Raises AttachmentError. Blocking (OCR can take minutes)."""
    if not data:
        raise AttachmentError("empty_file")
    if len(data) > MAX_ATTACH_BYTES:
        raise AttachmentError("too_large", 413)
    kind = sniff(data)
    if kind is None:
        raise AttachmentError("unsupported_type", 415)
    name = rag.sanitize_filename(filename)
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
