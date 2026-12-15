# web/DEPS.md — dependency proposal

**Status: nothing installed.** This file is the approval gate from `OPENCODE_UI_PROMPT.md` §2.
No `npm install`, no `pip install`, no `node_modules`. Versions below came from `npm view` on
2026-12-15 and from the live `heroui-react` MCP (v3.2.9).

## Verified environment

| Item | Value | Source |
|---|---|---|
| node | 24.22.1 | `node -v` (MCP needs ≥22) |
| npm | 11.19.1 | `npm -v` |
| starlette | 1.10.0 | `.venv` — already installed |
| uvicorn | 0.57.0 | `.venv` — already installed |
| httpx | 0.29.0 | `.venv` |
| python-multipart | 0.0.34 | `.venv` |
| anyio | 4.16.0 | `.venv` |
| httptools / uvloop | absent | uvicorn runs pure asyncio + h11; acceptable, no new package |
| fontTools (`pyftsubset`) | **absent** | blocks real JP subsetting, see Risks |

**No new Python packages.** `server.py` uses only what is already in `.venv`.

## Runtime dependencies (exact, no `^`, no `~`)

| Package | Version | Why this one |
|---|---|---|
| `@heroui/react` | 3.2.9 | v3, `latest`. Only UI library. |
| `@heroui/styles` | 3.2.9 | Direct pin of `@heroui/react`'s own dep, so the theme layer cannot drift. |
| `react` | 19.3.1 | Peer of HeroUI (`>=19`). |
| `react-dom` | 19.3.1 | Same. |
| `react-aria` | 3.54.0 | Declared peer `^3.54.0` of `@heroui/react`; pinned or npm resolves it loose. |
| `react-aria-components` | 1.23.0 | Declared peer `^1.23.0`. |
| `@internationalized/date` | 3.12.4 | Declared peer `^3.12.4`. |
| `tailwindcss` | 4.3.5 | HeroUI v3 requires v4. |
| `@tailwindcss/vite` | 4.3.5 | v4 Vite integration; no PostCSS config. |
| `@phosphor-icons/react` | 2.1.10 | The only icon family. Regular weight everywhere. |
| `react-markdown` | 10.1.0 | Answer rendering, no raw HTML. |

## Dev dependencies

| Package | Version | Why |
|---|---|---|
| `vite` | 8.4.3 | Build + dev server, `latest`. Node 24 satisfies `engines`. |
| `@vitejs/plugin-react` | 6.3.1 | Peer `vite ^8`. Its oxc/rolldown/babel peers are all `optional: true` (checked `peerDependenciesMeta`) so no extra install. |
| `typescript` | 5.9.3 | **Deliberate, not `latest`.** `latest` is 7.0.2, the native rewrite. Nothing here needs it; 5.9.3 is the safe pairing with `@types/react` 19.3.4. Overrule me if you want TS7. |
| `@types/react` | 19.3.4 | |
| `@types/react-dom` | 19.3.0 | |

## Fonts (all local, zero CDN)

| Package | Version | Use |
|---|---|---|
| `@fontsource-variable/newsreader` | 5.3.1 | Wordmark 24, greeting 44, page titles 34–36 (Latin) |
| `@fontsource/noto-serif-jp` | 5.3.2 | The same titles when the string is Japanese |
| `@fontsource-variable/geist` | 5.3.1 | All Latin UI text |
| `@fontsource/noto-sans-jp` | 5.3.2 | Japanese body, 15px / 26 line-height |

Not Inter, not Roboto. Weights kept to: Newsreader variable, Geist variable, Noto Serif JP 500,
Noto Sans JP 400 (+500 only if the design needs it). Budget: **< 3 MB total** — see Risks.

## Deliberately not installed

No router (a `view` state), no Redux/Zustand/Jotai, no TanStack Query, no motion library (HeroUI's
CSS animations and Tailwind transitions carry the 150–200 ms requirement), no second icon family,
no shadcn/Radix/MUI/Headless UI/daisyUI, no FastAPI, no `clsx`/`tailwind-merge` (HeroUI exposes
`className` composition; if it turns out to be needed I will ask first).

## Install sequence — needs your yes

`npm ci` cannot be the first command: it fails without a `package-lock.json`, and none exists.
The brief's order is impossible as written. Proposed:

1. `npm install --package-lock-only --ignore-scripts` — resolves the graph and writes
   `package-lock.json`, installs **no** `node_modules`, runs **no** scripts.
2. `npm ci --ignore-scripts` — real install from the locked graph.
3. `npm ls --depth=0` — pasted back for inspection.

## Verified against the live MCP (v3.2.9), not guessed

- **73 components.** `Surface`, `Toast`, `Meter`, `Drawer`, `ListBox`, `Table`, `Slider`,
  `ToggleButtonGroup`, `AlertDialog`, `Modal`, `Select`, `Form`, `FieldError`, `Description`,
  `Label`, `Chip`, `Separator`, `ProgressBar`, `Skeleton`, `Spinner`, `Tooltip`, `Dropdown`,
  `Button`, `TextField`, `TextArea`, `Input` all exist. The README mapping table is valid.
- **Theme variables:** 25 of the 28 names in `web/design/README.md` are real HeroUI tokens.
  Absent from HeroUI: `--sidebar`, `--sidebar-foreground`, `--accent-soft`. All three are
  designer-derived in the README, so we define them as our own custom tokens.
- **Useful real tokens the README never mentions:** `--surface-shadow`, `--overlay-shadow`,
  `--field-shadow`, `--backdrop`, `--segment`, `--skeleton-animation`, `--tooltip-delay`,
  `--scrollbar-thumb`, `--scrollbar-track`, `--disabled-opacity`. The scrollbar tokens mean the
  dark-mode scrollbar needs no custom CSS.
- **`--radius: 0.5rem` is the right root value:** HeroUI derives
  `--field-radius: calc(var(--radius) * 1.5)` = 12px, which is exactly the design's "field 12",
  and `--radius` = 8px = "button 8". The mapping is coherent, not coincidence.
- **Slider has `<Slider.Output />`** — the `0.20` readout on 04-skills.png is native. No custom code.
- **Select documents a no-shadow variant "suitable for use in Surface components"** — that is the
  borderless trigger in the composer. Exact variant name to be read from the installed types.
- **Toast is `<Toast.Provider>` + `toast()`**, not a plain component tree. It must be mounted once.

## Installation facts worth knowing before you approve

`@heroui/react` imports `@heroui/styles`, which imports `tw-animate-css` and `tailwind-variants`.
All three arrive transitively and pinned by the lockfile; I list `@heroui/styles` explicitly only
to prevent drift, not to import it directly.

## Gaps — no HeroUI component fits, needs your decision

Nothing here will be improvised. Each item is blocked until you answer.

1. **Agent steps editor.** Agents carry `steps: [{ type, skill_id?, label? }]` (read from
   `agents/*.json` and `studio_engine.STEP_TYPES`). There is no repeatable field-array component in
   v3, and no PNG of this screen. Proposal: `ListBox` rows + `Button` add/remove + `Select` for the
   step type, no drag-reorder. This is a deviation from 04-skills.png (which shows only skill fields).
2. **Dashed drop zone.** `Surface` has no dashed variant and no component exposes `border-style`.
   Option A: `border-dashed` Tailwind class on the `Surface` element. Option B: plain `div` carries
   the dashed border, `Surface` sits inside it. Option A restyles a HeroUI part (your rule bans it);
   Option B is layout on a plain div, which your rule allows. **I recommend B** and want your pick.
3. **Reveal-on-hover row action** (trash on a Recent chat row, 02/07). Requires `className`
   opacity/visibility on a HeroUI `Button`. Acceptable only if you allow `className` on HeroUI parts.
4. **Composer shadow.** The design's `0 6px 24px rgba(20,20,19,0.06)` is not `--surface-shadow`.
   Proposal: override the `--surface-shadow` token in the global CSS (allowed: it is a token, not a
   per-component override). Hardcoding it on `Surface` would be banned.
5. **Toast placement.** No PNG. Proposal: one `Toast.Provider`, bottom-right, 4 s.
6. **Screens with no PNG at all:** session rename dialog (`Modal` + `TextField`, since `AlertDialog`
   cannot hold an input), empty Recent list, empty Skills/Agents list, empty Library table. Proposal:
   plain one-line states reusing existing patterns, no new components.

## Risks that survive approval

- **Font budget is unproven.** `fontTools`/`pyftsubset` is not in `.venv` and no new Python package
  is allowed, so Japanese subsetting depends on Fontsource's shipped unicode-range subsets. I will
  measure the actual `web/dist` font bytes after the first build. If it exceeds 3 MB, I stop and
  ask rather than silently shipping heavy fonts.
- **TypeScript 5.9.3 vs 7.0.2** is my judgement call, not a doc requirement.
- **MCP is documentation-only.** It cannot validate that a prop compiles. `npx tsc --noEmit` is the
  real check, and it runs only after install.
