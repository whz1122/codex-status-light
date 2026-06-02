import glob
import json
import re
import sqlite3
import sys
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional


CODEX_HOME = Path.home() / ".codex"
LOG_DB = CODEX_HOME / "logs_2.sqlite"
STATE_DB = CODEX_HOME / "state_5.sqlite"
SESSIONS_ROOT = CODEX_HOME / "sessions"
APP_ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = APP_ROOT / "config.json"
DEFAULT_TARGET_CWD = r"\\192.168.1.119\work\ai-web-react"

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


@dataclass
class ThreadInfo:
    id: str
    title: str
    approval_mode: str
    updated_at_ms: int
    cwd: str


def load_config() -> dict:
    default_config = {"targetCwd": DEFAULT_TARGET_CWD}

    if not CONFIG_PATH.exists():
        return default_config

    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default_config

    if not isinstance(data, dict):
        return default_config

    target_cwd = data.get("targetCwd")
    if not isinstance(target_cwd, str) or not target_cwd.strip():
        return default_config

    return {"targetCwd": target_cwd}


def iso_from_ms(value: int) -> str:
    return datetime.fromtimestamp(value / 1000, tz=timezone.utc).isoformat()


def normalize_cwd(value: Optional[str]) -> str:
    if not value:
        return ""

    text = value.strip().replace("/", "\\")

    if text.startswith("\\\\?\\UNC\\"):
        text = "\\" + text[7:]
    elif text.startswith("\\\\?\\"):
        text = text[4:]

    return text.rstrip("\\").lower()


def clean_text(value: Optional[str]) -> Optional[str]:
    if not value or not isinstance(value, str):
        return None

    text = re.sub(r"\s+", " ", value).strip()
    return text or None


def shorten_text(value: Optional[str], limit: int = 120) -> Optional[str]:
    text = clean_text(value)
    if not text:
        return None

    if len(text) <= limit:
        return text

    return text[: limit - 3].rstrip() + "..."


def find_target_thread(target_cwd: str) -> Optional[ThreadInfo]:
    if not STATE_DB.exists():
        return None

    target = normalize_cwd(target_cwd)
    conn = sqlite3.connect(STATE_DB)
    try:
        cur = conn.cursor()
        rows = cur.execute(
            """
            SELECT id, title, approval_mode, updated_at_ms, cwd
            FROM threads
            ORDER BY updated_at_ms DESC
            """
        ).fetchall()

        for row in rows:
            if normalize_cwd(row[4]) != target:
                continue

            return ThreadInfo(
                id=row[0],
                title=row[1],
                approval_mode=row[2],
                updated_at_ms=row[3],
                cwd=row[4],
            )

        return None
    finally:
        conn.close()


def find_last_log_event(thread_id: str):
    conn = sqlite3.connect(LOG_DB)
    try:
        cur = conn.cursor()
        return cur.execute(
            """
            SELECT id, ts, target, feedback_log_body
            FROM logs
            WHERE thread_id = ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (thread_id,),
        ).fetchone()
    finally:
        conn.close()


def find_recent_signal(thread_id: str):
    conn = sqlite3.connect(LOG_DB)
    try:
        cur = conn.cursor()
        return cur.execute(
            """
            SELECT id, ts, target, feedback_log_body
            FROM logs
            WHERE thread_id = ?
              AND (
                feedback_log_body LIKE '%response.created%'
                OR feedback_log_body LIKE '%response.in_progress%'
                OR feedback_log_body LIKE '%response.output_text.delta%'
                OR feedback_log_body LIKE '%response.completed%'
                OR feedback_log_body LIKE '%decision=pending%'
                OR feedback_log_body LIKE '%decision=approved%'
                OR feedback_log_body LIKE '%reasoning_effort=high%'
                OR feedback_log_body LIKE '%model=gpt-5.4%'
                OR target LIKE 'codex_core::spawn%'
                OR target LIKE 'codex_core::stream_events_utils%'
              )
            ORDER BY id DESC
            LIMIT 120
            """,
            (thread_id,),
        ).fetchall()
    finally:
        conn.close()


def latest_session_file(thread_id: str) -> Optional[Path]:
    pattern = str(SESSIONS_ROOT / "*" / "*" / "*" / f"*{thread_id}*.jsonl")
    matches = sorted(glob.glob(pattern))
    if not matches:
        return None
    return Path(matches[-1])


def summarize_function_call(name: Optional[str], arguments: Optional[str]) -> Optional[str]:
    if not name:
        return None

    parsed_args = {}
    if isinstance(arguments, str):
        try:
            parsed_args = json.loads(arguments)
        except json.JSONDecodeError:
            parsed_args = {}

    if name == "shell_command":
        command = shorten_text(parsed_args.get("command"), 96)
        return f"执行命令: {command}" if command else "执行命令"

    if name == "apply_patch":
        return "正在修改代码文件"

    if name == "update_plan":
        return "正在更新任务计划"

    if name == "request_user_input":
        return "正在等待用户输入"

    return f"调用工具: {name}"


def summarize_message_text(content) -> Optional[str]:
    if not isinstance(content, list):
        return None

    parts = []
    for item in content:
        if not isinstance(item, dict):
            continue
        text = clean_text(item.get("text"))
        if text:
            parts.append(text)

    if not parts:
        return None

    return shorten_text(" ".join(parts), 120)


def infer_approval_hint(session_file: Optional[Path]) -> Optional[str]:
    if not session_file or not session_file.exists():
        return None

    last_approval = None
    with session_file.open("r", encoding="utf-8", errors="ignore") as handle:
        for line in handle:
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue

            if item.get("type") != "response_item":
                continue

            payload = item.get("payload") or {}
            if payload.get("type") != "function_call":
                continue

            arguments = payload.get("arguments")
            if not isinstance(arguments, str):
                continue

            try:
                parsed_args = json.loads(arguments)
            except json.JSONDecodeError:
                continue

            if parsed_args.get("sandbox_permissions") != "require_escalated":
                continue

            last_approval = parsed_args.get("justification") or "命令需要审批"

    return last_approval


def infer_live_detail(session_file: Optional[Path]) -> Optional[str]:
    if not session_file or not session_file.exists():
        return None

    tail_lines = deque(maxlen=220)
    with session_file.open("r", encoding="utf-8", errors="ignore") as handle:
        for line in handle:
            tail_lines.append(line)

    latest_agent = None
    latest_tool = None
    latest_assistant = None
    latest_user = None

    for line in reversed(tail_lines):
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            continue

        item_type = item.get("type")
        payload = item.get("payload") or {}

        if item_type == "event_msg":
            payload_type = payload.get("type")

            if payload_type == "agent_message" and not latest_agent:
                latest_agent = shorten_text(payload.get("message"))
            elif payload_type == "user_message" and not latest_user:
                message = shorten_text(payload.get("message"))
                if message:
                    latest_user = f"用户: {message}"

        elif item_type == "response_item":
            payload_type = payload.get("type")

            if payload_type == "function_call" and not latest_tool:
                latest_tool = summarize_function_call(
                    payload.get("name"),
                    payload.get("arguments"),
                )
            elif payload_type == "message" and payload.get("role") == "assistant" and not latest_assistant:
                latest_assistant = summarize_message_text(payload.get("content"))

        if latest_agent and latest_tool:
            break

    return latest_agent or latest_tool or latest_assistant or latest_user


def build_status():
    config = load_config()
    target_cwd = config["targetCwd"]

    if not LOG_DB.exists() or not STATE_DB.exists():
        return {
            "ok": False,
            "error": "未找到 Codex 本地数据库",
        }

    thread = find_target_thread(target_cwd)
    if not thread:
        return {
            "ok": False,
            "error": f"未找到目标线程: {target_cwd}",
        }

    session_file = latest_session_file(thread.id)
    recent_signal = find_recent_signal(thread.id)
    last_event = find_last_log_event(thread.id)
    approval_hint = infer_approval_hint(session_file)
    live_detail = infer_live_detail(session_file)

    now_ms = int(time.time() * 1000)
    stale_seconds = max(0, int((now_ms - thread.updated_at_ms) / 1000))
    joined = "\n".join(row[3] or "" for row in recent_signal[:16])

    state = "idle"
    label = "红灯常亮"
    detail = live_detail or "Codex 回合结束"

    if approval_hint and thread.approval_mode != "never":
        state = "approval"
        label = "黄灯急闪"
        detail = approval_hint
    elif "decision=pending" in joined and thread.approval_mode != "never":
        state = "approval"
        label = "黄灯急闪"
        detail = approval_hint or live_detail or "Codex 等待审批"
    elif (
        "response.created" in joined
        or "response.in_progress" in joined
        or "response.output_text.delta" in joined
        or "codex_core::spawn" in joined
        or "codex_core::stream_events_utils" in joined
        or "model=gpt-5.4" in joined
        or "reasoning_effort=high" in joined
    ) and stale_seconds <= 30:
        state = "busy"
        label = "绿灯呼吸"
        detail = live_detail or "Codex 正在处理请求"
    else:
        state = "idle"
        label = "红灯常亮"
        detail = live_detail or "Codex 回合结束"

    return {
        "ok": True,
        "payload": {
            "state": state,
            "label": label,
            "detail": detail,
            "updatedAt": iso_from_ms(thread.updated_at_ms),
            "source": str(LOG_DB),
            "thread": {
                "id": thread.id,
                "title": thread.title,
                "approvalMode": thread.approval_mode,
                "updatedAtMs": thread.updated_at_ms,
                "cwd": thread.cwd,
            },
            "targetCwd": target_cwd,
            "lastEvent": last_event[2] if last_event else "unknown",
            "approvalPending": state == "approval",
            "approvalHint": approval_hint,
            "staleSeconds": stale_seconds,
        },
    }


if __name__ == "__main__":
    print(json.dumps(build_status(), ensure_ascii=False))
