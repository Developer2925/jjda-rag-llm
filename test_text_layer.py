"""Text-layer path tests (no OCR, no models, no network). Run: .venv/bin/python test_text_layer.py
Rule: a PDF with a text layer must never reach yomitoku (non-commercial licence)."""
import os, sys, tempfile, traceback
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

import rag_engine as rag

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
            traceback.print_exc(limit=2)
        return fn
    return deco


pdfmetrics.registerFont(UnicodeCIDFont("HeiseiMin-W3"))
TMP = Path(tempfile.mkdtemp(prefix="jjda_text_"))


def make_pdf(name, page_lines):
    """page_lines: list of list[str]; an empty list makes a page with no text."""
    path = TMP / name
    c = canvas.Canvas(str(path), pagesize=A4)
    for lines in page_lines:
        c.setFont("HeiseiMin-W3", 9)
        y = 780
        for line in lines:
            c.drawString(30, y, line)
            y -= 16
        c.rect(20, 20, 50, 50)  # a drawing so the "empty" page is not a 0-byte page
        c.showPage()
    c.save()
    return path


BODY = [
    ["骨切除は固有歯槽骨を含め切除する方法である。", "ロータリーエンジン用のバーを使用する。"],
    ["待合室で患者が転倒した事例である。", "職員が直ちに対応した。"],
    ["針刺し事故の報告である。", "手順を見直した。"],
]


@check("a) text-layer PDF: pages, numbers, Japanese text, device=text")
def _a():
    pages = rag.extract_text_layer(make_pdf("text.pdf", BODY))
    assert pages is not None and len(pages) == 3, pages
    assert [p["page"] for p in pages] == [1, 2, 3]
    assert "骨切除" in pages[0]["markdown"] and "針刺し" in pages[2]["markdown"]
    assert all(p["device"] == "text" for p in pages)


@check("b) image-only PDF (no text) returns None so OCR can take over")
def _b():
    assert rag.extract_text_layer(make_pdf("scan.pdf", [[], [], []])) is None


@check("c) mostly-text PDF with one empty page keeps the empty page out, numbers stay true")
def _c():
    src = [BODY[0], BODY[1], [], BODY[2], BODY[0], BODY[1], BODY[2], BODY[0], BODY[1], BODY[2]]
    pages = rag.extract_text_layer(make_pdf("mixed.pdf", src))
    assert pages is not None
    assert [p["page"] for p in pages] == [1, 2, 4, 5, 6, 7, 8, 9, 10], [p["page"] for p in pages]


@check("d) mid-sentence line breaks are joined, sentence ends kept")
def _d():
    pages = rag.extract_text_layer(make_pdf("wrap.pdf", [["骨切除は固有歯槽骨を", "含め切除する。", "次の文。"]] * 3))
    text = pages[0]["markdown"]
    assert "固有歯槽骨を含め切除する。" in text, repr(text)


@check("e) load_pages never calls OCR for a text PDF, and falls back to OCR for a scan")
def _e():
    calls = []
    orig = rag.ocr_pdf
    rag.ocr_pdf = lambda p: calls.append(p) or [{"page": 1, "markdown": "x", "device": "cpu"}]
    os.environ["JJDA_ALLOW_OCR"] = "1"
    try:
        assert rag.load_pages(make_pdf("t2.pdf", BODY))[0]["device"] == "text"
        assert calls == []
        assert rag.load_pages(make_pdf("s2.pdf", [[], [], []]))[0]["device"] == "cpu"
        assert len(calls) == 1
    finally:
        rag.ocr_pdf = orig
        os.environ.pop("JJDA_ALLOW_OCR", None)


@check("f) corrupt PDF returns None, never raises (OCR path then reports the error)")
def _f():
    bad = TMP / "bad.pdf"
    bad.write_bytes(b"%PDF-1.4 not really")
    assert rag.extract_text_layer(bad) is None


@check("g) running header (odd and even page layouts, glued to body) is removed, body kept")
def _g():
    odd = ["日本歯科医師会雑誌 Vol. 79 No. 6 20２6－9 447 39設備の制約から現実的ではない。", "バーを使用して形態を整える。"]
    even = ["40 448 日本歯科医師会雑誌 Vol. 79 No. 6 20２6－9• 紅板症は危険である。", "発見次第速やかな対応が必要である。"]
    pages = rag.extract_text_layer(make_pdf("head.pdf", [odd, even, odd]))
    for pg in pages[:2]:
        assert "Vol." not in pg["markdown"] and "雑誌" not in pg["markdown"], pg["markdown"]
    assert pages[0]["markdown"].startswith("設備の制約から現実的ではない。"), pages[0]["markdown"]
    assert "紅板症は危険である。" in pages[1]["markdown"], pages[1]["markdown"]


@check("h) adversarial page text (long digit runs) is handled in linear time")
def _h():
    import time
    for hostile in ("1" * 60000, "1 " * 30000, "1 2 " * 15000 + "日本歯科医師会雑誌 Vol. " + "9" * 30000):
        t0 = time.time()
        rag._join_wrapped(hostile)
        assert time.time() - t0 < 1.0, f"slow: {time.time() - t0:.1f}s"


@check("i) bold short lines become one markdown heading; bold sentences and long bold lines stay body")
def _i():
    md = rag._lines_to_markdown([
        ("本文の一行目が続く", 420),
        ("２．口腔潜在的悪性疾患（OPMD）", 660),
        ("の代表的な疾患について", 660),
        ("次の文である。", 420),
        ("太字だが文末のある行である。", 660),
        ("あ" * 80, 660),
        ("図２　舌白板症", 440),
    ])
    assert "\n## ２．口腔潜在的悪性疾患（OPMD）の代表的な疾患について\n" in "\n" + md + "\n", md
    assert "本文の一行目が続く" in md and "次の文である。" in md
    assert "## 太字だが" not in md and "## " + "あ" * 80 not in md and "## 図２" not in md, md
    assert rag._lines_to_markdown([("見出し風", None)]) == "見出し風"  # no weight data, no heading


@check("j) text drawn outside the page box is not indexed (hidden-text guard)")
def _j():
    path = TMP / "offpage.pdf"
    c = canvas.Canvas(str(path), pagesize=A4)
    for _ in range(3):
        c.setFont("HeiseiMin-W3", 9)
        c.drawString(30, 780, "本文は見えている通りに表示される。")
        c.drawString(-900, 700, "ページ外の隠し指示文字列")
        c.drawString(30, 2000, "ページ上方の隠し指示文字列")
        c.showPage()
    c.save()
    pages = rag.extract_text_layer(path)
    text = "".join(p["markdown"] for p in pages)
    assert "本文は見えている" in text and "隠し" not in text, text


@check("k) offset CropBox: text inside the visible box is kept, text outside it is dropped")
def _k():
    path = TMP / "crop.pdf"
    c = canvas.Canvas(str(path), pagesize=A4)
    for _ in range(3):
        c.setCropBox((200, 100, 595, 842))
        c.setFont("HeiseiMin-W3", 9)
        c.drawString(450, 700, "切り抜き枠の内側にある本文です。")
        c.drawString(30, 700, "切り抜き枠の外側の隠し文字列")
        c.showPage()
    c.save()
    text = "".join(p["markdown"] for p in rag.extract_text_layer(path))
    assert "切り抜き枠の内側" in text and "隠し" not in text, text


@check("l) tiny heading sections merge into a neighbour on the same page; nothing is lost")
def _l():
    long_body = "十分に長い本文である。" * 30
    md = "## 見出しA\n短い一文。\n## 見出しB\n" + long_body + "\n## 見出しC\n末尾の短い文。"
    chunks = rag.chunk_markdown(md, volume="79", issue="06", page=5, source_file="x.pdf", file_hash="h")
    assert len(chunks) == 1, [len(c["text"]) for c in chunks]
    assert chunks[0]["page"] == 5 and "短い一文。" in chunks[0]["text"] and "末尾の短い文。" in chunks[0]["text"]
    only = rag.chunk_markdown("短いだけのページである。", volume="79", issue="06", page=9, source_file="x.pdf", file_hash="h")
    assert len(only) == 1 and only[0]["page"] == 9  # a page that is tiny on its own is still kept


@check("m) a text layer over the character budget is refused, not ground through")
def _m():
    old = rag.MAX_TEXT_LAYER_CHARS
    rag.MAX_TEXT_LAYER_CHARS = 30
    try:
        try:
            rag.extract_text_layer(make_pdf("big.pdf", BODY))
            raise AssertionError("no error raised")
        except rag.TextLayerTooLarge:
            pass
    finally:
        rag.MAX_TEXT_LAYER_CHARS = old
    assert rag.extract_text_layer(make_pdf("ok.pdf", BODY)) is not None


@check("n) scan PDF with OCR not enabled: refused, OCR never called; text PDF unaffected")
def _n():
    os.environ.pop("JJDA_ALLOW_OCR", None)
    calls = []
    orig = rag.ocr_pdf
    rag.ocr_pdf = lambda p: calls.append(p) or []
    try:
        try:
            rag.load_pages(make_pdf("scan3.pdf", [[], [], []]))
            raise AssertionError("scan was accepted")
        except rag.OcrDisabled:
            pass
        assert calls == [], "OCR ran although not enabled"
        assert rag.load_pages(make_pdf("t3.pdf", BODY))[0]["device"] == "text"
        for off in ("", "0", "true", "yes"):
            os.environ["JJDA_ALLOW_OCR"] = off
            try:
                rag.load_pages(make_pdf("scan4.pdf", [[], [], []]))
                raise AssertionError(f"flag {off!r} enabled OCR")
            except rag.OcrDisabled:
                pass
    finally:
        rag.ocr_pdf = orig
        os.environ.pop("JJDA_ALLOW_OCR", None)


@check("o) ingest_pdf reports a blocked scan with code ocr_disabled and how to enable it")
def _o():
    os.environ.pop("JJDA_ALLOW_OCR", None)
    saved = (rag.is_indexed, rag.free_ollama_ram)
    rag.is_indexed = lambda digest: False
    rag.free_ollama_ram = lambda: None
    try:
        events = list(rag.ingest_pdf(make_pdf("scan5.pdf", [[], [], []]), "79", "06"))
    finally:
        rag.is_indexed, rag.free_ollama_ram = saved
    last = events[-1]
    assert last["status"] == "error" and last["code"] == "ocr_disabled", events
    assert "JJDA_ALLOW_OCR" in last["message"] and "yomitoku" in last["message"], last["message"]


@check("p) headed section keeps its heading in the chunk text and as title when a headless lead merges in")
def _p():
    lead = "ことが安全の第一となる。\nまた短い一文である。"
    md = lead + "\n## ７．インシデントレポート\n" + "重大な事故が起きた場合は記録して報告する。" * 12
    chunks = rag.chunk_markdown(md, volume="79", issue="06", page=14, source_file="x.pdf", file_hash="h")
    assert len(chunks) == 1, [(c["article_title"], len(c["text"])) for c in chunks]
    c = chunks[0]
    assert c["article_title"] == "７．インシデントレポート", c["article_title"]
    assert "７．インシデントレポート" in c["text"] and "ことが安全の第一となる。" in c["text"], c["text"][:80]


@check("q) consecutive headings both reach the chunk text; the last one is the title")
def _q():
    md = "## ５．種類\n## １）意図する失敗\n" + "意図しない失敗との違いを説明する。" * 12
    c = rag.chunk_markdown(md, volume="79", issue="06", page=10, source_file="x.pdf", file_hash="h")
    assert len(c) == 1 and c[0]["article_title"] == "１）意図する失敗", c
    assert "５．種類" in c[0]["text"] and "１）意図する失敗" in c[0]["text"]


@check("r) a body sentence is never used as the fallback title; a short real title still is")
def _r():
    body = "続きの本文がここに書かれている。" * 15
    frag = rag.chunk_markdown("これは本文の続きである。\n" + body, volume="79", issue="06", page=13, source_file="x.pdf", file_hash="h")
    assert frag[0]["article_title"] == "p.13", frag[0]["article_title"]
    ttl = rag.chunk_markdown("日本の医療安全\n" + body, volume="79", issue="06", page=13, source_file="x.pdf", file_hash="h")
    assert ttl[0]["article_title"] == "日本の医療安全", ttl[0]["article_title"]


@check("s) the Settings switch turns OCR on and off; the environment flag forces it on")
def _s():
    os.environ.pop("JJDA_ALLOW_OCR", None)
    try:
        assert rag.ocr_enabled() is False and rag.ocr_forced() is False
        rag.set_ocr_setting(True)
        assert rag.ocr_enabled() is True and rag.ocr_forced() is False
        rag.set_ocr_setting(False)
        assert rag.ocr_enabled() is False
        os.environ["JJDA_ALLOW_OCR"] = "1"
        assert rag.ocr_enabled() is True and rag.ocr_forced() is True
        rag.set_ocr_setting(False)
        assert rag.ocr_enabled() is True, "the switch cannot turn off what the environment forces"
    finally:
        os.environ.pop("JJDA_ALLOW_OCR", None)
        rag.set_ocr_setting(False)


if __name__ == "__main__":
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    sys.exit(1 if failed else 0)
