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


@check("c1. Default is 8192 for every model; the choices are 4k, 8k, 16k and 16k is the cap")
def _():
    assert mdb.CTX_CHOICES == (4096, 8192, 16384)
    assert mdb.MAX_NUM_CTX == 16384 == max(mdb.CTX_CHOICES)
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
    for bad in (32768, 16385, 100, 0, -1, "16384", "x", None.__class__, 8192.5, True, [8192]):
        try:
            mdb.set_model_num_ctx(CODER, bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"accepted {bad!r}")
    assert mdb.model_num_ctx(CODER) == 16384, "a refused value must not touch the stored one"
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
    for junk in ("99999999", "abc", "", "5000", "-4096", "1e4", "16384.0", " 16384"):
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


def main():
    failed = [name for name, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    if failed:
        print("failed:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
