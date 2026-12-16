# Decision log (JJDA RAG)

## 1. Security review fixes + grounding check (2026-12-15)
Review: inline static review of the OpenCode-built code (subprocess, network, SQL, uploads, file deletion, ids, offline stub, Streamlit config). No high/medium findings. Network use is localhost:11434 only; subprocess uses list args with a fixed model list; SQL is parameterized.

Findings and fixes (tests first: `test_hardening.py`, 9 of 10 failed before the fix):
1. LOW `ID_PATTERN` used `re.match` + `$`, which accepts a trailing newline. Fixed: `fullmatch`, new `is_valid_id()` in studio_engine.py.
2. LOW data files were 0644/0755. Fixed: `memory_db.harden_paths()` / `harden_runtime_data()` (dirs 0700, files 0600, no symlink following); `os.umask(0o077)` at boot; called after boot and after every PDF ingest; stored PDFs 0600. Existing data hardened.
3. LOW PDF check looked only at the first 5 bytes. Fixed: the PDF is opened with pypdfium2 before it is stored; unreadable files and files over 1500 pages are rejected. Limit: this is the same parser the OCR uses, so a hostile PDF still reaches a PDF parser. Only upload PDFs you trust.
4. SAFETY (not appsec) The citation auditor was a model asking itself and let an ungrounded drug name through. Added a deterministic check `memory_db.grounding_report/grounding_notice`: citations (Vol/No/page, 第x巻第y号) must match a retrieved passage; dose-like numbers and katakana terms (4+ chars, minus a small generic list) must appear in the retrieved passages. Anything else is appended to the answer as a "要確認" warning (chat and agent paths). Limits: matches words only; kanji drug names and wrong-but-present facts are not caught; expect some false warnings.

Verification: `test_hardening.py` 10/10; `smoke_test.py` 8/8 (re-run after the changes, real qwen3:8b call and AppTest); all 5 modules compile.
Not covered: real JJDA PDF, UI click paths, dependency CVEs, full six-phase audit.

## 2. Chat-assistant UI, English first, icons (2026-12-15)
- User asked for a Kimi-style chat UI, English first, icons instead of emojis, HeroUI for components. Design reference only: no logo, name or assets copied.
- Done: `.streamlit/config.toml` light theme + toolbarMode minimal; `.streamlit/chat.css` (static, loaded with st.html; no user text in HTML); app.py rebuilt: sidebar (brand, New chat, Recent list, Workspace nav, Chat options, Settings), centred 780px column, hero + 3 example prompts when a chat is empty, user grey bubbles / plain assistant text, docked rounded input, disclaimer line under the input. Tabs replaced by sidebar views so the chat input can dock. Sessions are created on the first message (no empty chats).
- English first: `tr(en, ja)` with a Language switch (English default, 日本語). Model answers stay Japanese (sources and the 5-heading format are Japanese). Engine messages (rag/studio/memory_db) are still Japanese.
- Icons: Streamlit Material icons (`:material/...:`) on buttons, nav and expanders; emoji removed from the UI. Deviates from the original spec tab names that had emoji (user request).
- HeroUI: it is a React library and cannot be used inside Streamlit. Used the HeroUI MCP only for design tokens (accent oklch(0.6204 0.195 253.83), 8px radius, 12px field radius). A real HeroUI front end would mean a React + Python API rewrite.
- Bug found in review: a blanket font-family rule broke the Material icon font (icons rendered as text). Fixed by limiting the rule to text elements.
- Verified: AppTest across the four views and both languages, no exceptions; hardening tests 10/10; screenshot of the empty chat. Not verified: a full chat turn with a real answer in the new layout, mobile width, dark mode.
- Backup of the previous UI: legacy/app_v2_before_ui.py.bak

## 3. UI polish (Kimi-style home)
- Composer card now targets `[data-testid="stForm"]` (st.form gets no `st-key-*` class; only widgets inside do).
- Nav/session rows: inner `button > div` set to flex-start (Streamlit centres it by default).
- Chips wrap text at 12.5px instead of ellipsis.
- Stack: Streamlit 1.68 + static CSS + Material icons. No React/HeroUI at runtime (tokens only). Rewrite to React+FastAPI needed for true HeroUI.
- Not verified: mobile width, dark mode, full chat turn in the new layout.

## 4. React UI (web/) and HeroUI-only exceptions (2026-12-15)
- New front end in `web/` (React 19, Vite, Tailwind 4, HeroUI v3), served by `server.py` (Starlette, 127.0.0.1:8600). Design source: `web/design/` (Figma "JJDA Assist UI"). Streamlit `app.py` is untouched and still runs on its own port.
- Rule: every interactive or visual element is a HeroUI component; layout is Tailwind on plain div/nav/main/section/header. Approved className exceptions, all token-based (no hex in components):
  1. `rounded-*` radii: composer card 20px, chips 12px, send button 10px, segmented toggle 8px / 6px segments (HeroUI defaults are pill-shaped and do not match the design).
  2. Inside the composer only: TextArea and Select triggers get `border-0 bg-transparent shadow-none` (and `resize-none`) so the composer reads as one card.
  3. Segmented toggle (Settings): selected segment `bg-surface text-foreground` on a `bg-default` track, instead of the accent-tinted default. Needs `rounded-md!` to beat the group's first/last-child radius rule.
  4. Composer card: `border border-[var(--border)]` (token, not in the original list) and a scoped `--surface-shadow` variable on its wrapper; global `--surface-shadow` stays `none`.
  5. Hover-reveal visibility/opacity.
- Language and theme live on a Settings screen (sidebar footer row), not in the sidebar. The Settings layout is not in Figma yet.
- `/api/status` returns only `qwen3:8b` and `qwen2.5:7b` (`SELECTABLE_MODELS`); other installed models (coder etc.) are hidden from the UI.
- Known diff: active nav row uses `variant="secondary"` and shows accent-coloured text; design says `--default` fill only.
- Not built yet: Chat, Skills, Agents, Library screens.

## 5. Security audit of server.py and web/src (2026-12-15, guidance mode, inline, no agents)
Audited: `server.py` in full (middleware, all routes, SSE, upload, static mount), `web/src` sinks (no innerHTML/eval/dangerouslySetInnerHTML; only fetch to same-origin /api; localStorage holds theme and language only), `npm audit --omit=dev` (0 vulnerabilities). Tests first: `test_server.py` m-p failed before the fixes; now 16/16. `test_hardening.py` 10/10.

Findings and fixes:
1. MEDIUM PII in session title. A new session's title was built from the raw first message, so a phone number or e-mail masked in the message body was stored in clear in `chat_sessions.db` and shown in the sidebar. Fixed: title from the scrubbed text (test m). Limit: `scrub_pii` still does not detect names, birth dates, patient IDs.
2. MEDIUM `HEAVY_LOCK` leak. The lock was released in the stream generator's `finally`; if the client dropped before the first chunk the generator never started, the lock was never released and every later chat/upload got 409 until restart. Reproduced at ASGI level (test n). Fixed: `LockedStream` response releases the lock in `__call__`'s `finally`. Chat and upload use it.
3. LOW malformed JSON on any POST/PUT/PATCH raised a 500. Now 400 `bad_json` (test o).
4. LOW chat text had no length cap. Added `MAX_CHAT_CHARS = 20000` -> 400 `too_long` (test o).
5. LOW CSP lacked `base-uri`, `form-action`, `object-src`. Added `'none'` for each (test p).

Open items / accepted:
- No authentication. Any local process or local user can call the API on loopback. Browser-origin attacks are blocked (Host allowlist, Origin + `X-JJDA` on non-GET, no CORS). Fine for a single-user Mac; revisit if the Mac is shared.
- Upload buffers the whole file in memory before the 50 MB check when Content-Length is absent (local callers only).
- CSP keeps `style-src 'unsafe-inline'` (React inline styles, HeroUI). No script inline.
- The generation thread keeps running after a client disconnect while the lock is released (one stray Ollama call at most).
- Not covered: studio_engine / rag_engine / memory_db internals beyond the call surface, the OpenCode-side tooling, dependency licences, the Chat/Library screens (not built yet), live Ollama run.

## 6. Screens built by Claude directly (2026-12-15)
User asked to stop depending on OpenCode. Built from the Figma exports in `web/design/`: Chat (thread, Skeleton + elapsed seconds, Alerts for offline/busy/failed, Source drawer with Meter), Library (drop zone, 5-step upload stepper, volume table grouped by volume, delete with AlertDialog), Skills and Agents (list + form, shared `StudioPage`), sidebar Recent list with Dropdown + AlertDialog delete, Settings, mobile menu (left Drawer under 768px), Toast provider. All HeroUI components; one native element (hidden `input type=file`).

Deviations from the Figma mock (the mock cannot be followed literally):
- Citation chips sit under the whole answer ("Sources"), not under each section: the API returns one citation list per answer, not per section.
- Source drawer shows page, affected party (added to the citation payload), relevance and passage. "Indexed" date is dropped: the payload does not carry it.
- Skill/agent IDs use `[a-z0-9_]` (engine rule). The mock showed hyphens.
- Skills form also has Description and Output template (required by the engine, absent in the mock). Agents: the step editor has no design; ordering by arrow buttons; no per-agent model (engine has none).
- Active nav/recent row: `bg-default text-foreground` (token classes) instead of the accent-coloured secondary variant.
- Suggestion chips now fill the composer with full Japanese prompts (before they inserted the English label).

Bugs found while testing the real app, fixed test first (`test_server.py` now 19 checks):
1. HIGH-impact: every `/api/agents` route returned 500: `studio_engine.duplicate_agent` did not exist. Added it (check r asserts the real module has every function the routes call).
2. `POST /api/{skills,agents}/{id}/duplicate` without an id generated `id-xxxx` (hyphen), which the engine rejects, so Duplicate always failed. Now `id_xxxx` (check q). The fakes accepted hyphens, so they hid it; fakes now use the real pattern.
3. SAFETY: with no retrieved sources the server still asked the local model, which invented guidance and a journal reference (seen live on an empty index). Now no sources -> no model call, fixed Japanese "該当するJJDA資料が見つかりませんでした" answer (check s). Retrieval errors take the same path.

Security re-check (inline, guidance mode) of the new code: react-markdown renders answers with `a` and `img` disallowed (PDF text can steer the model; CSP already blocks external images); no raw HTML plugin; no dangerouslySetInnerHTML; uploads go same-origin with `X-JJDA`; `npm audit --omit=dev` 0. Not covered: live OCR upload of a real PDF (user-side test), Skills/Agents save/duplicate/delete against the real files (only list and render were exercised in the browser), screen-reader pass, mobile layout.

## 7. PDF text-layer path, OCR only for scans (2026-12-16)
Why: yomitoku 0.16.3 (code and weights) is CC BY-NC-SA 4.0, non-commercial; commercial use needs a separate MLism licence (pip metadata; MLism commercial-use guideline). Running locally does not change that, the use does. The JJDA volume the user supplied (JJDA_2026_09_079.pdf, 64 pages) has a selectable text layer.

Decision: `rag_engine.load_pages` = `extract_text_layer` (pypdfium2, already a dependency) first; `ocr_pdf` only if fewer than 80% of pages carry text (a scan) or the file cannot be read. yomitoku is imported lazily, so a text-layer PDF never loads it (checked: not in `sys.modules`). Real volume: 63/64 pages, 111 chunks, 0.45 s instead of OCR minutes. Page numbers stay true (blank pages are skipped, not renumbered). Running page header of 日本歯科医師会雑誌 is substituted out (it is glued to body text in both odd and even page layouts, with a U+2212 minus variant on one page).

Tests: `test_text_layer.py` 8 checks (text pages, scan fallback, mixed pages, line joining, load_pages never calls OCR for text, corrupt file, header removal, hostile input). Hardening 10/10, server 19/19.

Security audit (inline, guidance mode, diff only):
- Found and fixed: the first header regex used unbounded `\d+` before the literal, quadratic on long digit runs (measured 1.2 s at 20k digits, 4x per doubling, about 11 s at 60k). All quantifiers bounded; 240k digits now 0.01 s (check h).
- Fixed: PDF handle was not closed after extraction.
- Unchanged surface: PDF size/page limits, file-type check and storage are the existing upload path; unreadable PDFs return None and the OCR path reports the error.
- Open, new in kind: a text layer can hold invisible text (white or hidden) that OCR would never read, so hidden instructions could be indexed. Mitigations already in place: the model has no tools, prompt marks sources as data, answers must cite sources, markdown renders with links/images disabled. Not mitigated: hidden text still reaches retrieval. Accepted for staff-supplied journals; revisit if PDFs come from outside.
- Limits: running-header regex is specific to 日本歯科医師会雑誌 (other journals keep their headers, harmless noise); headings without 。 merge into the next line, so `article_title` falls back to `p.N`; the UI stepper still labels the step "OCR".
- Not covered: a full ingest to Qdrant of the real PDF, retrieval quality on it, scanned PDFs (still need yomitoku or another engine, and the licence question stays for those).

### 7a. Follow-up to entry 7 (2026-12-16): headings, page box, chunk merge, budget
Supersedes the "Limits" bullets of entry 7 for headings and the stepper label.
- Headings: pdfium reports font size 1.0 for this PDF (matrix-scaled), so size is useless. Font weight separates them: body 420, captions 440-480, headings 520-660. A line is a heading if its median char weight is 500 or more, it has at most 60 chars and no sentence end; consecutive bold lines join into one heading. Real volume: 191 headings, 125 of 156 chunks now carry a real `article_title` (was a `p.N` fallback). Known noise: bold author names or labels can pass as headings.
- Hidden text: only chars whose centre lies inside the page's visible box (`get_bbox`, the CropBox) are indexed, so off-page and out-of-crop text is no longer indexed. White-on-white text inside the page is still indexed (open, accepted, see entry 7).
- Bug found and fixed in my own change: the first version tested chars against `(0, 0, width, height)`; the cover page has a CropBox starting at x=662, so it lost all text. Now uses the page bbox (check k).
- Bug found and fixed: my `_SENTENCE_END` shadowed the chunker's `_SENTENCE_END`, silently changing chunk splitting. Renamed `_TEXT_SENTENCE_END`.
- Chunker: headings split pages into 240 chunks, 69 under 100 chars. Sections under 200 chars (`SECTION_MIN`) now merge into a neighbour on the same page (page numbers stay true; the merged chunk keeps the first title). Real volume: 156 chunks, median 406 chars, 4 under 200. Applies to the OCR path too.
- Audit of the new code: `FPDFText_GetCharBox` return value is now checked (a failed char is skipped, not judged on the previous char's box). A per-document budget `MAX_TEXT_LAYER_CHARS` (4M chars; real volumes about 2M at 1500 pages) raises `TextLayerTooLarge` instead of grinding through a hostile PDF while holding the upload lock (check m). Regex bounds were already fixed in entry 7.
- Correction: entry 7's first timing claim for the quadratic regex was made before the command had run (`timeout` does not exist on macOS). It was re-measured: old pattern 1.2 s at 20k digits and 4x per doubling, new 0.01 s at 240k.
- Stepper label "OCR" now "Extract text" / "本文抽出" (i18n key name unchanged).
- Tests: `test_text_layer.py` 13 checks, hardening 10/10, server 19/19, `tsc` and `vite build` clean.
- Not done, by decision: the real PDF was not ingested by me. The user does the upload, so Qdrant write, embedding and retrieval quality on it are untested by me.
- Still open: scanned PDFs still use yomitoku (licence is the user's decision). Possible guard: disable the OCR fallback unless an env flag is set. Not added, because it changes behaviour.

### 7b. OCR off by default (2026-12-16)
Why: scanned PDFs would silently run yomitoku (CC BY-NC-SA 4.0). A licence decision should be a deliberate act, not a side effect of an upload.
- `load_pages`: text layer first; if there is none, raise `OcrDisabled` unless the environment has exactly `JJDA_ALLOW_OCR=1` (fail closed: "", "0", "true", "yes" all stay off). Text-layer PDFs are unaffected.
- `ingest_pdf` yields `{"status": "error", "code": "ocr_disabled", "message": ...}`; the server forwards `code` (was always `"error"`); the Library shows a specific message (en/ja) instead of the generic "not a valid PDF". The Streamlit `app.py` shows the same message text.
- Side effect to know: an unreadable PDF that passes the upload check now also gets the "scan" message while OCR is off (before, OCR would have failed with its own error).
- Tests: `test_text_layer.py` 15/15 (checks n, o; e now sets the flag), `test_server.py` 20/20 (check t), hardening 10/10, `tsc` and `vite build` clean.
- Audit (inline, diff only): no new input surface; the flag is read from the process environment at call time, never from a request; messages are static. Not covered: the Library message in a real browser (a second server cannot run on another port, the Host allowlist is pinned to 8600), and OCR itself with the flag on.

## 8. Library: the whole screen is the drop target (2026-12-16)
Request: drag and drop must work anywhere on the Library screen, not only in the dashed box.
- Handlers moved from the dashed box to a wrapper around the whole screen (`zone`). File drags only (`dataTransfer.types` contains "Files"); text or link drags are ignored. A drag-depth counter replaces the single `over` flag, because every child element fires its own dragenter/dragleave and a plain flag flickers.
- Overlay: dashed accent border (`inset-3`) and a centred HeroUI `Surface` card "Drop PDFs to add them to the library". Opacity fade 150 ms with the strong ease-out curve, `motion-reduce` removes the transition. While an upload is running the overlay says so (muted border) and the drop is ignored, matching the disabled "Choose files" button; the server would answer 409 anyway.
- Safety: while the Library is mounted, a window-level `dragover`/`drop` guard cancels file drops outside the zone (sidebar) with `dropEffect = "none"`, so a missed drop no longer makes the browser open the PDF and leave the app. The guard and the counter reset on window `drop`/`dragend`, so a cancelled drag cannot leave the overlay stuck.
- className exceptions (same family as entry 4): `border-2 border-dashed border-[var(--accent)]` on the overlay layout div, `rounded-2xl`, `bg-background/90` (token), `transition-opacity`/`transition-transform` with the ease-out curve. Everything visible inside is HeroUI `Surface` plus a Phosphor icon; no new native elements.
- Checked in the browser pane with synthetic drag events: text drag ignored, file drag shows the overlay, moving between children keeps it, leaving hides it, `dragend` resets it, sidebar `dragover` is cancelled with effect "none"; screenshot confirms the look. `tsc` and `vite build` clean.
- Not covered: a real drop of a real file (would start an upload, which stays with the user); an in-zone `drop` was deliberately not simulated for the same reason; real OS drag cursor feedback; touch devices (no drag and drop there, the button remains); dark theme by eye.

## 9. Upload route crashed on every real upload (found 2026-12-16 from the user's server log)
- Symptom (Terminal log of the user's first real upload): `TypeError: ingest_pdf() missing 2 required positional arguments: 'volume' and 'issue'` at `server.py:633`. The route called `rag.ingest_pdf(stored, source_filename=...)`; the real function required both. The React Library upload could never have worked against the real engine. The PDF was stored under `data/pdfs` but nothing was registered or indexed, so a re-upload of the same file is not treated as a duplicate.
- Why the tests missed it: `FakeRAG.ingest_pdf` in `test_server.py` gave `volume=""`, `issue=""` defaults, hiding the mismatch (same trap as the id-regex fakes in entry 6). Entry 6 only asserted that the real `studio_engine` had the functions the routes call, not that the calls fit.
- Fix, test first: the fake now mirrors the real signature, and check u walks `server.py` with `ast`, binds every `rag.*`, `mdb.*`, `studio.*` call (direct or via `run_in_threadpool`) against the real function's `inspect.signature`. It reproduced the bug (j, t, u failed) and found it to be the only mismatch among the 25+ calls. Then `ingest_pdf(pdf_path, volume="", issue="")`: empty means auto-detect from file name and cover, which the body already did. Streamlit `app.py` passes both explicitly and is unaffected.
- Tests: `test_server.py` 21/21, `test_text_layer.py` 15/15, `test_hardening.py` 10/10.
- Restart: at the user's request the old React server (PID 72483) and Streamlit (PID 64958) were interrupted and started again from Terminal tabs c1 and c2 (new PIDs 99833 and 99885), `HF_HUB_OFFLINE=1`, OCR guard off (no `JJDA_ALLOW_OCR`).
- Not covered: a real upload end to end (the user's step); whether the embedded Qdrant store tolerates the React server and Streamlit holding it at the same time (both were already running together before, but neither had written yet).

