"""Build a timestamped event log for a session's events.jsonl.

Reads the tail of the file and produces:
  - main: events that belong to the parent process (no agentId)
  - subagents: one stream per dispatched subagent, keyed by agentId

Tool start/complete pairs collapse into a single entry with duration so the
log reads as "what happened" rather than "what was emitted".
"""

from __future__ import annotations

import json
import logging
import os
from collections import defaultdict
from datetime import datetime

from .constants import SESSION_STATE_DIR
from .models import EventLogEntry, SessionEventLog, SubagentLog, SubagentMessage

logger = logging.getLogger(__name__)

EVENTS_DIR = SESSION_STATE_DIR

# Event types that are noisy / structural and not interesting in a log view.
_SKIP_TYPES = frozenset(
    {
        "hook.start",
        "hook.end",
        "assistant.turn_start",
        "assistant.turn_end",
        "system.message",
        "system.notification",
        "session.start",
        "session.resume",
        "session.model_change",
        "session.mode_changed",
    }
)

# Reasonable cap on log entry width — keeps the UI tidy.
_SUMMARY_MAX = 130


def _truncate(s: str | None, n: int = _SUMMARY_MAX) -> str:
    if not s:
        return ""
    s = s.strip().replace("\n", " ")
    return s if len(s) <= n else s[: n - 1] + "…"


def _tool_args_preview(args, max_len: int = 80) -> str:
    """Pick the most informative arg for a single-line preview."""
    if not args:
        return ""
    if isinstance(args, dict):
        # Stable order of common-keys lookup; first hit wins.
        for key in ("path", "file_path", "command", "cmd", "skill", "session_id", "url"):
            if key in args and args[key]:
                return f"{key}={_truncate(str(args[key]), max_len)}"
        keys = ", ".join(list(args.keys())[:3])
        return f"({keys})" if keys else ""
    return _truncate(str(args), max_len)


def _summarize(evt: dict) -> str:
    """Build a one-line human-readable summary for an event."""
    t = evt.get("type", "")
    data = evt.get("data", {}) or {}

    if t == "tool.execution_start":
        name = data.get("toolName", "?")
        preview = _tool_args_preview(data.get("arguments"))
        return f"{name} {preview}".strip()
    if t == "assistant.message":
        content = data.get("content") or ""
        if content:
            return _truncate(content, _SUMMARY_MAX)
        reqs = data.get("toolRequests") or []
        if reqs:
            names = ", ".join(r.get("name", "?") for r in reqs[:3])
            extra = "" if len(reqs) <= 3 else f" +{len(reqs) - 3}"
            return f"calling: {names}{extra}"
        return ""
    if t == "user.message":
        return _truncate(data.get("content", ""), _SUMMARY_MAX)
    if t == "subagent.started":
        name = data.get("agentDisplayName") or data.get("agentName") or "?"
        desc = _truncate(data.get("agentDescription", ""), 80)
        return f"dispatched {name}: {desc}" if desc else f"dispatched {name}"
    if t == "subagent.completed":
        return "subagent completed"
    if t == "subagent.failed":
        err = _truncate(data.get("error", "subagent failed"), 100)
        return f"subagent failed — {err}" if err else "subagent failed"
    if t == "session.compaction_start":
        return "compacting context…"
    if t == "session.compaction_complete":
        return "compaction complete"
    if t == "session.task_complete":
        return "task complete"
    if t == "session.error":
        return _truncate(data.get("message", "session error"), _SUMMARY_MAX)
    if t == "skill.invoked":
        return f"skill: {data.get('skillName') or data.get('skill') or '?'}"
    return ""


def _ms_between(start_iso: str, end_iso: str) -> int | None:
    """Return milliseconds between two ISO timestamps, or None on parse failure."""
    try:
        s = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
        e = datetime.fromisoformat(end_iso.replace("Z", "+00:00"))
        delta = (e - s).total_seconds() * 1000
        return int(delta)
    except (ValueError, TypeError, AttributeError):
        return None


def _read_all_lines(path: str) -> list[str]:
    """Read every non-empty line of `path`.

    We read the full file (not just a tail window) so the user sees every
    background task that was ever dispatched in this session, not just
    recent ones. Even the biggest sessions in the wild parse in well under
    a second, so this is cheap on the detail-modal click path.
    """
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return [ln.strip() for ln in f if ln.strip()]
    except OSError as e:
        logger.debug("event_log: failed to read %s: %s", path, e)
        return []


def get_session_event_log(
    session_id: str,
    limit_main: int = 80,
    limit_subagent: int = 30,
) -> SessionEventLog:
    """Build a SessionEventLog for the given session id.

    Reads the tail of the session's events.jsonl, skips noisy events, pairs
    tool start/complete events into single entries with duration, and groups
    subagent events by agentId.
    """
    events_file = os.path.join(EVENTS_DIR, session_id, "events.jsonl")
    if not os.path.exists(events_file):
        return SessionEventLog()

    raw_lines = _read_all_lines(events_file)
    if not raw_lines:
        return SessionEventLog()

    # Streams: "main" plus one per known agent_id.
    streams: dict[str, list[EventLogEntry]] = defaultdict(list)
    subagents: dict[str, SubagentLog] = {}
    pending_tools: dict[str, EventLogEntry] = {}
    # toolCallId → prompt, captured when the parent emits a `task` tool call.
    # The same toolCallId is later the subagent's id, so we can attach the
    # prompt to the SubagentLog when subagent.started arrives.
    task_prompts: dict[str, str] = {}

    for line in raw_lines:
        try:
            evt = json.loads(line)
        except json.JSONDecodeError:
            continue
        t = evt.get("type", "")
        if t in _SKIP_TYPES:
            continue
        ts = evt.get("timestamp", "")
        agent_id = evt.get("agentId", "") or ""
        data = evt.get("data", {}) or {}

        # Pair completes with their starts; never emit completes as separate entries.
        if t == "tool.execution_complete":
            tcid = data.get("toolCallId", "")
            start = pending_tools.pop(tcid, None)
            if start is not None:
                start.duration_ms = _ms_between(start.timestamp, ts)
                start.success = data.get("success", True)
            continue

        # Capture the prompt from `task` tool calls so we can attach it to
        # the corresponding subagent when its subagent.started fires.
        if t == "tool.execution_start" and data.get("toolName") == "task":
            tcid = data.get("toolCallId", "")
            args = data.get("arguments") or {}
            if isinstance(args, dict):
                prompt = args.get("prompt") or ""
                if tcid and prompt:
                    task_prompts[tcid] = prompt

        # subagent.started: open a new subagent stream.
        if t == "subagent.started":
            sub_id = data.get("toolCallId", "")
            if sub_id:
                subagents[sub_id] = SubagentLog(
                    agent_id=sub_id,
                    agent_name=data.get("agentDisplayName") or data.get("agentName", ""),
                    agent_description=data.get("agentDescription", ""),
                    started_at=ts,
                    prompt=task_prompts.get(sub_id, ""),
                )

        # subagent.completed: close out its window with a clean status.
        if t == "subagent.completed":
            sub_id = data.get("toolCallId", "")
            if sub_id in subagents:
                subagents[sub_id].completed_at = ts
                subagents[sub_id].status = "completed"

        # subagent.failed: same lifecycle close-out, but flag the failure
        # and keep the error message so the user can see why.
        if t == "subagent.failed":
            sub_id = data.get("toolCallId", "")
            if sub_id in subagents:
                subagents[sub_id].completed_at = ts
                subagents[sub_id].status = "failed"
                subagents[sub_id].error = data.get("error", "") or ""

        entry = EventLogEntry(
            timestamp=ts,
            type=t,
            summary=_summarize(evt),
            tool_call_id=data.get("toolCallId", "") if t.startswith("tool.") else "",
            agent_id=agent_id,
        )
        if t == "tool.execution_start" and entry.tool_call_id:
            pending_tools[entry.tool_call_id] = entry

        # Capture substantive subagent assistant messages full-length so the
        # UI can render the LLM output cleanly. Messages with only tool
        # requests (no text) are skipped — they're already represented by
        # the corresponding tool.execution_start entries.
        if t == "assistant.message" and agent_id:
            content = (data.get("content") or "").strip()
            if content:
                sl = subagents.setdefault(
                    agent_id,
                    SubagentLog(agent_id=agent_id, agent_name="(unknown agent)"),
                )
                sl.messages.append(SubagentMessage(timestamp=ts, content=content))

        # Route to the right stream — agentId means it's a subagent event.
        if agent_id:
            streams[agent_id].append(entry)
        else:
            streams["main"].append(entry)

    main = streams.get("main", [])[-limit_main:]

    # Attach the agent-keyed streams to their SubagentLog records. Anything
    # we don't have a SubagentLog for (subagent.started was outside window)
    # gets a placeholder so the user still sees the activity.
    for agent_id, entries in streams.items():
        if agent_id == "main":
            continue
        sl = subagents.get(agent_id)
        if sl is None:
            sl = SubagentLog(agent_id=agent_id, agent_name="(unknown agent)")
            subagents[agent_id] = sl
        sl.total_events = len(entries)
        sl.events = entries[-limit_subagent:]

    # Running subagents first, then finished ones (completed or failed).
    # Within each group, most-recently dispatched wins.
    running = sorted(
        [s for s in subagents.values() if s.status == "running"],
        key=lambda s: s.started_at or "",
        reverse=True,
    )
    finished = sorted(
        [s for s in subagents.values() if s.status != "running"],
        key=lambda s: s.started_at or "",
        reverse=True,
    )
    subagent_list = running + finished

    return SessionEventLog(main=main, subagents=subagent_list)
