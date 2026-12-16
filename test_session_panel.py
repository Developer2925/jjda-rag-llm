"""Session panel data tests: token usage, details, export. Run: .venv/bin/python test_session_panel.py

Real memory_db against a throw-away SQLite file. No Ollama, no network: urlopen is faked.
"""
import asyncio
import io
import json
import sqlite3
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


TMP = Path(tempfile.mkdtemp(prefix="jjda_panel_"))
mdb.DB_PATH = TMP / "chat.db"
mdb.init_db()


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_urlopen(prompt_tokens, completion_tokens, timings=None):
    def _open(request, timeout=0):
        body = {"message": {"content": "回答です。"}}
        if prompt_tokens is not None:
            body["prompt_eval_count"] = prompt_tokens
            body["eval_count"] = completion_tokens
        if timings:
            body.update(timings)
        return FakeResponse(json.dumps(body).encode("utf-8"))

    return _open


def seed():
    sid = mdb.create_session("待合室で転倒", "patient")
    mdb.append_message(sid, "user", "転倒しました")
    cite = lambda page, title, score: {  # noqa: E731
        "volume": "79", "issue": "06", "page": page, "article_title": title,
        "snippet": f"p{page} text", "score": score,
    }
    mdb.append_message(
        sid, "assistant", "1. 分類\n- 頭部外傷", mode_used="skill:emergency_triage",
        model_used="qwen3:8b", citations=[cite(14, "７．インシデントレポート", 0.6), cite(9, "ハインリッヒ", 0.9)],
        prompt_tokens=1000, completion_tokens=100,
    )
    mdb.append_message(sid, "user", "もう少し詳しく")
    mdb.append_message(
        sid, "assistant", "詳細です", mode_used="skill:emergency_triage", model_used="qwen3:8b",
        citations=[cite(14, "７．インシデントレポート", 0.83)], prompt_tokens=1500, completion_tokens=200,
    )
    return sid


@check("a. init_db adds the token columns to an old database without losing rows")
def _():
    old = TMP / "old.db"
    conn = sqlite3.connect(old)
    conn.executescript(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, affected_party TEXT NOT NULL DEFAULT 'patient',"
        " created_at TEXT NOT NULL, updated_at TEXT NOT NULL);"
        "CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL,"
        " content TEXT NOT NULL, mode_used TEXT, model_used TEXT, citations_json TEXT, trace_json TEXT, created_at TEXT NOT NULL);"
        "INSERT INTO sessions VALUES ('old1','t','patient','2026-12-15T00:00:00+00:00','2026-12-15T00:00:00+00:00');"
        "INSERT INTO messages (session_id, role, content, created_at) VALUES ('old1','user','hi','2026-12-15T00:00:00+00:00');"
    )
    conn.commit()
    conn.close()
    keep = mdb.DB_PATH
    mdb.DB_PATH = old
    try:
        mdb.init_db()
        mdb.init_db()  # idempotent
        rows = mdb.get_messages("old1")
        assert rows[0]["content"] == "hi" and rows[0]["prompt_tokens"] is None, rows
    finally:
        mdb.DB_PATH = keep


@check("b. call_ollama adds Ollama's token counts to the active usage scope; none outside a scope")
def _():
    real = mdb.urllib.request.urlopen
    try:
        mdb.urllib.request.urlopen = fake_urlopen(120, 30)
        assert mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}]) == "回答です。"  # no scope: no error
        usage = mdb.begin_usage()
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        assert (usage["prompt"], usage["completion"]) == (240, 60), usage
        usage = mdb.begin_usage()
        mdb.urllib.request.urlopen = fake_urlopen(None, None)  # Ollama sent no counts
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        assert (usage["prompt"], usage["completion"]) == (0, 0), usage
    finally:
        mdb.urllib.request.urlopen = real


@check("c. usage scope set in an async task is filled by calls made in the threadpool")
def _():
    from starlette.concurrency import run_in_threadpool

    real = mdb.urllib.request.urlopen
    mdb.urllib.request.urlopen = fake_urlopen(50, 5)

    async def go():
        usage = mdb.begin_usage()
        await run_in_threadpool(mdb.call_ollama, "qwen3:8b", [{"role": "user", "content": "x"}])
        return usage

    try:
        usage = asyncio.run(go())
    finally:
        mdb.urllib.request.urlopen = real
    assert (usage["prompt"], usage["completion"]) == (50, 5), usage


@check("d. session_details: counts, tokens, context use, model, skill, deduped sources")
def _():
    sid = seed()
    d = mdb.session_details(sid)
    assert d["session"]["id"] == sid and d["session"]["title"] == "待合室で転倒", d["session"]
    assert (d["messages_total"], d["user_messages"], d["assistant_messages"]) == (4, 2, 2), d
    assert d["tokens"] == {"input": 2500, "output": 300, "total": 2800}, d["tokens"]
    assert d["context_limit"] == mdb.clamp_num_ctx(mdb.NUM_CTX), d["context_limit"]
    assert d["context_used"] == 1700, d["context_used"]  # latest turn: 1500 + 200
    assert d["model"] == "qwen3:8b" and d["skill_id"] == "emergency_triage" and d["agent_id"] is None, d
    assert d["network"] == "local" and d["provider"] == "ollama", d
    src = d["sources"]
    assert [(s["page"], s["score"], s["count"]) for s in src] == [(9, 0.9, 1), (14, 0.83, 2)], src
    assert [m["role"] for m in d["messages"]] == ["user", "assistant", "user", "assistant"], d["messages"]
    assert "content" not in d["messages"][0], "the list view must not carry message text"
    assert mdb.session_details("00000000-0000-4000-8000-000000000000") is None


@check("e. session_details: sessions saved before token tracking report null, not zero")
def _():
    sid = mdb.create_session("old", "patient")
    mdb.append_message(sid, "user", "q")
    mdb.append_message(sid, "assistant", "a", mode_used="chat", model_used="qwen2.5:7b")
    d = mdb.session_details(sid)
    assert d["tokens"] == {"input": None, "output": None, "total": None}, d["tokens"]
    assert d["context_used"] is None and d["skill_id"] is None and d["model"] == "qwen2.5:7b", d


@check("f. Markdown export: header, roles, JST times, sources, privacy note, no raw ids leaking paths")
def _():
    sid = seed()
    md = mdb.session_export_markdown(sid)
    assert md.startswith("# 待合室で転倒\n"), md[:40]
    for needle in ("JJDA Assist", sid, "Network: local only", "## 1. User", "## 2. Assistant", "qwen3:8b",
                   "Vol.79 No.06 p.14", "７．インシデントレポート", "0.83", "JST", "personal information"):
        assert needle in md, needle
    import re
    assert "+09:00" not in md and not re.search(r"\dT\d", md), "times must read as plain JST, not ISO"
    assert mdb.session_export_markdown("00000000-0000-4000-8000-000000000000") is None


@check("g. JSON export: full text, citations, tokens, exported_at in JST")
def _():
    sid = seed()
    j = mdb.session_export_json(sid)
    assert j["app"] == "JJDA Assist" and j["exported_at"].endswith("+09:00"), j["exported_at"]
    assert j["session"]["id"] == sid and len(j["messages"]) == 4, j["session"]
    a = j["messages"][1]
    assert a["role"] == "assistant" and "頭部外傷" in a["content"], a
    assert a["prompt_tokens"] == 1000 and a["citations"][0]["page"] == 14, a
    json.dumps(j, ensure_ascii=False)  # serialisable
    assert mdb.session_export_json("00000000-0000-4000-8000-000000000000") is None


@check("h. Ollama timings (ns) are summed in the usage scope, bad values ignored")
def _():
    real = mdb.urllib.request.urlopen
    try:
        t = {"load_duration": 2_000_000_000, "prompt_eval_duration": 500_000_000,
             "eval_duration": 4_000_000_000, "total_duration": 7_000_000_000}
        mdb.urllib.request.urlopen = fake_urlopen(100, 40, t)
        usage = mdb.begin_usage()
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        assert usage["calls"] == 2 and usage["load_ns"] == 4_000_000_000, usage
        assert usage["prompt_ns"] == 1_000_000_000 and usage["eval_ns"] == 8_000_000_000, usage
        usage = mdb.begin_usage()
        mdb.urllib.request.urlopen = fake_urlopen(1, 1, {"eval_duration": "x", "load_duration": -5, "prompt_eval_duration": True})
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
        assert usage["eval_ns"] == 0 and usage["load_ns"] == 0 and usage["prompt_ns"] == 0, usage
    finally:
        mdb.urllib.request.urlopen = real


@check("i. build_turn_metrics: ms, tokens per second, nulls when unmeasurable")
def _():
    usage = {"prompt": 800, "completion": 200, "load_ns": 1_500_000_000,
             "prompt_ns": 400_000_000, "eval_ns": 5_000_000_000, "calls": 1}
    m = mdb.build_turn_metrics(usage, total_s=9.1234, outcome="ok", retrieval_s=0.25,
                               generation_s=8.5, hit_count=5, top_score=0.912, ungrounded=True)
    assert m["total_ms"] == 9123 and m["retrieval_ms"] == 250 and m["generation_ms"] == 8500, m
    assert m["load_ms"] == 1500 and m["gen_tps"] == 40.0 and m["prompt_tps"] == 2000.0, m
    assert m["hits"] == 5 and m["top_score"] == 0.912 and m["ungrounded"] is True, m
    assert m["outcome"] == "ok" and m["calls"] == 1, m
    empty = mdb.build_turn_metrics(mdb.begin_usage(), total_s=0.02, outcome="no_sources", retrieval_s=0.01)
    assert empty["gen_tps"] is None and empty["prompt_tps"] is None and empty["generation_ms"] is None, empty
    assert empty["hits"] == 0 and empty["top_score"] is None and empty["ungrounded"] is False, empty
    json.dumps(m)


@check("j. metrics_json column is migrated in and round-trips through append/get_messages")
def _():
    sid = mdb.create_session("m", "patient")
    mdb.append_message(sid, "user", "q")
    metrics = {"total_ms": 1234, "outcome": "ok"}
    mdb.append_message(sid, "assistant", "a", metrics=metrics)
    mdb.append_message(sid, "assistant", "old")  # saved without metrics
    rows = mdb.get_messages(sid)
    assert rows[1]["metrics"] == metrics and rows[2]["metrics"] is None and rows[0]["metrics"] is None, rows
    keep = mdb.DB_PATH
    old = TMP / "old2.db"
    conn = sqlite3.connect(old)
    conn.executescript("""CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, affected_party TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
      mode_used TEXT, model_used TEXT, citations_json TEXT, trace_json TEXT, created_at TEXT NOT NULL);""")
    conn.commit(); conn.close()
    try:
        mdb.DB_PATH = old
        mdb.init_db(); mdb.init_db()  # idempotent
        cols = {r[1] for r in sqlite3.connect(old).execute("PRAGMA table_info(messages)")}
        assert {"prompt_tokens", "completion_tokens", "metrics_json"} <= cols, cols
    finally:
        mdb.DB_PATH = keep


@check("k. session_details: per-turn series and summary (averages, peaks, grounded rate, by model)")
def _():
    sid = mdb.create_session("perf", "patient")
    def turn(model, total, gen_tps, outcome, ungrounded, pt, ct, top=0.9, hits=3):
        mdb.append_message(sid, "user", "q")
        mdb.append_message(sid, "assistant", "a", model_used=model, mode_used="chat", prompt_tokens=pt, completion_tokens=ct,
                           metrics={"total_ms": total, "retrieval_ms": 100, "generation_ms": total - 100, "load_ms": 0,
                                    "gen_tps": gen_tps, "prompt_tps": 500.0, "hits": hits, "top_score": top,
                                    "ungrounded": ungrounded, "outcome": outcome, "steps": None, "calls": 1})
    turn("qwen3:8b", 8000, 30.0, "ok", False, 1000, 200)
    turn("qwen3:8b", 12000, 20.0, "ok", True, 3000, 300)
    turn("qwen2.5:7b", 4000, 50.0, "ok", False, 900, 100)
    turn("qwen3:8b", 50, None, "no_sources", False, 0, 0, top=None, hits=0)
    mdb.append_message(sid, "user", "q")
    mdb.append_message(sid, "assistant", "legacy", model_used="qwen3:8b")  # no metrics
    d = mdb.session_details(sid)
    assert len(d["turns"]) == 5, d["turns"]
    assert d["turns"][0]["index"] == 1 and d["turns"][0]["metrics"]["total_ms"] == 8000
    assert d["turns"][4]["metrics"] is None
    s = d["summary"]
    assert s["turns_measured"] == 4, s
    assert s["avg_total_ms"] == round((8000 + 12000 + 4000) / 3), s            # only turns that called the model
    assert s["max_total_ms"] == 12000, s
    assert s["avg_gen_tps"] == round((30 + 20 + 50) / 3, 1), s
    assert s["peak_context"] == 3300, s
    assert s["ungrounded_turns"] == 1 and s["no_source_turns"] == 1 and s["fallback_turns"] == 0, s
    assert s["grounded_rate"] == round(2 / 3, 2), s                            # ok and not flagged, of answered turns
    models = {m["model"]: m for m in s["by_model"]}
    assert models["qwen3:8b"]["turns"] == 2 and models["qwen2.5:7b"]["turns"] == 1, models
    assert models["qwen2.5:7b"]["avg_gen_tps"] == 50.0 and models["qwen3:8b"]["ungrounded_turns"] == 1, models
    empty = mdb.session_details(mdb.create_session("none", "patient"))
    assert empty["summary"]["turns_measured"] == 0 and empty["summary"]["avg_total_ms"] is None, empty["summary"]


@check("l. a corrupt metrics_json reads as no metrics, never breaks the session")
def _():
    sid = mdb.create_session("bad", "patient")
    mdb.append_message(sid, "user", "q")
    mid = mdb.append_message(sid, "assistant", "a", metrics={"total_ms": 1})
    with mdb.get_conn() as conn:
        conn.execute("UPDATE messages SET metrics_json = ? WHERE id = ?", ("{not json", mid))
        conn.execute("UPDATE messages SET metrics_json = ? WHERE id = ?", ("[1,2]", mid + 0))
    rows = mdb.get_messages(sid)
    assert rows[1]["metrics"] is None, rows[1]
    assert mdb.session_details(sid)["summary"]["turns_measured"] == 0


@check("m. drop_last_turn removes the last user message and everything after it, nothing else")
def _():
    sid = seed()  # user, assistant, user, assistant
    assert mdb.drop_last_turn(sid) == 2
    rows = mdb.get_messages(sid)
    assert [r["role"] for r in rows] == ["user", "assistant"], rows
    assert rows[1]["content"].startswith("1. 分類"), rows[1]
    assert mdb.drop_last_turn(sid) == 2 and mdb.get_messages(sid) == []
    assert mdb.drop_last_turn(sid) == 0                                   # nothing left
    assert mdb.drop_last_turn("00000000-0000-4000-8000-000000000000") == 0  # unknown session
    other = seed()
    mdb.drop_last_turn(sid)
    assert len(mdb.get_messages(other)) == 4                               # other sessions untouched
    lone = mdb.create_session("lone", "patient")
    mdb.append_message(lone, "user", "q")                                  # user message with no answer yet
    assert mdb.drop_last_turn(lone) == 1


def _loopback_ollama(delay_s):
    """A real HTTP server on 127.0.0.1 that answers after delay_s. Returns (url, state, stop)."""
    import http.server
    import threading

    state = {"requests": 0, "disconnected": False}

    class H(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            state["requests"] += 1
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            import time
            end = time.time() + delay_s
            while time.time() < end:
                time.sleep(0.02)
            body = json.dumps({"message": {"content": "回答です。"}, "prompt_eval_count": 7, "eval_count": 3}).encode()
            try:
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                state["disconnected"] = True

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_port}/api/chat", state, srv.shutdown


@check("n. CancelToken.cancel() ends a blocked Ollama call at once with RunCancelled (real socket)")
def _():
    import threading
    import time

    url, state, stop = _loopback_ollama(5.0)
    real = mdb.OLLAMA_URL
    mdb.OLLAMA_URL = url
    try:
        token = mdb.begin_cancel()
        box = {}

        def work():
            try:
                mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}], timeout=30)
                box["r"] = "returned"
            except mdb.RunCancelled:
                box["r"] = "cancelled"
            except Exception as exc:  # noqa: BLE001
                box["r"] = repr(exc)

        import contextvars
        t = threading.Thread(target=contextvars.copy_context().run, args=(work,))  # like run_in_threadpool
        started = time.time()
        t.start()
        while state["requests"] == 0 and time.time() - started < 3:
            time.sleep(0.02)
        assert state["requests"] == 1, "request never reached the server"
        token.cancel()
        t.join(3)
        assert not t.is_alive(), "worker still blocked after cancel"
        assert box["r"] == "cancelled", box
        assert time.time() - started < 3, "cancel was not immediate"
    finally:
        mdb.OLLAMA_URL = real
        stop()


@check("o. cancel scope: pre-cancelled call never touches the network; a live scope still returns text and usage")
def _():
    url, state, stop = _loopback_ollama(0.0)
    real = mdb.OLLAMA_URL
    mdb.OLLAMA_URL = url
    try:
        usage = mdb.begin_usage()
        token = mdb.begin_cancel()
        assert mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}]) == "回答です。"
        assert usage["prompt"] == 7 and usage["completion"] == 3 and state["requests"] == 1
        token.cancel()
        try:
            mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}])
            raise AssertionError("expected RunCancelled")
        except mdb.RunCancelled:
            pass
        assert state["requests"] == 1, "cancelled call hit the network"
        mdb.begin_cancel()  # a new scope is not cancelled
        assert mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}]) == "回答です。"
        mdb._CANCEL.set(None)  # no scope: plain urlopen path
        assert mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}]) == "回答です。"
    finally:
        mdb.OLLAMA_URL = real
        stop()


@check("p. a closed port inside a cancel scope is OllamaError, not RunCancelled")
def _():
    real = mdb.OLLAMA_URL
    mdb.OLLAMA_URL = "http://127.0.0.1:9/api/chat"
    try:
        mdb.begin_cancel()
        mdb.call_ollama("qwen3:8b", [{"role": "user", "content": "x"}], timeout=3)
        raise AssertionError("expected OllamaError")
    except mdb.OllamaError:
        pass
    finally:
        mdb.OLLAMA_URL = real
        mdb._CANCEL.set(None)


@check("q. compact_session summarizes all but the newest request, keeps every message, and the prompt uses the summary")
def _():
    sid = seed()  # user, assistant, user, assistant
    real = mdb.call_ollama
    seen = {}
    mdb.call_ollama = lambda model, messages, **kw: (seen.update(messages=messages, kw=kw), "・転倒。頭部打撲の疑い。")[1]
    try:
        out = mdb.compact_session(sid, "qwen3:8b")
    finally:
        mdb.call_ollama = real
    assert out == {"compacted": True, "covered": 2, "summary_chars": len("・転倒。頭部打撲の疑い。")}, out
    rows = mdb.get_messages(sid)
    assert len(rows) == 4, "messages must not be deleted"
    info = mdb.get_summary(sid)
    assert info["upto_id"] == rows[1]["id"] and info["text"].startswith("・転倒"), info
    sent = "\n".join(m["content"] for m in seen["messages"])
    assert "転倒しました" in sent and "1. 分類" in sent and "もう少し詳しく" not in sent, "newest request must stay out of the summary"
    prompt = mdb.build_prompt_messages(rows, [], follow_up=True, summary=info)
    system = prompt[0]["content"]
    assert "【これまでの経過（要約）】\n・転倒。頭部打撲の疑い。" in system
    flat = [m["content"] for m in prompt[1:]]
    assert any("転倒しました" in c and c.startswith("【初回") for c in flat), "first case stays as anchor"
    assert not any(c.startswith("1. 分類") for c in flat), "summarized messages leave the window"
    assert flat[-2:] == ["もう少し詳しく", "詳細です"], flat
    # without a summary the prompt is unchanged
    plain = mdb.build_prompt_messages(rows, [], follow_up=True)
    assert "これまでの経過" not in plain[0]["content"]
    before = mdb.session_details(seed())  # same shape of chat, not compacted: measured from the last answer
    assert before["context_used"] == 1700 and before["context_estimated"] is False, before
    det = mdb.session_details(sid)
    assert det["context_estimated"] is True and 0 < det["context_used"] < 1700, det["context_used"]
    assert det["compaction"]["covered"] == 2 and det["compaction"]["text"].startswith("・転倒"), det["compaction"]
    assert mdb.session_details(seed())["compaction"] is None


@check("r. compaction is rolling, refuses when there is nothing new, survives edit/resend, and a stop stores nothing")
def _():
    sid = seed()
    real = mdb.call_ollama
    mdb.call_ollama = lambda model, messages, **kw: "要約1"
    try:
        assert mdb.compact_session(sid, "m")["compacted"] is True
        assert mdb.compact_session(sid, "m") == {"compacted": False, "reason": "too_short"}  # nothing new
        mdb.append_message(sid, "user", "三つ目の依頼")
        mdb.append_message(sid, "assistant", "三つ目の回答")
        mdb.append_message(sid, "user", "四つ目の依頼")  # newest stays verbatim; 3rd pair is new
        seen = {}
        mdb.call_ollama = lambda model, messages, **kw: (seen.update(u=messages[-1]["content"]), "要約2")[1]
        out = mdb.compact_session(sid, "m")
        assert out["compacted"] is True and out["covered"] == 6, out
        assert "【これまでの要約】\n要約1" in seen["u"] and "三つ目の依頼" in seen["u"] and "四つ目の依頼" not in seen["u"], seen
        assert mdb.get_summary(sid)["text"] == "要約2"
        # edit or resend of the newest request keeps the summary valid
        assert mdb.drop_last_turn(sid) == 1
        assert mdb.get_summary(sid)["text"] == "要約2"

        before = mdb.get_summary(sid)
        mdb.append_message(sid, "assistant", "五つ目")
        mdb.append_message(sid, "user", "六つ目")
        mdb.append_message(sid, "assistant", "六つ目の回答")
        mdb.append_message(sid, "user", "七つ目")

        def stopped(*a, **k):
            raise mdb.RunCancelled()

        mdb.call_ollama = stopped
        try:
            mdb.compact_session(sid, "m")
            raise AssertionError("expected RunCancelled")
        except mdb.RunCancelled:
            pass
        assert mdb.get_summary(sid) == before, "a stopped compaction must store nothing"

        def down(*a, **k):
            raise mdb.OllamaError("down")

        mdb.call_ollama = down
        try:
            mdb.compact_session(sid, "m")
            raise AssertionError("expected OllamaError")
        except mdb.OllamaError:
            pass
        assert mdb.get_summary(sid) == before
    finally:
        mdb.call_ollama = real
    assert mdb.compact_session("00000000-0000-4000-8000-000000000000", "m") == {"compacted": False, "reason": "too_short"}


@check("s. language hint for an English request, instructions last in the system text, guard line, control characters stripped")
def _():
    sid = seed()
    rows = mdb.get_messages(sid)
    en = rows + [{"role": "user", "content": "Please explain the reporting steps in English."}]
    ja = mdb.build_prompt_messages(rows, [], follow_up=True)[0]["content"]
    assert "【回答言語】" not in ja and "全体の指示:" not in ja and "このチャットの指示:" not in ja, "Japanese request, no rules: nothing added"
    sys_en = mdb.build_prompt_messages(en, [], follow_up=True)[0]["content"]
    assert "【回答言語】最新のメッセージは英語です" in sys_en
    rules = {"global": "Always answer in English.\x00\x07", "chat": "  Use at most three bullets.  "}
    sys_r = mdb.build_prompt_messages(en, [], follow_up=True, instructions=rules)[0]["content"]
    assert "\x00" not in sys_r and "\x07" not in sys_r
    assert "全体の指示:\nAlways answer in English." in sys_r and "このチャットの指示:\nUse at most three bullets." in sys_r
    assert mdb.INSTRUCTIONS_GUARD in sys_r
    assert sys_r.index("【出力形式") < sys_r.rindex("【ユーザー指示】"), "rules come after the built-in output rules"
    assert sys_r.rstrip().endswith("Use at most three bullets."), "the user's rules are the last thing the model reads"
    # a fixed language: strong rule in the tail, after the passages, plus a suffix on the last user message
    hit = {"text": "転倒時は院長へ報告する。", "title": "手順書", "page": 3, "score": 0.9, "source": "x.pdf"}
    fixed = {"global": "", "chat": "", "language_global": "auto", "language_chat": "en"}
    msgs = mdb.build_prompt_messages(en, [hit], follow_up=True, instructions=fixed)
    assert msgs[0]["content"].rstrip().endswith(mdb.LANGUAGE_RULES["en"]), "language rule is the last thing in the system text"
    assert msgs[0]["content"].index("【JJDA資料】") < msgs[0]["content"].index(mdb.LANGUAGE_RULES["en"]), "rule comes after the passages"
    assert msgs[-1]["role"] == "user" and msgs[-1]["content"].endswith(mdb.LANGUAGE_SUFFIX["en"]), "suffix on the last user message"
    assert mdb.LANGUAGE_SUFFIX["en"] not in "".join(m["content"] for m in msgs[:-1] if m["role"] == "user")
    ja_fixed = dict(fixed, language_chat="ja")
    assert mdb.build_prompt_messages(en, [], follow_up=True, instructions=ja_fixed)[-1]["content"].endswith(mdb.LANGUAGE_SUFFIX["ja"])
    # chat choice beats the global one; "auto" in the chat falls back to the global choice
    both = {"global": "", "chat": "", "language_global": "ja", "language_chat": "en"}
    assert mdb.explicit_language(both) == "en"
    assert mdb.explicit_language(dict(both, language_chat="auto")) == "ja"
    assert mdb.explicit_language({"language_global": "auto", "language_chat": "auto"}) is None
    assert mdb.explicit_language(None) is None
    auto = mdb.build_prompt_messages(en, [], follow_up=True, instructions={"language_global": "auto", "language_chat": "auto"})
    assert not auto[-1]["content"].endswith(mdb.LANGUAGE_SUFFIX["ja"]) and not auto[-1]["content"].endswith(mdb.LANGUAGE_SUFFIX["en"])
    # they survive a compaction (they are not part of the summarized messages)
    info = {"text": "要約", "upto_id": rows[1]["id"]}
    assert "全体の指示:" in mdb.build_prompt_messages(en, [], follow_up=True, summary=info, instructions=rules)[0]["content"]
    assert mdb.clean_instructions("x" * 5000) == "x" * mdb.INSTRUCTIONS_MAX and mdb.clean_instructions(None) == ""
    for text, want in (("Hello there", "en"), ("転倒しました", "ja"), ("12345", None), ("OK 資料", "ja"), ("Check the 資料 page please", "en")):
        assert mdb.detect_language(text) == want, (text, mdb.detect_language(text))


@check("s2. a selected skill does not swallow the user's rules or the language setting")
def _():
    sid = seed()
    en = mdb.get_messages(sid) + [{"role": "user", "content": "Please explain the steps."}]
    skill = {"skill_id": "x", "system_instructions": "Skill rule.", "output_template": "T"}
    rules = {"global": "", "chat": "Use at most three bullets.", "language_global": "auto", "language_chat": "en"}
    msgs = mdb.build_prompt_messages(en, [], skill=skill, follow_up=True, instructions=rules)
    assert "Skill rule." in msgs[0]["content"] and "Use at most three bullets." in msgs[0]["content"]
    assert msgs[-1]["content"].endswith(mdb.LANGUAGE_SUFFIX["en"])


@check("t. global and chat instructions are stored, replaced, cleared; a missing chat is None; details carries the chat's")
def _():
    assert mdb.get_global_instructions() == ""
    assert mdb.set_global_instructions("  Answer in English.  ") == "Answer in English."
    assert mdb.get_global_instructions() == "Answer in English."
    assert mdb.set_global_instructions("Be brief.") == "Be brief.", "replace, not append"
    sid = seed()
    assert mdb.get_session_instructions(sid) == ""
    assert mdb.set_session_instructions(sid, "Cite pages.") == "Cite pages."
    assert mdb.get_instructions(sid) == {
        "global": "Be brief.", "chat": "Cite pages.", "language_global": "auto", "language_chat": "auto",
    }
    assert mdb.session_details(sid)["instructions"] == {"text": "Cite pages.", "language": "auto"}
    assert mdb.set_session_language(sid, "en") == "en" and mdb.get_session_language(sid) == "en"
    assert mdb.set_global_language("ja") == "ja" and mdb.get_global_language() == "ja"
    assert mdb.session_details(sid)["instructions"]["language"] == "en"
    assert mdb.clean_language("fr") == "auto" and mdb.clean_language("EN") == "auto" and mdb.clean_language("en") == "en"
    assert mdb.set_session_language("00000000-0000-4000-8000-000000000000", "en") is None
    mdb.set_global_language("auto")
    other = seed()
    assert mdb.get_session_instructions(other) == "", "rules belong to one chat"
    assert mdb.set_session_instructions(sid, "  ") == "" and mdb.get_session_instructions(sid) == ""
    assert mdb.set_session_instructions("00000000-0000-4000-8000-000000000000", "x") is None
    assert mdb.set_global_instructions("") == "" and mdb.get_global_instructions() == ""
    assert mdb.get_setting("ocr") is None
    mdb.set_setting("ocr", "1")
    mdb.set_setting("ocr", "0")
    assert mdb.get_setting("ocr") == "0"


@check("pin  pinned sessions list first, keep their own order, and pinning does not touch updated_at")
def _():
    a = mdb.create_session("old", kind="chat")
    b = mdb.create_session("middle", kind="chat")
    c = mdb.create_session("new", kind="chat")
    other = mdb.create_session("rag one", kind="rag")
    with mdb.get_conn() as conn:  # a fixed order: a oldest, c newest
        for i, sid in enumerate((a, b, c)):
            conn.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (f"2026-01-0{i + 1}T00:00:00", sid))
    ids = lambda kind: [x["id"] for x in mdb.list_sessions(kind) if x["id"] in (a, b, c, other)]
    assert ids("chat") == [c, b, a] and all(x["pinned"] == 0 for x in mdb.list_sessions("chat"))
    before = mdb.get_session(a)["updated_at"]
    mdb.set_session_pinned(a, True)
    assert ids("chat") == [a, c, b]  # pinned first, then by recency
    assert mdb.get_session(a)["updated_at"] == before and mdb.get_session(a)["pinned"] == 1
    mdb.set_session_pinned(b, True)
    assert ids("chat") == [b, a, c]  # pinned ones are ordered by recency too
    assert ids("rag") == [other]  # another list is untouched
    mdb.set_session_pinned(a, False)
    mdb.set_session_pinned(b, False)
    assert ids("chat") == [c, b, a]
    mdb.set_session_pinned("00000000-0000-4000-8000-000000000000", True)  # unknown id: nothing happens
    for sid in (a, b, c, other):
        mdb.delete_session(sid)


@check("pin2 a database made before pinning gets the column and every session starts unpinned")
def _():
    old = TMP / "before_pin.db"
    con = sqlite3.connect(old)
    con.executescript(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, affected_party TEXT NOT NULL DEFAULT 'patient',"
        " created_at TEXT NOT NULL, updated_at TEXT NOT NULL);"
        "INSERT INTO sessions VALUES ('x', 'legacy', 'patient', '2025-01-01', '2025-01-01');"
    )
    con.commit()
    con.close()
    keep = mdb.DB_PATH
    mdb.DB_PATH = old
    try:
        mdb.init_db()
        rows = mdb.list_sessions()
        assert [(r["title"], r["pinned"]) for r in rows] == [("legacy", 0)], rows
    finally:
        mdb.DB_PATH = keep


def main():
    failed = [n for n, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
