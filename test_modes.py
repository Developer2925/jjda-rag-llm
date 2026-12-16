"""RAG / Chat session kinds and session search. Run: .venv/bin/python test_modes.py

Real memory_db against a throw-away SQLite file. No Ollama, no network.
"""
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


TMP = Path(tempfile.mkdtemp(prefix="jjda_modes_"))
mdb.DB_PATH = TMP / "chat.db"
mdb.init_db()


@check("a. A new session is RAG by default; kind=chat is stored; an unknown kind falls back to RAG")
def _():
    a = mdb.create_session("RAG one")
    b = mdb.create_session("Chat one", kind="chat")
    c = mdb.create_session("Odd", kind="admin")
    assert mdb.get_session(a)["kind"] == "rag"
    assert mdb.get_session(b)["kind"] == "chat"
    assert mdb.get_session(c)["kind"] == "rag"


@check("b. list_sessions(kind) returns only that kind; no argument returns both")
def _():
    rag_ids = {s["id"] for s in mdb.list_sessions(kind="rag")}
    chat_ids = {s["id"] for s in mdb.list_sessions(kind="chat")}
    assert rag_ids and chat_ids and not (rag_ids & chat_ids)
    assert {s["id"] for s in mdb.list_sessions()} == rag_ids | chat_ids
    assert all(s["kind"] in ("rag", "chat") for s in mdb.list_sessions())


@check("c. init_db adds kind to an old database; old rows become RAG; running twice is safe")
def _():
    old = TMP / "old.db"
    conn = sqlite3.connect(str(old))
    conn.executescript(
        "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, affected_party TEXT NOT NULL DEFAULT 'patient',"
        " created_at TEXT NOT NULL, updated_at TEXT NOT NULL);"
        "INSERT INTO sessions VALUES ('old1','t','patient','2026-12-15T00:00:00+00:00','2026-12-15T00:00:00+00:00');"
    )
    conn.commit()
    conn.close()
    keep = mdb.DB_PATH
    mdb.DB_PATH = old
    try:
        mdb.init_db()
        mdb.init_db()
        assert mdb.get_session("old1")["kind"] == "rag"
        assert [s["id"] for s in mdb.list_sessions(kind="chat")] == []
    finally:
        mdb.DB_PATH = keep


def _seed_search():
    r1 = mdb.create_session("待合室で転倒", "patient")
    mdb.append_message(r1, "user", "患者が待合室で転倒しました。頭を打っています。")
    mdb.append_message(r1, "assistant", "頭部打撲の確認を行ってください。", mode_used="chat")
    r2 = mdb.create_session("針刺し事故", "staff")
    mdb.append_message(r2, "user", "スタッフが針刺し。転倒はなし。")
    c1 = mdb.create_session("Recall wording", kind="chat")
    mdb.append_message(c1, "user", "Draft a recall reminder. Patient fell asleep in the chair last time.")
    return r1, r2, c1


R1, R2, C1 = _seed_search()


@check("d. Search finds a session by title and by message text, newest first, with a snippet around the match")
def _():
    hits = mdb.search_sessions("転倒", "rag")
    ids = [h["id"] for h in hits]
    assert R1 in ids and R2 in ids, ids
    by = {h["id"]: h for h in hits}
    assert "転倒" in by[R1]["snippet"] and len(by[R1]["snippet"]) <= 120, by[R1]
    assert by[R1]["title"] == "待合室で転倒"
    assert by[R2]["snippet"] and "転倒" in by[R2]["snippet"]


@check("e. Search stays inside the asked kind")
def _():
    assert C1 not in [h["id"] for h in mdb.search_sessions("recall", "rag")]
    assert [h["id"] for h in mdb.search_sessions("recall", "chat")] == [C1]
    assert [h["id"] for h in mdb.search_sessions("針刺し", "chat")] == []


@check("f. Search is case-insensitive and ignores LIKE wildcards in the query")
def _():
    assert [h["id"] for h in mdb.search_sessions("RECALL", "chat")] == [C1]
    assert mdb.search_sessions("%", "rag") == []
    assert mdb.search_sessions("_", "rag") == []
    assert mdb.search_sessions("転%倒", "rag") == []


@check("g. Search needs 2 characters, trims, caps the length, and caps the result count")
def _():
    assert mdb.search_sessions("転", "rag") == []
    assert mdb.search_sessions("   ", "rag") == []
    assert mdb.search_sessions("転倒" + "x" * 500, "rag") == []  # capped to 100 chars, no match
    for i in range(40):
        s = mdb.create_session(f"bulk{i}", kind="chat")
        mdb.append_message(s, "user", "zzbulk marker")
    assert len(mdb.search_sessions("zzbulk", "chat")) == 30


@check("h. A message from a deleted session is gone from search (cascade)")
def _():
    s = mdb.create_session("temp", kind="rag")
    mdb.append_message(s, "user", "uniquetoken9")
    assert len(mdb.search_sessions("uniquetoken9", "rag")) == 1
    mdb.delete_session(s)
    assert mdb.search_sessions("uniquetoken9", "rag") == []


@check("i. RAG prompt is unchanged: sources only, five-heading rules")
def _():
    msgs = [{"role": "user", "content": "転倒しました"}]
    out = mdb.build_prompt_messages(msgs, [{"text": "資料本文", "volume": "79", "issue": "03", "page": 1, "article_title": "t"}])
    sys_text = out[0]["content"]
    assert "根拠は、下に提示する日本歯科医師会雑誌（JJDA）の抜粋のみです" in sys_text
    assert "インシデント分類・重症度評価" in sys_text


@check("j. Chat prompt is a general assistant: no 'sources only' rule, no five headings, still has the safety rules")
def _():
    msgs = [{"role": "user", "content": "Translate this handout to English"}]
    out = mdb.build_prompt_messages(msgs, [], kind="chat")
    sys_text = out[0]["content"]
    assert "のみです" not in sys_text and "インシデント分類・重症度評価" not in sys_text
    assert "JJDA資料に基づかない" in sys_text  # label rule for unsourced clinical claims
    assert "診断" in sys_text  # no diagnosis / final judgement stays with the dentist
    assert mdb.DISCLAIMER_JA in sys_text


@check("k. Chat prompt includes retrieved passages and the instruction guard when given")
def _():
    msgs = [{"role": "user", "content": "転倒の対応は?"}]
    out = mdb.build_prompt_messages(
        msgs, [{"text": "転倒後は頭部打撲を確認。", "volume": "79", "issue": "03", "page": 12, "article_title": "転倒事故"}],
        kind="chat", instructions={"global": "", "chat": "短く", "language_global": "auto", "language_chat": "auto"},
    )
    s = out[0]["content"]
    assert "【JJDA資料】" in s and "転倒後は頭部打撲" in s
    assert "短く" in s


@check("m12. model sets and thinking: coder only in chat, qwen3 thinks only when asked, others never")
def _():
    assert "qwen2.5-coder:7b" in mdb.CHAT_MODELS and "qwen2.5-coder:7b" not in mdb.MODEL_CHOICES
    assert set(mdb.MODEL_CHOICES) <= set(mdb.CHAT_MODELS)
    assert mdb.RAG_RECOMMENDED in mdb.MODEL_CHOICES
    assert mdb.THINKING_MODELS == ["qwen3:8b"]
    msgs = [{"role": "user", "content": "x"}]
    assert mdb.build_chat_payload("qwen3:8b", msgs)["think"] is False
    p = mdb.build_chat_payload("qwen3:8b", msgs, think=True, num_predict=4000)
    assert p["think"] is True and p["options"]["num_predict"] == 4000
    assert "think" not in mdb.build_chat_payload("qwen2.5:7b", msgs, think=True)
    assert "think" not in mdb.build_chat_payload("qwen2.5-coder:7b", msgs)


def main():
    failed = [name for name, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    if failed:
        print("failed:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
