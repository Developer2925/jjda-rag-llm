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
