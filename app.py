"""JJDA Dental Incident RAG — Streamlit UI (chat-assistant layout, English first, Material icons).

Local only: 127.0.0.1, no telemetry, no external API calls.
UI text is English first with a Japanese option (Settings > Language). Model answers stay Japanese
because the JJDA sources and the 5-section output format are Japanese.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

# Telemetry off before Streamlit reads it.
os.environ.setdefault("STREAMLIT_BROWSER_GATHER_USAGE_STATS", "false")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import streamlit as st

import memory_db as mdb
import rag_engine as rag
import studio_engine as studio

BASE_DIR = Path(__file__).resolve().parent
CSS_PATH = BASE_DIR / ".streamlit" / "chat.css"

st.set_page_config(
    page_title="JJDA Assist",
    page_icon=":material/medical_services:",
    layout="wide",
)

st.session_state.setdefault("lang", "English")
st.session_state.setdefault("view", "chat")


def tr(en: str, ja: str) -> str:
    """English first; Japanese when the user picks it in Settings."""
    return ja if st.session_state.get("lang") == "日本語" else en


# Static CSS file and constant strings only: no user text is ever put into HTML.
if CSS_PATH.exists():
    st.html(CSS_PATH)
FOOTER_TEXT = tr(
    "Decision support from JJDA articles. A dentist makes the final clinical decision. "
    "Do not enter personal information.",
    mdb.DISCLAIMER_JA,
)
st.html(
    "<style>[data-testid='stBottom'] > div::after{content:"
    + json.dumps(FOOTER_TEXT, ensure_ascii=False)
    + ";display:block;text-align:center;font-size:11.5px;color:#A0A5AD;padding:6px 0 10px;}</style>"
)

BOOT_ERROR = ""


def boot() -> str:
    try:
        os.umask(0o077)
        mdb.init_db()
        studio.seed_defaults()
        rag.ensure_dirs()
        mdb.harden_runtime_data()
    except Exception as exc:  # noqa: BLE001 - shown to staff
        return f"Startup failed / 初期化に失敗しました: {exc}"
    return ""


if "boot_error" not in st.session_state:
    st.session_state["boot_error"] = boot()
BOOT_ERROR = st.session_state["boot_error"]

NONE_LABEL = "(none)"
NEW_SKILL_LABEL = "(new skill)"
NEW_AGENT_LABEL = "(new agent)"
NORMAL_CHAT_LABEL = "(normal chat)"

SUGGESTIONS = [
    (
        "Waiting-room fall",
        "待合室での来院者の転倒",
        "待合室で来院者が転倒しました。初動対応と報告義務を教えてください。",
    ),
    (
        "Faint after anesthesia",
        "局所麻酔後の気分不良",
        "局所麻酔後に患者が気分不良を訴え、意識が遠のきました。初動対応を教えてください。",
    ),
    (
        "Needlestick injury",
        "スタッフの針刺し事故",
        "スタッフが使用済みの注射針で針刺し事故を起こしました。対応を教えてください。",
    ),
]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def current_session_id() -> str | None:
    return st.session_state.get("session_id")


def ensure_session(title: str = "New chat") -> str:
    session_id = current_session_id()
    if session_id and mdb.get_session(session_id):
        return session_id
    session_id = mdb.create_session(title, "patient")
    st.session_state["session_id"] = session_id
    return session_id


def describe_citation(citation: dict) -> str:
    volume = citation.get("volume") or "?"
    issue = citation.get("issue") or "?"
    page = citation.get("page") or "?"
    title = citation.get("article_title") or tr("Untitled article", "記事タイトル不明")
    score = citation.get("score")
    score_text = (
        f" ({tr('relevance', '関連度')} {float(score):.3f})"
        if isinstance(score, (int, float))
        else ""
    )
    return f"Vol.{volume} No.{issue} p.{page} — {title}{score_text}"


def citations_from_hits(hits: list[dict]) -> list[dict]:
    citations = []
    for hit in hits:
        payload = hit.get("payload", {}) or {}
        citations.append(
            {
                "volume": payload.get("volume"),
                "issue": payload.get("issue"),
                "page": payload.get("page"),
                "article_title": payload.get("article_title"),
                "source_file": payload.get("source_file"),
                "snippet": str(payload.get("text", ""))[:400],
                "score": hit.get("score"),
            }
        )
    return citations


def render_assistant_extras(citations: list[dict], trace: list[dict]) -> None:
    if citations:
        with st.expander(
            f":material/menu_book: {tr('Sources', '引用')} ({len(citations)})", expanded=False
        ):
            for citation in citations:
                st.markdown(f"- {describe_citation(citation)}")
                snippet = citation.get("snippet") or ""
                if snippet:
                    st.caption(snippet[:400])
    if trace:
        with st.expander(f":material/route: {tr('Agent trace', 'エージェント実行トレース')}", expanded=False):
            for entry in trace:
                st.markdown(
                    f"**{tr('Step', 'ステップ')} {entry.get('step', '?')}** — "
                    f"`{entry.get('type', '')}` {entry.get('label', '')}"
                )
                details = {
                    key: value
                    for key, value in entry.items()
                    if key not in {"step", "type", "label"}
                }
                if details:
                    st.json(details, expanded=False)


def active_skill() -> dict | None:
    skill_id = st.session_state.get("active_skill_id")
    if not skill_id:
        return None
    return studio.load_skill(skill_id)


def retrieval_for(
    session_messages: list[dict], skill: dict | None, turn_number: int
) -> tuple[list[dict], str]:
    first_user = ""
    latest_user = ""
    for message in session_messages:
        if message.get("role") == "user":
            if not first_user:
                first_user = message["content"]
            latest_user = message["content"]

    query = latest_user
    if turn_number > 1:
        query = rag.build_followup_query(first_user, latest_user)

    party = (skill or {}).get("affected_party_filter", "all")
    boost = float((skill or {}).get("recency_boost", 0.0) or 0.0)
    try:
        hits = rag.hybrid_search(
            query,
            top_k=5,
            affected_party_filter=party,
            recency_boost=boost,
        )
    except Exception:  # noqa: BLE001 - model/Qdrant failures are non-fatal
        hits = []
    return hits, query


def fallback_answer(query: str, hits: list[dict]) -> str:
    lines = [
        "1. インシデント分類・重症度評価",
        "- 資料検索を実行できませんでした。",
        "",
        "2. 初動対応・救急処置",
        "- 資料に記載なし",
        "",
        "3. 患者・来院者対応および報告義務",
        "- 資料に記載なし",
        "",
        "4. 再発防止策",
        "- 資料に記載なし",
        "",
        "5. 参照文献",
    ]
    if hits:
        for hit in hits:
            lines.append(f"- {describe_citation(hit.get('payload', {}))}")
    else:
        lines.append("- 該当資料なし")
    return "\n".join(lines)


def select_model(container, key: str, label: str, collapsed: bool = False) -> None:
    current_model = st.session_state.get("model", mdb.DEFAULT_MODEL)
    index = mdb.MODEL_CHOICES.index(current_model) if current_model in mdb.MODEL_CHOICES else 0
    st.session_state["model"] = container.selectbox(
        label,
        mdb.MODEL_CHOICES,
        index=index,
        key=key,
        label_visibility="collapsed" if collapsed else "visible",
        help=None
        if collapsed
        else tr("qwen3:8b runs with thinking turned off.", "qwen3:8b は思考モードを無効化して使用します。"),
    )


def select_skill(container, key: str, label: str, collapsed: bool = False) -> None:
    available = studio.list_skills()
    names = [NONE_LABEL] + [s["name"] for s in available]
    current_id = st.session_state.get("active_skill_id")
    current_name = next((s["name"] for s in available if s["skill_id"] == current_id), NONE_LABEL)
    choice = container.selectbox(
        label,
        names,
        index=names.index(current_name),
        key=key,
        label_visibility="collapsed" if collapsed else "visible",
    )
    st.session_state["active_skill_id"] = next(
        (s["skill_id"] for s in available if s["name"] == choice), None
    )


_open_id = current_session_id()
IS_HOME = st.session_state["view"] == "chat" and not (
    _open_id and mdb.get_session(_open_id) and mdb.get_messages(_open_id)
)


# ---------------------------------------------------------------------------
# Sidebar: brand, new chat, history, then settings
# ---------------------------------------------------------------------------
with st.sidebar:
    st.html(
        "<div class='brand'>JJDA Assist</div>"
        f"<div class='brand-sub'>{tr('Dental incident decision support · local', '歯科インシデント判断支援 · ローカル')}</div>"
    )

    if st.button(
        tr("New chat", "新しい相談"),
        icon=":material/add:",
        use_container_width=True,
        key="new_chat",
    ):
        st.session_state.pop("session_id", None)
        st.session_state.pop("pending_agent", None)
        st.session_state["view"] = "chat"
        st.rerun()

    sessions = mdb.list_sessions()
    st.html(f"<div class='side-label'>{tr('Recent', '最近')}</div>")
    if not sessions:
        st.caption(tr("No chats yet.", "まだ相談はありません。"))
    for session in sessions[:30]:
        is_active = session["id"] == current_session_id()
        key = ("sessact_" if is_active else "sess_") + session["id"]
        label = (session["title"] or tr("Untitled", "無題"))[:40]
        if st.button(label, key=key, use_container_width=True):
            st.session_state["session_id"] = session["id"]
            st.session_state.pop("pending_agent", None)
            st.session_state["view"] = "chat"
            st.rerun()

    st.html(f"<div class='side-label'>{tr('Workspace', 'ワークスペース')}</div>")
    for nav_key, nav_label, nav_icon in (
        ("skills", tr("Skills", "スキル"), ":material/extension:"),
        ("agents", tr("Agents", "エージェント"), ":material/smart_toy:"),
        ("upload", tr("Upload PDFs", "PDF登録"), ":material/upload_file:"),
    ):
        nav_active = st.session_state["view"] == nav_key
        if st.button(
            nav_label,
            icon=nav_icon,
            key=("navact_" if nav_active else "nav_") + nav_key,
            use_container_width=True,
        ):
            st.session_state["view"] = nav_key
            st.rerun()

    active_id = current_session_id()
    active_session = mdb.get_session(active_id) if active_id else None
    if active_session:
        with st.expander(f":material/more_horiz: {tr('Chat options', '相談の設定')}"):
            with st.form("session_admin", border=False):
                new_title = st.text_input(tr("Rename chat", "名前を変更"), value="")
                party_options = ["patient", "visitor", "staff"]
                current_party = (
                    active_session.get("affected_party")
                    if active_session.get("affected_party") in party_options
                    else "patient"
                )
                party_choice = st.selectbox(
                    tr("Affected party", "対象者"),
                    party_options,
                    index=party_options.index(current_party),
                )
                do_save = st.form_submit_button(
                    tr("Save", "保存"), icon=":material/edit:", use_container_width=True
                )
            if do_save:
                if new_title.strip():
                    mdb.rename_session(active_id, new_title.strip())
                if party_choice != active_session.get("affected_party"):
                    mdb.set_session_party(active_id, party_choice)
                st.rerun()
            if st.button(
                tr("Delete this chat", "この相談を削除"),
                icon=":material/delete:",
                use_container_width=True,
                key="delete_chat",
            ):
                mdb.delete_session(active_id)
                st.session_state.pop("session_id", None)
                st.session_state.pop("pending_agent", None)
                st.rerun()

    st.divider()
    with st.expander(f":material/tune: {tr('Settings', '設定')}"):
        st.radio(
            tr("Language", "言語"),
            ["English", "日本語"],
            key="lang",
            horizontal=True,
        )
        st.caption(
            tr(
                "Answers are written in Japanese to match the JJDA sources.",
                "回答はJJDAの原文に合わせて日本語で出力されます。",
            )
        )
        if IS_HOME:
            st.caption(tr("Model and skill are set under the message box.", "モデルとスキルは入力欄の下で選びます。"))
        else:
            select_model(st, "s_model", tr("Model", "使用モデル"))
            select_skill(st, "s_skill", tr("Skill", "適用スキル"))

        agents = studio.list_agents()
        agent_labels = [NORMAL_CHAT_LABEL] + [f"{a['name']}" for a in agents]
        agent_choice = st.selectbox(tr("Agent", "エージェント実行"), agent_labels, index=0)
        st.session_state["active_agent_id"] = None
        if agent_choice != NORMAL_CHAT_LABEL:
            for agent in agents:
                if agent["name"] == agent_choice:
                    st.session_state["active_agent_id"] = agent["agent_id"]
                    st.caption(agent.get("description", ""))

        st.markdown(f"**{tr('Hardware', 'ハードウェア')}**")
        status = mdb.get_system_status()
        loaded = ", ".join(status["models"]) if status["models"] else tr("none", "なし")
        st.caption(f"{tr('Loaded models', '読み込み中モデル')}: {loaded}")
        if st.button(
            tr("Free LLM RAM", "LLM RAMを解放"),
            icon=":material/memory:",
            use_container_width=True,
            key="free_ram",
        ):
            stopped = mdb.free_ollama_ram()
            st.success(tr("Stopped: ", "停止しました: ") + ", ".join(stopped))
            st.rerun()
        st.caption(
            f"{tr('Free disk', '空きディスク')}: {status['free_gb']} GB / {status['total_gb']} GB"
        )
        st.caption(
            tr(
                "Data stays in files on this Mac (chat_sessions.db, qdrant_db, data). "
                "Turn on FileVault and agree a retention and deletion routine.",
                "データはこのMac内のファイルに保存されます（chat_sessions.db / qdrant_db / data）。"
                "FileVaultを有効にし、保存期間と削除手順を院内で決めてください。",
            )
        )

if BOOT_ERROR:
    st.error(BOOT_ERROR)

view = st.session_state["view"]


# ---------------------------------------------------------------------------
# Tab 1 — Chat
# ---------------------------------------------------------------------------
if view == "chat":
    session_id = current_session_id()
    history: list[dict] = []
    if session_id and mdb.get_session(session_id):
        history = mdb.get_messages(session_id)
    else:
        st.session_state.pop("session_id", None)

    user_text = None
    if not history:
        st.html(
            "<div class='hero'>"
            "<div class='wordmark'>JJDA<span class='badge'>LOCAL</span></div>"
            f"<p>{tr('Describe the incident. Answers are grounded in JJDA journal pages.', 'インシデントの状況を入力してください。JJDAの記載に基づいて回答します。')}</p>"
            "</div>"
        )
        with st.form("composer", clear_on_submit=True, border=False):
            composer_text = st.text_area(
                tr("Message", "メッセージ"),
                placeholder=tr(
                    "Describe the incident (no personal information). Ctrl+Enter to send.",
                    "インシデントの内容を入力（個人情報は入力しないでください）。Ctrl+Enterで送信",
                ),
                label_visibility="collapsed",
                height=96,
                key="composer_text",
            )
            col_skill, col_model, col_gap, col_send = st.columns([3, 3, 4, 1], vertical_alignment="center")
            select_skill(col_skill, "c_skill", tr("Skill", "スキル"), collapsed=True)
            select_model(col_model, "c_model", tr("Model", "モデル"), collapsed=True)
            sent = col_send.form_submit_button(
                " ", icon=":material/arrow_upward:", type="primary", use_container_width=True
            )
        if sent and composer_text.strip():
            user_text = composer_text.strip()
        chip_cols = st.columns(len(SUGGESTIONS))
        for index, (column, (label_en, label_ja, prompt_ja)) in enumerate(zip(chip_cols, SUGGESTIONS)):
            if column.button(
                tr(label_en, label_ja),
                key=f"chip_{index}",
                icon=":material/arrow_outward:",
                use_container_width=True,
            ):
                user_text = prompt_ja
        st.html(
            f"<div class='chip-note'>{tr('Example prompts are sent in Japanese to match the sources.', '例文は資料に合わせて日本語で送信されます。')}</div>"
        )
    else:
        for message in history:
            role = message.get("role", "assistant")
            avatar = ":material/auto_awesome:" if role == "assistant" else ":material/person:"
            with st.chat_message(role, avatar=avatar):
                st.markdown(message.get("content", ""))
                if role == "assistant":
                    render_assistant_extras(
                        message.get("citations") or [], message.get("trace") or []
                    )

        pending = st.session_state.get("pending_agent")
        if pending:
            st.warning(
                tr("This chat is waiting for more information: ", "この症例は追加情報の入力を待っています: ")
                + " / ".join(pending.get("questions", []))
            )

        user_text = st.chat_input(
            tr(
                "Reply (no personal information)",
                "続きを入力（個人情報は入力しないでください）",
            )
        )

    if user_text:
        session_id = ensure_session(user_text[:40])
        clean_text = mdb.scrub_pii(user_text)
        mdb.append_message(session_id, "user", clean_text)
        history = mdb.get_messages(session_id)

        assistant_text = ""
        citations: list[dict] = []
        trace: list[dict] = []
        mode_used = "chat"
        model_used = st.session_state.get("model", mdb.DEFAULT_MODEL)

        agent_id = st.session_state.get("active_agent_id")
        agent = studio.load_agent(agent_id) if agent_id else None

        with st.chat_message("user", avatar=":material/person:"):
            st.markdown(clean_text)

        if agent:
            mode_used = f"agent:{agent['agent_id']}"
            with st.chat_message("assistant", avatar=":material/auto_awesome:"):
                with st.status(tr("Running agent...", "エージェント実行中..."), expanded=True) as status_box:
                    for event in studio.run_agent(
                        agent,
                        history,
                        model_used,
                        should_cancel=lambda: False,
                    ):
                        state = event.get("status")
                        if state == "progress":
                            status_box.write(event.get("message", ""))
                            continue
                        if state == "needs_user_input":
                            trace = event.get("trace", [])
                            questions = event.get("questions", [])
                            assistant_text = (
                                "追加情報が必要です。次の点を教えてください。\n\n"
                                + "\n".join(f"- {q}" for q in questions)
                            )
                            st.session_state["pending_agent"] = {
                                "agent_id": agent["agent_id"],
                                "questions": questions,
                            }
                            status_box.update(
                                label=tr("Waiting for more information", "追加情報を待っています"),
                                state="complete",
                            )
                            break
                        if state == "error":
                            assistant_text = f"エラー: {event.get('message', '')}"
                            trace = event.get("trace", [])
                            status_box.update(label=tr("Error", "エラー"), state="error")
                            break
                        if state == "cancelled":
                            assistant_text = "エージェント実行を中止しました。"
                            status_box.update(label=tr("Cancelled", "中止"), state="complete")
                            break
                        if state == "done":
                            assistant_text = event.get("answer", "")
                            citations = event.get("citations", [])
                            trace = event.get("trace", [])
                            status_box.update(label=tr("Done", "完了"), state="complete")
                            break
                if assistant_text:
                    st.markdown(assistant_text)
                    render_assistant_extras(citations, trace)
            if assistant_text:
                mdb.append_message(
                    session_id,
                    "assistant",
                    assistant_text,
                    mode_used=mode_used,
                    model_used=model_used,
                    citations=citations,
                    trace=trace,
                )
            st.rerun()
        else:
            skill = active_skill()
            if skill:
                mode_used = f"skill:{skill['skill_id']}"
            user_turns = len([m for m in history if m.get("role") == "user"])
            with st.chat_message("assistant", avatar=":material/auto_awesome:"):
                hits, query_used = retrieval_for(history, skill, user_turns)
                citations = citations_from_hits(hits)
                if not hits:
                    st.warning(
                        tr(
                            "No JJDA articles are indexed yet, so this answer has no citations. "
                            "Add them in the Upload PDFs tab.",
                            "JJDA資料が未登録のため、引用なしで回答します。"
                            "「PDF登録」タブから登録してください。",
                        )
                    )
                prompt_messages = mdb.build_prompt_messages(
                    history, hits, skill=skill, follow_up=user_turns > 1, model=model_used
                )
                try:
                    assistant_text = mdb.call_ollama(
                        model_used, prompt_messages, temperature=0.0, timeout=300
                    )
                    assistant_text += mdb.grounding_notice(assistant_text, hits)
                except mdb.OllamaError as exc:
                    assistant_text = fallback_answer(query_used, hits)
                    st.error(str(exc))
                except Exception as exc:  # noqa: BLE001
                    assistant_text = fallback_answer(query_used, hits)
                    st.error(f"{tr('Could not generate an answer', '回答の生成に失敗しました')}: {exc}")
                st.markdown(assistant_text)
                render_assistant_extras(citations, trace)
            mdb.append_message(
                session_id,
                "assistant",
                assistant_text,
                mode_used=mode_used,
                model_used=model_used,
                citations=citations,
                trace=trace,
            )
            st.rerun()


# ---------------------------------------------------------------------------
# Tab 2 — Skills studio
# ---------------------------------------------------------------------------
if view == "skills":
    st.subheader(tr("Skills", "スキル作成・管理"))
    st.caption(tr("Edit the JSON files in the skills/ folder from here.", "skills/ フォルダのJSONをUIから編集します。"))

    skills = studio.list_skills()
    names = [NEW_SKILL_LABEL] + [f"{s['name']} [{s['skill_id']}]" for s in skills]
    picked = st.selectbox(tr("Skill to edit", "編集するスキル"), names, index=0)

    selected = None
    if picked != NEW_SKILL_LABEL:
        for skill in skills:
            if f"{skill['name']} [{skill['skill_id']}]" == picked:
                selected = skill
                break

    defaults = {
        "skill_id": "",
        "name": "",
        "description": "",
        "affected_party_filter": "all",
        "recency_boost": 0.0,
        "system_instructions": "",
        "output_template": "",
    }
    current = dict(defaults)
    if selected:
        current.update(selected)

    with st.form("skill_form"):
        col_a, col_b = st.columns(2)
        skill_id = col_a.text_input(
            tr("skill_id (a-z, 0-9, _)", "skill_id（半角英小文字・数字・_）"), value=current["skill_id"]
        )
        name = col_b.text_input(tr("Display name", "表示名"), value=current["name"])
        description = st.text_input(tr("Description", "説明"), value=current["description"])
        col_c, col_d = st.columns(2)
        party = col_c.selectbox(
            "affected_party_filter",
            ["all", "patient", "visitor", "staff"],
            index=["all", "patient", "visitor", "staff"].index(
                current["affected_party_filter"]
                if current["affected_party_filter"] in {"all", "patient", "visitor", "staff"}
                else "all"
            ),
        )
        boost = col_d.slider(
            "recency_boost", 0.0, 0.30, float(current["recency_boost"] or 0.0), 0.01
        )
        system_instructions = st.text_area(
            tr("system_instructions (behaviour rules, Japanese)", "system_instructions（日本語の行動指示）"),
            value=current["system_instructions"],
            height=220,
        )
        output_template = st.text_area(
            tr("output_template (Markdown headings)", "output_template（Markdown見出し）"),
            value=current["output_template"],
            height=220,
        )
        saved = st.form_submit_button(tr("Save", "保存"), type="primary", icon=":material/save:")

    if saved:
        payload = {
            "skill_id": skill_id.strip(),
            "name": name.strip(),
            "description": description.strip(),
            "affected_party_filter": party,
            "recency_boost": float(boost),
            "system_instructions": system_instructions,
            "output_template": output_template,
        }
        try:
            studio.save_skill(payload)
            st.success(tr("Skill saved: ", "スキルを保存しました: ") + payload["name"])
            st.rerun()
        except studio.StudioError as exc:
            st.error(str(exc))
        except Exception as exc:  # noqa: BLE001
            st.error(f"{tr('Could not save', '保存に失敗しました')}: {exc}")

    if selected:
        col_dup, col_del = st.columns(2)
        with col_dup.form("skill_duplicate"):
            new_id = st.text_input(
                tr("Duplicate to skill_id", "複製先 skill_id"), value=f"{selected['skill_id']}_copy"
            )
            if st.form_submit_button(tr("Duplicate", "複製"), icon=":material/content_copy:"):
                try:
                    studio.duplicate_skill(selected["skill_id"], new_id.strip())
                    st.success(tr("Duplicated.", "複製しました。"))
                    st.rerun()
                except studio.StudioError as exc:
                    st.error(str(exc))
        if col_del.button(
            f"{tr('Delete', '削除')}: {selected['name']}",
            type="secondary",
            icon=":material/delete:",
            key="delete_skill",
        ):
            studio.delete_skill(selected["skill_id"])
            st.success(tr("Deleted.", "削除しました。"))
            st.rerun()


# ---------------------------------------------------------------------------
# Tab 3 — Agent studio
# ---------------------------------------------------------------------------
if view == "agents":
    st.subheader(tr("Agents", "エージェント作成・管理"))
    st.caption(
        tr(
            "Steps always run one after another (2 to 4 steps).",
            "ステップは厳密に順次実行されます（2〜4ステップ）。",
        )
    )

    agents = studio.list_agents()
    agent_names = [NEW_AGENT_LABEL] + [f"{a['name']} [{a['agent_id']}]" for a in agents]
    picked_agent = st.selectbox(tr("Agent to edit", "編集するエージェント"), agent_names, index=0)

    selected_agent = None
    if picked_agent != NEW_AGENT_LABEL:
        for agent in agents:
            if f"{agent['name']} [{agent['agent_id']}]" == picked_agent:
                selected_agent = agent
                break

    agent_defaults = {
        "agent_id": "",
        "name": "",
        "description": "",
        "max_retrieval_loops": 2,
        "steps": [],
    }
    agent_current = dict(agent_defaults)
    if selected_agent:
        agent_current.update(selected_agent)

    all_skills = studio.list_skills()
    skill_ids = [s["skill_id"] for s in all_skills]
    step_rows = list(agent_current["steps"]) + [{}] * (4 - len(agent_current["steps"]))

    with st.form("agent_form"):
        col_a, col_b = st.columns(2)
        agent_id = col_a.text_input(
            tr("agent_id (a-z, 0-9, _)", "agent_id（半角英小文字・数字・_）"),
            value=agent_current["agent_id"],
        )
        agent_name = col_b.text_input(tr("Display name", "表示名"), value=agent_current["name"])
        agent_description = st.text_input(tr("Description", "説明"), value=agent_current["description"])
        loops = st.slider(
            "max_retrieval_loops", 1, 3, int(agent_current["max_retrieval_loops"])
        )

        st.markdown(f"**{tr('Steps (run top to bottom)', 'ステップ（上から順に実行）')}**")
        chosen_steps = []
        unused_label = "(unused)"
        for index, row in enumerate(step_rows, start=1):
            col_t, col_s = st.columns([2, 2])
            current_type = str(row.get("type", "")) if row else ""
            type_options = [unused_label] + list(studio.STEP_TYPES)
            type_index = (
                type_options.index(current_type)
                if current_type in type_options
                else 0
            )
            step_type = col_t.selectbox(
                f"{tr('Step', 'ステップ')} {index} {tr('type', '種類')}",
                type_options,
                index=type_index,
                key=f"step_type_{index}",
            )
            skill_default = row.get("skill_id", "") if row else ""
            skill_index = (
                skill_ids.index(skill_default) + 1
                if skill_default in skill_ids
                else 0
            )
            skill_pick = col_s.selectbox(
                f"{tr('Step', 'ステップ')} {index} {tr('skill (execute_skill only)', 'スキル（execute_skillのみ）')}",
                [NONE_LABEL] + skill_ids,
                index=skill_index,
                key=f"step_skill_{index}",
            )
            if step_type != unused_label:
                step = {"type": step_type}
                if step_type == "execute_skill":
                    step["skill_id"] = skill_pick if skill_pick != NONE_LABEL else ""
                chosen_steps.append(step)

        saved_agent = st.form_submit_button(tr("Save", "保存"), type="primary", icon=":material/save:")

    if saved_agent:
        payload = {
            "agent_id": agent_id.strip(),
            "name": agent_name.strip(),
            "description": agent_description.strip(),
            "max_retrieval_loops": int(loops),
            "steps": chosen_steps,
        }
        try:
            studio.save_agent(payload)
            st.success(tr("Agent saved: ", "エージェントを保存しました: ") + payload["name"])
            st.rerun()
        except studio.StudioError as exc:
            st.error(str(exc))
        except Exception as exc:  # noqa: BLE001
            st.error(f"{tr('Could not save', '保存に失敗しました')}: {exc}")

    if selected_agent:
        if st.button(
            f"{tr('Delete', '削除')}: {selected_agent['name']}",
            type="secondary",
            icon=":material/delete:",
            key="delete_agent",
        ):
            studio.delete_agent(selected_agent["agent_id"])
            st.success(tr("Deleted.", "削除しました。"))
            st.rerun()


# ---------------------------------------------------------------------------
# Tab 4 — Upload
# ---------------------------------------------------------------------------
if view == "upload":
    st.subheader(tr("Upload PDFs", "新規巻号PDFアップロード"))
    st.caption(
        tr(
            "Add monthly issues or whole volumes, for example Vol. 79. "
            "The first run needs internet once to fetch the models from Hugging Face.",
            "Vol.79 のような月号・年度分をまとめて登録できます。"
            "初回はHugging Faceからのモデル取得にインターネット接続が必要です。",
        )
    )

    uploads = st.file_uploader(
        tr("Drop PDFs here (several allowed)", "PDFをドラッグ＆ドロップ（複数可）"),
        type=["pdf"],
        accept_multiple_files=True,
    )
    col_v, col_i, col_f = st.columns(3)
    volume_override = col_v.text_input(tr("Volume (optional, e.g. 79)", "巻（任意・例: 79）"), value="")
    issue_override = col_i.text_input(tr("Issue (optional, e.g. 04)", "号（任意・例: 04）"), value="")
    force_reindex = col_f.checkbox(tr("Force re-index", "Force Re-index"), value=False)

    if st.button(
        tr("Import", "取り込む"),
        type="primary",
        disabled=not uploads,
        icon=":material/cloud_upload:",
        key="import_pdfs",
    ):
        for upload in uploads or []:
            data = upload.getvalue()
            try:
                stored_path, digest, safe_name = rag.validate_and_store_pdf(
                    upload.name, data
                )
            except ValueError as exc:
                st.error(f"{upload.name}: {exc}")
                continue
            except Exception as exc:  # noqa: BLE001
                st.error(f"{upload.name}: {tr('could not be saved', '保存に失敗しました')}: {exc}")
                continue

            with st.status(f"{safe_name} {tr('processing...', 'を処理中...')}", expanded=True) as box:
                for event in rag.ingest_pdf(
                    stored_path,
                    volume=volume_override.strip(),
                    issue=issue_override.strip(),
                    force=force_reindex,
                    source_filename=safe_name,
                ):
                    state = event.get("status")
                    message = event.get("message", "")
                    if state == "progress":
                        box.write(message)
                        continue
                    if state == "skipped":
                        box.update(label=tr("Skipped", "スキップ"), state="complete")
                        st.info(message)
                        break
                    if state == "error":
                        box.update(label=tr("Error", "エラー"), state="error")
                        st.error(message)
                        break
                    if state == "done":
                        box.update(label=tr("Done", "完了"), state="complete")
                        st.success(message)
                        break
        mdb.harden_runtime_data()
        st.rerun()

    st.divider()
    st.subheader(tr("Indexed volumes", "登録済みの巻号"))
    rows = rag.registry_volume_table()
    if rows:
        st.dataframe(rows, use_container_width=True, hide_index=True)
        delete_labels = [
            f"Vol.{row['volume']} No.{row['issue']} — {row['filename']}" for row in rows
        ]
        picked_delete = st.selectbox(tr("Volume to delete", "削除する巻号"), delete_labels)
        if st.button(
            tr("Delete this volume", "この巻号を削除"),
            type="secondary",
            icon=":material/delete:",
            key="delete_volume",
        ):
            row = rows[delete_labels.index(picked_delete)]
            try:
                rag.delete_volume(str(row["volume"]), str(row["issue"]))
                rag.remove_registry_volume(str(row["volume"]), str(row["issue"]))
                st.success(tr("Deleted.", "削除しました。"))
                st.rerun()
            except Exception as exc:  # noqa: BLE001
                st.error(f"{tr('Could not delete', '削除に失敗しました')}: {exc}")
    else:
        st.info(tr("No volumes indexed yet.", "まだ登録された巻号はありません。"))

    st.caption(
        tr(
            "Note: the yomitoku licence may be non-commercial. Check it before clinic use.",
            "注意: yomitoku のライセンスは非商用限定の可能性があります。"
            "診療所での利用前に必ずライセンスを確認してください。",
        )
    )
