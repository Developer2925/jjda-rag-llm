"""Per-model context window. Run: .venv/bin/python test_context.py

Real memory_db against a throw-away SQLite file. No Ollama, no network.
"""
import sys
import tempfile
import traceback
from pathlib import Path

import memory_db as mdb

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
            traceback.print_exc(limit=3)
        return fn

    return deco


TMP = Path(tempfile.mkdtemp(prefix="jjda_ctx_"))
mdb.DB_PATH = TMP / "chat.db"
mdb.init_db()

QWEN3, QWEN25, CODER = "qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"


@check("c1. Default is 8192 for every model; choices go up to 32k, but qwen3:8b stops at 16k")
def _():
    assert mdb.CTX_CHOICES == (4096, 8192, 16384, 32768)
    assert mdb.MAX_NUM_CTX == 32768 == max(mdb.CTX_CHOICES)
    assert mdb.ctx_choices_for(QWEN3) == [4096, 8192, 16384]
    assert mdb.ctx_choices_for(QWEN25) == mdb.ctx_choices_for(CODER) == [4096, 8192, 16384, 32768]
    assert mdb.ctx_choices_for("llama3:8b") == [] and mdb.ctx_choices_for(None) == []
    for m in (QWEN3, QWEN25, CODER):
        assert mdb.model_num_ctx(m) == 8192, m
    assert mdb.model_num_ctx("not-a-model") == 8192


@check("c2. Setting one model changes only that model; it reaches the Ollama payload as num_ctx")
def _():
    mdb.set_model_num_ctx(CODER, 16384)
    assert mdb.model_num_ctx(CODER) == 16384
    assert mdb.model_num_ctx(QWEN3) == 8192 and mdb.model_num_ctx(QWEN25) == 8192
    assert mdb.build_chat_payload(CODER, [{"role": "user", "content": "x"}])["options"]["num_ctx"] == 16384
    assert mdb.build_chat_payload(QWEN3, [{"role": "user", "content": "x"}])["options"]["num_ctx"] == 8192
    mdb.set_model_num_ctx(QWEN25, 4096)
    assert mdb.build_chat_payload(QWEN25, [{"role": "user", "content": "x"}])["options"]["num_ctx"] == 4096


@check("c3. Anything outside the choices is refused and changes nothing; None resets to the default")
def _():
    for bad in (65536, 16385, 100, 0, -1, "16384", "x", None.__class__, 8192.5, True, [8192]):
        try:
            mdb.set_model_num_ctx(CODER, bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted {bad!r}")
    assert mdb.model_num_ctx(CODER) == 16384, "a refused value must not touch the stored one"
    try:
        mdb.set_model_num_ctx(QWEN3, 32768)  # a valid size, but beyond what qwen3:8b is offered
    except ValueError:
        pass
    else:
        raise AssertionError("qwen3:8b accepted 32768")
    assert mdb.model_num_ctx(QWEN3) == 8192
    mdb.set_model_num_ctx(CODER, 32768)
    assert mdb.model_num_ctx(CODER) == 32768
    assert mdb.build_chat_payload(CODER, [{"role": "user", "content": "x"}])["options"]["num_ctx"] == 32768
    mdb.set_model_num_ctx(QWEN25, 32768)
    assert mdb.model_num_ctx(QWEN25) == 32768
    mdb.set_model_num_ctx(QWEN25, None)
    mdb.set_model_num_ctx(CODER, None)
    assert mdb.model_num_ctx(CODER) == 8192
    assert mdb.get_setting(f"num_ctx:{CODER}") is None


@check("c4. Only known models can be set: no free-form keys reach the settings table")
def _():
    for bad in ("llama3:8b", "", "x" * 300, "../etc", "qwen3:8b\n", "ocr", "instructions", None, 5):
        try:
            mdb.set_model_num_ctx(bad, 4096)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted model {bad!r}")
    assert mdb.get_setting("num_ctx:ocr") is None and mdb.get_setting("num_ctx:llama3:8b") is None


@check("c5. A damaged stored value never widens the window: it falls back to the default")
def _():
    for junk in ("99999999", "abc", "", "5000", "-4096", "1e4", "16384.0", " 16384", "32768", "65536"):
        mdb.set_setting(f"num_ctx:{QWEN3}", junk)
        assert mdb.model_num_ctx(QWEN3) == 8192, junk
    mdb.set_setting(f"num_ctx:{QWEN3}", "16384")
    assert mdb.model_num_ctx(QWEN3) == 16384
    mdb.set_model_num_ctx(QWEN3, None)


def _passages(n, chars):
    return [{"payload": {"volume": 1, "issue": i, "page": i, "article_title": f"t{i}"}, "text": "転倒" * (chars // 2)} for i in range(n)]


def _prompt_tokens(msgs):
    return sum(mdb.estimate_tokens(m["content"]) for m in msgs)


@check("c6. The prompt is fitted to the chosen model's window: 4k shrinks it, 16k keeps more sources")
def _():
    history = [{"role": "user", "content": "患者が待合室で転倒しました。"}]
    big = _passages(8, 4000)
    mdb.set_model_num_ctx(QWEN25, 4096)
    mdb.set_model_num_ctx(QWEN3, 16384)
    small = mdb.build_prompt_messages(history, big, model=QWEN25)
    large = mdb.build_prompt_messages(history, big, model=QWEN3)
    assert _prompt_tokens(small) <= 4096 - mdb.ANSWER_RESERVE + 600, _prompt_tokens(small)
    assert _prompt_tokens(large) > _prompt_tokens(small) + 2000, (_prompt_tokens(large), _prompt_tokens(small))
    assert _prompt_tokens(large) <= 16384 - mdb.ANSWER_RESERVE + 600
    default = mdb.build_prompt_messages(history, big)  # no model: the old behaviour, 8192
    assert _prompt_tokens(small) < _prompt_tokens(default) < _prompt_tokens(large)
    mdb.set_model_num_ctx(QWEN25, None)
    mdb.set_model_num_ctx(QWEN3, None)


@check("c7. Compaction budget follows the model: a 4k model gets less history than a 16k one")
def _():
    def long_chat():
        sid = mdb.create_session("long chat", kind="chat")
        for i in range(10):
            mdb.append_message(sid, "user", f"質問{i} " + "あ" * 1400)
            mdb.append_message(sid, "assistant", f"回答{i} " + "い" * 1400, model_used=CODER)
        mdb.append_message(sid, "user", "最新の質問")
        return sid

    seen = []
    real = mdb.call_ollama

    def fake(model, messages, **kw):
        seen.append(len(list(messages)[1]["content"]))
        return "要約"

    mdb.call_ollama = fake
    try:
        mdb.set_model_num_ctx(CODER, 4096)
        mdb.compact_session(long_chat(), CODER)
        mdb.set_model_num_ctx(CODER, 16384)
        mdb.compact_session(long_chat(), CODER)
    finally:
        mdb.call_ollama = real
        mdb.set_model_num_ctx(CODER, None)
    small, large = seen
    assert large > small * 1.5, (small, large)


@check("c8. Session details report the limit of the model that answered last, else the default")
def _():
    sid = mdb.create_session("details", kind="chat")
    assert mdb.session_details(sid)["context_limit"] == 8192
    mdb.append_message(sid, "user", "hi")
    mdb.append_message(sid, "assistant", "hello", model_used=CODER, prompt_tokens=10, completion_tokens=5)
    mdb.set_model_num_ctx(CODER, 16384)
    assert mdb.session_details(sid)["context_limit"] == 16384
    mdb.set_model_num_ctx(CODER, 4096)
    assert mdb.session_details(sid)["context_limit"] == 4096
    mdb.set_model_num_ctx(CODER, None)
    assert mdb.session_details(sid)["context_limit"] == 8192


@check("c9. all_model_ctx lists every known model with its current window")
def _():
    mdb.set_model_num_ctx(CODER, 16384)
    table = mdb.all_model_ctx()
    assert table == {QWEN3: 8192, QWEN25: 8192, CODER: 16384}, table
    mdb.set_model_num_ctx(CODER, None)


@check("c10. Auto-compact is off (0) for every model; set per model as a percentage of its window; 0 turns it off again")
def _():
    assert mdb.AUTO_PCT_MIN == 20 and mdb.AUTO_PCT_MAX == 95 and mdb.AUTO_PCT_STEP == 5
    assert mdb.all_auto_compact() == {QWEN3: 0, QWEN25: 0, CODER: 0}
    mdb.set_auto_compact(CODER, 60)
    assert mdb.auto_compact_pct(CODER) == 60
    assert mdb.auto_compact_pct(QWEN3) == 0 and mdb.auto_compact_pct(QWEN25) == 0
    mdb.set_auto_compact(CODER, 80)
    assert mdb.all_auto_compact()[CODER] == 80
    mdb.set_auto_compact(CODER, 0)
    assert mdb.auto_compact_pct(CODER) == 0 and mdb.get_setting(f"autocompact:{CODER}") is None
    assert mdb.auto_compact_pct("not-a-model") == 0


@check("c11. Only 0 or 20..95 in steps of 5 are accepted, as a real int, for a known model; nothing else is stored")
def _():
    for bad in (1, 5, 15, 19, 21, 96, 100, 101, -5, 50.5, "50", True, None, [50], 1e2):
        try:
            mdb.set_auto_compact(CODER, bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted {bad!r}")
    for bad_model in ("llama3:8b", "", None, 5, "qwen3:8b\n", "ocr"):
        try:
            mdb.set_auto_compact(bad_model, 50)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted model {bad_model!r}")
    assert mdb.all_auto_compact() == {QWEN3: 0, QWEN25: 0, CODER: 0}
    for good in (20, 25, 50, 55, 95, 0):
        mdb.set_auto_compact(QWEN3, good)
        assert mdb.auto_compact_pct(QWEN3) == good, good
    assert mdb.get_setting("autocompact:ocr") is None


@check("c12. A damaged stored percentage means off, never an early or endless compaction")
def _():
    for junk in ("150", "abc", "", "19", "49", "0.5", "-50", "50.0", " 50", "96", "100"):
        mdb.set_setting(f"autocompact:{QWEN25}", junk)
        assert mdb.auto_compact_pct(QWEN25) == 0, junk
    mdb.set_setting(f"autocompact:{QWEN25}", "70")
    assert mdb.auto_compact_pct(QWEN25) == 70
    mdb.set_auto_compact(QWEN25, 0)


def main():
    failed = [name for name, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    if failed:
        print("failed:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
