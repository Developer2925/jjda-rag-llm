#!/usr/bin/env python3
"""JJDA RAG smoke test — checks a-h from OPENCODE_BUILD_PROMPT.md section 6.

Run: .venv/bin/python smoke_test.py
Exit code 0 only when every check passes.
"""

from __future__ import annotations

import json
import os
import random
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
RESULTS: list[tuple[str, bool, str]] = []


def check(name):
    def deco(fn):
        def wrapper():
            try:
                detail = fn()
                RESULTS.append((name, True, detail or ""))
                print(f"[PASS] {name}" + (f" -- {detail}" if detail else ""))
            except Exception as exc:  # noqa: BLE001
                RESULTS.append((name, False, f"{type(exc).__name__}: {exc}"))
                print(f"[FAIL] {name} -- {type(exc).__name__}: {exc}")

        wrapper.__name__ = fn.__name__
        return wrapper

    return deco


@check("a. py_compile all four modules")
def test_compile():
    files = ["memory_db.py", "rag_engine.py", "studio_engine.py", "app.py"]
    for name in files:
        path = BASE_DIR / name
        assert path.exists(), f"{name} is missing"
        proc = subprocess.run(
            [sys.executable, "-m", "py_compile", str(path)],
            capture_output=True,
            text=True,
        )
        assert proc.returncode == 0, f"{name}: {proc.stderr.strip()}"
    return "4 files compile"


@check("b. SQLite session lifecycle + cascade")
def test_sqlite():
    import sqlite3

    import memory_db as m

    m.init_db()
    sid = m.create_session("スモークテスト症例", "patient")
    m.append_message(sid, "user", "抜歯後の出血が止まらない")
    m.append_message(sid, "assistant", "止血処置の手順を提示します")
    assert any(s["id"] == sid for s in m.list_sessions()), "session not listed"

    m.rename_session(sid, "改名済みセッション")
    found = [s for s in m.list_sessions() if s["id"] == sid]
    assert found and found[0]["title"] == "改名済みセッション", "rename failed"

    msgs = m.get_messages(sid)
    assert len(msgs) == 2, f"expected 2 messages, got {len(msgs)}"

    m.delete_session(sid)
    assert not any(s["id"] == sid for s in m.list_sessions()), "session not deleted"
    assert m.get_messages(sid) == [], "messages not cascade-deleted"

    conn = sqlite3.connect(m.DB_PATH)
    count = conn.execute(
        "SELECT COUNT(*) FROM messages WHERE session_id=?", (sid,)
    ).fetchone()[0]
    conn.close()
    assert count == 0, f"{count} orphan messages remain"
    return "create/append/list/rename/delete+cascade OK"


@check("c. PII scrubber")
def test_pii():
    import memory_db as m

    cases = [
        ("電話は03-1234-5678です", "03-1234-5678"),
        ("〒123-4567 に送付します", "123-4567"),
        ("連絡先 test.user@example.co.jp まで", "test.user@example.co.jp"),
        ("全角０３－１２３４－５６７８", "０３－１２３４－５６７８"),
        ("番号0312345678です", "0312345678"),
    ]
    for text, secret in cases:
        out = m.scrub_pii(text)
        assert secret not in out, f"not masked: {secret!r} -> {out!r}"

    plain = "歯科で抜歯後に出血した"
    assert m.scrub_pii(plain) == plain, "plain Japanese was altered"
    return "phone/postal/email/full-width/unhyphenated masked"


@check("d. Skills + agents seeding and validators")
def test_seed():
    import studio_engine as s

    s.seed_defaults()
    skills = sorted(s.SKILLS_DIR.glob("*.json"))
    agents = sorted(s.AGENTS_DIR.glob("*.json"))
    assert len(skills) == 4, f"expected 4 skills, got {len(skills)}"
    assert len(agents) == 2, f"expected 2 agents, got {len(agents)}"

    for path in skills:
        s.validate_skill(json.loads(path.read_text(encoding="utf-8")))
    for path in agents:
        s.validate_agent(json.loads(path.read_text(encoding="utf-8")))

    bad_agent = json.loads(agents[0].read_text(encoding="utf-8"))
    bad_agent["steps"][0] = {"type": "not_a_step"}
    try:
        s.validate_agent(bad_agent)
    except ValueError:
        pass
    else:
        raise AssertionError("validator accepted an unknown step type")

    bad_skill = json.loads(skills[0].read_text(encoding="utf-8"))
    bad_skill["skill_id"] = "Bad Id!"
    try:
        s.validate_skill(bad_skill)
    except ValueError:
        pass
    else:
        raise AssertionError("validator accepted a bad skill_id")
    return "4 skills + 2 agents valid; bad step type and bad id rejected"


@check("e. fit_to_budget + clamp_num_ctx")
def test_budget():
    import memory_db as m

    assert m.clamp_num_ctx(99999) == 16384
    assert m.clamp_num_ctx(4096) == 4096

    system_text = "シ" * 2000
    anchor = "あ" * 1200
    window = [
        {"role": "user" if i % 2 == 0 else "assistant", "content": "い" * 1000}
        for i in range(4)
    ]
    passages = [{"text": "う" * 3000, "rank": i + 1} for i in range(5)]

    fitted = m.fit_to_budget(system_text, anchor, window, passages)
    limit = m.NUM_CTX - m.ANSWER_RESERVE
    total = fitted["estimated_tokens"]
    assert total <= limit, f"estimated {total} exceeds {limit}"
    assert len(fitted["window_messages"]) < 4, "oldest window message not dropped"

    huge = [{"text": "え" * 100000, "rank": 1}]
    fitted2 = m.fit_to_budget(
        "す" * 5000, "あ" * 5000, [{"role": "user", "content": "お" * 5000}], huge
    )
    assert fitted2["estimated_tokens"] <= limit, "giant passage not truncated"
    return f"fitted {total} <= {limit}; giant passage clamped to {fitted2['estimated_tokens']}"


@check("f. Qdrant hybrid search + delete by volume")
def test_qdrant():
    from qdrant_client import QdrantClient
    from qdrant_client import models as qm

    import rag_engine as r

    tmp = tempfile.mkdtemp(prefix="jjda_qdrant_")
    client = QdrantClient(path=tmp)
    try:
        r.ensure_collection(client)
        points = []
        for i in range(3):
            dense = [random.random() for _ in range(1024)]
            sparse = qm.SparseVector(indices=[i + 1, i + 11], values=[0.7, 0.3])
            points.append(
                qm.PointStruct(
                    id=str(uuid.uuid5(uuid.NAMESPACE_DNS, f"smoke_chunk_{i}")),
                    vector={"dense": dense, "sparse": sparse},
                    payload={
                        "volume": "79",
                        "issue": "04",
                        "page": i + 1,
                        "article_title": "テスト記事",
                        "source_file": "Vol79_No04.pdf",
                        "file_hash": "smokehash",
                        "chunk_index": i,
                        "affected_party": "patient",
                        "text": f"ダミー本文 {i} 抜歯後出血",
                    },
                )
            )
        r.upsert_points(client, points)
        assert client.count(r.COLLECTION_NAME).count == 3, "upsert failed"

        hits = r.search_qdrant(
            client,
            [random.random() for _ in range(1024)],
            qm.SparseVector(indices=[1, 11], values=[0.7, 0.3]),
            limit=20,
        )
        assert len(hits) == 3, f"hybrid query_points returned {len(hits)}"

        r.delete_volume("79", client=client)
        remaining = client.count(r.COLLECTION_NAME).count
        assert remaining == 0, f"{remaining} points left after delete_volume"
    finally:
        client.close()
        shutil.rmtree(tmp, ignore_errors=True)
    return "3 dummy points upserted, RRF fusion returned 3, delete_volume emptied"


@check("g. Ollama models + one real /api/chat call")
def test_ollama():
    import memory_db as m

    listing = subprocess.run(
        ["ollama", "list"], capture_output=True, text=True, check=False
    ).stdout
    assert "qwen3:8b" in listing, "qwen3:8b not installed"
    assert "qwen2.5:7b" in listing, "qwen2.5:7b not installed"

    payload = m.build_chat_payload(
        "qwen3:8b",
        [{"role": "user", "content": "「はい」とだけ答えてください。"}],
    )
    assert payload["options"]["num_ctx"] == 8192, payload["options"]
    assert payload["options"]["temperature"] == 0.0
    assert payload["options"]["num_predict"] == 1500
    assert payload["keep_alive"] == "5m"
    assert payload.get("think") is False, "think flag missing for qwen3"

    req = urllib.request.Request(
        "http://localhost:11434/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        body = json.loads(resp.read().decode("utf-8"))

    text = m.strip_think(body["message"]["content"])
    assert text.strip(), "empty reply"
    assert "<think" not in text and "</think>" not in text

    status = m.get_system_status()
    assert "models" in status and "free_gb" in status, status
    return f"reply={text.strip()[:40]!r}, free_gb={status['free_gb']}"


@check("h. Streamlit launch healthy + AppTest clean")
def test_streamlit():
    port = 8501
    log_path = BASE_DIR / "streamlit.log"
    env = dict(os.environ)
    env["STREAMLIT_BROWSER_GATHER_USAGE_STATS"] = "false"

    with open(log_path, "w", encoding="utf-8") as log:
        proc = subprocess.Popen(
            [
                str(BASE_DIR / ".venv" / "bin" / "streamlit"),
                "run",
                "app.py",
                "--server.address",
                "127.0.0.1",
                "--server.port",
                str(port),
                "--server.headless",
                "true",
            ],
            cwd=str(BASE_DIR),
            stdout=log,
            stderr=subprocess.STDOUT,
            env=env,
            start_new_session=True,
        )
    try:
        healthy = False
        for _ in range(120):
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}/_stcore/health", timeout=2
                ) as resp:
                    if resp.read().decode("utf-8").strip() == "ok":
                        healthy = True
                        break
            except Exception:  # noqa: BLE001
                time.sleep(0.5)
        assert healthy, "health endpoint never returned ok"

        from streamlit.testing.v1 import AppTest

        at = AppTest.from_file(str(BASE_DIR / "app.py"))
        at.run(timeout=120)
        assert not at.exception, [str(e.value) for e in at.exception]

        tabs = getattr(at, "tabs", None)
        n_tabs = len(tabs) if tabs is not None else -1
        if n_tabs != -1:
            assert n_tabs >= 4, f"only {n_tabs} tabs rendered"
        return f"health ok, AppTest clean, tabs={n_tabs}"
    finally:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()


def main() -> int:
    tests = [
        test_compile,
        test_sqlite,
        test_pii,
        test_seed,
        test_budget,
        test_qdrant,
        test_ollama,
        test_streamlit,
    ]
    for test in tests:
        test()
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    if passed != len(RESULTS):
        print("FAILED:")
        for name, ok, detail in RESULTS:
            if not ok:
                print(f"  - {name}: {detail}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
