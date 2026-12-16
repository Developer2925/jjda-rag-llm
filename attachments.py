"""Files attached to one chat: read to text, kept as text, never stored as files.

A PDF with a text layer is read directly. A scan or an image goes through yomitoku, and only
when OCR is switched on (its weights are CC BY-NC-SA, see DECISION-LOG 19). The upload is
sniffed by its bytes, not its name, size-checked, written to a private temporary folder and
removed again; only the extracted text is kept, in the chat's own database rows.
"""
from __future__ import annotations

import io
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional

import pypdfium2 as pdfium

import rag_engine as rag

MAX_ATTACH_BYTES = 20 * 1024 * 1024
MAX_ATTACH_PAGES = 20
MAX_PAGE_POINTS = 3000  # longest page side in PDF points (A3 is 1191)
MAX_IMAGE_PIXELS = 50_000_000  # refuse decompression bombs before decoding
OCR_LONG_EDGE = 2600  # larger images are scaled down: OCR time grows with pixels
MAX_ATTACH_CHARS = 200_000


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


def _check_pdf(data: bytes) -> None:
    try:
        doc = pdfium.PdfDocument(data)
    except Exception as exc:  # noqa: BLE001
        raise AttachmentError("bad_file") from exc
    try:
        count = len(doc)
        if count < 1:
            raise AttachmentError("bad_file")
        if count > MAX_ATTACH_PAGES:
            raise AttachmentError("too_many_pages", 413)
        for i in range(count):
            width, height = doc[i].get_size()
            if max(width, height) > MAX_PAGE_POINTS:
                raise AttachmentError("page_too_large", 413)
    finally:
        doc.close()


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
    _check_pdf(pdf_bytes)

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
            try:
                pages = rag.ocr_pdf(path, out_dir=Path(tmp) / "md")
            except Exception as exc:  # noqa: BLE001 - weights missing, out of memory, bad page
                raise AttachmentError("ocr_failed", 500) from exc

    kept: List[Dict[str, Any]] = []
    total = 0
    truncated = False
    for page in pages:
        text = _clean(str(page.get("markdown", "")))
        if not text:
            continue
        if total + len(text) > MAX_ATTACH_CHARS:
            text = text[: MAX_ATTACH_CHARS - total]
            truncated = True
        kept.append({"page": int(page["page"]), "text": text})
        total += len(text)
        if truncated:
            break
    if not kept:
        raise AttachmentError("no_text", 422)
    return {"name": name, "kind": kind, "method": method, "pages": kept, "truncated": truncated}
