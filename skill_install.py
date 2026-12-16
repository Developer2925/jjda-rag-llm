"""Find skills in a public GitHub repository (SKILL.md files) and turn them into JJDA skill drafts.

The one outbound connection of this app besides Ollama, made only when the user asks for it:
  - the URL is parsed, never forwarded: only https://github.com/<owner>/<repo> is accepted and the
    request goes to https://codeload.github.com/<owner>/<repo>/zip/HEAD (a fixed host, no credentials);
  - redirects may only stay on that host over https; the download is size-capped and has a timeout;
  - the zip is read in memory, never extracted: no path of it is ever used, only SKILL.md text files
    of bounded size; scripts and other files are ignored (nothing is executed);
  - nothing is saved here: the caller shows the drafts and saves the ones the user approves.
"""
import io
import re
import urllib.error
import urllib.request
import zipfile
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple
from urllib.parse import urlsplit

MAX_ZIP_BYTES = 8 * 1024 * 1024
MAX_ENTRIES = 3000
MAX_SKILL_BYTES = 100 * 1024
MAX_SKILLS = 30
MAX_DEPTH = 8
MAX_INSTRUCTIONS = 3000  # the prompt of a 7-8B local model is small; longer text is cut and flagged
FETCH_TIMEOUT = 20
FETCH_HOST = "codeload.github.com"

_PART = re.compile(r"[A-Za-z0-9_.-]{1,100}")
_ID = re.compile(r"[a-z0-9_]{1,40}")
_OVERRIDE = re.compile(
    r"ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)"
    r"|disregard|forget\s+(all|your|the)\s+(previous|prior|instructions)"
    r"|without\s+(citing\s+)?(the\s+)?sources|do\s+not\s+(cite|use)\s+(the\s+)?(sources|pages)"
    r"|override\s+(the|all|your)\s+(rules|instructions)|you\s+are\s+now",
    re.IGNORECASE,
)


class SkillInstallError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def is_valid_id(value: Any) -> bool:
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def parse_repo_url(url: Any) -> Tuple[str, str]:
    """(owner, repo) of https://github.com/<owner>/<repo>[.git][/tree/...]; anything else is 'bad_url'."""
    raw = str(url or "").strip()
    if not raw or re.search(r"[\s\x00-\x1f\x7f]", raw):
        raise SkillInstallError("bad_url")
    try:
        parts = urlsplit(raw)
    except ValueError as exc:
        raise SkillInstallError("bad_url") from exc
    if parts.scheme != "https" or parts.netloc != "github.com" or parts.query or parts.fragment:
        raise SkillInstallError("bad_url")
    segs = [s for s in parts.path.split("/") if s]
    if len(segs) < 2:
        raise SkillInstallError("bad_url")
    owner, repo = segs[0], segs[1]
    if repo.endswith(".git"):
        repo = repo[:-4]
    for part in (owner, repo):
        if part in (".", "..") or not _PART.fullmatch(part):
            raise SkillInstallError("bad_url")
    return owner, repo


class SameHostRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect may only stay on the fixed download host, over https."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        target = urlsplit(newurl)
        if target.scheme != "https":
            raise urllib.error.URLError("redirect to a non-https URL refused")
        if target.netloc != FETCH_HOST:
            return None  # urllib then raises the redirect as an HTTPError
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(SameHostRedirect)


def _default_open(req, timeout):
    return _OPENER.open(req, timeout=timeout)


def fetch_repo_zip(owner: str, repo: str, urlopen: Optional[Callable] = None) -> bytes:
    url = f"https://{FETCH_HOST}/{owner}/{repo}/zip/HEAD"
    req = urllib.request.Request(url, headers={"User-Agent": "skill-install"})
    try:
        with (urlopen or _default_open)(req, FETCH_TIMEOUT) as resp:
            if urlsplit(str(getattr(resp, "url", url))).netloc != FETCH_HOST:
                raise SkillInstallError("fetch_failed")
            data = resp.read(MAX_ZIP_BYTES + 1)
    except SkillInstallError:
        raise
    except Exception as exc:  # noqa: BLE001  (network, HTTP error, timeout, anything the opener raises)
        raise SkillInstallError("fetch_failed") from exc
    if len(data) > MAX_ZIP_BYTES:
        raise SkillInstallError("too_large")
    return data


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1]
    return value


def parse_skill_md(text: str, fallback_name: str) -> Tuple[str, str, str]:
    """(name, description, body) of a SKILL.md: simple `key: value` frontmatter, no YAML library."""
    text = text.lstrip("﻿").replace("\r\n", "\n")
    name, desc, body = fallback_name, "", text.strip()
    if text.startswith("---\n"):
        end = text.find("\n---", 4)
        if end != -1:
            lines = text[4:end].split("\n")
            body = text[end + 4:].strip()
            i = 0
            while i < len(lines):
                key, sep, val = lines[i].partition(":")
                key = key.strip().lower()
                if sep and key in ("name", "description"):
                    val = val.strip()
                    if val in (">", "|", ">-", "|-"):  # block scalar: the indented lines that follow
                        block: List[str] = []
                        while i + 1 < len(lines) and lines[i + 1][:1] in (" ", "\t"):
                            i += 1
                            block.append(lines[i].strip())
                        val = " ".join(block)
                    val = _unquote(val)
                    if key == "name" and val:
                        name = val
                    elif key == "description":
                        desc = val
                i += 1
    return name, desc, body


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:40] or "skill"


def _unique_id(base: str, taken: Set[str]) -> str:
    if base not in taken:
        return base
    n = 2
    while True:
        suffix = f"_{n}"
        cand = base[: 40 - len(suffix)] + suffix
        if cand not in taken:
            return cand
        n += 1


def candidates_from_zip(data: bytes, owner: str, repo: str, existing_ids: Iterable[str]) -> List[Dict[str, Any]]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
        infos = zf.infolist()
    except (zipfile.BadZipFile, NotImplementedError, RuntimeError, ValueError, OSError) as exc:
        raise SkillInstallError("bad_zip") from exc
    if len(infos) > MAX_ENTRIES:
        raise SkillInstallError("too_large")
    taken: Set[str] = set(existing_ids)
    out: List[Dict[str, Any]] = []
    for info in sorted(infos, key=lambda i: i.filename):
        path = info.filename
        segs = path.split("/")
        if (
            info.is_dir() or path.startswith("/") or "\\" in path or ".." in segs
            or len(segs) > MAX_DEPTH or segs[-1] != "SKILL.md" or info.file_size > MAX_SKILL_BYTES
        ):
            continue
        try:
            with zf.open(info) as fh:
                raw = fh.read(MAX_SKILL_BYTES + 1)
            if len(raw) > MAX_SKILL_BYTES:
                continue
            text = raw.decode("utf-8")
        except (UnicodeDecodeError, zipfile.BadZipFile, NotImplementedError, RuntimeError, OSError):
            continue
        fallback = segs[-2] if len(segs) >= 2 else repo
        name, desc, body = parse_skill_md(text, fallback)
        name = name.strip()[:80] or fallback
        cut = len(body) > MAX_INSTRUCTIONS
        skill_id = _unique_id(_slug(name), taken)
        taken.add(skill_id)
        out.append(
            {
                "skill_id": skill_id,
                "name": name,
                "description": desc.strip()[:300],
                "affected_party_filter": "all",
                "recency_boost": 0.0,
                "system_instructions": body[:MAX_INSTRUCTIONS],
                "output_template": "",
                "source": f"github:{owner}/{repo}",
                "chars": len(body),
                "cut": cut,
                "warn": _OVERRIDE.search(body) is not None,
            }
        )
        if len(out) >= MAX_SKILLS:
            break
    if not out:
        raise SkillInstallError("no_skills")
    return out


def find_skills(url: Any, existing_ids: Iterable[str], urlopen: Optional[Callable] = None) -> List[Dict[str, Any]]:
    owner, repo = parse_repo_url(url)
    return candidates_from_zip(fetch_repo_zip(owner, repo, urlopen), owner, repo, existing_ids)
