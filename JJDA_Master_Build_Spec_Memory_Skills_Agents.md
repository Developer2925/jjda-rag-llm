# JJDA Dental Incident RAG — Master Build Specification (Memory Management + Skills & Agent Studio)

> **Target Environment:** MacBook Air M5 (16GB Unified RAM, 128GB SSD) | **Cost:** $0 (100% Local & Offline)  
> **Intended Use:** Paste this `.md` file directly into **Claude Code** or **OpenCode** inside your project folder (`~/jjda-rag/`) to generate and verify the complete local application.

---

## 1. Objective & System Overview

Build a complete, 100% offline, zero-cost **Japanese Dental Incident Judgment & Safety Management RAG Application** (`app.py` and `requirements.txt`) grounded in *The Journal of the Japan Dental Association* (`日本歯科医師会雑誌` / JJDA PDFs, starting with Volume 79 and supporting incremental uploads of future and past volumes).

The application must support:
1. **Multi-Turn Incident Chat & Multi-Session Persistence** (`st.chat_message` + SQLite `./chat_sessions.db`).
2. **Two-Layer Memory Management** (Conversation Context Window management + 16GB Apple Silicon Unified RAM lifecycle management).
3. **Visual Skills Studio (`./skills/*.json`)** to create, edit, and run specialized clinical prompt & retrieval presets via the UI.
4. **Visual Sequential Agent Builder (`./agents/*.json`)** to chain multi-step investigation, clarification, skill execution, and citation-auditing pipelines via the UI.
5. **Incremental PDF Ingestion Manager** (`YomiToku` Japanese layout OCR + `BAAI/bge-m3` hybrid vectors + `BAAI/bge-reranker-v2-m3` + local disk Qdrant).

---

## 2. Lean Dependencies & Privacy Guardrails

### `requirements.txt` (Exact 8 Packages — No Unused Bloat)
Do **not** include `docling`, `sudachipy`, or `sudachidict_core`. Use `yomitoku` for Japanese layout OCR and `BAAI/bge-m3`'s native dense + sparse lexical weights for hybrid retrieval:

```text
torch
torchvision
yomitoku
qdrant-client
FlagEmbedding
einops
accelerate
streamlit
```

### Security & APPI Clinical Privacy Rules
- **Localhost Only:** Launch Streamlit bound strictly to loopback (`streamlit run app.py --server.address 127.0.0.1`).
- **Pre-Prompt PII Scrubber:** Apply regex masking to strip Japanese phone numbers (`0\d{1,4}-\d{1,4}-\d{4}`), postal codes (`〒?\d{3}-\d{4}`), and email addresses from user inputs before sending prompts to Ollama or saving to SQLite.
- **Zero External API Calls:** All OCR, embedding, reranking, vector search, session persistence, and LLM inference must execute 100% locally.

---

## 3. Two-Layer Memory Management Specification (Critical)

### Layer A: Conversation Context & Retrieval Memory (For Higher Output Accuracy)
1. **SQLite Multi-Session Database (`./chat_sessions.db`):**
   - Tables: `sessions(id, title, affected_party, created_at, updated_at)` and `messages(id, session_id, role, content, mode_used, model_used, citations_json, trace_json, created_at)`.
   - Sidebar controls: **"+ New Incident Case"**, session switcher list, inline session rename, and session delete.
   - Render the full conversation history in `st.chat_message`, including expandable **JJDA Citations** and **Agent Step Trace** accordions under each assistant message.
2. **Anchor + Sliding Window Prompting:**
   - Never pass unbounded chat history into Ollama. Build every prompt using:
     1. **System Role & Active Skill/Agent Instructions** (`temperature: 0.0`).
     2. **Pinned Anchor Turn (Message #1):** Always include the first user message describing the core incident (affected party: `patient` / `visitor` / `staff`, symptoms, clinical procedure/location) so core context never drifts.
     3. **Sliding Window (Last 4 Messages):** Include only the most recent 2 user turns and 2 assistant turns (`messages[-4:]`).
     4. **Grounded JJDA Context:** Inject the Top-5 reranked passages retrieved for the current turn.
3. **Context-Aware Follow-Up Retrieval Query:**
   - On Turn #1, embed the user's incident description directly.
   - On Turn #2+, synthesize the retrieval query as `f"{first_user_message}\n追加質問: {latest_user_message}"` before querying Qdrant so short follow-ups (e.g., *"投薬量は？"* or *"保健所への報告は必要？"*) retrieve accurate clinical protocols.
4. **Structured Output Enforcement:**
   - On initial incident assessments, enforce 5 standardized Japanese sections:
     1. `1. インシデント分類・重症度評価` (Classification & Severity)
     2. `2. 初動対応・救急処置` (Immediate First-Aid / Emergency Actions)
     3. `3. 患者・来院者対応および報告義務` (Patient/Visitor Communication & Reporting Duties)
     4. `4. 再発防止策` (Preventive Countermeasures)
     5. `5. 参照文献` (Exact JJDA Volume, Issue, Page, and Article Title)
   - On follow-up turns, respond concisely with direct answers and exact JJDA citations.

### Layer B: 16GB Unified RAM & Apple Silicon MPS Lifecycle Management
1. **Local Ollama Controls (`qwen2.5:7b` & `gemma2:9b`):**
   - Support switching between `qwen2.5:7b` (default) and `gemma2:9b` in the sidebar.
   - Pass `"options": {"num_ctx": 8192, "temperature": 0.0}` and `"keep_alive": "5m"` on every Ollama HTTP request (`http://localhost:11434/api/chat`) to cap KV cache growth and automatically release RAM after 5 minutes of inactivity.
   - Keep `OLLAMA_MAX_LOADED_MODELS=1` so `qwen2.5:7b` and `gemma2:9b` never reside in Unified RAM simultaneously.
2. **Singleton Embedding & Reranker Caching:**
   - Load `BAAI/bge-m3` and `BAAI/bge-reranker-v2-m3` once in `FP16` via `@st.cache_resource` so switching sessions or tabs never duplicates ~2.8 GB of model weights in RAM.
3. **Pre-OCR RAM Handoff & Post-Ingestion Cleanup:**
   - Before initializing `yomitoku` during PDF upload:
     1. Run `subprocess.run(["ollama", "stop", m], check=False)` for both `qwen2.5:7b` and `gemma2:9b` to free ~6 GB of Unified RAM.
     2. Process PDF pages and compute `bge-m3` dense + sparse embeddings in small batches (`batch_size=16`).
     3. Immediately after Qdrant upsert completes, delete temporary OCR/embedding variables, run `gc.collect()`, and call `torch.mps.empty_cache()` (when `torch.backends.mps.is_available()`).
4. **Sidebar Hardware Guard Widget:**
   - Display live loaded Ollama models (`ollama ps`), a one-click **"🧹 Free LLM RAM"** button (`ollama stop`), and remaining free SSD storage (`shutil.disk_usage(".")`).

---

## 4. Visual Skills & Sequential Agent Studio Specification

Store all user-created and default configurations as human-readable JSON files in `./skills/` and `./agents/` so clinic staff can manage them visually in the UI or edit them directly on disk.

### Tab 2: Skills Studio (`🧩 スキル作成・管理` — `./skills/*.json`)
Provide a visual form to **Create, Edit, Duplicate, and Delete** Skills with these schema fields:
- `skill_id` (slug, e.g., `emergency_triage`)
- `name` (display name, e.g., `初動トリアージ (Emergency Triage)`)
- `description` (short summary of when to use)
- `affected_party_filter` (`"all"`, `"patient"`, `"visitor"`, or `"staff"`)
- `recency_boost` (float `0.0`–`0.30`; boosts scores of chunks from the highest indexed `volume` number)
- `system_instructions` (custom Japanese behavioral rules)
- `output_template` (required Markdown headings or script structure)

**Auto-Seed 4 Default Skills on First Run (if `./skills/` is empty):**
1. `emergency_triage` (`初動トリアージ`): Prioritizes immediate chairside airway, vitals, and emergency drug steps in concise numbered bullets before administrative steps.
2. `visitor_facility_safety` (`来院者・施設事故対応`): Filters to `affected_party="visitor"`, focusing on waiting room/facility hazards, non-patient first aid, and premises liability records.
3. `patient_communication` (`患者・家族説明スクリプト`): Generates polite, empathetic Japanese (*keigo*) explanation and apology scripts grounded in JJDA patient-response guidance.
4. `incident_report_drafter` (`インシデント報告書作成`): Converts the active chat session into a structured Japanese Dental Incident Report (`ヒヤリ・ハット・医療事故報告書`) ready to copy-paste.

### Tab 3: Sequential Agent Builder (`🤖 エージェント作成・管理` — `./agents/*.json`)
Provide a visual workflow builder to **Create, Edit, and Delete** multi-step sequential Agents with these schema fields:
- `agent_id` & `name`
- `description`
- `max_retrieval_loops` (integer `1`–`3`)
- `steps` (ordered list of 2–4 sequential steps):
  - **`clarify_missing_facts`**: Inspects Turn #1; if critical clinical context (e.g., patient age, drug name, airway status, visitor injury mechanism) is missing, asks 2–3 targeted clarifying questions and pauses execution until the user replies.
  - **`multi_query_search`**: Uses the active Ollama model to decompose the incident into 2–3 targeted Japanese search queries (e.g., clinical emergency + legal reporting), runs hybrid Qdrant search for each, deduplicates chunks, and reranks with `BAAI/bge-reranker-v2-m3`.
  - **`execute_skill`**: Executes any saved Skill from `./skills/*.json` against the gathered JJDA evidence.
  - **`safety_citation_auditor`**: Runs a final verification pass with `temperature: 0.0` comparing the drafted response against the retrieved JJDA chunks, removing any ungrounded clinical claims and verifying Volume/Issue/Page citations.

**Auto-Seed 2 Default Agents on First Run (if `./agents/` is empty):**
1. `clinical_investigator_auditor` (`徹底調査＆引用監査エージェント`): `multi_query_search` → `execute_skill` (`emergency_triage`) → `safety_citation_auditor`.
2. `rca_clarifier_reporter` (`原因分析インタビュー＆報告書作成エージェント`): `clarify_missing_facts` → `multi_query_search` → `execute_skill` (`incident_report_drafter`).

**16GB RAM Safety Rule for Agents:** All agent steps must execute **strictly sequentially** using a single Ollama model per run, displaying live progress inside `st.status("エージェント実行中...", expanded=True)`.

---

## 5. Tab 4: Knowledge Base & Incremental PDF Upload (`📚 新規巻号PDFアップロード`)

- **Drag-and-Drop Multi-PDF Uploader:** Accepts new monthly issues or full volumes (e.g., Vol. 79, Vol. 80, or past volumes).
- **SHA-256 Deduplication:** Compute file SHA-256 hash before parsing; skip if already indexed unless user checks *"Force Re-index"*.
- **Automatic Volume/Issue Extraction:** Parse `volume` and `issue` from filename (`Vol79_No04`) or Japanese cover header regex (`第(\d+)巻\s*第(\d+)号`), with manual override inputs in the UI.
- **Structure-Preserving Japanese Chunking:** Convert pages to Markdown via `yomitoku` (preserving tables and multi-column reading order), split by Markdown headers (`#`, `##`) into **600–1,000 Japanese character** chunks with **120-character overlap**, and tag `affected_party` (`patient`, `visitor`, `staff`) via Japanese keyword rules.
- **Hybrid Qdrant Indexing (`./qdrant_db`):** Store both dense (`1024`-dim cosine) and sparse (`lexical_weights`) vectors from `BAAI/bge-m3` with deterministic UUIDv5 point IDs (`sha256 + chunk_index`).
- **Volume Management Table:** List all indexed volumes/issues, chunk counts, and a one-click **"Delete Volume"** button.

---

## 6. Verification Checklist for Coding Agent

Before finishing, verify:
1. `python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt` completes with zero errors.
2. `ollama list` confirms `qwen2.5:7b` (and optionally `gemma2:9b`) is available locally.
3. Launching `streamlit run app.py --server.address 127.0.0.1` renders all 4 tabs cleanly, seeds default Skills & Agents, persists multi-session chat in SQLite, and executes PDF ingestion with automatic Ollama RAM unloading.
