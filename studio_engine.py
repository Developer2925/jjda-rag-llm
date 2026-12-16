"""JJDA RAG — Skills & Sequential Agent Studio engine.

Loads, validates, seeds and persists `skills/*.json` and `agents/*.json`,
then runs agents strictly sequentially on a single Ollama model.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any, Callable, Dict, Generator, Iterable, List, Optional

from memory_db import (
    OllamaError,
    build_prompt_messages,
    call_ollama,
    format_passages,
    grounding_notice,
    language_and_instructions_block,
    strip_think,
)

BASE_DIR = Path(__file__).resolve().parent
SKILLS_DIR = BASE_DIR / "skills"
AGENTS_DIR = BASE_DIR / "agents"

ID_PATTERN = re.compile(r"[a-z0-9_]{1,40}")


def is_valid_id(value: Any) -> bool:
    """True only for the whole string matching [a-z0-9_]{1,40} (no trailing newline)."""
    return isinstance(value, str) and ID_PATTERN.fullmatch(value) is not None
PARTY_VALUES = ("all", "patient", "visitor", "staff")
STEP_TYPES = (
    "clarify_missing_facts",
    "multi_query_search",
    "execute_skill",
    "safety_citation_auditor",
)

SKILL_FIELDS = (
    "skill_id",
    "name",
    "description",
    "affected_party_filter",
    "recency_boost",
    "system_instructions",
    "output_template",
)


class StudioError(ValueError):
    """Validation or execution error with a Japanese, staff-safe message."""


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------
def validate_skill(data: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise StudioError("スキルの内容がJSONオブジェクトではありません。")
    for field in SKILL_FIELDS:
        if field not in data:
            raise StudioError(f"スキルに必須項目「{field}」がありません。")

    skill_id = str(data["skill_id"]).strip()
    if not ID_PATTERN.fullmatch(skill_id):
        raise StudioError(
            "skill_id は半角英小文字・数字・アンダースコア1〜40文字にしてください。"
        )

    party = str(data["affected_party_filter"]).strip()
    if party not in PARTY_VALUES:
        raise StudioError(
            "affected_party_filter は all / patient / visitor / staff のいずれかです。"
        )

    try:
        boost = float(data["recency_boost"])
    except (TypeError, ValueError) as exc:
        raise StudioError("recency_boost は 0.0〜0.30 の数値です。") from exc
    if not 0.0 <= boost <= 0.30:
        raise StudioError("recency_boost は 0.0〜0.30 の範囲で指定してください。")

    name = str(data["name"]).strip()
    if not name:
        raise StudioError("name を入力してください。")

    cleaned = {
        "skill_id": skill_id,
        "name": name,
        "description": str(data["description"]).strip(),
        "affected_party_filter": party,
        "recency_boost": round(boost, 3),
        "system_instructions": str(data["system_instructions"]).strip(),
        "output_template": str(data["output_template"]),
    }
    source = data.get("source")  # optional: where an installed skill came from (text only)
    if isinstance(source, str) and source.strip():
        cleaned["source"] = source.strip()[:200]
    return cleaned


def _existing_skill_ids() -> List[str]:
    if not SKILLS_DIR.exists():
        return []
    return sorted(p.stem for p in SKILLS_DIR.glob("*.json"))


def validate_agent(data: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise StudioError("エージェントの内容がJSONオブジェクトではありません。")

    for field in ("agent_id", "name", "description", "max_retrieval_loops", "steps"):
        if field not in data:
            raise StudioError(f"エージェントに必須項目「{field}」がありません。")

    agent_id = str(data["agent_id"]).strip()
    if not ID_PATTERN.fullmatch(agent_id):
        raise StudioError(
            "agent_id は半角英小文字・数字・アンダースコア1〜40文字にしてください。"
        )

    name = str(data["name"]).strip()
    if not name:
        raise StudioError("name を入力してください。")

    try:
        loops = int(data["max_retrieval_loops"])
    except (TypeError, ValueError) as exc:
        raise StudioError("max_retrieval_loops は 1〜3 の整数です。") from exc
    if not 1 <= loops <= 3:
        raise StudioError("max_retrieval_loops は 1〜3 の範囲で指定してください。")

    raw_steps = data["steps"]
    if not isinstance(raw_steps, list) or not 2 <= len(raw_steps) <= 4:
        raise StudioError("steps は2〜4個の順序付きリストにしてください。")

    known_skills = set(_existing_skill_ids())
    steps: List[Dict[str, Any]] = []
    for index, step in enumerate(raw_steps, start=1):
        if not isinstance(step, dict):
            raise StudioError(f"ステップ{index}の形式が不正です。")
        step_type = str(step.get("type", "")).strip()
        if step_type not in STEP_TYPES:
            raise StudioError(
                f"ステップ{index}の種類「{step_type}」は未対応です。"
                " 対応: clarify_missing_facts / multi_query_search /"
                " execute_skill / safety_citation_auditor"
            )
        cleaned: Dict[str, Any] = {"type": step_type}
        if step_type == "execute_skill":
            skill_id = str(step.get("skill_id", "")).strip()
            if not ID_PATTERN.fullmatch(skill_id):
                raise StudioError(f"ステップ{index}の skill_id が不正です。")
            if skill_id not in known_skills:
                raise StudioError(
                    f"ステップ{index}の skill_id「{skill_id}」は存在しません。"
                )
            cleaned["skill_id"] = skill_id
        else:
            if step.get("label"):
                cleaned["label"] = str(step["label"])[:80]
        steps.append(cleaned)

    return {
        "agent_id": agent_id,
        "name": name,
        "description": str(data["description"]).strip(),
        "max_retrieval_loops": loops,
        "steps": steps,
    }


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------
def _atomic_write(path: Path, payload: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    os.replace(tmp, path)


def list_skills() -> List[Dict[str, Any]]:
    skills: List[Dict[str, Any]] = []
    if not SKILLS_DIR.exists():
        return skills
    for path in sorted(SKILLS_DIR.glob("*.json")):
        try:
            skills.append(json.loads(path.read_text(encoding="utf-8")))
        except json.JSONDecodeError:
            continue
    return sorted(skills, key=lambda s: str(s.get("skill_id", "")))


def list_agents() -> List[Dict[str, Any]]:
    agents: List[Dict[str, Any]] = []
    if not AGENTS_DIR.exists():
        return agents
    for path in sorted(AGENTS_DIR.glob("*.json")):
        try:
            agents.append(json.loads(path.read_text(encoding="utf-8")))
        except json.JSONDecodeError:
            continue
    return sorted(agents, key=lambda a: str(a.get("agent_id", "")))


def load_skill(skill_id: str) -> Optional[Dict[str, Any]]:
    if not ID_PATTERN.fullmatch(str(skill_id)):
        return None
    path = SKILLS_DIR / f"{skill_id}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def load_agent(agent_id: str) -> Optional[Dict[str, Any]]:
    if not ID_PATTERN.fullmatch(str(agent_id)):
        return None
    path = AGENTS_DIR / f"{agent_id}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def save_skill(data: Dict[str, Any]) -> Dict[str, Any]:
    cleaned = validate_skill(data)
    _atomic_write(SKILLS_DIR / f"{cleaned['skill_id']}.json", cleaned)
    return cleaned


def save_agent(data: Dict[str, Any]) -> Dict[str, Any]:
    cleaned = validate_agent(data)
    _atomic_write(AGENTS_DIR / f"{cleaned['agent_id']}.json", cleaned)
    return cleaned


def delete_skill(skill_id: str) -> bool:
    if not ID_PATTERN.fullmatch(str(skill_id)):
        return False
    path = SKILLS_DIR / f"{skill_id}.json"
    if path.exists():
        path.unlink()
        return True
    return False


def delete_agent(agent_id: str) -> bool:
    if not ID_PATTERN.fullmatch(str(agent_id)):
        return False
    path = AGENTS_DIR / f"{agent_id}.json"
    if path.exists():
        path.unlink()
        return True
    return False


def duplicate_agent(agent_id: str, new_id: str, new_name: str = "") -> Dict[str, Any]:
    if not ID_PATTERN.fullmatch(str(new_id)):
        raise StudioError(
            "agent_id は半角英小文字・数字・アンダースコア1〜40文字にしてください。"
        )
    source = load_agent(agent_id)
    if source is None:
        raise StudioError(f"エージェント「{agent_id}」が見つかりません。")
    copy = dict(source)
    copy["agent_id"] = new_id
    copy["name"] = (new_name or f"{source['name']}（複製）")[:80]
    return save_agent(copy)


def duplicate_skill(skill_id: str, new_id: str, new_name: str = "") -> Dict[str, Any]:
    if not ID_PATTERN.fullmatch(str(new_id)):
        raise StudioError(
            "skill_id は半角英小文字・数字・アンダースコア1〜40文字にしてください。"
        )
    source = load_skill(skill_id)
    if source is None:
        raise StudioError(f"スキル「{skill_id}」が見つかりません。")
    suffix_text = new_name or f"{source['name']}（複製）"
    copy = dict(source)
    copy["skill_id"] = new_id
    copy["name"] = suffix_text[:80]
    return save_skill(copy)


# ---------------------------------------------------------------------------
# Default seeds (written only when the folders are empty)
# ---------------------------------------------------------------------------
DEFAULT_SKILLS: List[Dict[str, Any]] = [
    {
        "skill_id": "emergency_triage",
        "name": "初動トリアージ (Emergency Triage)",
        "description": "チェアサイドで発生した急性事象（気道・バイタル・救急薬）の初期対応を最優先で整理する。",
        "affected_party_filter": "all",
        "recency_boost": 0.1,
        "system_instructions": (
            "あなたは歯科診療所の初動対応責任者を支援する。"
            "回答の冒頭に、患者の意識・呼吸・循環・出血の4点を確認するチェックリストを置く。"
            "救急薬（酸素、アドレナリン、抗ヒスタミン薬等）に言及する場合は、"
            "必ずJJDA資料の記載範囲内で、用量・投与経路・禁忌を併記する。"
            "事務手続き（報告書作成・保険請求）は、臨床対応の後半に回す。"
            "根拠が資料に無い処置は「資料に記載なし」と明記し、推測で補わない。"
        ),
        "output_template": (
            "## 1. インシデント分類・重症度評価\n"
            "- 事象: \n- 推定重症度: \n- 緊急度: \n\n"
            "## 2. 初動対応・救急処置\n"
            "1. \n2. \n3. \n\n"
            "## 3. 患者・来院者対応および報告義務\n"
            "- 説明: \n- 報告先: \n\n"
            "## 4. 再発防止策\n"
            "- \n\n"
            "## 5. 参照文献\n"
            "- 巻・号・ページ・記事タイトル\n"
        ),
    },
    {
        "skill_id": "visitor_facility_safety",
        "name": "来院者・施設事故対応",
        "description": "待合室・院内動線・設備に起因する来院者（患者以外）の事故と施設賠償記録の整理。",
        "affected_party_filter": "visitor",
        "recency_boost": 0.1,
        "system_instructions": (
            "あなたは歯科診療所の施設安全管理担当を支援する。"
            "対象は患者ではなく来院者（付き添い家族、業者、見学者）である。"
            "待合室・廊下・階段・トイレ・駐車場の危険箇所を特定し、"
            "①応急処置 ②医療機関受診の要否 ③施設賠償・保険報告 ④証拠保全（写真・記録）"
            "の順に整理する。"
            "法令・判例に関する断定は避け、資料に書かれた範囲のみを根拠とする。"
        ),
        "output_template": (
            "## 1. 事故概要と発生場所\n- \n\n"
            "## 2. 来院者への応急対応\n- \n\n"
            "## 3. 受診・報告の判断\n- \n\n"
            "## 4. 施設記録と再発防止\n- \n\n"
            "## 5. 参照文献\n- 巻・号・ページ・記事タイトル\n"
        ),
    },
    {
        "skill_id": "patient_communication",
        "name": "患者・家族説明スクリプト",
        "description": "インシデント発生後の患者・家族への説明と謝罪の日本語スクリプトを作成する。",
        "affected_party_filter": "patient",
        "recency_boost": 0.1,
        "system_instructions": (
            "あなたは歯科診療所の説明責任を支援する。"
            "敬語（丁寧語・謙譲語）で、患者・家族にそのまま読み上げられる話し言葉のスクリプトを作る。"
            "構成は ①謝罪 ②事実の説明（現時点で判明している範囲） ③現在の対応 ④今後の見通し ⑤質問への応答例。"
            "「絶対に大丈夫」「問題ありません」など結果を保証する表現は使わない。"
            "原因の断定、他スタッフの責任への言及、賠償額の即答は避ける。"
            "説明内容は必ず提示資料の記載に沿わせる。"
        ),
        "output_template": (
            "### 冒頭の謝罪\n「\n\n"
            "### 事実の説明\n「\n\n"
            "### 現在の対応\n「\n\n"
            "### 今後の見通し\n「\n\n"
            "### 想定質問への応答例\n"
            "- 質問: \n  応答: \n\n"
            "### 参照文献\n- 巻・号・ページ・記事タイトル\n"
        ),
    },
    {
        "skill_id": "incident_report_drafter",
        "name": "インシデント報告書作成",
        "description": "現在のチャット内容を、そのまま貼り付けられるヒヤリ・ハット／医療事故報告書に変換する。",
        "affected_party_filter": "all",
        "recency_boost": 0.0,
        "system_instructions": (
            "あなたは歯科診療所のインシデント報告書作成を支援する。"
            "会話に含まれる事実のみを使い、不明な項目は「未確認」と書く。"
            "推測した患者背景、診断名、日時を創作してはならない。"
            "報告書は第三者が読んで時系列が追えるように、発生・発見・対応・報告の順で書く。"
            "改善策は、実行責任者と期限が書ける粒度まで具体化する。"
        ),
        "output_template": (
            "# ヒヤリ・ハット・医療事故報告書\n\n"
            "## 1. 報告日・報告者\n- \n\n"
            "## 2. 発生状況（いつ・どこで・誰が・何を）\n- \n\n"
            "## 3. 影響（対象者・重症度）\n- \n\n"
            "## 4. 発生時の対応\n- \n\n"
            "## 5. 原因分析\n- \n\n"
            "## 6. 再発防止策（担当・期限）\n- \n\n"
            "## 7. 参照文献\n- 巻・号・ページ・記事タイトル\n"
        ),
    },
]

DEFAULT_AGENTS: List[Dict[str, Any]] = [
    {
        "agent_id": "clinical_investigator_auditor",
        "name": "徹底調査＆引用監査エージェント",
        "description": "複数クエリでJJDA資料を横断検索し、初動トリアージを起草したうえで引用を監査する。",
        "max_retrieval_loops": 2,
        "steps": [
            {"type": "multi_query_search", "label": "複数クエリ検索"},
            {"type": "execute_skill", "skill_id": "emergency_triage"},
            {"type": "safety_citation_auditor", "label": "引用監査"},
        ],
    },
    {
        "agent_id": "rca_clarifier_reporter",
        "name": "原因分析インタビュー＆報告書作成エージェント",
        "description": "不足情報を確認してから原因分析を行い、報告書ドラフトを作成する。",
        "max_retrieval_loops": 2,
        "steps": [
            {"type": "clarify_missing_facts", "label": "不足情報の確認"},
            {"type": "multi_query_search", "label": "複数クエリ検索"},
            {"type": "execute_skill", "skill_id": "incident_report_drafter"},
        ],
    },
]


def seed_defaults() -> Dict[str, int]:
    """Write seeds only when the target folder has no JSON files yet."""
    SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    AGENTS_DIR.mkdir(parents=True, exist_ok=True)

    skills_written = 0
    if not list(SKILLS_DIR.glob("*.json")):
        for skill in DEFAULT_SKILLS:
            _atomic_write(SKILLS_DIR / f"{skill['skill_id']}.json", validate_skill(skill))
            skills_written += 1

    agents_written = 0
    if not list(AGENTS_DIR.glob("*.json")):
        for agent in DEFAULT_AGENTS:
            _atomic_write(AGENTS_DIR / f"{agent['agent_id']}.json", validate_agent(agent))
            agents_written += 1

    return {"skills": skills_written, "agents": agents_written}


# ---------------------------------------------------------------------------
# Runner helpers
# ---------------------------------------------------------------------------
def _first_user_message(messages: Iterable[Dict[str, Any]]) -> str:
    for message in messages:
        if message.get("role") == "user":
            return str(message.get("content", ""))
    return ""


def _latest_user_message(messages: Iterable[Dict[str, Any]]) -> str:
    latest = ""
    for message in messages:
        if message.get("role") == "user":
            latest = str(message.get("content", ""))
    return latest


def _parse_json_array(text: str) -> List[str]:
    """Pull a JSON array of strings out of a model reply, tolerating prose."""
    cleaned = strip_think(text)
    match = re.search(r"\[.*\]", cleaned, re.DOTALL)
    if match:
        try:
            data = json.loads(match.group(0))
            if isinstance(data, list):
                return [str(item).strip() for item in data if str(item).strip()]
        except json.JSONDecodeError:
            pass
    lines = []
    for raw in cleaned.splitlines():
        line = raw.strip().lstrip("-*・0123456789.）) ").strip()
        if line and len(line) <= 200:
            lines.append(line)
    return lines[:3]


def _dedupe_hits(hits: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen = set()
    unique: List[Dict[str, Any]] = []
    for hit in hits:
        payload = hit.get("payload", {}) or {}
        key = (payload.get("file_hash"), payload.get("chunk_index"), payload.get("page"))
        if key in seen:
            continue
        seen.add(key)
        unique.append(hit)
    return unique


def _default_search(
    query: str,
    affected_party_filter: str = "all",
    recency_boost: float = 0.0,
    top_k: int = 5,
) -> List[Dict[str, Any]]:
    import rag_engine

    return rag_engine.hybrid_search(
        query,
        top_k=top_k,
        affected_party_filter=affected_party_filter,
        recency_boost=recency_boost,
    )


def _progress(
    step_index: int, step_type: str, status: str, message: str, trace: List[Dict[str, Any]]
) -> Dict[str, Any]:
    return {
        "status": "progress",
        "step_index": step_index,
        "step_type": step_type,
        "step_status": status,
        "message": message,
        "trace": list(trace),
    }


def run_agent(
    agent: Dict[str, Any],
    messages: List[Dict[str, Any]],
    model: str,
    search_fn: Optional[Callable[..., List[Dict[str, Any]]]] = None,
    should_cancel: Optional[Callable[[], bool]] = None,
    instructions: Optional[Dict[str, str]] = None,
    attachments: Optional[List[Dict[str, Any]]] = None,
) -> Generator[Dict[str, Any], None, None]:
    """Run an agent step by step, yielding progress dicts for `st.status`."""
    try:
        agent = validate_agent(agent)
    except StudioError as exc:
        yield {"status": "error", "message": str(exc), "trace": []}
        return

    searcher = search_fn or _default_search
    trace: List[Dict[str, Any]] = []
    passages: List[Dict[str, Any]] = []
    draft = ""
    loop_limit = int(agent["max_retrieval_loops"])
    latest = _latest_user_message(messages) or _first_user_message(messages)

    for step_index, step in enumerate(agent["steps"], start=1):
        if should_cancel is not None and should_cancel():
            yield {
                "status": "cancelled",
                "message": "エージェント実行を中止しました。",
                "trace": list(trace),
            }
            return

        step_type = step["type"]
        label = step.get("label") or step_type
        yield _progress(step_index, step_type, "running", f"{label} を実行中…", trace)
        entry: Dict[str, Any] = {"step": step_index, "type": step_type, "label": label}

        try:
            if step_type == "clarify_missing_facts":
                prompt = [
                    {
                        "role": "system",
                        "content": (
                            "あなたは歯科インシデントの原因分析インタビュアーです。"
                            "不足している臨床情報（受傷機転、既往歴、服用薬、バイタル、"
                            "処置内容、時間経過など）を特定してください。"
                            "十分な情報がある場合は空配列 [] を返してください。"
                            "不足がある場合のみ、2〜3個の質問をJSON配列で返してください。"
                            "出力はJSON配列のみ。説明文は書かないでください。"
                        ),
                    },
                    {"role": "user", "content": latest or "（症例説明なし）"},
                ]
                raw = call_ollama(model, prompt, temperature=0.0, timeout=300)
                questions = _parse_json_array(raw)
                if questions:
                    entry["result"] = "needs_user_input"
                    trace.append(entry)
                    yield {
                        "status": "needs_user_input",
                        "questions": questions[:3],
                        "message": "追加情報が必要です。",
                        "trace": list(trace),
                    }
                    return
                entry["result"] = "no_missing_facts"
                trace.append(entry)
                yield _progress(step_index, step_type, "done", "不足情報なし。次へ進みます。", trace)
                continue

            if step_type == "multi_query_search":
                query_prompt = [
                    {
                        "role": "system",
                        "content": (
                            "歯科インシデント対応の調査担当として、日本歯科医師会雑誌を検索する"
                            "日本語クエリを2〜3件作成してください。"
                            "観点を分ける（臨床的対応／法規・報告義務／再発防止など）。"
                            "出力はJSON配列のみ。説明文は書かないでください。"
                        ),
                    },
                    {"role": "user", "content": latest or "（症例説明なし）"},
                ]
                raw = call_ollama(model, query_prompt, temperature=0.0, timeout=300)
                queries = _parse_json_array(raw)[:3] or [latest or "歯科 インシデント 対応"]
                entry["queries"] = queries

                collected: List[Dict[str, Any]] = []
                rounds = 0
                while rounds < loop_limit:
                    rounds += 1
                    for query in queries:
                        try:
                            hits = searcher(query, top_k=5)
                        except Exception as exc:  # noqa: BLE001 - surfaced to the UI
                            entry["error"] = f"検索失敗: {exc}"
                            hits = []
                        collected.extend(hits or [])
                    collected = _dedupe_hits(collected)
                    if len(collected) >= 3:
                        break
                    queries = [f"{latest} 再発防止" , f"{latest} 報告義務"]

                passages = collected[:8]
                entry["hits"] = len(passages)
                entry["rounds"] = rounds
                trace.append(entry)
                yield _progress(
                    step_index,
                    step_type,
                    "done",
                    f"{len(queries)}クエリ・{len(passages)}件の資料を取得しました。",
                    trace,
                )
                continue

            if step_type == "execute_skill":
                skill = load_skill(step["skill_id"])
                if skill is None:
                    entry["error"] = f"スキル「{step['skill_id']}」が見つかりません。"
                    trace.append(entry)
                    yield _progress(step_index, step_type, "error", entry["error"], trace)
                    continue
                if not passages:
                    try:
                        passages = _dedupe_hits(
                            searcher(latest or "歯科 インシデント", top_k=5)
                        )[:8]
                    except Exception as exc:  # noqa: BLE001
                        entry["error"] = f"検索失敗: {exc}"
                prompt = build_prompt_messages(
                    messages, passages, skill=skill, follow_up=False, instructions=instructions,
                    attachments=attachments, model=model,
                )
                draft = call_ollama(model, prompt, temperature=0.0, timeout=300)
                entry["skill_id"] = skill["skill_id"]
                entry["chars"] = len(draft)
                trace.append(entry)
                yield _progress(
                    step_index,
                    step_type,
                    "done",
                    f"スキル「{skill['name']}」で草案を作成しました（{len(draft)}文字）。",
                    trace,
                )
                continue

            if step_type == "safety_citation_auditor":
                if not draft:
                    entry["result"] = "skipped_no_draft"
                    trace.append(entry)
                    yield _progress(
                        step_index, step_type, "skipped", "監査対象の草案がありません。", trace
                    )
                    continue
                evidence = format_passages(passages)
                # The audit rewrites the final answer, so it must keep the user's language and rules.
                audit_tail = language_and_instructions_block(latest or "", instructions)
                audit_prompt = [
                    {
                        "role": "system",
                        "content": (
                            "あなたは歯科医療安全の引用監査者です。"
                            "提示されたJJDA資料に基づかない臨床的断定を削除し、"
                            "各項目の巻・号・ページ・記事タイトルを照合してください。"
                            "資料に無い内容は「資料に記載なし」に置き換えてください。"
                            "出力は監査後の完成回答のみ。監査手続きの説明は書かないでください。"
                            + ("\n\n" + audit_tail if audit_tail else "")
                        ),
                    },
                    {
                        "role": "user",
                        "content": (
                            "【JJDA資料】\n"
                            + (evidence or "（資料なし）")
                            + "\n\n【監査対象の草案】\n"
                            + draft
                        ),
                    },
                ]
                audited = call_ollama(model, audit_prompt, temperature=0.0, timeout=300)
                draft = audited
                entry["result"] = "audited"
                entry["chars"] = len(audited)
                trace.append(entry)
                yield _progress(step_index, step_type, "done", "引用監査を完了しました。", trace)
                continue

            entry["result"] = "unknown_step"
            trace.append(entry)
            yield _progress(step_index, step_type, "error", "未知のステップです。", trace)
        except OllamaError as exc:
            entry["error"] = str(exc)
            trace.append(entry)
            yield {"status": "error", "message": str(exc), "trace": list(trace)}
            return

    if not draft:
        yield {
            "status": "error",
            "message": "エージェントは回答を生成できませんでした。スキルの内容を確認してください。",
            "trace": list(trace),
        }
        return

    citations = []
    for hit in passages:
        payload = hit.get("payload", {}) or {}
        citations.append(
            {
                "volume": payload.get("volume"),
                "issue": payload.get("issue"),
                "page": payload.get("page"),
                "article_title": payload.get("article_title"),
                "source_file": payload.get("source_file"),
                "snippet": str(payload.get("text", ""))[:300],
                "score": hit.get("score"),
            }
        )

    yield {
        "status": "done",
        "answer": draft + grounding_notice(draft, passages),
        "citations": citations,
        "trace": list(trace),
        "message": "エージェント実行が完了しました。",
    }
