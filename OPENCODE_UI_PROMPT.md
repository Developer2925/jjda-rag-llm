# JJDA UI rebuild: React + HeroUI frontend, Starlette API (OpenCode prompt)

Work ONLY inside `/Users/axdx/Desktop/jjda-rag`. Touch nothing else on this Mac. No `sudo`. Never edit OpenCode or Claude config. Never `ollama pull`. Never bind to `0.0.0.0`. No cloud calls from the app.

## 0. Goal
**The design is already done in Figma. You implement it. You do not redesign it.** Start with `web/design/README.md`, then open every PNG in `web/design/` with your image tool (Figma file: https://www.figma.com/design/Q7JOx9dXhLdjxBIsgdJvWy/JJDA-Assist-UI, nodes are listed in the README). If you cannot read images, stop and tell me. Any deviation from a PNG needs my written OK.

Replace the Streamlit UI (`app.py`) with a real frontend. The three engines stay as they are: `memory_db.py`, `rag_engine.py`, `studio_engine.py`. The new UI must look designed by a person, not generated. Target feel: Claude Desktop pattern (flush sidebar, one open canvas, serif titles, one terracotta accent) in the supplied warm palette, light and dark. Not a framed-panel layout. English first, 日本語 toggle.

## 1. Tech stack (fixed, do not substitute)
- **Frontend: React 19 + TypeScript + Vite + Tailwind CSS v4 + HeroUI v3** (React Aria based, compound components). HeroUI v3 needs Tailwind v4.
- **STRICT: HeroUI React components only.** Every interactive or visual element is a HeroUI v3 component, taken from the table in `web/design/README.md`. Layout is Tailwind classes on plain `div`, `nav`, `main`, `section`, `header` only. Forbidden: any other UI library (shadcn, Radix, MUI, Headless UI, daisyUI), native `button`, `input`, `select`, `textarea`, `dialog`, hand-built look-alikes of a HeroUI component, custom CSS that restyles a HeroUI part beyond theme tokens. Only exception: the hidden native `input type=file` behind the upload Button, and react-markdown output. Before you use any component, call the `heroui-react` MCP (`list_components`, `get_component_docs`, `get_theme_variables`) and follow the real compound API; never guess props. In this OpenCode the MCP tools are called through `execute`, for example `await tools["heroui-react"].get_component_docs({components:["Button"]})`. If the MCP is not connected, say so in one line and read the installed package's types. If no HeroUI component fits, do not improvise: list it under "Gaps" in `web/DEPS.md` and wait for me.
- Icons: `@phosphor-icons/react` (one weight everywhere, regular). No emoji anywhere: code, copy, alt text, the backend grounding notice included (replace the `⚠️` in `memory_db.grounding_notice` with plain text and update `test_hardening.py` to match).
- Markdown for answers: `react-markdown` with no raw HTML. Never `dangerouslySetInnerHTML`.
- Fonts: bundled locally (Vite imports, fontsource packages). Zero CDN, zero runtime network call. Newsreader + Noto Serif JP for titles, Geist for Latin UI, Noto Sans JP for Japanese body. Not Inter, not Roboto.
- State: React state and a few small hooks. No Redux, no router (a `view` state is enough), no data-fetching library.
- **Backend: Starlette + uvicorn, both already in `.venv`** (`starlette==1.10.0`, `uvicorn==0.57.0`, plus `httpx`, `python-multipart`). Do NOT add FastAPI or any new Python package. New file `server.py`. Streaming uses SSE through `StreamingResponse`.
- Serve `web/dist` from the same process on `127.0.0.1:8600` (8501 is the old Streamlit, leave it alone). One process, one origin.

## 2. Hard rules
- No `npm install` or `pip install` until I approve. First produce the exact package list with exact versions (`npm view <pkg> version`), write it to `web/DEPS.md`, STOP, and wait for my yes. After approval: `npm ci --ignore-scripts`, exact pinned versions (no `^`), `package-lock.json` committed, no postinstall scripts, then list `npm ls --depth=0`.
- Never read, copy or send a real patient PDF or real incident text to any tool. Test data is synthetic only. You are a cloud model: patient-adjacent text must never pass through you.
- Never touch `chat_sessions.db`, `data/`, `qdrant_db/`, `hf_cache/` contents except through the engine functions. Never delete `app.py` or `legacy/`. Streamlit stays as fallback until I say remove it.
- Engines: additive changes only, each with a failing test first. Existing `test_hardening.py` (10 tests) and `smoke_test.py` (8 checks) must still pass. Do not run `smoke_test.py` check h while anything listens on 8501.
- Output discipline: write code only through the file edit tool. Never paste code into chat. One status line per file: `path | lines | check OK/FAIL`. Command output: last 20 lines or failing lines only. Do not restate this prompt.

## 3. Skills: load these before any UI file (craft only; the design is fixed)
1. `design-taste-frontend`: run its pre-flight and anti-slop checks. Audit-first.
2. `minimalist-ui`: flat surfaces, no heavy shadows, no gradients. Ignore its hex values and font names: colors and fonts come only from `web/design/README.md`.
3. `high-end-visual-design`: hierarchy, spacing rhythm, type scale.
4. `emil-design-eng`: the small details (press states, focus rings, easing, hover timing).
5. `verification-before-completion`, `test-driven-development`, `systematic-debugging`, `security-audit` (guidance mode, inline, no agents), `ponytail` (reply style only).
Do NOT load `full-output-enforcement` (it is denied). The skills sharpen implementation details (spacing, focus, motion, anti-slop). They never override the PNGs or the HeroUI-only rule. If a skill says something that conflicts, the PNGs win; say so in one line.

## 4. Backend API (`server.py`)
Engines are blocking. Run them with `run_in_threadpool`. One heavy job at a time (chat, agent run, ingest): a module lock; a second request gets `409 {"error":"busy"}`.

| Route | Calls |
|---|---|
| `GET /api/status` | `mdb.get_system_status`, `mdb.ollama_models_installed`, `rag.collection_count` |
| `GET/POST /api/sessions`, `PATCH/DELETE /api/sessions/{id}`, `GET /api/sessions/{id}/messages` | `mdb.list_sessions/create_session/rename_session/set_session_party/delete_session/get_messages` |
| `POST /api/chat` (SSE) | `rag.hybrid_search`, `rag.build_followup_query`, `mdb.build_prompt_messages`, `mdb.call_ollama`, `mdb.grounding_notice`, `mdb.append_message`; with an agent: `studio.run_agent` |
| `GET/PUT/DELETE /api/skills[/{id}]`, `POST /api/skills/{id}/duplicate`, same for `/api/agents` | `studio.list_*/load_*/save_*/delete_*/duplicate_skill` |
| `GET /api/library`, `DELETE /api/library/{volume}` | `rag.registry_volume_table`, `rag.remove_registry_volume`, `rag.delete_volume` |
| `POST /api/upload` (multipart, SSE) | `rag.validate_and_store_pdf`, `rag.ingest_pdf` events |

Copy the turn logic from `app.py` (`retrieval_for`, `fallback_answer`, `citations_from_hits`, the model/skill/agent selection, the lazy session creation on the first message). Read those functions, do not reinvent them.
SSE events for chat: `status` (retrieving, generating), `citations` (list), `answer` (full text; `call_ollama` is not streaming, so do not fake typing), `error`, `done`.

Security (strict, this is a medical-adjacent local app):
- Bind `127.0.0.1` only. Reject any request whose `Host` is not `127.0.0.1:8600` or `localhost:8600` (DNS rebinding).
- Every non-GET request must carry `Origin` equal to the server origin and a custom header `X-JJDA: 1`. Otherwise 403. No CORS headers at all.
- Response headers: `Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api`.
- Validate every id with `studio.is_valid_id`. Upload: reuse `validate_and_store_pdf`, hard cap request size (50 MB), `.pdf` only. Never echo exception text from the filesystem or Qdrant to the client; log it server-side and return a short code.
- Never log message bodies or passages.

## 5. Implementation rules for the design
- Match the PNGs: layout, spacing, radii, colors, type, copy. Measure against the exports, do not eyeball. Tokens live in `web/design/README.md`; put them in the HeroUI theme (CSS variables) once, never as scattered hex values.
- Fonts: see `web/design/README.md` (Type). Bundle locally, subset the Japanese fonts, keep total font weight under 3 MB.
- Theme: put the CSS variable block from `web/design/README.md` (Palette) into the global stylesheet, light in `:root`, dark in `.dark`. Verify every variable name with the HeroUI MCP first. Light, dark and a System/Light/Dark toggle are all in scope; compare against `01`, `02`, `06`, `07`.
- Build all the states in `05-states.png`, not only the happy path.
- Source drawer behaviour: Esc closes, focus returns to the citation that opened it.
- Accessibility: visible focus rings (accent), 40px minimum targets, labels on icon-only Buttons, `prefers-reduced-motion` respected, transform and opacity only, 150-200 ms.
- Responsive: usable from 360px; the sidebar becomes a left Drawer under 768px.
- Banned: emoji anywhere, gradients, glow, `dangerouslySetInnerHTML`, remote URLs, colors not in the palette block (derived ones listed in the README are allowed).
- Mock content is placeholder. Real data comes from the API.

## 6. Order of work and stop points
1. Read `web/design/README.md` and view every PNG. Read `app.py` turn logic, the three engines' signatures, `README.md`. Do not read PDFs or `data/`.
2. Write `web/DEPS.md`: exact package list with exact versions, plus a "Gaps" section (any element with no HeroUI component, with the nearest candidate). **STOP. Wait for my approval of the dependency list and gaps.**
3. Tests first for `server.py` with `starlette.testclient` and fake engine functions (monkeypatched): Host check, Origin check, header check, busy 409, id validation, SSE event order, upload cap. Watch them fail. Then write `server.py` until they pass.
4. `npm ci --ignore-scripts`, scaffold `web/`, build the shell and the home screen. Run `npx tsc --noEmit` and `npx vite build`.
5. **STOP after the home screen builds.** Tell me the one command to open it. I will compare it with `01-home.png` and send you notes.
6. After my OK: chat, source drawer, library, skills and agents, status footer, i18n.
7. `run_ui.sh`: build if `web/dist` is missing, then `HF_HUB_OFFLINE=1 .venv/bin/python server.py`. README section for the new stack. DECISION-LOG entry 3 (stack, why Starlette not FastAPI, the CSP, what was skipped).
8. Run `security-audit` inline on `server.py` and `web/src` (guidance mode). Fix findings test-first. List what it did not cover.

## 7. Checks before you say done (paste the real last lines)
- `HF_HUB_OFFLINE=1 .venv/bin/python test_hardening.py` (10/10, or the updated count)
- the new `test_server.py`
- `npx tsc --noEmit`, `npx vite build`
- `grep -rn "dangerouslySetInnerHTML\|http://\|https://" web/src` shows no remote URL and no raw HTML
- HeroUI-only check: `grep -rnE "<(button|input|select|textarea|dialog)[ >]" web/src` prints nothing except the one hidden file input; `grep -rnE "from '(@radix-ui|@mui|@headlessui|@shadcn)" web/src package.json` prints nothing
- emoji scan (macOS grep has no `-P`): `.venv/bin/python -c "import re,pathlib;r=re.compile('[\U0001F300-\U0001FAFF☀-➿]');[print(p) for p in list(pathlib.Path('web/src').rglob('*'))+[pathlib.Path('server.py'),pathlib.Path('memory_db.py')] if p.is_file() and r.search(p.read_text(errors='ignore'))]"` prints nothing
- `lsof -iTCP:8600 -sTCP:LISTEN` shows `127.0.0.1` only

End with 1-2 lines: what you skipped or did not check, and the risk. Never mark incomplete work complete.
