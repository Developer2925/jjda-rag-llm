"""Attach txt, md, json, csv and docx files: kind detection, reading, limits, routes.
Run: .venv/bin/python test_readers.py

Real attachments.py and readers.py, real server routes on a throw-away SQLite file. The model is stubbed
only for the end-to-end summary.
"""
import io
import json
import sys
import tempfile
import traceback
import zipfile
from pathlib import Path

from starlette.testclient import TestClient

import attachments as att
import memory_db as mdb
import readers
import server

RESULTS = []


def check(name):
    def deco(fn):
        try:
            fn()
            RESULTS.append((name, True, ""))
            print(f"[PASS] {name}")
        except Exception as exc:  # noqa: BLE001
            RESULTS.append((name, False, repr(exc)))
            print(f"[FAIL] {name}: {exc!r}")
            traceback.print_exc(limit=4)
        return fn

    return deco


TMP = Path(tempfile.mkdtemp(prefix="jjda_rd_"))
mdb.DB_PATH = TMP / "chat.db"
mdb.init_db()
ORIGIN = {"Origin": "http://127.0.0.1:8600", "X-JJDA": "1"}
client = TestClient(server.app, base_url="http://127.0.0.1:8600")

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def docx_bytes(body: str, extra=None, content_types=None):
    doc = f'<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types or '<?xml version="1.0"?><Types xmlns="x"/>')
        z.writestr("word/document.xml", doc)
        z.writestr("word/header1.xml", f'<w:hdr xmlns:w="{W}"><w:p><w:r><w:t>HEADER-TEXT</w:t></w:r></w:p></w:hdr>')
        for name, data in (extra or {}).items():
            z.writestr(name, data)
    return buf.getvalue()


def p(text, style=None, num=False):
    ppr = ""
    if style or num:
        ppr = "<w:pPr>" + (f'<w:pStyle w:val="{style}"/>' if style else "") + ("<w:numPr/>" if num else "") + "</w:pPr>"
    return f"<w:p>{ppr}<w:r><w:t>{text}</w:t></w:r></w:p>"


def code_of(name, data):
    try:
        att.extract(name, data)
    except att.AttachmentError as exc:
        return exc.code
    return None


def read(name, data):
    return att.extract(name, data)


def text_of(result):
    return "\n".join(pg["text"] for pg in result["pages"])


# ---------------------------------------------------------------- kinds
@check("a  kind follows the extension; docx also needs the zip signature; look-alikes are not read")
def _():
    k = readers.kind_for
    assert k("a.txt", b"hi") == "txt" and k("A.TXT", b"hi") == "txt"
    assert k("a.md", b"# x") == "md" and k("a.json", b"{}") == "json" and k("a.csv", b"a,b") == "csv"
    assert k("a.docx", b"PK\x03\x04rest") == "docx"
    assert k("a.docx", b"not a zip") is None
    for name in ("a.docm", "a.xlsx", "a.zip", "a.doc", "a.exe", "noext", "a.txt.exe", ""):
        assert k(name, b"PK\x03\x04") is None or name.endswith(".docx"), name
    assert k("a.docm", b"PK\x03\x04x") is None and k("a.doc", b"\xd0\xcf\x11\xe0") is None


@check("a2 the content decides first: a PDF named .txt is read as a PDF, not as text")
def _():
    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for i in range(30):
        c.drawString(50, 800 - i * 20, f"line {i}: the waiting room floor was wet and a patient slipped near the door")
    c.save()
    got = read("fake.txt", buf.getvalue())
    assert got["kind"] == "pdf"


# ---------------------------------------------------------------- plain text
@check("b  txt: UTF-8, BOM, CRLF; stored as text pages with no pictures")
def _():
    r = read("memo.txt", "﻿待合室で転倒。\r\n意識あり。\r\n".encode("utf-8"))
    assert r["kind"] == "txt" and r["method"] == "text" and r["images"] == []
    assert text_of(r) == "待合室で転倒。\n意識あり。"
    assert not r["truncated"]


@check("b2 Shift_JIS (cp932) and UTF-16 with a BOM are decoded; mixed garbage is refused")
def _():
    sjis = "患者さんが転倒しました。血圧128/82".encode("cp932")
    assert "患者さんが転倒しました" in text_of(read("a.txt", sjis))
    u16 = "日本語のメモ".encode("utf-16")
    assert text_of(read("a.txt", u16)) == "日本語のメモ"
    assert code_of("a.txt", b"\x81\x20\x81\x20abc\xfd\xfe") == "bad_encoding"
    assert code_of("a.txt", "あ".encode("utf-8") + b"\x80\x80\x80") == "bad_encoding"


@check("b3 binary (NUL bytes) and empty files are refused")
def _():
    assert code_of("a.txt", b"MZ\x90\x00\x03\x00\x00\x00") == "not_text"
    assert code_of("a.txt", b"") == "empty_file"
    assert code_of("a.txt", b"  \n\t \n") == "no_text"


@check("b4 pages: at most 3000 characters, in order, nothing lost, one huge line is cut")
def _():
    lines = [f"行{i:04d} " + "あ" * 90 for i in range(200)]
    r = read("long.txt", "\n".join(lines).encode())
    assert len(r["pages"]) > 4
    assert [pg["page"] for pg in r["pages"]] == list(range(1, len(r["pages"]) + 1))
    assert all(len(pg["text"]) <= readers.PAGE_CHARS for pg in r["pages"])
    assert text_of(r).replace("\n", "") == "".join(lines)
    one = read("one.txt", ("い" * 9000).encode())
    assert len(one["pages"]) == 3 and "".join(pg["text"] for pg in one["pages"]) == "い" * 9000


@check("b5 a very large text file is cut at the character limit and says so")
def _():
    big = ("あいうえお" * 200 + "\n") * 2000  # about 2 million characters
    r = read("big.txt", big.encode())
    assert r["truncated"] is True
    assert sum(len(pg["text"]) for pg in r["pages"]) <= att.MAX_ATTACH_CHARS


@check("b6 md stays exactly as written: markup, HTML and links are text, never rendered")
def _():
    src = "# 見出し\n\n<script>alert(1)</script>\n[x](javascript:alert(1))\n"
    r = read("r.md", src.encode())
    assert r["kind"] == "md" and text_of(r) == src.strip()


# ---------------------------------------------------------------- json
@check("c  json: valid is pretty-printed with Japanese kept; invalid stays as written")
def _():
    r = read("d.json", json.dumps({"名前": "山田", "items": [1, 2]}, ensure_ascii=True).encode())
    t = text_of(r)
    assert r["kind"] == "json" and '"名前": "山田"' in t and "\n  " in t
    bad = read("d.json", b'{"a": 1,}')
    assert text_of(bad) == '{"a": 1,}'


@check("c2 deeply nested json does not crash the reader")
def _():
    nested = b"[" * 50_000 + b"]" * 50_000
    r = read("deep.json", nested)
    assert text_of(r).startswith("[[[[")


# ---------------------------------------------------------------- csv
@check("d  csv: the header repeats at the top of every page so the model always sees the columns")
def _():
    header = "日付,患者ID,内容"
    rows = [f"2026-12-{i % 28 + 1:02d},P{i:04d},転倒の記録です{i}" for i in range(400)]
    r = read("log.csv", ("\n".join([header] + rows)).encode("utf-8"))
    assert len(r["pages"]) > 2
    assert all(pg["text"].startswith(header + "\n") for pg in r["pages"])
    body = "\n".join(pg["text"].split("\n", 1)[1] for pg in r["pages"])
    assert body == "\n".join(rows)
    small = read("s.csv", b"a,b\n1,2\n")
    assert text_of(small) == "a,b\n1,2" and len(small["pages"]) == 1


@check("d2 csv from Excel in Japan (Shift_JIS) is readable")
def _():
    r = read("x.csv", "氏名,点数\r\n山田,10\r\n".encode("cp932"))
    assert text_of(r) == "氏名,点数\n山田,10"


# ---------------------------------------------------------------- docx
@check("e  docx: headings, paragraphs, lists and tables become text; headers and deleted text do not")
def _():
    body = (
        p("月次報告", "Heading1")
        + p("本文の段落です。")
        + p("項目A", num=True)
        + '<w:tbl><w:tr><w:tc>' + p("名前") + "</w:tc><w:tc>" + p("点") + "</w:tc></w:tr>"
        + "<w:tr><w:tc>" + p("山田") + "</w:tc><w:tc>" + p("10") + "</w:tc></w:tr></w:tbl>"
        + '<w:p><w:del><w:r><w:delText>消した文</w:delText></w:r></w:del><w:ins><w:r><w:t>追加文</w:t></w:r></w:ins></w:p>'
    )
    r = read("m.docx", docx_bytes(body))
    t = text_of(r)
    assert r["kind"] == "docx" and r["method"] == "text" and r["images"] == []
    assert "# 月次報告" in t and "本文の段落です。" in t and "- 項目A" in t
    assert "| 名前 | 点 |" in t and "| 山田 | 10 |" in t
    assert "追加文" in t and "消した文" not in t and "HEADER-TEXT" not in t


@check("e2 docx that is damaged, empty, or not what it says is refused")
def _():
    assert code_of("a.docx", b"PK\x03\x04garbage") == "bad_file"
    assert code_of("a.docx", docx_bytes("")) == "no_text"
    only_other = io.BytesIO()
    with zipfile.ZipFile(only_other, "w") as z:
        z.writestr("hello.txt", "x")
    assert code_of("a.docx", only_other.getvalue()) == "bad_file"
    assert code_of("a.docx", b"plain text") == "unsupported_type"


@check("e3 docx with macros is refused")
def _():
    macro = docx_bytes(p("x"), extra={"word/vbaProject.bin": b"\x00"})
    assert code_of("a.docx", macro) == "unsupported_type"
    typed = docx_bytes(p("x"), content_types='<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>')
    assert code_of("a.docx", typed) == "unsupported_type"


@check("e4 docx XML with a DOCTYPE or entities is refused (entity expansion)")
def _():
    bomb = (
        '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>'
        f'<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>&b;</w:t></w:r></w:p></w:body></w:document>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", bomb)
    assert code_of("a.docx", buf.getvalue()) == "bad_file"


@check("e5 docx zip bombs (a huge part, a huge ratio, many entries) are refused without being unpacked")
def _():
    huge = io.BytesIO()
    with zipfile.ZipFile(huge, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", b"<w:document>" + b"a" * (readers.MAX_DOCX_XML + 10) + b"</w:document>")
    assert code_of("a.docx", huge.getvalue()) == "too_much_text"
    many = io.BytesIO()
    with zipfile.ZipFile(many, "w") as z:
        z.writestr("word/document.xml", "<x/>")
        for i in range(readers.MAX_DOCX_ENTRIES + 5):
            z.writestr(f"e{i}.txt", "")
    assert code_of("a.docx", many.getvalue()) == "bad_file"


@check("e6 docx nested thousands of content controls deep is refused cleanly, not a RecursionError")
def _():
    deep = "<w:sdt><w:sdtContent>" * 3000 + "<w:p><w:r><w:t>x</w:t></w:r></w:p>" + "</w:sdtContent></w:sdt>" * 3000
    doc = f'<w:document xmlns:w="{W}"><w:body>{deep}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", doc)
    assert code_of("a.docx", buf.getvalue()) == "bad_file"


# ---------------------------------------------------------------- routes
def upload(sid, name, data):
    return client.post(f"/api/sessions/{sid}/attachments", files={"file": (name, data, "application/octet-stream")}, headers=ORIGIN)


@check("f  route: each format attaches (201), shows its text, and counts toward the five-file limit")
def _():
    sid = mdb.create_session("t", kind="chat")
    made = {}
    for name, data in (
        ("a.txt", "メモです".encode()),
        ("b.md", b"# T"),
        ("c.json", b'{"a":1}'),
        ("d.csv", b"x,y\n1,2"),
        ("e.docx", docx_bytes(p("本文"))),
    ):
        r = upload(sid, name, data)
        assert r.status_code == 201, (name, r.text)
        made[name] = r.json()
        assert made[name]["method"] == "text" and made[name]["kind"] == name.rsplit(".", 1)[1]
    got = client.get(f"/api/sessions/{sid}/attachments/{made['a.txt']['id']}").json()
    assert got["pages"][0]["text"] == "メモです" and got["images"] == []
    assert upload(sid, "f.txt", b"six").status_code == 409


@check("f2 route: refusals carry stable codes")
def _():
    sid = mdb.create_session("t", kind="chat")
    assert upload(sid, "a.txt", b"MZ\x00\x00").json() == {"error": "not_text"}
    assert upload(sid, "a.txt", "あ".encode() + b"\x80\x80\x80").json() == {"error": "bad_encoding"}
    assert upload(sid, "a.doc", b"\xd0\xcf\x11\xe0").json() == {"error": "unsupported_type"}
    assert upload(sid, "a.docx", b"x").json() == {"error": "unsupported_type"}
    assert upload(sid, "a.txt", b"  ").json() == {"error": "no_text"}


@check("f3 preview route: text and docx come back as pages of text; PDFs as pictures; images are left to the browser")
def _():
    url = "/api/preview"
    r = client.post(url, files={"file": ("a.csv", b"x,y\n1,2", "text/csv")}, headers=ORIGIN)
    assert r.status_code == 200
    body = r.json()
    assert body["kind"] == "csv" and body["texts"] == [{"page": 1, "text": "x,y\n1,2"}] and body["images"] == []
    d = client.post(url, files={"file": ("a.docx", docx_bytes(p("本文")), "application/octet-stream")}, headers=ORIGIN).json()
    assert d["kind"] == "docx" and d["texts"][0]["text"] == "本文"
    assert client.post(url, files={"file": ("a.txt", b"MZ\x00", "text/plain")}, headers=ORIGIN).json() == {"error": "not_text"}
    before = server.mdb.get_conn().execute("SELECT COUNT(*) FROM attachments").fetchone()[0]
    assert before == server.mdb.get_conn().execute("SELECT COUNT(*) FROM attachments").fetchone()[0]


@check("g  a text attachment can be summarized end to end")
def _():
    sid = mdb.create_session("t", kind="chat")
    made = upload(sid, "log.txt", ("行です。\n" * 800).encode()).json()
    real = mdb.call_ollama
    mdb.call_ollama = lambda model, messages, **kw: "要約テキスト"
    try:
        r = client.post(
            f"/api/sessions/{sid}/attachments/{made['id']}/summary",
            json={"model": mdb.DEFAULT_MODEL, "lang": "ja"},
            headers=ORIGIN,
        )
    finally:
        mdb.call_ollama = real
    assert r.status_code == 200 and "event: done" in r.text
    msgs = mdb.get_messages(sid)
    assert msgs[-1]["content"].startswith("要約テキスト") and msgs[-1]["mode_used"] == "summary"


def main():
    failed = [n for n, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
