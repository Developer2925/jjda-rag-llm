# Zero-Cost Japanese Dental Incident RAG Architecture & Incremental Upload Guide

## 1. Executive Summary & Dataset Scope
To build a Retrieval-Augmented Generation (RAG) system for judging dental clinic/hospital incidents and recommending corrective measures using *The Journal of the Japan Dental Association* (JJDA / 日本歯科医師会雑誌), you must ingest **multiple volumes** rather than relying solely on Volume 79, while supporting **one-click incremental PDF uploads** whenever new issues or volumes are released.

* **Editorial Structure:** Each monthly issue (approx. 60–80 pages) publishes entirely new research, policy updates, and clinical case studies rather than revising older volumes.
* **Why Multiple Volumes Matter:** Medical safety (*Iryō Anzen* / 医療安全) and incident prevention (*Jiko Bōshi* / 事故防止) appear as periodic special features (*Tokushū*) or serialized columns. Ingesting past volumes (e.g., Vol. 75–79) builds a comprehensive case-law knowledge base covering rare clinical emergencies, dropped instruments/aspiration, and non-clinical visitor accidents.
* **Incremental Knowledge Base Updates:** As new monthly issues (e.g., Vol. 79 No. 9+) or future volumes (Vol. 80+) are released, uploading the PDF through the local UI automatically parses, tags, embeds, and appends the new vectors into your existing Qdrant database without rebuilding the entire index.

---

## 2. Target Hardware Optimization (MacBook Air M5, 16GB Unified RAM, 128GB Storage)
Apple Silicon's Unified Memory Architecture allows the GPU and CPU to share the 16GB RAM pool, making local inference fast via Apple's Metal Performance Shaders (MPS) and MLX framework. With **16GB RAM** and **128GB available disk space**, sequential memory management ensures smooth live uploads alongside local LLM inference.

### Resource Budget Allocation
| Component | Storage Footprint | Peak RAM Usage | Optimization Strategy |
| :--- | :--- | :--- | :--- |
| **OS & Python Virtual Env** | ~4–6 GB | ~3–4 GB | Use `venv`; install PyTorch with MPS support (`torch`, `torchvision`). |
| **PDF OCR / Layout Parser** | ~2–3 GB | ~3–4 GB | Unload Ollama from RAM (`ollama stop qwen2.5:7b`) automatically before running OCR on an uploaded PDF. |
| **Embeddings & Reranker** | ~2.5 GB | ~2.0 GB | Use `BAAI/bge-m3` + `BAAI/bge-reranker-v2-m3` in `FP16` mode on Apple MPS. |
| **Local LLM (Ollama / MLX)** | ~5–6 GB | ~6–8 GB | Use 4-bit quantized **7B–9B** models (`qwen2.5:7b` or `gemma2:9b`). Avoid 14B+ models to prevent swap thrashing. |
| **JJDA PDFs, Registry & Qdrant DB** | ~3–8 GB | ~0.5 GB | Store Qdrant on local disk (`path="./qdrant_db"`); track ingested files via SHA-256 hash registry. |
| **Total Estimated Footprint** | **~17–25 GB** | **< 14 GB (Staged)** | Leaves >100 GB free storage and prevents macOS memory pressure. |

---

## 3. System Architecture Overview (With Live PDF Upload Pipeline)

```text
[Existing JJDA PDFs]                  [New Volume / Monthly PDF Upload via UI]
         │                                               │
         └───────────────────────┬───────────────────────┘
                                 ▼
               ┌──────────────────────────────────┐
               │ 0. DEDUPLICATION & STATE MANAGER │
               │    • SHA-256 File Hash Check     │
               │    • Temporarily unloads Ollama  │
               │      to free 16GB Unified RAM    │
               └─────────────────┬────────────────┘
                                 ▼
               ┌──────────────────────────────────┐
               │ 1. JAPANESE LAYOUT PARSING       │
               │    • YomiToku / Docling (MPS)    │
               │    • Preserves columns & tables  │
               └─────────────────┬────────────────┘
                                 ▼
               ┌──────────────────────────────────┐
               │ 2. CHUNKING & ZERO-COST TAGGING  │
               │    • 600–1,000 JP char splits    │
               │    • Auto-extracts Vol/No &      │
               │      Patient vs. Visitor tags    │
               └─────────────────┬────────────────┘
                                 ▼
               ┌──────────────────────────────────┐
               │ 3. INCREMENTAL QDRANT UPSERT     │
               │    • BAAI/bge-m3 Dense + Sparse  │
               │    • Deterministic Chunk IDs     │
               │    • Appends to ./qdrant_db      │
               └─────────────────┬────────────────┘
                                 │
       ┌─────────────────────────┴─────────────────────────┐
       ▼                                                   ▼
[Incident Report Input] ────────────────────► [4. RETRIEVAL & RERANKING]
                                              • Dynamic Latest-Volume Boost
                                              • Hybrid Search (Top 15)
                                              • Cross-Encoder Rerank (Top 5)
                                                           │
                                                           ▼
                                              [5. STRUCTURED JUDGMENT LLM]
                                              • Ollama (qwen2.5:7b)
                                              • Triage, Measures & Citations
```

---

## 4. Zero-Cost Tech Stack ($0.00 Total)

* **PDF Upload & Web UI:** **Streamlit** (`st.file_uploader`)—provides a local browser interface with both an **Incident Judgment Chat** tab and a **Knowledge Base Upload Manager** tab.
* **PDF Layout & Japanese OCR:** **YomiToku** (built specifically for Japanese multi-column documents, vertical/horizontal text, and complex tables) or **Docling** (IBM open-source layout parser). Both run natively on Apple Silicon MPS.
* **Orchestration:** **LlamaIndex** or **LangGraph** (MIT License) for managing hybrid retrieval pipelines and structured prompt workflows.
* **Japanese Morphological Analyzer:** **SudachiPy** + `sudachidict_core` (Apache 2.0) to accurately tokenize compound Japanese dental and medical terms.
* **Embedding Model:** **BAAI/bge-m3** (MIT License) via Hugging Face—generates both dense semantic vectors and sparse lexical weights in a single pass.
* **Vector Database:** **Qdrant (Local Disk Mode)** (Apache 2.0)—runs directly inside Python (`QdrantClient(path="./qdrant_db")`) with zero Docker overhead and native incremental `upsert()`.
* **Reranker:** **BAAI/bge-reranker-v2-m3** (Apache 2.0)—cross-encoder model that filters the top 15 retrieved chunks down to the 5 most clinically relevant protocols.
* **Local Reasoning LLM:** **Ollama** running **`qwen2.5:7b`** (strongest Japanese technical/clinical reasoning in the 7B class) or **`gemma2:9b`**.

---

## 5. Incremental PDF Ingestion Design (Drag-and-Drop New Volumes)

To make adding a new JJDA volume or monthly issue seamless and safe on a 16GB MacBook Air:

### A. File Deduplication & Deterministic IDs
* **SHA-256 Hash Check:** When a user uploads a PDF via Streamlit, compute its SHA-256 checksum and check a local `ingested_registry.json` file. If the exact file was already indexed, skip processing immediately.
* **Deterministic Point IDs:** Generate Qdrant point IDs using `uuid5(NAMESPACE_DNS, f"{file_hash}_{chunk_index}")`. If you re-ingest an updated file, `client.upsert()` cleanly overwrites existing chunks without creating duplicates.
* **Delete / Rollback Support:** Because every chunk stores `source_file` and `volume` in its Qdrant payload, you can delete an entire volume or issue from the UI in one click (`FilterSelector` on `source_file`) if needed.

### B. Automatic Volume Detection & Dynamic Recency Boosting
* **Auto-Extract Volume Metadata:** Parse the uploaded filename (e.g., `JJDA_Vol80_No01.pdf`) AND scan the first two parsed pages via regex (`第(\d+)巻\s*第(\d+)号`) to automatically detect the `volume` and `issue` numbers—even if the file is named `document.pdf`.
* **Dynamic Latest-Volume Priority:** Instead of hardcoding `volume == 79`, query the highest `volume` number currently stored in `ingested_registry.json` (`max_volume`). Automatically apply a slight retrieval score boost to chunks matching `volume == max_volume` so newly uploaded volumes immediately take priority for regulatory/policy rules.

### C. Safe 16GB RAM Swapping During Live Uploads
Running `YomiToku` OCR + `bge-m3` embeddings while `qwen2.5:7b` is loaded in Unified Memory can push RAM usage past 16GB. Automate memory handoff inside the upload button handler:
1. Run `subprocess.run(["ollama", "stop", "qwen2.5:7b"])` to immediately free ~5.5 GB of Unified RAM.
2. Execute `YomiToku` layout parsing -> Markdown chunking -> `bge-m3` embedding -> Qdrant `upsert()`.
3. Call `gc.collect()` and `torch.mps.empty_cache()` to release PyTorch MPS memory.
4. Update `ingested_registry.json` and display a success banner in Streamlit (`"Vol. 80 No. 1 indexed: 142 clinical chunks added"`).

---

## 6. Major Implementation Steps & Best Practices

### Step 1: Document Triage & Layout Parsing
* **Filter Noise:** Skip non-clinical sections (advertisements, regional dental association event notices) during Markdown conversion to keep the vector index clean.
* **Archive Markdown:** Save extracted Markdown files under `./data/markdown/VolXX_NoYY.md` so re-indexing never requires re-running OCR.

### Step 2: Zero-Cost Rule-Based Metadata Enrichment
Use deterministic Python keyword rules during ingestion:
* **Affected Party (`affected_party`):**
  * Tag `visitor` if text matches: `来院者`, `付添`, `保護者`, `待合室`, `駐車場`, `転倒`.
  * Tag `patient` if text matches: `患者`, `誤飲`, `誤嚥`, `アナフィラキシー`, `偶発症`, `抜歯`, `麻酔`.
  * Tag `staff` if text matches: `針刺し`, `切創`, `職業感染`, `スタッフ`.
* **Incident Category (`incident_type`):** Map keywords to categories such as `systemic_emergency` (全身偶発症), `aspiration_ingestion` (誤飲・誤嚥), `facility_accident` (施設内事故), or `infection_control` (院内感染対策).

### Step 3: Structure-Aware Japanese Chunking
* **Chunk Size:** Set target chunk size to **600–1,000 Japanese characters** with a **100–150 character overlap**.
* **Table Integrity:** Keep emergency dosage tables, triage flowcharts, and safety checklists intact within a single chunk.

### Step 4: Constrained Clinical Judgment Generation
Configure the LLM with `temperature=0.0` and a strict system prompt requiring structured output:
1. **Incident Classification & Affected Party:** (Patient vs. Visitor; Clinical vs. Facility; Near-Miss vs. Adverse Event).
2. **Immediate Measures (初動対応):** Step-by-step chairside/facility actions based strictly on retrieved JJDA text.
3. **Communication & Reporting (説明と報告):** Guidance on explaining the event to patients/visitors and required reporting workflows.
4. **Preventive Countermeasures (再発防止策):** System and checklist improvements from JJDA case analyses.
5. **Mandatory Citations:** Exact Volume, Issue, Page number, and Article Title. If no relevant protocol exists in the indexed volumes, the model must explicitly state insufficient evidence rather than guessing.

---

## 7. Quickstart Environment Setup (macOS Apple Silicon)

```bash
# 1. Create a clean project directory structure
mkdir -p jjda-incident-rag/data/{pdfs,markdown} && cd jjda-incident-rag
python3 -m venv .venv
source .venv/bin/activate

# 2. Install PyTorch (MPS enabled) and core RAG dependencies
pip install --upgrade pip
pip install torch torchvision
pip install yomitoku docling
pip install llama-index qdrant-client FlagEmbedding sudachipy sudachidict_core streamlit

# 3. Install Ollama (via Homebrew) and pull a 16GB-RAM-friendly Japanese-capable model
brew install ollama
ollama serve &
ollama pull qwen2.5:7b
```

---

## 8. Key Operational Safeguards
* **Storage Maintenance (128GB Disk):** After a newly uploaded PDF is successfully parsed to Markdown and upserted into Qdrant, you can either keep the PDF in `./data/pdfs/` (approx. 15–30 MB per issue) or archive older PDFs to external storage while retaining the lightweight Markdown and Qdrant database.
* **Data Privacy (APPI Compliance):** Because Ollama and Qdrant run 100% locally on your MacBook Air with zero internet calls, sensitive clinic incident details never leave your device. Still, avoid entering real patient names into queries as a standard operational habit.

---
*This is for informational purposes only. For medical advice or diagnosis, consult a professional. AI responses may include mistakes.*
