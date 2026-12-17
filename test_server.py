"""server.py tests. Run: .venv/bin/python test_server.py

No Ollama, no Qdrant, no models, no network: every engine call is faked.
Covers the security boundary (Host/Origin/custom header), the single-job lock,
id validation, chat SSE event order, upload cap and rejection, and headers.
"""
import json
import sys
import traceback
from pathlib import Path

from starlette.testclient import TestClient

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


def sse_events(body: str):
    events = []
    for block in body.strip().split("\n\n"):
        name = None
        data = None
        for line in block.splitlines():
            if line.startswith("event: "):
                name = line[7:]
            elif line.startswith("data: "):
                data = line[6:]
        if name:
            events.append((name, json.loads(data) if data else None))
    return events


# ---------------------------------------------------------------------------
# Fakes: same call shapes as the real engines.
# ---------------------------------------------------------------------------
class FakeMDB:
    import memory_db as _real

    RunCancelled = _real.RunCancelled

    def __init__(self):
        self.appended = []
        self.created = 0
        self.titles = []

    SEARCH_MIN_CHARS = 2
    SEARCH_MAX_CHARS = 100
    kinds = None

    def create_session(self, title, affected_party="patient", kind="rag"):
        self.created += 1
        self.titles.append(title)
        self.kinds = (self.kinds or []) + [kind]
        return "sess_new"

    list_kinds = None

    def list_sessions(self, kind=None):
        self.list_kinds = (self.list_kinds or []) + [kind]
        return [{"id": "sess_1", "title": "Fall", "affected_party": "patient", "kind": kind or "rag"}]

    session_kind = {}
    session_title = {}

    gone = frozenset()  # session ids that were deleted

    def get_session(self, session_id):
        import re

        real_id = bool(re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", str(session_id)))
        if session_id in ("sess_1", "sess_chat") or session_id in self.session_kind or (real_id and session_id not in self.gone):
            return {"id": session_id, "kind": self.session_kind.get(session_id, "rag"),
                    "title": self.session_title.get(session_id, "x")}
        return None

    searches = None

    def search_sessions(self, query, kind="rag", limit=30):
        self.searches = (self.searches or []) + [(query, kind)]
        return [{"id": "sess_1", "title": "Fall", "updated_at": "t", "kind": kind, "snippet": "…fall…"}]

    renamed = None

    def rename_session(self, session_id, title):
        self.renamed = (self.renamed or []) + [(session_id, title)]

    def set_session_party(self, session_id, party):
        return None

    def set_session_pinned(self, session_id, pinned):
        self.pinned = (getattr(self, "pinned", None) or []) + [(session_id, pinned)]

    def delete_session(self, session_id):
        return None

    def get_messages(self, session_id):
        return [{"role": "user", "content": "転倒しました", "ts": "t"}]

    def append_message(self, session_id, role, content, **kw):
        self.appended.append((session_id, role, content))
        return "msg_1"

    def scrub_pii(self, text):
        return text.replace("090-1234-5678", "[phone]")

    def get_summary(self, session_id):
        return getattr(self, "summary", None)

    def compact_session(self, session_id, model):
        self.compacted = getattr(self, "compacted", []) + [(session_id, model)]
        return getattr(self, "compact_result", {"compacted": True, "covered": 2, "summary_chars": 10})

    INSTRUCTIONS_MAX = 2000
    settings = {}
    global_text = ""
    chat_text = {}
    global_lang = "auto"
    chat_lang = {}
    LANGUAGES = ("auto", "en", "ja")

    def get_setting(self, key):
        return self.settings.get(key)

    def set_setting(self, key, value):
        self.settings[key] = value

    def get_instructions(self, session_id):
        return {
            "global": self.global_text,
            "chat": self.chat_text.get(session_id, ""),
            "language_global": self.global_lang,
            "language_chat": self.chat_lang.get(session_id, "auto"),
        }

    attach_docs = []
    pending_files = []
    linked = None
    attach_query = None

    def list_pending_attachments(self, session_id):
        return self.pending_files

    def link_attachments(self, session_id, message_id):
        self.linked = (session_id, message_id)
        return len(self.pending_files)

    def get_attachment_docs(self, session_id):
        return self.attach_docs

    def ocr_notice(self, chunks):
        return ""

    def select_attachment_chunks(self, docs, query):
        self.attach_query = query
        return [{"name": "f.pdf", "method": "text", "page": 1, "text": "添付の本文"}]

    def get_session_instructions(self, session_id):
        return self.chat_text.get(session_id, "")

    def get_global_language(self):
        return self.global_lang

    def set_global_language(self, value):
        self.global_lang = value
        return value

    def get_session_language(self, session_id):
        return self.chat_lang.get(session_id, "auto")

    def set_session_language(self, session_id, value):
        self.chat_lang[session_id] = value
        return value

    def get_global_instructions(self):
        return self.global_text

    def set_global_instructions(self, text):
        self.global_text = text.strip()
        return self.global_text

    def set_session_instructions(self, session_id, text):
        if session_id == self.MISSING:
            return None
        self.chat_text[session_id] = text.strip()
        return self.chat_text[session_id]

    CTX_CHOICES = (4096, 8192, 16384, 32768)
    model_ctx = {}

    def ctx_choices_for(self, model):
        if model not in ("qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"):
            return []
        return [c for c in self.CTX_CHOICES if c <= (16384 if model == "qwen3:8b" else 32768)]

    def set_model_num_ctx(self, model, value):
        if model not in ("qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"):
            raise ValueError("unknown model")
        if value is not None and (type(value) is not int or value not in self.ctx_choices_for(model)):
            raise ValueError("unsupported context window")
        if value is None:
            self.model_ctx.pop(model, None)
        else:
            self.model_ctx[model] = value

    auto_pct = {}
    AUTO_PCT_MIN, AUTO_PCT_MAX, AUTO_PCT_STEP = 20, 95, 5

    def set_auto_compact(self, model, pct):
        if model not in ("qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"):
            raise ValueError("unknown model")
        if type(pct) is not int or not (pct == 0 or (20 <= pct <= 95 and pct % 5 == 0)):
            raise ValueError("unsupported percentage")
        if pct == 0:
            self.auto_pct.pop(model, None)
        else:
            self.auto_pct[model] = pct

    def all_auto_compact(self):
        return {m: self.auto_pct.get(m, 0) for m in ("qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b")}

    def all_model_ctx(self):
        return {m: self.model_ctx.get(m, 8192) for m in ("qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b")}

    def build_prompt_messages(self, history, hits, skill=None, follow_up=False, summary=None, instructions=None, attachments=None, kind="rag", model=None):
        self.prompt_model = model
        self.prompt_kind = kind
        self.prompt_summary = summary
        self.prompt_attachments = attachments
        self.prompt_instructions = instructions
        return [{"role": "user", "content": "prompt"}]

    def call_ollama(self, model, messages, temperature=0.0, timeout=300):
        self.ollama_calls = getattr(self, "ollama_calls", 0) + 1
        return "1. インシデント分類\n- 回答"

    notice = ""

    def grounding_notice(self, answer, passages):
        return self.notice

    def get_system_status(self):
        return {"free_gb": 80.0, "ram_used_gb": 9.0, "ram_total_gb": 16.0}

    def ollama_models_installed(self):
        return ["qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b", "llama3:8b"]

    def session_has_first_turn(self, session_id):
        return True

    # session panel
    MISSING = "00000000-0000-4000-8000-000000000000"
    NUM_CTX = 8192

    def init_db(self):
        self.db_ready = True

    def clamp_num_ctx(self, value):
        return 8192

    def begin_cancel(self):
        import memory_db

        self.token = memory_db.CancelToken()
        return self.token

    def begin_usage(self):
        self.usage = {"prompt": 700, "completion": 30, "load_ns": 0, "prompt_ns": 0, "eval_ns": 0, "calls": 1}
        return self.usage

    def drop_last_turn(self, session_id):
        self.dropped = getattr(self, "dropped", []) + [session_id]
        return 2

    def build_turn_metrics(self, usage, total_s, outcome, **kw):
        self.metrics_args = {"outcome": outcome, "total_s": total_s, **kw}
        return {"outcome": outcome, "hits": kw.get("hit_count", 0)}

    def session_details(self, session_id):
        if session_id == self.MISSING:
            return None
        return {"session": {"id": session_id, "title": "Fall"}, "messages_total": 2, "sources": [], "messages": []}

    def session_export_json(self, session_id):
        if session_id == self.MISSING:
            return None
        return {"app": "JJDA Assist", "session": {"id": session_id}, "messages": []}

    def session_export_markdown(self, session_id):
        if session_id == self.MISSING:
            return None
        return "# Fall\n\n## 1. User\n\n転倒しました\n"

    DEFAULT_MODEL = "qwen3:8b"
    MODEL_CHOICES = ["qwen3:8b", "qwen2.5:7b"]
    CHAT_MODELS = ["qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"]
    RAG_RECOMMENDED = "qwen3:8b"
    THINKING_MODELS = ["qwen3:8b"]
    THINK_NUM_PREDICT = 4000
    THINK_TIMEOUT = 600

    def supports_thinking(self, model):
        return model in self.THINKING_MODELS


class FakeRAG:
    empty = False
    ocr_blocked = False

    ocr_setting = None

    def ocr_enabled(self):
        return bool(self.ocr_setting)

    def ocr_forced(self):
        return False

    def set_ocr_setting(self, on):
        self.ocr_setting = on

    def hybrid_search(self, query, top_k=5, affected_party_filter="all", recency_boost=0.0):
        if self.empty:
            return []
        return [
            {
                "id": "p1",
                "score": 0.82,
                "payload": {
                    "volume": "79",
                    "issue": "03",
                    "page": 12,
                    "article_title": "転倒事故",
                    "source_file": "vol79.pdf",
                    "text": "転倒後は頭部打撲の有無を確認する。",
                    "affected_party": "patient",
                },
            }
        ]

    def build_followup_query(self, first, latest):
        return f"{first} {latest}"

    def collection_count(self):
        return 1531

    def registry_volume_table(self):
        return [{"volume": "79", "issue": "03", "filename": "v79.pdf", "chunks": 412}]

    def remove_registry_volume(self, volume, issue=None):
        return 1

    def delete_volume(self, volume, issue=None):
        return 412

    def validate_and_store_pdf(self, filename, data):
        return Path("/tmp/stored.pdf"), "hash123", filename

    def ingest_pdf(self, pdf_path, volume="", issue="", force=False, source_filename=""):  # mirrors rag_engine; check u guards it
        if self.ocr_blocked:
            yield {"status": "error", "code": "ocr_disabled", "message": "blocked"}
            return
        yield {"status": "progress", "stage": "ocr", "message": "page 1"}
        yield {"status": "done", "message": "registered", "chunks": 2}


class FakeStudio:
    def __init__(self):
        self.saved = []

    def is_valid_id(self, value):
        import re

        return isinstance(value, str) and bool(re.fullmatch(r"[a-z0-9_]{1,40}", value))

    def list_skills(self):
        return [{"skill_id": "fall_response", "name": "Fall response"}]

    def load_skill(self, skill_id):
        if skill_id == "fall_response":
            return {"skill_id": skill_id, "affected_party_filter": "patient", "recency_boost": 0.2}
        return None

    def save_skill(self, data):
        self.saved.append(data)
        return data

    def delete_skill(self, skill_id):
        return True

    def duplicate_skill(self, skill_id, new_id, new_name=""):
        return {"skill_id": new_id}

    def list_agents(self):
        return [{"agent_id": "clinical_investigator", "name": "Clinical"}]

    def load_agent(self, agent_id):
        if agent_id == "clinical_investigator":
            return {"agent_id": agent_id, "name": "Clinical", "steps": []}
        return None

    def save_agent(self, data):
        return data

    def delete_agent(self, agent_id):
        return True

    def duplicate_agent(self, agent_id, new_id, new_name=""):
        return {"agent_id": new_id}

    def run_agent(self, agent, history, model, should_cancel=None, instructions=None, attachments=None):
        self.agent_instructions = instructions
        self.agent_attachments = attachments
        yield {"status": "progress", "message": "step 1"}
        yield {
            "status": "done",
            "answer": "エージェント回答",
            "citations": [{"volume": "79", "page": 12}],
            "trace": [{"step": 1, "type": "multi_query_search"}],
        }


def fresh_client():
    import server

    server.mdb = FakeMDB()
    server.rag = FakeRAG()
    server.studio = FakeStudio()
    server.MAX_UPLOAD_BYTES = 1_000_000
    return server, TestClient(server.app, base_url="http://127.0.0.1:8600")


ORIGIN = {"Origin": "http://127.0.0.1:8600", "X-JJDA": "1"}


# ---------------------------------------------------------------------------
# checks
# ---------------------------------------------------------------------------
@check("a. GET /api/status returns system, models, count")
def _():
    server, client = fresh_client()
    r = client.get("/api/status")
    assert r.status_code == 200, r.status_code
    body = r.json()
    assert body["models"] == ["qwen3:8b", "qwen2.5:7b"], body
    assert body["count"] == 1531, body
    assert body["system"]["free_gb"] == 80.0, body


@check("b. Host guard rejects a foreign Host header")
def _():
    server, client = fresh_client()
    r = client.get("/api/status", headers={"Host": "evil.example"})
    assert r.status_code == 403, r.status_code
    r = client.get("/api/status", headers={"Host": "127.0.0.1:9999"})
    assert r.status_code == 403, r.status_code


@check("c. Non-GET without Origin is 403; wrong Origin is 403")
def _():
    server, client = fresh_client()
    r = client.post("/api/sessions", json={"title": "x"})
    assert r.status_code == 403, ("no origin", r.status_code)
    r = client.post(
        "/api/sessions", json={"title": "x"}, headers={"Origin": "http://evil.example", "X-JJDA": "1"}
    )
    assert r.status_code == 403, ("bad origin", r.status_code)


@check("d. Non-GET without X-JJDA is 403; with both headers is 200")
def _():
    server, client = fresh_client()
    r = client.post("/api/sessions", json={"title": "x"}, headers={"Origin": "http://127.0.0.1:8600"})
    assert r.status_code == 403, ("no header", r.status_code)
    r = client.post("/api/sessions", json={"title": "x"}, headers=ORIGIN)
    assert r.status_code == 200, r.status_code
    assert r.json()["id"] == "sess_new", r.json()


@check("e. Busy lock returns 409 busy")
def _():
    server, client = fresh_client()
    assert server.HEAVY_LOCK.acquire(blocking=False)
    try:
        r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b"}, headers=ORIGIN)
        assert r.status_code == 409, r.status_code
        assert r.json() == {"error": "busy"}, r.json()
    finally:
        server.HEAVY_LOCK.release()
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b"}, headers=ORIGIN)
    assert r.status_code == 200, r.status_code


@check("f. Invalid ids rejected before touching the engines")
def _():
    server, client = fresh_client()
    for bad in ("BAD_ID", "a" * 41, "a b"):
        r = client.get(f"/api/skills/{bad}")
        assert r.status_code == 400, (bad, r.status_code)
        r = client.delete(f"/api/agents/{bad}", headers=ORIGIN)
        assert r.status_code == 400, (bad, r.status_code)


@check("g. /api/chat SSE order: status retrieving, citations, status generating, answer, done")
def _():
    server, client = fresh_client()
    r = client.post(
        "/api/chat",
        json={"text": "待合室で転倒しました", "model": "qwen3:8b", "skill_id": "fall_response"},
        headers=ORIGIN,
    )
    assert r.status_code == 200, r.status_code
    events = sse_events(r.text)
    names = [n for n, _ in events]
    assert names == ["status", "citations", "status", "answer", "done"], names
    assert events[0][1]["stage"] == "retrieving", events[0]
    assert events[2][1]["stage"] == "generating", events[2]
    assert events[1][1]["citations"][0]["volume"] == "79", events[1]
    assert "affected_party" in events[1][1]["citations"][0], events[1]
    assert "インシデント" in events[3][1]["text"], events[3]
    assert events[4][1]["session_id"] == "sess_new", events[4]
    assert server.mdb.appended[0][1] == "user"
    assert server.mdb.appended[-1][1] == "assistant"


@check("h. /api/chat surfaces an error event when the model fails")
def _():
    server, client = fresh_client()

    def boom(*a, **kw):
        raise server.mdb.OllamaError("ollama down")

    server.mdb.OllamaError = type("OllamaError", (Exception,), {})
    server.mdb.call_ollama = boom
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b"}, headers=ORIGIN)
    names = [n for n, _ in sse_events(r.text)]
    assert "error" in names, names
    assert names[-1] == "done", names


@check("i. Agent path streams status, citations, answer, done")
def _():
    server, client = fresh_client()
    r = client.post(
        "/api/chat",
        json={"text": "転倒", "model": "qwen3:8b", "agent_id": "clinical_investigator"},
        headers=ORIGIN,
    )
    events = sse_events(r.text)
    names = [n for n, _ in events]
    assert names[-1] == "done", names
    answers = [d for n, d in events if n == "answer"]
    assert answers and answers[0]["text"] == "エージェント回答", answers


@check("j. Upload over the cap is 413, non-PDF is 400, PDF streams done")
def _():
    server, client = fresh_client()
    server.MAX_UPLOAD_BYTES = 4096
    big = b"%PDF-1.4" + b"x" * 8000
    r = client.post(
        "/api/upload", files={"file": ("big.pdf", big, "application/pdf")}, headers=ORIGIN
    )
    assert r.status_code == 413, r.status_code
    r = client.post(
        "/api/upload",
        files={"file": ("notes.txt", b"hello", "text/plain")},
        headers=ORIGIN,
    )
    assert r.status_code == 400, r.status_code
    r = client.post(
        "/api/upload",
        files={"file": ("v79.pdf", b"%PDF-1.4 small", "application/pdf")},
        headers=ORIGIN,
    )
    assert r.status_code == 200, r.status_code
    names = [n for n, _ in sse_events(r.text)]
    assert names[-1] == "done", names


@check("k. Security headers present, no CORS, no-store on /api")
def _():
    server, client = fresh_client()
    r = client.get("/api/status")
    csp = r.headers.get("content-security-policy", "")
    assert "default-src 'self'" in csp, csp
    assert "frame-ancestors 'none'" in csp, csp
    assert r.headers.get("x-content-type-options") == "nosniff"
    assert r.headers.get("referrer-policy") == "no-referrer"
    assert r.headers.get("cache-control") == "no-store"
    assert not any(k.lower().startswith("access-control") for k in r.headers)


@check("l. Library list and delete use validated ids")
def _():
    server, client = fresh_client()
    r = client.get("/api/library")
    assert r.status_code == 200 and r.json()["volumes"][0]["volume"] == "79", r.text
    r = client.delete("/api/library/79", headers=ORIGIN)
    assert r.status_code == 200, r.status_code
    r = client.delete("/api/library/9%3Bdrop", headers=ORIGIN)
    assert r.status_code == 400, r.status_code


@check("m. New-session title is built from scrubbed text, never raw PII")
def _():
    server, client = fresh_client()
    r = client.post("/api/chat", json={"text": "090-1234-5678 転倒"}, headers=ORIGIN)
    assert r.status_code == 200, r.status_code
    assert server.mdb.titles == ["[phone] 転倒"], server.mdb.titles


@check("n. Busy lock is released when the client drops before the stream starts")
def _():
    import asyncio

    server, _client = fresh_client()
    body = json.dumps({"text": "転倒"}).encode()
    sent = {"done": False}

    async def receive():
        if not sent["done"]:
            sent["done"] = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        raise OSError("client gone")

    scope = {
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1", "method": "POST", "path": "/api/chat", "raw_path": b"/api/chat",
        "query_string": b"", "root_path": "", "scheme": "http", "server": ("127.0.0.1", 8600),
        "client": ("127.0.0.1", 5555),
        "headers": [
            (b"host", b"127.0.0.1:8600"), (b"origin", b"http://127.0.0.1:8600"),
            (b"x-jjda", b"1"), (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode()),
        ],
    }
    try:
        asyncio.run(server.app(scope, receive, send))
    except BaseException:  # noqa: BLE001
        pass
    got = server.HEAVY_LOCK.acquire(blocking=False)
    if got:
        server.HEAVY_LOCK.release()
    assert got, "HEAVY_LOCK leaked: every later chat/upload would get 409"


@check("o. Oversized chat text and malformed JSON are 400, not 500")
def _():
    server, client = fresh_client()
    r = client.post("/api/chat", json={"text": "あ" * 20001}, headers=ORIGIN)
    assert r.status_code == 400, r.status_code
    r = client.post("/api/chat", content=b"{not json", headers={**ORIGIN, "Content-Type": "application/json"})
    assert r.status_code == 400, r.status_code
    r = client.post("/api/sessions", content=b"{not json", headers={**ORIGIN, "Content-Type": "application/json"})
    assert r.status_code == 400, r.status_code


@check("p. CSP pins base-uri, form-action and object-src")
def _():
    server, client = fresh_client()
    csp = client.get("/api/status").headers["content-security-policy"]
    for part in ("base-uri 'none'", "form-action 'none'", "object-src 'none'"):
        assert part in csp, (part, csp)


@check("q. Duplicate without an explicit id generates an id the engine accepts")
def _():
    import re

    server, client = fresh_client()
    for kind, src in (("skills", "fall_response"), ("agents", "clinical_investigator")):
        r = client.post(f"/api/{kind}/{src}/duplicate", json={}, headers=ORIGIN)
        assert r.status_code == 200, (kind, r.status_code, r.text)
        item = r.json()["item"]
        new_id = item.get("skill_id") or item.get("agent_id")
        assert re.fullmatch(r"[a-z0-9_]{1,40}", new_id), new_id


@check("r. Real studio_engine provides every function the skills/agents routes call")
def _():
    import studio_engine

    for name in (
        "list_skills", "load_skill", "save_skill", "delete_skill", "duplicate_skill",
        "list_agents", "load_agent", "save_agent", "delete_agent", "duplicate_agent",
    ):
        assert callable(getattr(studio_engine, name, None)), name


@check("s. No retrieved sources: the model is not called and no answer is invented")
def _():
    server, client = fresh_client()
    server.rag.empty = True
    r = client.post("/api/chat", json={"text": "転倒しました"}, headers=ORIGIN)
    assert r.status_code == 200, r.status_code
    events = sse_events(r.text)
    answer = next(d for n, d in events if n == "answer")["text"]
    assert getattr(server.mdb, "ollama_calls", 0) == 0, "model was called without sources"
    assert "該当" in answer, answer
    assert [n for n, _ in events][-1] == "done", events


@check("t. A blocked OCR fallback reaches the client as code ocr_disabled")
def _():
    server, client = fresh_client()
    server.rag.ocr_blocked = True
    r = client.post(
        "/api/upload",
        files={"file": ("scan.pdf", b"%PDF-1.4 small", "application/pdf")},
        headers=ORIGIN,
    )
    assert r.status_code == 200, r.status_code
    err = next((d for n, d in sse_events(r.text) if n == "error"), None)
    assert err and err["code"] == "ocr_disabled", sse_events(r.text)


@check("u. Every rag/mdb/studio call in server.py fits the real function signature")
def _():
    import ast, inspect
    import memory_db, rag_engine, studio_engine

    real = {"rag": rag_engine, "mdb": memory_db, "studio": studio_engine}
    tree = ast.parse(Path(__file__).with_name("server.py").read_text(encoding="utf-8"))
    problems, seen = [], 0

    def target(node):
        return (
            isinstance(node, ast.Attribute)
            and isinstance(node.value, ast.Name)
            and node.value.id in real
        )

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if target(node.func):
            owner, name, args = node.func.value.id, node.func.attr, node.args
        elif (
            isinstance(node.func, ast.Name)
            and node.func.id == "run_in_threadpool"
            and node.args
            and target(node.args[0])
        ):
            owner, name, args = node.args[0].value.id, node.args[0].attr, node.args[1:]
        else:
            continue
        if any(isinstance(a, ast.Starred) for a in args) or any(k.arg is None for k in node.keywords):
            continue  # cannot count statically
        fn = getattr(real[owner], name, None)
        if fn is None:
            problems.append(f"{owner}.{name} does not exist (server.py:{node.lineno})")
            continue
        seen += 1
        try:
            inspect.signature(fn).bind(*[None] * len(args), **{k.arg: None for k in node.keywords})
        except TypeError as exc:
            problems.append(f"{owner}.{name} (server.py:{node.lineno}): {exc}")
    assert seen > 15, f"AST walk found only {seen} calls"
    assert not problems, problems


@check("v. Real uuid4 session ids work on every session route; junk ids are refused")
def _():
    import uuid

    server, client = fresh_client()
    sid = str(uuid.uuid4())  # what memory_db.create_session really returns
    r = client.get(f"/api/sessions/{sid}/messages")
    assert r.status_code == 200, (r.status_code, r.text)
    r = client.patch(f"/api/sessions/{sid}", json={"title": "x"}, headers=ORIGIN)
    assert r.status_code == 200, (r.status_code, r.text)
    r = client.delete(f"/api/sessions/{sid}", headers=ORIGIN)
    assert r.status_code == 200, (r.status_code, r.text)
    r = client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert r.status_code == 200, (r.status_code, r.text)
    for bad in ("abc", "..%2f..", "B4A2C702-7674-4B41-A4F9-79FE1FB911E4", sid + "0", "sess_1"):
        r = client.get(f"/api/sessions/{bad}/messages")
        assert r.status_code in (400, 404), (bad, r.status_code)


SID = "b4a2c702-7674-4b41-a4f9-79fe1fb911e4"


@check("w. GET details returns the panel data; unknown session 404; bad id 400")
def _():
    server, client = fresh_client()
    r = client.get(f"/api/sessions/{SID}/details")
    assert r.status_code == 200 and r.json()["session"]["id"] == SID, (r.status_code, r.text)
    assert client.get(f"/api/sessions/{server.mdb.MISSING}/details").status_code == 404
    assert client.get("/api/sessions/not-a-uuid/details").status_code == 400
    assert client.get("/api/sessions/..%2Fetc/details").status_code in (400, 404)


@check("x. GET export: markdown and JSON download with safe headers; bad format and bad id refused")
def _():
    server, client = fresh_client()
    r = client.get(f"/api/sessions/{SID}/export?format=md")
    assert r.status_code == 200, r.status_code
    assert r.headers["content-type"].startswith("text/markdown"), r.headers["content-type"]
    assert r.headers["content-disposition"] == 'attachment; filename="jjda-session-b4a2c702.md"', r.headers
    assert "転倒しました" in r.text
    r = client.get(f"/api/sessions/{SID}/export?format=json")
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json"), r.headers
    assert r.headers["content-disposition"] == 'attachment; filename="jjda-session-b4a2c702.json"', r.headers
    assert r.json()["app"] == "JJDA Assist"
    r = client.get(f"/api/sessions/{SID}/export")  # default is markdown
    assert r.status_code == 200 and r.headers["content-disposition"].endswith('.md"'), r.headers
    for bad in ("pdf", "md%0d%0aX-Evil:1", "../x", "JSON"):
        assert client.get(f"/api/sessions/{SID}/export?format={bad}").status_code == 400, bad
    assert client.get("/api/sessions/nope/export").status_code == 400
    assert client.get(f"/api/sessions/{server.mdb.MISSING}/export").status_code == 404
    assert client.post(f"/api/sessions/{SID}/export", headers=ORIGIN).status_code in (404, 405)


@check("y. A chat turn stores the token counts of its own usage scope on the assistant message")
def _():
    server, client = fresh_client()
    seen = {}
    real = server.mdb.append_message

    def spy(session_id, role, content, **kw):
        seen[role] = kw
        return real(session_id, role, content, **kw)

    server.mdb.append_message = spy
    r = client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b"}, headers=ORIGIN)
    assert r.status_code == 200, r.status_code
    a = seen["assistant"]
    assert (a.get("prompt_tokens"), a.get("completion_tokens")) == (700, 30), a
    assert "prompt_tokens" not in seen["user"], seen["user"]


@check("y2. Each assistant turn stores metrics: outcome, timings, hits, top score, grounded flag")
def _():
    server, client = fresh_client()
    seen = []
    real = server.mdb.append_message

    def spy(session_id, role, content, **kw):
        if role == "assistant":
            seen.append(kw.get("metrics"))
        return real(session_id, role, content, **kw)

    server.mdb.append_message = spy
    client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b"}, headers=ORIGIN)
    args = server.mdb.metrics_args
    assert seen[-1] == {"outcome": "ok", "hits": 1}, seen
    assert args["hit_count"] == 1 and args["top_score"] == 0.82 and args["ungrounded"] is False, args
    assert args["retrieval_s"] >= 0 and args["generation_s"] >= 0 and args["total_s"] >= args["generation_s"], args
    server.mdb.notice = "\n---\n要確認"  # the answer check flags something
    client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b"}, headers=ORIGIN)
    assert server.mdb.metrics_args["ungrounded"] is True, server.mdb.metrics_args
    server.mdb.notice = ""
    server.rag.empty = True
    try:
        client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b"}, headers=ORIGIN)
    finally:
        server.rag.empty = False
    args = server.mdb.metrics_args
    assert args["outcome"] == "no_sources" and args.get("hit_count", 0) == 0 and args.get("generation_s") is None, args
    assert seen[-1] is not None, seen


@check("y3. replace_last drops the previous turn before the new message is stored; otherwise nothing is dropped")
def _():
    server, client = fresh_client()
    import uuid

    order = []
    real_drop, real_append = server.mdb.drop_last_turn, server.mdb.append_message
    server.mdb.drop_last_turn = lambda sid: (order.append("drop"), real_drop(sid))[1]
    server.mdb.append_message = lambda sid, role, content, **kw: (order.append(role), real_append(sid, role, content, **kw))[1]
    sid = str(uuid.uuid4())
    client.post("/api/chat", json={"text": "a", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert order[0] == "user" and "drop" not in order, order
    order.clear()
    client.post("/api/chat", json={"text": "b", "model": "qwen3:8b", "session_id": sid, "replace_last": True}, headers=ORIGIN)
    assert order[:2] == ["drop", "user"], order
    order.clear()
    for junk in ("true", 1, "yes", None):  # only the JSON boolean true counts
        client.post("/api/chat", json={"text": "c", "model": "qwen3:8b", "session_id": sid, "replace_last": junk}, headers=ORIGIN)
    assert "drop" not in order, order
    order.clear()
    client.post("/api/chat", json={"text": "d", "model": "qwen3:8b", "replace_last": True}, headers=ORIGIN)  # no session yet
    assert "drop" not in order, order


@check("y4. POST /api/chat/stop cancels the run in flight: no answer stored, `stopped` then `done`, lock and registry released")
def _():
    server, client = fresh_client()
    server.mdb.OllamaError = type("OllamaError", (Exception,), {})
    seen = {}

    def ollama(model, messages, temperature=0.0, timeout=300):
        seen["active"] = server.ACTIVE_RUN is not None
        r = TestClient(server.app, base_url="http://127.0.0.1:8600").post("/api/chat/stop", headers=ORIGIN)
        seen["stop"] = r.json()
        raise server.mdb.RunCancelled()

    server.mdb.call_ollama = ollama
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b"}, headers=ORIGIN)
    names = [n for n, _ in sse_events(r.text)]
    assert seen == {"active": True, "stop": {"stopped": True}}, seen
    assert names[-2:] == ["stopped", "done"] and "answer" not in names and "error" not in names, names
    assert [a[1] for a in server.mdb.appended] == ["user"], server.mdb.appended  # request kept, no answer
    assert server.ACTIVE_RUN is None
    assert server.HEAVY_LOCK.acquire(blocking=False), "lock still held after a stop"
    server.HEAVY_LOCK.release()


@check("y5. /api/chat/stop: needs Origin and X-JJDA; with nothing running it reports stopped=false")
def _():
    server, client = fresh_client()
    assert client.post("/api/chat/stop").status_code == 403
    assert client.post("/api/chat/stop", headers={"Origin": "http://evil.example", "X-JJDA": "1"}).status_code == 403
    r = client.post("/api/chat/stop", headers=ORIGIN)
    assert r.status_code == 200 and r.json() == {"stopped": False}, r.text


@check("y6. a stop that lands during retrieval or an agent step ends the run without a model call, answer or error event")
def _():
    server, client = fresh_client()
    calls = []
    server.mdb.call_ollama = lambda *a, **k: calls.append(1) or "x"
    real_search = server.rag.hybrid_search

    def search(*a, **k):
        server.ACTIVE_RUN.cancel()  # what the stop route does
        return real_search(*a, **k)

    server.rag.hybrid_search = search
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b"}, headers=ORIGIN)
    names = [n for n, _ in sse_events(r.text)]
    assert names[-2:] == ["stopped", "done"] and not calls and "answer" not in names, (names, calls)
    assert [a[1] for a in server.mdb.appended] == ["user"]

    server, client = fresh_client()

    def agent(agent, history, model, should_cancel=None, instructions=None, attachments=None):
        yield {"status": "progress", "message": "step 1"}
        server.ACTIVE_RUN.cancel()
        assert should_cancel() is True  # the engine sees the stop between steps
        yield {"status": "error", "message": "boom", "trace": []}  # a stop can surface as a step error

    server.studio.run_agent = agent
    r = client.post(
        "/api/chat",
        json={"text": "転倒", "model": "qwen3:8b", "agent_id": "clinical_investigator"},
        headers=ORIGIN,
    )
    names = [n for n, _ in sse_events(r.text)]
    assert names[-2:] == ["stopped", "done"] and "error" not in names and "answer" not in names, names
    assert [a[1] for a in server.mdb.appended] == ["user"]


@check("y7. a stop aimed at run A never cancels run B: stop carries the run id")
def _():
    server, client = fresh_client()
    server.mdb.OllamaError = type("OllamaError", (Exception,), {})
    seen = {}

    def ollama(model, messages, temperature=0.0, timeout=300):
        other = TestClient(server.app, base_url="http://127.0.0.1:8600")
        seen["stale"] = other.post("/api/chat/stop", json={"run_id": "run-OLD"}, headers=ORIGIN).json()
        seen["junk"] = other.post("/api/chat/stop", json={"run_id": "x" * 200}, headers=ORIGIN).json()
        seen["cancelled_after_stale"] = server.ACTIVE_RUN.cancelled
        seen["match"] = other.post("/api/chat/stop", json={"run_id": "run-NEW"}, headers=ORIGIN).json()
        raise server.mdb.RunCancelled()

    server.mdb.call_ollama = ollama
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "run_id": "run-NEW"}, headers=ORIGIN)
    names = [n for n, _ in sse_events(r.text)]
    assert seen["stale"] == {"stopped": False} and seen["junk"] == {"stopped": False}, seen
    assert seen["cancelled_after_stale"] is False and seen["match"] == {"stopped": True}, seen
    assert names[-2:] == ["stopped", "done"], names
    # a junk run_id on /api/chat is ignored, not an error
    server.mdb.call_ollama = lambda *a, **k: "回答"
    assert client.post("/api/chat", json={"text": "a", "model": "qwen3:8b", "run_id": 5}, headers=ORIGIN).status_code == 200


@check("y8. POST /api/sessions/<id>/compact: validation, model allowlist, busy, error mapping, stop, lock release")
def _():
    server, client = fresh_client()
    import uuid

    server.mdb.OllamaError = type("OllamaError", (Exception,), {})
    sid = str(uuid.uuid4())
    url = lambda i: f"/api/sessions/{i}/compact"
    assert client.post(url(sid), json={}).status_code == 403  # Origin and X-JJDA required
    assert client.post(url("not-a-uuid"), json={}, headers=ORIGIN).status_code == 400
    server.mdb.get_session = lambda i: None
    assert client.post(url(sid), json={}, headers=ORIGIN).status_code == 404
    server.mdb.get_session = lambda i: {"id": i}
    r = client.post(url(sid), json={"model": "evil:1b"}, headers=ORIGIN)  # unknown model falls back to the default
    assert r.status_code == 200 and r.json()["compacted"] is True, r.text
    assert server.mdb.compacted[-1] == (sid, server.mdb.DEFAULT_MODEL), server.mdb.compacted
    assert server.HEAVY_LOCK.acquire(blocking=False), "lock leaked"
    server.HEAVY_LOCK.release()

    server.HEAVY_LOCK.acquire()
    assert client.post(url(sid), json={}, headers=ORIGIN).status_code == 409  # one heavy job at a time
    server.HEAVY_LOCK.release()

    def down(i, m):
        raise server.mdb.OllamaError("down")

    server.mdb.compact_session = down
    assert client.post(url(sid), json={}, headers=ORIGIN).status_code == 503

    def stopped_run(i, m):
        TestClient(server.app, base_url="http://127.0.0.1:8600").post("/api/chat/stop", json={"run_id": "c1"}, headers=ORIGIN)
        raise server.mdb.RunCancelled()

    server.mdb.compact_session = stopped_run
    r = client.post(url(sid), json={"run_id": "c1"}, headers=ORIGIN)
    assert r.json() == {"compacted": False, "stopped": True}, r.text
    assert server.ACTIVE_RUN is None and server.HEAVY_LOCK.acquire(blocking=False)
    server.HEAVY_LOCK.release()


@check("y8b. a compaction in flight shows in GET /api/run, and is gone when it ends")
def _():
    import threading
    import uuid

    server, client = fresh_client()
    sid = str(uuid.uuid4())
    server.mdb.get_session = lambda i: {"id": i}
    seen, gate = threading.Event(), threading.Event()

    def slow(i, m):
        seen.set()
        gate.wait(10)
        return {"compacted": True, "covered": 2, "summary_chars": 10}

    server.mdb.compact_session = slow
    out = {}
    t = threading.Thread(
        target=lambda: out.update(r=client.post(f"/api/sessions/{sid}/compact", json={"run_id": "k1"}, headers=ORIGIN))
    )
    t.start()
    assert seen.wait(10)
    got = TestClient(server.app, base_url="http://127.0.0.1:8600").get("/api/run").json()
    assert got["active"] is True and got["kind"] == "compact" and got["session_id"] == sid and got["run_id"] == "k1", got
    gate.set()
    t.join(10)
    assert out["r"].status_code == 200
    assert client.get("/api/run").json() == {"active": False}


@check("y9. a compacted session hands its summary to the prompt builder")
def _():
    server, client = fresh_client()
    import uuid

    server.mdb.summary = {"text": "要約", "upto_id": 3}
    client.post("/api/chat", json={"text": "a", "model": "qwen3:8b", "session_id": str(uuid.uuid4())}, headers=ORIGIN)
    assert server.mdb.prompt_summary == {"text": "要約", "upto_id": 3}, server.mdb.prompt_summary


@check("y10. the chat's rules and the global rules reach the prompt builder and the agent")
def _():
    server, client = fresh_client()
    import uuid

    sid = str(uuid.uuid4())
    server.mdb.global_text = "Answer in English."
    server.mdb.chat_text = {sid: "Use short bullets."}
    client.post("/api/chat", json={"text": "a", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert server.mdb.prompt_instructions == {
        "global": "Answer in English.", "chat": "Use short bullets.", "language_global": "auto", "language_chat": "auto",
    }, server.mdb.prompt_instructions
    client.post("/api/chat", json={"text": "a", "agent_id": "clinical_investigator", "session_id": sid}, headers=ORIGIN)
    ai = getattr(server.studio, "agent_instructions", None)
    assert ai == {
        "global": "Answer in English.", "chat": "Use short bullets.", "language_global": "auto", "language_chat": "auto",
    }, ai


@check("y11. global instructions: read, replace, clear; bad body, too long, wrong type and a missing header are refused")
def _():
    server, client = fresh_client()
    assert client.get("/api/instructions").json() == {"text": "", "language": "auto", "max": 2000}
    ok = client.put("/api/instructions", json={"text": "Always answer in English. 090-1234-5678"}, headers=ORIGIN)
    assert ok.status_code == 200 and "[phone]" in ok.json()["text"] and "090" not in ok.json()["text"], ok.text
    assert server.mdb.global_text.startswith("Always answer in English.")
    assert client.put("/api/instructions", json={"text": ""}, headers=ORIGIN).json()["text"] == ""
    for bad in ({"text": "x" * 2001}, {"text": 5}, {"text": ["a"]}):
        r = client.put("/api/instructions", json=bad, headers=ORIGIN)
        assert r.status_code == 400 and r.json()["error"] == "bad_instructions", (bad, r.text)
    assert client.put("/api/instructions", data="not json", headers=ORIGIN).status_code == 400
    lang = client.put("/api/instructions", json={"text": "", "language": "en"}, headers=ORIGIN)
    assert lang.status_code == 200 and lang.json()["language"] == "en" and server.mdb.global_lang == "en", lang.text
    keep = client.put("/api/instructions", json={"text": "Be brief."}, headers=ORIGIN)
    assert keep.json()["language"] == "en", "a save without a language keeps the stored one"
    for bad in ({"text": "", "language": "fr"}, {"text": "", "language": 1}, {"text": "", "language": ["en"]}):
        r = client.put("/api/instructions", json=bad, headers=ORIGIN)
        assert r.status_code == 400 and r.json()["error"] == "bad_instructions", (bad, r.text)
    assert server.mdb.global_lang == "en", "a refused save changes nothing"
    assert client.put("/api/instructions", json={"text": "x"}).status_code == 403, "needs Origin and X-JJDA"


@check("y12. chat instructions: validated id, 404 for a missing chat, saved and cleared")
def _():
    server, client = fresh_client()
    import uuid

    sid = str(uuid.uuid4())
    url = f"/api/sessions/{sid}/instructions"
    ok = client.put(url, json={"text": "Answer in English."}, headers=ORIGIN)
    assert ok.status_code == 200 and server.mdb.chat_text[sid] == "Answer in English.", ok.text
    assert client.put(url, json={"text": ""}, headers=ORIGIN).json()["text"] == ""
    assert client.put("/api/sessions/not-a-uuid/instructions", json={"text": "x"}, headers=ORIGIN).status_code == 400
    missing = client.put(f"/api/sessions/{server.mdb.MISSING}/instructions", json={"text": "x"}, headers=ORIGIN)
    assert missing.status_code == 404, missing.text
    assert client.put(url, json={"text": "y" * 2001}, headers=ORIGIN).status_code == 400
    assert client.put(url, json={"text": "x"}).status_code == 403
    en = client.put(url, json={"text": "", "language": "ja"}, headers=ORIGIN)
    assert en.status_code == 200 and en.json()["language"] == "ja" and server.mdb.chat_lang[sid] == "ja", en.text
    assert client.put(url, json={"text": "", "language": "fr"}, headers=ORIGIN).status_code == 400
    server.mdb.get_session = lambda i: None if i == server.mdb.MISSING else {"id": i}
    assert client.get(url).json() == {"text": "", "language": "ja", "max": 2000}
    assert client.get(f"/api/sessions/{server.mdb.MISSING}/instructions").status_code == 404


@check("y14. attached files reach the prompt builder and the agent; no attachments, nothing passed")
def _():
    server, client = fresh_client()
    client.post("/api/chat", json={"text": "a"}, headers=ORIGIN)
    assert server.mdb.prompt_attachments == [], server.mdb.prompt_attachments
    server.mdb.attach_docs = [{"name": "f.pdf", "method": "text", "pages": [{"page": 1, "text": "添付の本文"}]}]
    client.post("/api/chat", json={"text": "a"}, headers=ORIGIN)
    assert server.mdb.prompt_attachments == [{"name": "f.pdf", "method": "text", "page": 1, "text": "添付の本文"}]
    client.post("/api/chat", json={"text": "a", "agent_id": "clinical_investigator"}, headers=ORIGIN)
    assert getattr(server.studio, "agent_attachments", None), "the agent path gets them too"


@check("y13. OCR switch: needs an explicit acknowledgement to turn on, turns off at once, status shows it")
def _():
    server, client = fresh_client()
    url = "/api/settings/ocr"
    assert client.put(url, json={"enabled": "yes"}, headers=ORIGIN).status_code == 400
    assert client.put(url, json={}, headers=ORIGIN).status_code == 400
    refused = client.put(url, json={"enabled": True}, headers=ORIGIN)
    assert refused.status_code == 400 and refused.json()["error"] == "ack_required", refused.text
    assert client.put(url, json={"enabled": True, "acknowledge": "true"}, headers=ORIGIN).status_code == 400, "only JSON true"
    assert server.rag.ocr_setting is None, "nothing may change before the acknowledgement"
    on = client.put(url, json={"enabled": True, "acknowledge": True}, headers=ORIGIN)
    assert on.status_code == 200 and on.json() == {"ocr_enabled": True, "ocr_forced": False}, on.text
    assert server.mdb.settings["ocr"] == "1" and server.rag.ocr_setting is True
    assert client.get("/api/status").json()["ocr_enabled"] is True
    off = client.put(url, json={"enabled": False}, headers=ORIGIN)
    assert off.json()["ocr_enabled"] is False and server.mdb.settings["ocr"] == "0"
    assert client.put(url, json={"enabled": False}).status_code == 403


@check("z. /api/status reports the context limit; startup creates the DB schema")
def _():
    server, client = fresh_client()
    with TestClient(server.app, base_url="http://127.0.0.1:8600") as live:  # runs startup handlers
        status = live.get("/api/status").json()
        assert status["context_limit"] == 8192
        assert status["ocr_enabled"] is False, status  # off until the user switches it on in Settings
    assert getattr(server.mdb, "db_ready", False), "server must call mdb.init_db() at startup"


@check("z1. GET /api/sessions?kind= passes the kind; a bad kind is 400; no kind lists everything")
def _():
    server, client = fresh_client()
    r = client.get("/api/sessions?kind=chat")
    assert r.status_code == 200 and r.json()["sessions"][0]["kind"] == "chat", r.text
    assert client.get("/api/sessions?kind=admin").status_code == 400
    client.get("/api/sessions")
    assert server.mdb.list_kinds == ["chat", None], server.mdb.list_kinds


@check("z2. POST /api/sessions takes kind rag or chat; a bad kind is 400 and creates nothing")
def _():
    server, client = fresh_client()
    r = client.post("/api/sessions", json={"title": "t", "kind": "chat"}, headers=ORIGIN)
    assert r.status_code == 200 and server.mdb.kinds == ["chat"], (r.text, server.mdb.kinds)
    bad = client.post("/api/sessions", json={"title": "t", "kind": "x"}, headers=ORIGIN)
    assert bad.status_code == 400 and server.mdb.created == 1
    client.post("/api/sessions", json={"title": "t"}, headers=ORIGIN)
    assert server.mdb.kinds == ["chat", "rag"], server.mdb.kinds


@check("z3. GET /api/sessions/search: needs q and a valid kind; short q is an empty list without a DB call")
def _():
    server, client = fresh_client()
    r = client.get("/api/sessions/search", params={"q": "fall", "kind": "rag"})
    assert r.status_code == 200 and r.json()["results"][0]["snippet"], r.text
    assert server.mdb.searches == [("fall", "rag")]
    assert client.get("/api/sessions/search", params={"q": "f", "kind": "rag"}).json() == {"results": []}
    assert client.get("/api/sessions/search", params={"q": "fall", "kind": "x"}).status_code == 400
    assert client.get("/api/sessions/search", params={"kind": "rag"}).json() == {"results": []}
    assert len(server.mdb.searches) == 1, server.mdb.searches
    long_q = "あ" * 500
    client.get("/api/sessions/search", params={"q": long_q, "kind": "chat"})
    assert len(server.mdb.searches[-1][0]) <= 100, len(server.mdb.searches[-1][0])


@check("z4. Chat mode with no sources still answers (no NO_SOURCES refusal) and says nothing is cited")
def _():
    server, client = fresh_client()
    server.rag.empty = True
    r = client.post("/api/chat", json={"text": "Translate this", "model": "qwen3:8b", "mode": "chat"}, headers=ORIGIN)
    names = [n for n, _ in sse_events(r.text)]
    assert "answer" in names and names[-1] == "done", names
    assert getattr(server.mdb, "ollama_calls", 0) == 1
    answers = [d["text"] for n, d in sse_events(r.text) if n == "answer"]
    assert answers and server.NO_SOURCES_ANSWER not in answers[0], answers
    assert server.mdb.kinds == ["chat"], server.mdb.kinds  # a new session is made as a chat session
    assert server.mdb.prompt_kind == "chat", server.mdb.prompt_kind
    flags = [d.get("general") for n, d in sse_events(r.text) if n == "answer"]
    assert flags == [True], flags  # nothing retrieved, nothing attached: the UI labels it


@check("z5. RAG mode with no sources still refuses (unchanged)")
def _():
    server, client = fresh_client()
    server.rag.empty = True
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "mode": "rag"}, headers=ORIGIN)
    answers = [d["text"] for n, d in sse_events(r.text) if n == "answer"]
    assert answers == [server.NO_SOURCES_ANSWER], answers
    assert getattr(server.mdb, "ollama_calls", 0) == 0
    assert server.mdb.kinds == ["rag"], server.mdb.kinds


@check("z6. Chat mode drops weak hits below the relevance floor and keeps strong ones")
def _():
    server, client = fresh_client()
    weak = [{"id": "p", "score": 0.01, "payload": {"volume": "1", "issue": "01", "page": 1, "article_title": "x", "text": "t"}}]
    server.rag.hybrid_search = lambda *a, **k: weak
    r = client.post("/api/chat", json={"text": "draft", "model": "qwen3:8b", "mode": "chat"}, headers=ORIGIN)
    cites = [d["citations"] for n, d in sse_events(r.text) if n == "citations"]
    assert cites == [[]], cites
    server2, client2 = fresh_client()  # FakeRAG default hit scores 0.82
    r2 = client2.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "mode": "chat"}, headers=ORIGIN)
    cites2 = [d["citations"] for n, d in sse_events(r2.text) if n == "citations"]
    assert len(cites2[0]) == 1, cites2
    assert [d.get("general") for n, d in sse_events(r2.text) if n == "answer"] == [False]
    # an attachment alone also counts as a source
    server3, client3 = fresh_client()
    server3.rag.empty = True
    server3.mdb.attach_docs = [{"id": 1}]
    r3 = client3.post("/api/chat", json={"text": "x", "model": "qwen3:8b", "mode": "chat"}, headers=ORIGIN)
    assert [d.get("general") for n, d in sse_events(r3.text) if n == "answer"] == [False]


@check("z7. An existing session keeps its own kind: the request's mode cannot flip it")
def _():
    server, client = fresh_client()
    rag_id, chat_id = "b4a2c702-7674-4b41-a4f9-79fe1fb911e4", "c5b3d813-8785-4c52-b5a0-80ef2fc022f5"
    server.mdb.session_kind = {rag_id: "rag", chat_id: "chat"}
    server.rag.empty = True
    r = client.post("/api/chat", json={"text": "転倒", "session_id": rag_id, "model": "qwen3:8b", "mode": "chat"}, headers=ORIGIN)
    answers = [d["text"] for n, d in sse_events(r.text) if n == "answer"]
    assert answers == [server.NO_SOURCES_ANSWER], answers  # stayed RAG
    r2 = client.post("/api/chat", json={"text": "hi", "session_id": chat_id, "model": "qwen3:8b", "mode": "rag"}, headers=ORIGIN)
    answers2 = [d["text"] for n, d in sse_events(r2.text) if n == "answer"]
    assert answers2 and answers2[0] != server.NO_SOURCES_ANSWER, answers2  # stayed chat


@check("z8. An unknown mode value is 400 and nothing is stored")
def _():
    server, client = fresh_client()
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "mode": "admin"}, headers=ORIGIN)
    assert r.status_code == 400, r.status_code
    assert server.mdb.created == 0 and server.mdb.appended == []


@check("z9. A session pre-made by the client (title 'New chat', for attachments) is titled from the first message, PII scrubbed")
def _():
    server, client = fresh_client()
    sid = "d6c4e924-9896-4d63-86b1-91f0ad133606"
    server.mdb.session_kind = {sid: "rag"}
    server.mdb.session_title = {sid: "New chat"}
    r = client.post("/api/chat", json={"text": "電話 090-1234-5678 転倒", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert r.status_code == 200
    assert server.mdb.renamed == [(sid, "電話 [phone] 転倒")], server.mdb.renamed
    # a session that already has a real title is left alone
    server2, client2 = fresh_client()
    server2.mdb.session_kind = {sid: "rag"}
    server2.mdb.session_title = {sid: "Waiting-room fall"}
    client2.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert server2.mdb.renamed is None, server2.mdb.renamed


@check("z10. A long first message becomes the full title (up to 80 chars, whole words, ellipsis beyond); CSS clips it")
def _():
    server, client = fresh_client()
    text = "List the technologies and the learning topics mentioned in the attached poster please"
    client.post("/api/chat", json={"text": text, "model": "qwen3:8b"}, headers=ORIGIN)
    assert server.mdb.titles == [text[:80].rsplit(" ", 1)[0] + "…"] or server.mdb.titles == [text], server.mdb.titles
    assert server.mdb.titles[0].startswith("List the technologies and the learning topics mentioned"), server.mdb.titles
    short = "Waiting-room fall of a patient near the door"
    server2, client2 = fresh_client()
    client2.post("/api/chat", json={"text": short, "model": "qwen3:8b"}, headers=ORIGIN)
    assert server2.mdb.titles == [short], server2.mdb.titles


@check("z11. A request may have no text when files are waiting in the chat: it is stored empty, linked to the files, titled from the first file")
def _():
    server, client = fresh_client()
    sid = "d6c4e924-9896-4d63-86b1-91f0ad133606"
    server.mdb.session_kind = {sid: "chat"}
    server.mdb.session_title = {sid: "New chat"}
    # nothing waiting: still refused
    r = client.post("/api/chat", json={"text": "  ", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert r.status_code == 400 and r.json()["error"] == "empty_text", r.text
    r = client.post("/api/chat", json={"text": "", "model": "qwen3:8b"}, headers=ORIGIN)
    assert r.status_code == 400, "no chat yet means no files waiting"
    server.mdb.pending_files = [{"id": 7, "name": "scan.png"}, {"id": 8, "name": "b.pdf"}]
    server.mdb.attach_docs = [{"name": "scan.png", "method": "ocr", "pages": [{"page": 1, "text": "本文"}]}]
    r = client.post("/api/chat", json={"text": "", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    assert (sid, "user", "") in server.mdb.appended, server.mdb.appended
    assert server.mdb.linked == (sid, "msg_1"), server.mdb.linked
    assert server.mdb.renamed == [(sid, "scan.png")], server.mdb.renamed
    assert server.mdb.attach_query and server.mdb.attach_query.strip(), "the files are searched with a default request"
    # with text, the files are linked to that message too
    server2, client2 = fresh_client()
    server2.mdb.session_kind = {sid: "chat"}
    server2.mdb.pending_files = [{"id": 7, "name": "scan.png"}]
    client2.post("/api/chat", json={"text": "要約して", "model": "qwen3:8b", "session_id": sid}, headers=ORIGIN)
    assert server2.mdb.linked == (sid, "msg_1")


@check("z12. Chat accepts the coder model, RAG does not (it falls back to the default); status lists both sets and the RAG recommendation")
def _():
    server, client = fresh_client()
    body = client.get("/api/status").json()
    assert body["models"] == ["qwen3:8b", "qwen2.5:7b"], body
    assert body["chat_models"] == ["qwen3:8b", "qwen2.5:7b", "qwen2.5-coder:7b"], body
    assert body["recommended"] == "qwen3:8b" and body["thinking"] == ["qwen3:8b"], body
    seen = []
    server.mdb.call_ollama = lambda model, *a, **k: seen.append(model) or "1. 回答"
    client.post("/api/chat", json={"text": "コードを書いて", "model": "qwen2.5-coder:7b", "mode": "chat"}, headers=ORIGIN)
    client.post("/api/chat", json={"text": "転倒", "model": "qwen2.5-coder:7b", "mode": "rag"}, headers=ORIGIN)
    client.post("/api/chat", json={"text": "転倒", "model": "llama3:8b", "mode": "chat"}, headers=ORIGIN)
    assert seen == ["qwen2.5-coder:7b", "qwen3:8b", "qwen3:8b"], seen


@check("z13. Effort 'deep' turns thinking on (bigger budget) for a thinking model only; anything else is 'fast'")
def _():
    server, client = fresh_client()
    seen = []
    server.mdb.call_ollama = lambda model, messages, temperature=0.0, timeout=300, **k: seen.append((model, timeout, k)) or "1. 回答"

    def ask(model, effort):
        body = {"text": "転倒", "model": model, "mode": "chat"}
        if effort is not None:
            body["effort"] = effort
        client.post("/api/chat", json=body, headers=ORIGIN)
        return seen[-1]

    def plain(row):  # the streaming callback is checked in z16-z19; here only the switches
        model, timeout, k = row
        return model, timeout, {n: v for n, v in k.items() if n != "on_delta"}

    assert plain(ask("qwen3:8b", "deep")) == ("qwen3:8b", 600, {"think": True, "num_predict": 4000}), seen
    assert callable(seen[-1][2].get("on_delta")), seen  # deep streams its thinking
    assert plain(ask("qwen3:8b", "fast")) == ("qwen3:8b", 300, {}), seen
    assert plain(ask("qwen3:8b", None)) == ("qwen3:8b", 300, {}), seen
    assert plain(ask("qwen3:8b", "max")) == ("qwen3:8b", 300, {}), seen  # unknown value: fast
    assert plain(ask("qwen2.5:7b", "deep")) == ("qwen2.5:7b", 300, {}), seen  # no thinking mode


@check("z14. POST /api/skills/fetch: needs Origin; only a github.com repo URL; returns drafts; errors map to clear codes")
def _():
    import skill_install as si
    server, client = fresh_client()
    assert client.post("/api/skills/fetch", json={"url": "https://github.com/o/r"}).status_code == 403
    r = client.post("/api/skills/fetch", json={"url": "https://evil.example/o/r"}, headers=ORIGIN)
    assert r.status_code == 400 and r.json()["error"] == "bad_url", r.text
    seen = {}

    def find(url, ids):
        seen["args"] = (url, sorted(ids))
        return [{"skill_id": "a_b", "name": "A B"}]

    server.skill_install.find_skills = find
    r = client.post("/api/skills/fetch", json={"url": "https://github.com/o/r"}, headers=ORIGIN)
    assert r.status_code == 200 and r.json() == {"items": [{"skill_id": "a_b", "name": "A B"}]}, r.text
    assert seen["args"][0] == "https://github.com/o/r" and isinstance(seen["args"][1], list), seen

    def fail(code):
        def f(url, ids):
            raise si.SkillInstallError(code)
        return f

    for code, status in (("fetch_failed", 502), ("too_large", 413), ("no_skills", 422), ("bad_zip", 422), ("bad_url", 400)):
        server.skill_install.find_skills = fail(code)
        r = client.post("/api/skills/fetch", json={"url": "https://github.com/o/r"}, headers=ORIGIN)
        assert (r.status_code, r.json()["error"]) == (status, code), (code, r.status_code, r.text)
    assert client.post("/api/skills/fetch", content=b"x", headers=ORIGIN).status_code == 400


@check("z15. A chat request for a session that no longer exists is a 404, not a server error")
def _():
    server, client = fresh_client()
    server.mdb.gone = {"0a1b2c3d-0000-4000-8000-000000000000"}
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b",
                                       "session_id": "0a1b2c3d-0000-4000-8000-000000000000"}, headers=ORIGIN)
    assert r.status_code == 404 and r.json()["error"] == "not_found", (r.status_code, r.text)
    assert server.HEAVY_LOCK.acquire(blocking=False), "lock left held"
    server.HEAVY_LOCK.release()


def _deep_chat(server, client, stub, effort="deep"):
    server.mdb.call_ollama = stub
    r = client.post("/api/chat", json={"text": "転倒", "model": "qwen3:8b", "mode": "chat", "effort": effort}, headers=ORIGIN)
    return sse_events(r.text)


@check("z16. Deep effort streams the thinking as 'thinking' events, then 'answering', then the answer (thinking not in it)")
def _():
    server, client = fresh_client()

    def stub(model, messages, temperature=0.0, timeout=300, on_delta=None, **k):
        on_delta("thinking", "考え")
        on_delta("thinking", "中")
        on_delta("content", "回")
        return "回答"

    ev = _deep_chat(server, client, stub)
    names = [n for n, _ in ev]
    assert names.count("thinking") == 2, names
    assert "".join(d["text"] for n, d in ev if n == "thinking") == "考え中"
    i_think = max(i for i, n in enumerate(names) if n == "thinking")
    i_ans = next(i for i, (n, d) in enumerate(ev) if n == "status" and d.get("stage") == "answering")
    i_answer = names.index("answer")
    assert i_think < i_ans < i_answer, names
    assert dict(ev)["answer"]["text"].startswith("回答"), ev
    assert "考え" not in dict(ev)["answer"]["text"]
    assert names[-1] == "done"
    server.HEAVY_LOCK.acquire(blocking=False) and server.HEAVY_LOCK.release()


@check("z17. Fast effort: no callback is passed and no thinking event is sent")
def _():
    server, client = fresh_client()
    seen = []

    def stub(model, messages, temperature=0.0, timeout=300, **k):
        seen.append(k)
        return "回答"

    ev = _deep_chat(server, client, stub, effort="fast")
    assert "on_delta" not in seen[0], seen
    assert not [n for n, _ in ev if n == "thinking"], ev


@check("z18. Thinking is cut at THINK_STREAM_CAP characters; the answer still arrives")
def _():
    server, client = fresh_client()

    def stub(model, messages, temperature=0.0, timeout=300, on_delta=None, **k):
        for _ in range(15):
            on_delta("thinking", "あ" * 2000)  # 30,000 in all
        return "回答"

    ev = _deep_chat(server, client, stub)
    total = sum(len(d["text"]) for n, d in ev if n == "thinking")
    assert total == server.THINK_STREAM_CAP, total
    assert "answer" in dict(ev)


@check("z19. Ollama failing after some thinking: the thinking stays, then error and the fallback answer")
def _():
    server, client = fresh_client()
    server.mdb.OllamaError = type("OllamaError", (Exception,), {})

    def stub(model, messages, temperature=0.0, timeout=300, on_delta=None, **k):
        on_delta("thinking", "考え")
        raise server.mdb.OllamaError("down")

    names = [n for n, _ in _deep_chat(server, client, stub)]
    assert names.index("thinking") < names.index("error") < names.index("answer"), names
    assert names[-1] == "done"


@check("z20. Stop during thinking: thinking events, then stopped and done, no answer, lock released")
def _():
    server, client = fresh_client()

    def stub(model, messages, temperature=0.0, timeout=300, on_delta=None, **k):
        on_delta("thinking", "考え")
        raise server.mdb.RunCancelled()

    names = [n for n, _ in _deep_chat(server, client, stub)]
    assert "thinking" in names and "stopped" in names and "answer" not in names, names
    assert names[-1] == "done", names
    assert server.HEAVY_LOCK.acquire(blocking=False), "lock left held"
    server.HEAVY_LOCK.release()


@check("z21. A client that drops while the model is still thinking leaves no dangling queue read behind")
def _():
    import asyncio
    import threading
    server, client = fresh_client()
    release = threading.Event()

    def stub(model, messages, temperature=0.0, timeout=300, on_delta=None, **k):
        release.wait(5)  # silent for a while: the generator is parked in its wait
        return "回答"

    async def go():
        gen = server._stream_generation(stub, ("m", []), {}, {})
        reader = asyncio.ensure_future(gen.__anext__())
        await asyncio.sleep(0.05)
        reader.cancel()  # what the framework does when the client goes away
        await asyncio.gather(reader, return_exceptions=True)
        release.set()
        await asyncio.sleep(0.05)
        return [t for t in asyncio.all_tasks() if "Queue.get" in repr(t.get_coro()) and not t.done()]

    assert asyncio.run(go()) == []


@check("z22. POST /api/palette/repair: Origin needed; input validated; asks the model once with the errors; returns only CSS")
def _():
    server, client = fresh_client()
    body = {"id": "sea", "css": "html[data-palette=\"sea\"] { primary: red }", "errors": ["missing --accent"], "tokens": ["accent", "background"]}
    assert client.post("/api/palette/repair", json=body).status_code == 403
    for bad in ({**body, "css": 5}, {**body, "css": ""}, {**body, "css": "x" * 20001}, {**body, "id": "A b"}, {**body, "errors": "x"},
                {**body, "errors": ["e"] * 61}, {**body, "tokens": ["ok", "NOT OK"]}, {**body, "tokens": []}):
        r = client.post("/api/palette/repair", json=bad, headers=ORIGIN)
        assert r.status_code == 400, (bad, r.status_code, r.text)
    assert client.post("/api/palette/repair", content=b"x", headers=ORIGIN).status_code == 400
    seen = {}

    def stub(model, messages, **kw):
        seen["call"] = (model, [dict(m) for m in messages], kw)
        return "Here you go:\n```css\nhtml[data-palette=\"sea\"] { --accent: #123456; }\n```\nDone."

    server.mdb.call_ollama = stub
    r = client.post("/api/palette/repair", json={**body, "model": "not-a-model"}, headers=ORIGIN)
    assert r.status_code == 200 and r.json() == {"css": 'html[data-palette="sea"] { --accent: #123456; }'}, r.text
    model, messages, kw = seen["call"]
    assert model == server.mdb.DEFAULT_MODEL and kw.get("temperature") == 0.0, seen
    text = "\n".join(m["content"] for m in messages)
    assert "missing --accent" in text and "--background" in text and 'data-palette="sea"' in text, text
    assert messages[0]["role"] == "system" and body["css"] not in messages[0]["content"], "user css must not sit in the system prompt"
    assert server.HEAVY_LOCK.acquire(blocking=False), "lock left held"
    server.HEAVY_LOCK.release()


@check("z23. Palette repair failures: Ollama down is 503, empty or oversize reply is 502, a busy server is 409; lock always released")
def _():
    server, client = fresh_client()
    body = {"id": "sea", "css": "a { b: c }", "errors": ["e"], "tokens": ["accent"]}
    server.mdb.OllamaError = type("OllamaError", (Exception,), {})

    def down(*a, **k):
        raise server.mdb.OllamaError("down")

    for stub, status, code in ((down, 503, "model_unavailable"), (lambda *a, **k: "  ", 502, "bad_output"),
                               (lambda *a, **k: "x" * 20001, 502, "bad_output")):
        server.mdb.call_ollama = stub
        r = client.post("/api/palette/repair", json=body, headers=ORIGIN)
        assert (r.status_code, r.json()["error"]) == (status, code), (status, r.status_code, r.text)
        assert server.HEAVY_LOCK.acquire(blocking=False), "lock left held"
        server.HEAVY_LOCK.release()
    assert server.HEAVY_LOCK.acquire(blocking=False)
    try:
        r = client.post("/api/palette/repair", json=body, headers=ORIGIN)
        assert (r.status_code, r.json()["error"]) == (409, "busy"), r.text
    finally:
        server.HEAVY_LOCK.release()


@check("z24. Custom palettes: list, save, overwrite, delete; Origin needed; bad ids and css refused; 50-file cap; stray files ignored")
def _():
    import tempfile
    from pathlib import Path
    server, client = fresh_client()
    tmp = Path(tempfile.mkdtemp())
    server.PALETTE_DIR = tmp / "palettes"  # not created yet: the first save makes it
    assert client.get("/api/palettes").json() == {"items": []}
    css = 'html[data-palette="sea"] { --accent: #123456; }'
    assert client.put("/api/palettes/sea", json={"css": css}).status_code == 403
    assert client.delete("/api/palettes/sea").status_code == 403
    r = client.put("/api/palettes/sea", json={"css": css}, headers=ORIGIN)
    assert r.status_code == 200 and r.json() == {"id": "sea"}, r.text
    assert (server.PALETTE_DIR / "sea.css").read_text() == css
    assert [p.name for p in server.PALETTE_DIR.iterdir()] == ["sea.css"], "no temp file left behind"
    client.put("/api/palettes/sea", json={"css": css + " "}, headers=ORIGIN)
    (server.PALETTE_DIR / "stray.txt").write_text("x")
    (server.PALETTE_DIR / "Bad Name.css").write_text("x")
    (server.PALETTE_DIR / "huge.css").write_text("x" * 20001)
    client.put("/api/palettes/zen-2", json={"css": "b"}, headers=ORIGIN)
    (tmp / "secret.txt").write_text("not a palette")
    (server.PALETTE_DIR / "link.css").symlink_to(tmp / "secret.txt")  # a planted link must not expose another file
    items = client.get("/api/palettes").json()["items"]
    assert [(i["id"], i["css"]) for i in items] == [("sea", css + " "), ("zen-2", "b")], items
    assert all(isinstance(i["modified"], (int, float)) and i["modified"] > 1e9 for i in items), items  # for "keep the newest"
    for bad_id in ("clay", "A", "a b", "-x", "x" * 25, "_t", "a.b"):
        assert client.put(f"/api/palettes/{bad_id}", json={"css": css}, headers=ORIGIN).status_code == 400, bad_id
    assert client.put("/api/palettes/..%2Fevil", json={"css": css}, headers=ORIGIN).status_code in (400, 404)
    assert not (tmp / "evil.css").exists() and not any(tmp.glob("*.css"))
    for bad in ({"css": 5}, {"css": ""}, {"css": "x" * 20001}, {"css": "a\x00b"}, {}):
        assert client.put("/api/palettes/ok", json=bad, headers=ORIGIN).status_code == 400, bad
    assert client.put("/api/palettes/ok", content=b"x", headers=ORIGIN).status_code == 400
    for i in range(46):  # sea, zen-2, huge.css and link.css (valid names) already count: 50 in all after p45
        r = client.put(f"/api/palettes/p{i}", json={"css": "c"}, headers=ORIGIN)
        assert r.status_code == 200, (i, r.status_code, r.text)
    r = client.put("/api/palettes/one-too-many", json={"css": "c"}, headers=ORIGIN)
    assert (r.status_code, r.json()["error"]) == (409, "too_many"), r.text
    assert client.put("/api/palettes/p1", json={"css": "again"}, headers=ORIGIN).status_code == 200, "overwrite is not a new palette"
    assert client.delete("/api/palettes/sea", headers=ORIGIN).json() == {"deleted": "sea"}
    assert not (server.PALETTE_DIR / "sea.css").exists()
    assert client.delete("/api/palettes/sea", headers=ORIGIN).status_code == 404
    assert client.delete("/api/palettes/clay", headers=ORIGIN).status_code == 400


@check("z25. Per-model context window: PUT validates model and value, status lists them, the chat prompt is built for the chosen model")
def _():
    server, client = fresh_client()
    server.mdb.model_ctx = {}
    url = "/api/settings/model-ctx"
    status = client.get("/api/status").json()
    assert status["model_ctx"] == {"qwen3:8b": 8192, "qwen2.5:7b": 8192, "qwen2.5-coder:7b": 8192}, status
    assert status["model_ctx_choices"] == {"qwen3:8b": [4096, 8192, 16384], "qwen2.5:7b": [4096, 8192, 16384, 32768],
                                           "qwen2.5-coder:7b": [4096, 8192, 16384, 32768]}, status
    ok = client.put(url, json={"model": "qwen2.5-coder:7b", "num_ctx": 16384}, headers=ORIGIN)
    assert ok.status_code == 200 and ok.json()["model_ctx"]["qwen2.5-coder:7b"] == 16384, ok.text
    assert client.get("/api/status").json()["model_ctx"]["qwen2.5-coder:7b"] == 16384
    assert client.get("/api/status").json()["model_ctx"]["qwen3:8b"] == 8192, "other models are untouched"
    reset = client.put(url, json={"model": "qwen2.5-coder:7b", "num_ctx": None}, headers=ORIGIN)
    assert reset.status_code == 200 and reset.json()["model_ctx"]["qwen2.5-coder:7b"] == 8192
    ok32 = client.put(url, json={"model": "qwen2.5:7b", "num_ctx": 32768}, headers=ORIGIN)
    assert ok32.status_code == 200 and ok32.json()["model_ctx"]["qwen2.5:7b"] == 32768, ok32.text
    client.put(url, json={"model": "qwen2.5:7b", "num_ctx": None}, headers=ORIGIN)
    for bad in ({"model": "qwen3:8b", "num_ctx": 32768}, {"model": "qwen2.5:7b", "num_ctx": 65536}, {"model": "qwen3:8b", "num_ctx": "8192"}, {"model": "qwen3:8b", "num_ctx": True},
                {"model": "qwen3:8b", "num_ctx": 0}, {"model": "llama3:8b", "num_ctx": 4096}, {"model": "", "num_ctx": 4096},
                {"model": 5, "num_ctx": 4096}, {"num_ctx": 4096}, {"model": "qwen3:8b"}, {}):
        r = client.put(url, json=bad, headers=ORIGIN)
        assert r.status_code == 400, (bad, r.status_code, r.text)
    assert server.mdb.model_ctx == {}, "refused requests change nothing"
    assert client.put(url, content=b"x", headers=ORIGIN).status_code == 400
    assert client.put(url, json={"model": "qwen3:8b", "num_ctx": 4096}).status_code == 403, "needs Origin and X-JJDA"
    assert client.get(url).status_code in (404, 405), "PUT only"
    client.put(url, json={"model": "qwen3:8b", "num_ctx": 4096}, headers=ORIGIN)
    r = client.post("/api/chat", json={"text": "転倒しました", "model": "qwen3:8b"}, headers=ORIGIN)
    assert r.status_code == 200 and server.mdb.prompt_model == "qwen3:8b", getattr(server.mdb, "prompt_model", None)


@check("z26. Per-model auto-compact percentage: PUT validates model and value, status lists them and the allowed range")
def _():
    server, client = fresh_client()
    server.mdb.auto_pct = {}
    url = "/api/settings/model-autocompact"
    status = client.get("/api/status").json()
    assert status["model_autocompact"] == {"qwen3:8b": 0, "qwen2.5:7b": 0, "qwen2.5-coder:7b": 0}, status
    assert status["autocompact_range"] == {"min": 20, "max": 95, "step": 5}, status
    ok = client.put(url, json={"model": "qwen2.5:7b", "percent": 60}, headers=ORIGIN)
    assert ok.status_code == 200 and ok.json()["model_autocompact"]["qwen2.5:7b"] == 60, ok.text
    assert client.get("/api/status").json()["model_autocompact"]["qwen3:8b"] == 0, "other models are untouched"
    off = client.put(url, json={"model": "qwen2.5:7b", "percent": 0}, headers=ORIGIN)
    assert off.status_code == 200 and off.json()["model_autocompact"]["qwen2.5:7b"] == 0
    for bad in ({"model": "qwen3:8b", "percent": 101}, {"model": "qwen3:8b", "percent": 19}, {"model": "qwen3:8b", "percent": 52},
                {"model": "qwen3:8b", "percent": "50"}, {"model": "qwen3:8b", "percent": True}, {"model": "qwen3:8b", "percent": None},
                {"model": "llama3:8b", "percent": 50}, {"model": 5, "percent": 50}, {"percent": 50}, {"model": "qwen3:8b"}, {}):
        r = client.put(url, json=bad, headers=ORIGIN)
        assert r.status_code == 400, (bad, r.status_code, r.text)
    assert server.mdb.auto_pct == {}, "refused requests change nothing"
    assert client.put(url, content=b"x", headers=ORIGIN).status_code == 400
    assert client.put(url, json={"model": "qwen3:8b", "percent": 50}).status_code == 403, "needs Origin and X-JJDA"


@check("z27. Pin a session: PATCH pinned needs a real boolean, Origin and a good id")
def _():
    server, client = fresh_client()
    url = f"/api/sessions/{SID}"
    r = client.patch(url, json={"pinned": True}, headers=ORIGIN)
    assert r.status_code == 200 and server.mdb.pinned == [(SID, True)], (r.status_code, r.text)
    r = client.patch(url, json={"pinned": False}, headers=ORIGIN)
    assert r.status_code == 200 and server.mdb.pinned[-1] == (SID, False)
    for bad in (1, 0, "true", None, [], {}):
        r = client.patch(url, json={"pinned": bad}, headers=ORIGIN)
        assert r.status_code == 400 and r.json()["error"] == "bad_pinned", (bad, r.status_code, r.text)
    assert len(server.mdb.pinned) == 2
    assert client.patch(url, json={"pinned": True}).status_code == 403  # no Origin / X-JJDA
    assert client.patch("/api/sessions/not-a-session-id", json={"pinned": True}, headers=ORIGIN).status_code == 400


def main():
    failed = [name for name, ok, _ in RESULTS if not ok]
    print()
    print(f"{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    if failed:
        print("failed:", ", ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
