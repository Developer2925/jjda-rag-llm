# JJDA Assist: design source of truth

Figma file: https://www.figma.com/design/Q7JOx9dXhLdjxBIsgdJvWy/JJDA-Assist-UI (pages: Foundations, Screens).
The PNGs in this folder are exports of that file. Read them with your image tool before you write any UI. If a PNG and this text disagree, the PNG wins. If you cannot see images, stop and say so.

Style: Claude Desktop pattern (flush sidebar, one open canvas, serif titles, one terracotta accent), with the supplied warm palette. Light and dark are both in scope. Not a framed-panel layout, not Kimi.

| File | Frame | Figma node |
|---|---|---|
| 00-foundations.png | Tokens (light and dark), type, radii, rules | 6:459 |
| 01-home.png | Empty chat, greeting, composer, suggestion chips | 3:50 |
| 02-chat-source-drawer.png | Answer, citations, grounding notice, source drawer | 4:53 |
| 03-library.png | Drop zone, upload stepper, volume table | 4:227 |
| 04-skills.png | Skill list + editor form with an inline validation error | 4:379 |
| 05-states.png | Ollama offline, no index, busy 409, upload rejected, generating | 4:490 |
| 06-home-dark.png | Home in dark mode | 6:198 |
| 07-chat-dark.png | Chat in dark mode | 6:232 |

Agents screen: same layout as Skills (list left 320px, form right). Fields: name, id, description, steps, model.

## Layout (exact)
- Window background = `--background`. Sidebar 264px, `--sidebar` fill, 1px right divider `--separator`. No rounded outer panel, no gap around the canvas.
- Sidebar top to bottom: serif wordmark "JJDA Assist" (Newsreader 24) with the line "Dental incident support · local"; "New chat" row with a 24px terracotta circle holding a white plus; "Recent" label and chats; "Workspace" label with Skills, Agents, Library; footer with Ollama status, RAM line, language toggle. Active row = `--default` fill, 8px radius.
- Home: greeting row (terracotta sparkle 38px + "How can I help?" in Newsreader Medium 44), one muted line, then the composer (720px wide, `--surface`, 20px radius, 1px `--border`, the only shadow `0 6px 24px rgba(20,20,19,0.06)`). Inside: textarea, then a bar with Skill and Model selects (borderless) on the left and a 36px terracotta rounded-square send button (radius 10) on the right. Below: three suggestion chips (12px radius, 1px border, arrow-up-right icon). Disclaimer line at the bottom of the canvas.
- Chat: header row (title left, skill chip right, no divider). Thread column 720px. User message: right-aligned bubble, `--surface-tertiary` fill, 14px radius. Assistant: plain text with a small sparkle + "JJDA Assist" label, numbered Japanese sections, citation chips under each section. Source drawer 380px on the right, `--surface` fill, 1px left divider. Docked composer at the bottom.
- Library and Skills: page titles in Newsreader (36 and 34), content max 800px (Library), list 320px + form (Skills).

## Palette
Source: the supplied shadcn-style palette. Light and dark values are in Figma (Color collection, modes Light and Dark) and on 00-foundations.png. Map to HeroUI v3 theme variables once, in the global CSS, light in `:root` and dark in `.dark`. Verify each variable name with `get_theme_variables` and the theming docs before use.

```css
:root {
  --background: #faf9f5;        --foreground: #3d3929;
  --surface: #ffffff;           --surface-foreground: #141413;
  --surface-secondary: #f5f4ee; --surface-tertiary: #ede9de;
  --overlay: #ffffff;           --overlay-foreground: #28261b;
  --accent: #c96442;            --accent-foreground: #ffffff;
  --default: #e9e6dc;           --default-foreground: #535146;
  --muted: #83827d;
  --field-background: #ffffff;  --field-foreground: #141413;
  --field-placeholder: #83827d; --field-border: #b4b2a7; --field-border-width: 1px;
  --border: #dad9d4;            --separator: #ebebeb;
  --focus: #c96442;             --link: #c96442;
  --success: #346538;           --warning: #956400;  --danger: #9f2f2d;
  --radius: 0.5rem;
  --sidebar: #f5f4ee;           --sidebar-foreground: #3d3d3a;
  --accent-soft: #f3e4dc;       /* derived: active citation chip */
}
.dark {
  --background: #262624;        --foreground: #c3c0b6;
  --surface: #30302e;           --surface-foreground: #faf9f5;
  --surface-secondary: #1f1e1d; --surface-tertiary: #3e3e38;
  --overlay: #30302e;           --overlay-foreground: #e5e5e2;
  --accent: #d97757;            --accent-foreground: #ffffff;
  --default: #3e3e38;           --default-foreground: #c3c0b6;
  --muted: #b7b5a9;
  --field-background: #30302e;  --field-foreground: #faf9f5;
  --field-placeholder: #b7b5a9; --field-border: #52514a; --field-border-width: 1px;
  --border: #3e3e38;            --separator: #3e3e38;
  --focus: #d97757;             --link: #d97757;
  --success: #8fc79b;           --warning: #e8c46a;  --danger: #f0a19c;
  --sidebar: #1f1e1d;           --sidebar-foreground: #c3c0b6;
  --accent-soft: #3b2b25;
}
```
Derived by me, not in the supplied palette: `accent-soft`, all status colors, the dark hover/active/soft tones. The palette's `destructive` is near-black, so errors use the muted red instead. Terracotta only for: send button, primary actions (Save, Choose files), focus ring, links, active citation, progress and slider fills. Never large fills.

## Type
Newsreader (Latin titles) and Noto Serif JP (Japanese titles) for the greeting, wordmark and page titles. Geist for Latin UI text. Noto Sans JP for Japanese body and for any string that contains Japanese. All bundled locally via Vite (fontsource packages), no CDN. Subset Noto Sans JP and Noto Serif JP so the fonts stay under 3 MB total.
Scale: greeting 44, page title 34-36, title 17 (Geist SemiBold), body 15 (Japanese line-height 26), UI 14, small 13, caption 12.
Radius: field 12, button 8, composer 20, chip 12, pill 999 only for the status dot. Space 4, 8, 12, 16, 24, 32.
Icons: Phosphor regular, 18px in rows, 16px in chips. The mock uses stand-in strokes (plus, arrow-up, arrow-up-right, sparkle, robot, book, file-pdf, upload-simple, trash, x, caret-down, warning, check, clock, plugs).

## HeroUI v3 only (strict)
Every interactive or visual element is a HeroUI React component. Layout is Tailwind classes on plain `div`, `nav`, `main`, `section`, `header`. No other UI library (no shadcn, Radix, MUI, Headless UI). No native `button`, `input`, `select`, `textarea`, `dialog`. One allowed native element: the hidden `input type=file` behind the upload Button. The only non-HeroUI text path is react-markdown output. Theme differences go in the CSS variables above, never in per-component overrides.

| Design element | HeroUI component |
|---|---|
| Sidebar rows (New chat, Skills, Agents, Library) | Button, variant ghost |
| Recent chat row + delete | Button ghost + Dropdown; delete confirms in AlertDialog |
| Language switch | ToggleButtonGroup |
| Ollama status | Chip |
| Composer, user bubble, drawer body | Surface |
| Composer text | TextField + TextArea |
| Skill and model pickers | Select |
| Send | Button isIconOnly, accent, with Tooltip |
| Suggestion chips, citation chips | Button (size sm for citations) |
| Source drawer | Drawer placement right (sidebar becomes a left Drawer on mobile) |
| Relevance bar | Meter |
| Grounding notice, offline, busy, rejected | Alert |
| Loading answer | Skeleton + Spinner |
| Toasts | Toast |
| Upload drop zone | Surface + Button |
| Upload stepper | Chip + Separator + ProgressBar (composition) |
| Volume table | Table |
| Skill and agent list | ListBox |
| Skill form | Form, TextField, Input, TextArea, Select, Slider, Label, Description, FieldError |
| Save, Duplicate, Delete | Button primary, secondary, danger |

Before using any component call `get_component_docs` (HeroUI MCP) and follow the real compound API. If no HeroUI component fits, do not build one by hand: list it in `web/DEPS.md` under "Gaps" with the nearest component and wait for my answer.

## Behaviour notes the PNGs cannot show
- Theme follows the OS (`prefers-color-scheme`) with a manual override stored in localStorage. Add the toggle in the sidebar footer next to the language switch (ToggleButtonGroup: System, Light, Dark).
- Esc closes the drawer, focus returns to the citation chip that opened it.
- Ctrl+Enter sends. The Home composer becomes the docked composer once a chat has messages.
- Answer arrives whole (no streaming). Show Skeleton and elapsed seconds, never fake typing.
- Chat title comes from the first message. Sessions are created on the first send.
- Under 768px the sidebar becomes a left Drawer opened from a header button.
- All strings live in one `i18n.ts` (`en`, `ja`). English default. The incident answer text stays Japanese in both.
- Sample content in the mock (volumes, numbers, Japanese answer) is placeholder. Never ship it.
