"""Typed data models for the Copilot Dashboard."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TypedDict


@dataclass
class ProcessInfo:
    """Information about a running copilot process."""

    pid: int
    parent_pid: int = 0
    terminal_pid: int = 0
    terminal_name: str = ""
    cmdline: str = ""
    yolo: bool = False
    agency: bool = False
    state: str = "unknown"
    waiting_context: str = ""
    bg_tasks: int = 0
    bg_task_list: list[BackgroundTask] = field(default_factory=list)
    mcp_servers: list[str] = field(default_factory=list)
    window_title: str = ""
    terminal_hwnd: int = 0


@dataclass
class EventData:
    """Parsed event data from a session's events.jsonl."""

    mcp_servers: list[str] = field(default_factory=list)
    tool_calls: int = 0
    subagent_runs: int = 0
    cwd: str = ""
    branch: str = ""
    repository: str = ""
    intent: str = ""
    lifecycle_timestamps: list[str] = field(default_factory=list)


class BackgroundTask(TypedDict):
    """A single running background subagent task."""

    agent_name: str
    description: str


class SessionState(TypedDict):
    """State of a running session."""

    state: str  # 'waiting' | 'idle' | 'working' | 'thinking' | 'unknown'
    waiting_context: str
    bg_tasks: int
    bg_task_list: list[BackgroundTask]


@dataclass
class VersionCache:
    """Cached PyPI version check result."""

    latest: str | None = None
    update_available: bool = False
    checked_at: float = 0.0


@dataclass
class RunningCache:
    """TTL cache for running session process data."""

    data: dict[str, ProcessInfo] = field(default_factory=dict)
    time: float = 0.0


@dataclass
class EventLogEntry:
    """One entry in a session's timestamped event log.

    Pairs ``tool.execution_start`` with its matching ``tool.execution_complete``
    so a tool call shows as a single entry with duration.
    """

    timestamp: str = ""
    type: str = ""
    summary: str = ""
    tool_call_id: str = ""
    duration_ms: int | None = None
    success: bool | None = None
    agent_id: str = ""


@dataclass
class SubagentMessage:
    """A single substantive assistant message produced by a subagent.

    These are the LLM's textual output (reasoning, conclusions) — distinct
    from the tool calls it issues. Stored full-length so the UI can show
    'what the agent actually said' without truncation.
    """

    timestamp: str = ""
    content: str = ""


@dataclass
class SubagentLog:
    """The event stream for a single dispatched subagent."""

    agent_id: str = ""
    agent_name: str = ""
    agent_description: str = ""
    started_at: str = ""
    completed_at: str = ""
    # Lifecycle state: "running" until a subagent.completed or subagent.failed
    # event arrives. UI uses this to colour the header (running/done/failed).
    status: str = "running"
    # When the subagent failed, the parent-side error message.
    error: str = ""
    # The prompt the parent passed via its `task` tool call, keyed by toolCallId.
    prompt: str = ""
    # Real total event count for this subagent (events may be capped on the wire).
    total_events: int = 0
    # Substantive assistant.message text from this agent, full content
    # preserved. UI renders these as the agent's "Output".
    messages: list[SubagentMessage] = field(default_factory=list)
    events: list[EventLogEntry] = field(default_factory=list)


@dataclass
class SessionEventLog:
    """A session's timestamped activity, split between main process and subagents."""

    main: list[EventLogEntry] = field(default_factory=list)
    subagents: list[SubagentLog] = field(default_factory=list)
