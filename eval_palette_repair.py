"""Eval for the palette AI fixer: does the local model turn a foreign token set into a valid, sensible palette?

Runs the same loop as the web app (ask, lint, ask again with the errors, at most 3 tries) straight against Ollama,
using PALETTE_PROMPT from server.py, the web lint and the web shadcn converter. Needs Ollama running and node. It does not touch the server.
Run:  .venv/bin/python eval_palette_repair.py [fixture.css ...]
"""
import ast, json, re, subprocess, sys, tempfile, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MODEL = "qwen3:8b"
TOKENS = ("background foreground surface surface-foreground surface-secondary surface-tertiary overlay overlay-foreground "
          "accent accent-foreground default default-foreground muted field-background field-foreground field-placeholder "
          "field-border border separator focus link success warning danger sidebar sidebar-foreground accent-soft").split()


def prompt() -> str:
    tree = ast.parse((ROOT / "server.py").read_text())
    return next(ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "PALETTE_PROMPT")


def ask(system: str, pid: str, css: str, errors: list) -> str:
    user = f'ID: {pid}\nREQUIRED tokens: {", ".join("--" + t for t in TOKENS)}\nProblems found:\n' + "\n".join(f"- {e}" for e in errors) + f"\n\nFILE:\n{css}"
    body = {"model": MODEL, "stream": False, "think": False, "options": {"temperature": 0, "num_predict": 3000},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
    req = urllib.request.Request("http://127.0.0.1:11434/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
    text = json.load(urllib.request.urlopen(req, timeout=240))["message"]["content"]
    m = re.search(r"```(?:css)?\s*\n(.*?)```", text, re.S)
    return (m.group(1) if m else text).strip()


def lint(pid: str, css: str) -> dict:
    with tempfile.NamedTemporaryFile("w", suffix=".css", delete=False) as f:
        f.write(css)
    out = subprocess.run(["node", "--experimental-strip-types", "checks/lint-palette-cli.ts", pid, f.name], cwd=ROOT / "web", capture_output=True, text=True)
    return json.loads(out.stdout)


def convert(pid: str, css: str, flag: str = "--convert") -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".css", delete=False) as f:
        f.write(css)
    out = subprocess.run(["node", "--experimental-strip-types", "checks/lint-palette-cli.ts", pid, f.name, flag], cwd=ROOT / "web", capture_output=True, text=True)
    return out.stdout


def main() -> int:
    system = prompt()
    files = [Path(a) for a in sys.argv[1:]] or sorted((ROOT / "web/checks/fixtures").glob("*.css"))
    bad = 0
    for path in files:
        pid, css, tries = "evalpal", path.read_text(), 0
        css = convert(pid, css) or css  # the web app converts shadcn token sets by rules before asking the model
        res = lint(pid, css)
        while res["errors"] and tries < 3:
            css, tries = ask(system, pid, css, res["errors"]), tries + 1
            res = lint(pid, css)
        if not res["errors"]:  # the web app then nudges faint text colours by rule
            css = convert(pid, css, "--polish") or css
            res = lint(pid, css)
        meaning = [w for w in res["warnings"] if re.search(r"muted|accent|should look|placeholder", w)]
        ok = not res["errors"] and not meaning
        bad += not ok
        print(f"{'PASS' if ok else 'FAIL'} {path.name}: {tries} tries, errors={res['errors'][:3]}, warnings={res['warnings']}")
        (Path(tempfile.gettempdir()) / f"eval_{path.stem}.css").write_text(css)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
