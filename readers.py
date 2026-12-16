"""Read txt, md, json, csv and docx files into text pages (the same {page, markdown} shape the PDF path
produces), so the rest of the attachment code does not care which kind of file it holds.

Standard library only. Everything here treats the file as hostile: bounded reads, no HTML, no evaluation,
and XML with a DOCTYPE is refused (that is how entity-expansion attacks work).
"""
import codecs
import io
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any, Dict, List, Optional, Tuple

PAGE_CHARS = 3000  # one "page" of a text file: about what a prompt can carry
MAX_READ_BYTES = 800_000  # more than the 200,000-character store limit even for 3-byte Japanese characters
MAX_TEXT_CHARS = 400_000  # a docx is cut here (the store keeps 200,000)
MAX_DOCX_XML = 20_000_000  # the unpacked body of a docx
MAX_DOCX_ENTRIES = 2000
MAX_DOCX_RATIO = 200  # unpacked size over packed size, only checked on parts over 1 MB
CSV_HEADER_MAX = 500

TEXT_KINDS = ("txt", "md", "json", "csv")
ZIP_MAGIC = b"PK\x03\x04"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class ReadError(ValueError):
    """A file that cannot be read. `code` is stable for the UI; `status` is the HTTP status."""

    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def kind_for(filename: str, data: bytes) -> Optional[str]:
    """txt, md, json, csv or docx by the extension; a docx must also start like a zip. None otherwise."""
    name = str(filename or "")
    ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if ext in TEXT_KINDS:
        return ext
    if ext == "docx" and data[:4] == ZIP_MAGIC:
        return "docx"
    return None


# ---------------------------------------------------------------- text
def _decode(data: bytes, cut: bool) -> str:
    """UTF-16 with a BOM, UTF-8 (with or without BOM), then Shift_JIS (cp932). A cut file may end inside a character."""
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        body = data[: len(data) // 2 * 2]
        try:
            return body.decode("utf-16")
        except UnicodeDecodeError as exc:
            raise ReadError("bad_encoding", 422) from exc
    if b"\x00" in data:
        raise ReadError("not_text", 415)
    try:
        return codecs.getincrementaldecoder("utf-8-sig")().decode(data, final=not cut)
    except UnicodeDecodeError:
        pass
    for body in (data, data[:-1]) if cut else (data,):
        try:
            text = body.decode("cp932")
        except UnicodeDecodeError:
            continue
        if re.search("[\u0080-\u009f-]", text):  # cp932 maps stray bytes to control and private-use characters
            break
        return text
    raise ReadError("bad_encoding", 422)


def _cut(line: str, room: int) -> List[str]:
    return [line[i : i + room] for i in range(0, len(line), room)] or [""]


def paginate(text: str, header: str = "") -> List[str]:
    """Pages of at most PAGE_CHARS, cut at line ends (a line longer than a page is cut). A header, when given,
    starts every page (a csv's column names)."""
    prefix = header + "\n" if header else ""
    room = PAGE_CHARS - len(prefix)
    pages: List[str] = []
    cur: List[str] = []
    size = 0
    for line in text.split("\n"):
        pieces = _cut(line, room) if len(line) > room else [line]
        for piece in pieces:
            if cur and size + len(piece) + 1 > room:
                pages.append(prefix + "\n".join(cur))
                cur, size = [], 0
            cur.append(piece)
            size += len(piece) + 1
    if cur:
        pages.append(prefix + "\n".join(cur))
    return pages


def read_text(kind: str, data: bytes) -> Tuple[List[Dict[str, Any]], bool]:
    if not data:
        raise ReadError("empty_file")
    cut = len(data) > MAX_READ_BYTES
    text = _decode(data[:MAX_READ_BYTES], cut).replace("\r\n", "\n").replace("\r", "\n").lstrip("﻿")
    if kind == "json" and not cut:
        try:
            value = json.loads(text)
            if isinstance(value, (dict, list)):
                text = json.dumps(value, ensure_ascii=False, indent=2)
        except (ValueError, RecursionError):
            pass  # not valid json (or too deep): show it as written
    header = ""
    if kind == "csv":
        first, _, rest = text.partition("\n")
        if 0 < len(first) <= CSV_HEADER_MAX and rest.strip():
            header, text = first, rest
    pages = paginate(text, header) if text.strip() else []
    return [{"page": i, "markdown": body} for i, body in enumerate(pages, 1)], cut


# ---------------------------------------------------------------- docx
_HEADING = re.compile(r"^(?:heading|見出し)\s*([1-9])$", re.IGNORECASE)


def _par_text(par: ET.Element) -> str:
    out: List[str] = []
    for el in par.iter():
        if el.tag == W + "t":
            out.append(el.text or "")
        elif el.tag == W + "tab":
            out.append("\t")
        elif el.tag in (W + "br", W + "cr"):
            out.append("\n")
    return "".join(out)


def _par_line(par: ET.Element) -> str:
    text = _par_text(par).strip()
    if not text:
        return ""
    ppr = par.find(W + "pPr")
    if ppr is not None:
        style = ppr.find(W + "pStyle")
        val = style.get(W + "val", "") if style is not None else ""
        if val.lower() == "title":
            return "# " + text
        m = _HEADING.match(val)
        if m:
            return "#" * int(m.group(1)) + " " + text
        if ppr.find(W + "numPr") is not None:
            return "- " + text
    return text


MAX_DOCX_DEPTH = 50  # real documents nest content controls a few levels at most


def _walk(container: ET.Element, lines: List[str], budget: List[int], depth: int = 0) -> None:
    if depth > MAX_DOCX_DEPTH:
        raise ReadError("bad_file")
    for child in container:
        if budget[0] <= 0:
            return
        if child.tag == W + "p":
            line = _par_line(child)
            if line:
                lines.append(line)
                budget[0] -= len(line)
        elif child.tag == W + "tbl":
            for row in child.findall(W + "tr"):
                cells = [" ".join(_par_text(p).strip() for p in tc.iter(W + "p")).strip() for tc in row.findall(W + "tc")]
                line = "| " + " | ".join(cells) + " |"
                lines.append(line)
                budget[0] -= len(line)
        elif child.tag == W + "sdt":
            content = child.find(W + "sdtContent")
            if content is not None:
                _walk(content, lines, budget, depth + 1)


def read_docx(data: bytes) -> Tuple[List[Dict[str, Any]], bool]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ReadError("bad_file") from exc
    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_DOCX_ENTRIES:
            raise ReadError("bad_file")
        names = {i.filename: i for i in infos}
        if any(n.lower().endswith("vbaproject.bin") for n in names):
            raise ReadError("unsupported_type", 415)
        main = names.get("word/document.xml")
        if main is None:
            raise ReadError("bad_file")
        if main.file_size > MAX_DOCX_XML or (
            main.file_size > 1_000_000 and main.file_size / max(main.compress_size, 1) > MAX_DOCX_RATIO
        ):
            raise ReadError("too_much_text", 413)
        try:
            types = names.get("[Content_Types].xml")
            if types is not None and b"macroEnabled" in zf.open(types).read(1_000_001):
                raise ReadError("unsupported_type", 415)
            xml = zf.open(main).read(MAX_DOCX_XML + 1)
        except (zipfile.BadZipFile, RuntimeError, OSError) as exc:  # damaged, or encrypted
            raise ReadError("bad_file") from exc
    if len(xml) > MAX_DOCX_XML:
        raise ReadError("too_much_text", 413)
    low = xml.lower()
    if b"<!doctype" in low or b"<!entity" in low:
        raise ReadError("bad_file")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise ReadError("bad_file") from exc
    body = root.find(W + "body")
    if body is None:
        raise ReadError("bad_file")
    lines: List[str] = []
    budget = [MAX_TEXT_CHARS]
    _walk(body, lines, budget)
    text = "\n".join(lines)
    pages = paginate(text) if text.strip() else []
    return [{"page": i, "markdown": b} for i, b in enumerate(pages, 1)], budget[0] <= 0


def read(kind: str, data: bytes) -> Tuple[List[Dict[str, Any]], bool]:
    """Pages and whether the file was cut. Raises ReadError."""
    return read_docx(data) if kind == "docx" else read_text(kind, data)
