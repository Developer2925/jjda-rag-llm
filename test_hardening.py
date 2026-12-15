"""Hardening tests (no Ollama, no models, no network). Run: .venv/bin/python test_hardening.py
Covers: id fullmatch, file permissions, PDF validation, grounding check."""
import io, os, stat, sys, tempfile, traceback
from pathlib import Path

import pypdfium2 as pdfium

import memory_db as mdb
import rag_engine as rag
import studio_engine as studio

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


def make_pdf(pages: int) -> bytes:
    pdf = pdfium.PdfDocument.new()
    for _ in range(pages):
        pdf.new_page(200, 200)
    buf = io.BytesIO()
    pdf.save(buf)
    return buf.getvalue()


SKILL = {
    "skill_id": "x_test", "name": "t", "description": "d", "affected_party_filter": "all",
    "recency_boost": 0.1, "system_instructions": "s", "output_template": "o",
}


@check("1. ids with a trailing newline are rejected (fullmatch)")
def _():
    assert studio.is_valid_id("abc_1") is True
    assert studio.is_valid_id("abc_1\n") is False
    assert studio.is_valid_id("../x") is False
    cleaned = studio.validate_skill(dict(SKILL, skill_id="x_test\n"))  # input is stripped first
    assert cleaned["skill_id"] == "x_test", repr(cleaned["skill_id"])
    for bad in ("x\ny", "x_test\n\n.json", "X", ""):
        try:
            studio.validate_skill(dict(SKILL, skill_id=bad))
        except studio.StudioError:
            continue
        raise AssertionError(f"validate_skill accepted {bad!r}")
    assert studio.delete_skill("emergency_triage\n") is False


@check("2. harden_paths sets dirs 0700 and files 0600, skips symlinks")
def _():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "d"
        (root / "sub").mkdir(parents=True)
        f = root / "sub" / "a.txt"
        f.write_text("x")
        os.chmod(root, 0o755); os.chmod(root / "sub", 0o755); os.chmod(f, 0o644)
        outside = Path(tmp) / "outside.txt"
        outside.write_text("y"); os.chmod(outside, 0o644)
        os.symlink(outside, root / "link.txt")
        mdb.harden_paths([root, Path(tmp) / "does_not_exist"])
        assert stat.S_IMODE(root.stat().st_mode) == 0o700
        assert stat.S_IMODE((root / "sub").stat().st_mode) == 0o700
        assert stat.S_IMODE(f.stat().st_mode) == 0o600
        assert stat.S_IMODE(outside.stat().st_mode) == 0o644, "followed a symlink"


@check("3. PDF validation: garbage after %PDF- header is rejected")
def _():
    with tempfile.TemporaryDirectory() as tmp:
        old = rag.PDF_DIR
        rag.PDF_DIR = Path(tmp)
        try:
            try:
                rag.validate_and_store_pdf("a.pdf", b"%PDF-1.4\nthis is not a pdf")
            except ValueError:
                return
            raise AssertionError("accepted a fake PDF")
        finally:
            rag.PDF_DIR = old


@check("4. PDF validation: real PDF accepted, page cap enforced")
def _():
    data2 = make_pdf(2)
    with tempfile.TemporaryDirectory() as tmp:
        old, oldcap = rag.PDF_DIR, rag.MAX_PDF_PAGES
        rag.PDF_DIR = Path(tmp)
        try:
            path, digest, name = rag.validate_and_store_pdf("Vol79_No04.pdf", data2)
            assert path.exists() and path.name == f"{digest}.pdf"
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
            rag.MAX_PDF_PAGES = 1
            try:
                rag.validate_and_store_pdf("Vol79_No05.pdf", data2 + b"\n")
            except ValueError as exc:
                assert "ページ" in str(exc)
                return
            raise AssertionError("page cap not enforced")
        finally:
            rag.PDF_DIR, rag.MAX_PDF_PAGES = old, oldcap


P1 = {"payload": {"volume": 79, "issue": 4, "page": 12, "article_title": "アナフィラキシー対応",
                   "text": "アドレナリン0.3mgを大腿外側に筋注する。"},
      "text": "アドレナリン0.3mgを大腿外側に筋注する。"}


@check("5. grounding: grounded answer gives no notice")
def _():
    ans = "アドレナリン0.3mgを筋注します（Vol.79 No.4 p.12）。インシデントとして報告します。"
    assert mdb.grounding_notice(ans, [P1]) == "", mdb.grounding_notice(ans, [P1])


@check("6. grounding: drug and dose absent from sources are flagged")
def _():
    ans = "ジアゼパム5mgを投与します。"
    rep = mdb.grounding_report(ans, [P1])
    assert "ジアゼパム" in rep["ungrounded_terms"] and "5mg" in rep["ungrounded_terms"], rep
    note = mdb.grounding_notice(ans, [P1])
    assert "ジアゼパム" in note and "5mg" in note


@check("7. grounding: citation to a volume/issue/page not retrieved is flagged")
def _():
    for ans in ("（Vol.80 No.1 p.3）参照", "（第79巻 第4号 p.99）参照", "第80巻 第2号を参照"):
        rep = mdb.grounding_report(ans, [P1])
        assert rep["cited_missing"], (ans, rep)
    assert not mdb.grounding_report("（第79巻 第4号 12ページ）参照", [P1])["cited_missing"]


@check("8. grounding: full-width digits and units are normalised")
def _():
    assert mdb.grounding_report("アドレナリン０．３ｍｇを筋注", [P1])["ungrounded_terms"] == []


@check("9. grounding: no passages -> everything specific is flagged")
def _():
    rep = mdb.grounding_report("ジアゼパム5mgを投与します。", [])
    assert "ジアゼパム" in rep["ungrounded_terms"]


@check("10. disclaimer constant exists and is not a diagnosis claim")
def _():
    assert "意思決定支援" in mdb.DISCLAIMER_JA and "診断" in mdb.DISCLAIMER_JA

failed = [r for r in RESULTS if not r[1]]
print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
sys.exit(1 if failed else 0)
