"""Tests for the session event-log parser."""

import json
import os

import pytest

from src.event_log import get_session_event_log


def _write_events(tmp_path, session_id, events):
    """Helper: write events.jsonl for a session under tmp_path."""
    d = tmp_path / session_id
    d.mkdir(parents=True, exist_ok=True)
    with open(d / "events.jsonl", "w") as f:
        for evt in events:
            f.write(json.dumps(evt) + "\n")


def test_returns_empty_when_no_events_file(tmp_path, monkeypatch):
    from src import event_log

    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))
    log = get_session_event_log("missing")
    assert log.main == []
    assert log.subagents == []


def test_parses_tool_execution_into_single_paired_entry(tmp_path, monkeypatch):
    """tool.execution_start and matching tool.execution_complete collapse into one entry with duration."""
    from src import event_log

    events = [
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {
                "toolCallId": "t1",
                "toolName": "view",
                "arguments": {"path": "/some/file.py"},
            },
        },
        {
            "type": "tool.execution_complete",
            "timestamp": "2026-05-23T10:00:01.500Z",
            "data": {"toolCallId": "t1", "success": True},
        },
    ]
    _write_events(tmp_path, "sess-paired", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-paired")
    assert len(log.main) == 1
    entry = log.main[0]
    assert entry.type == "tool.execution_start"
    assert entry.tool_call_id == "t1"
    assert "view" in entry.summary
    assert "/some/file.py" in entry.summary
    assert entry.duration_ms == 1500
    assert entry.success is True


def test_unpaired_tool_start_still_emitted_without_duration(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "t1", "toolName": "bash", "arguments": {"command": "ls -la"}},
        },
        # No matching complete — tool still running
    ]
    _write_events(tmp_path, "sess-pending", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-pending")
    assert len(log.main) == 1
    assert log.main[0].duration_ms is None
    assert log.main[0].success is None
    assert "bash" in log.main[0].summary


def test_failed_tool_marked_success_false(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "t1", "toolName": "bash", "arguments": {"command": "false"}},
        },
        {
            "type": "tool.execution_complete",
            "timestamp": "2026-05-23T10:00:00.200Z",
            "data": {"toolCallId": "t1", "success": False},
        },
    ]
    _write_events(tmp_path, "sess-fail", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-fail")
    assert log.main[0].success is False


def test_assistant_message_summary_uses_content(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"content": "I'll start by reading the file." * 10},
        },
    ]
    _write_events(tmp_path, "sess-msg", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-msg")
    assert len(log.main) == 1
    assert log.main[0].summary.startswith("I'll start by reading the file")
    assert "…" in log.main[0].summary or len(log.main[0].summary) <= 130


def test_assistant_message_falls_back_to_tool_requests(tmp_path, monkeypatch):
    """When assistant.message has empty content but tool requests, surface those."""
    from src import event_log

    events = [
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {
                "content": "",
                "toolRequests": [
                    {"name": "view", "arguments": {}},
                    {"name": "edit", "arguments": {}},
                ],
            },
        },
    ]
    _write_events(tmp_path, "sess-tr", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-tr")
    assert "view" in log.main[0].summary
    assert "edit" in log.main[0].summary


def test_skips_noisy_event_types(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {"type": "hook.start", "timestamp": "2026-05-23T10:00:00.000Z", "data": {}},
        {"type": "hook.end", "timestamp": "2026-05-23T10:00:00.100Z", "data": {}},
        {"type": "assistant.turn_start", "timestamp": "2026-05-23T10:00:00.200Z", "data": {}},
        {"type": "assistant.turn_end", "timestamp": "2026-05-23T10:00:00.300Z", "data": {}},
        {"type": "session.start", "timestamp": "2026-05-23T10:00:00.400Z", "data": {}},
        {
            "type": "user.message",
            "timestamp": "2026-05-23T10:00:00.500Z",
            "data": {"content": "real entry"},
        },
    ]
    _write_events(tmp_path, "sess-noise", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-noise")
    assert len(log.main) == 1
    assert log.main[0].type == "user.message"


def test_subagent_events_grouped_under_their_agent(tmp_path, monkeypatch):
    """Events with agentId go to that subagent's stream, not main."""
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {
                "toolCallId": "agent-1",
                "agentName": "code-review",
                "agentDisplayName": "Code Review Agent",
                "agentDescription": "Reviews diff",
            },
        },
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:01.000Z",
            "agentId": "agent-1",
            "data": {"toolCallId": "t-sub-1", "toolName": "view", "arguments": {"path": "/a.py"}},
        },
        {
            "type": "tool.execution_complete",
            "timestamp": "2026-05-23T10:00:02.000Z",
            "agentId": "agent-1",
            "data": {"toolCallId": "t-sub-1", "success": True},
        },
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:03.000Z",
            "data": {"toolCallId": "t-main", "toolName": "edit", "arguments": {"file_path": "/b.py"}},
        },
        {
            "type": "tool.execution_complete",
            "timestamp": "2026-05-23T10:00:03.500Z",
            "data": {"toolCallId": "t-main", "success": True},
        },
        {
            "type": "subagent.completed",
            "timestamp": "2026-05-23T10:00:04.000Z",
            "data": {"toolCallId": "agent-1"},
        },
    ]
    _write_events(tmp_path, "sess-sub", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-sub")

    # Main has: subagent.started, the main tool call, subagent.completed
    main_types = [e.type for e in log.main]
    assert "subagent.started" in main_types
    assert "tool.execution_start" in main_types  # the main edit
    assert "subagent.completed" in main_types

    # Subagent has its own tool stream with the view call
    assert len(log.subagents) == 1
    sub = log.subagents[0]
    assert sub.agent_id == "agent-1"
    assert sub.agent_name == "Code Review Agent"
    assert sub.agent_description == "Reviews diff"
    assert sub.started_at == "2026-05-23T10:00:00.000Z"
    assert sub.completed_at == "2026-05-23T10:00:04.000Z"
    assert len(sub.events) == 1
    assert sub.events[0].type == "tool.execution_start"
    assert "view" in sub.events[0].summary
    assert sub.events[0].duration_ms == 1000


def test_subagent_failed_marks_it_done_with_error(tmp_path, monkeypatch):
    """subagent.failed closes out the subagent the same way completed does,
    but flags status='failed' and surfaces the error message."""
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T19:02:30.000Z",
            "data": {
                "toolCallId": "agent-fail",
                "agentName": "general-purpose",
                "agentDisplayName": "General Purpose Agent",
                "agentDescription": "Investigates X",
            },
        },
        {
            "type": "subagent.failed",
            "timestamp": "2026-05-23T19:05:39.000Z",
            "data": {
                "toolCallId": "agent-fail",
                "error": "CAPIError: 429 rate limited",
            },
        },
    ]
    _write_events(tmp_path, "sess-fail", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-fail")
    assert len(log.subagents) == 1
    sub = log.subagents[0]
    assert sub.status == "failed"
    assert sub.completed_at == "2026-05-23T19:05:39.000Z"
    assert "429" in sub.error


def test_subagent_completed_has_status_completed(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "agent-ok", "agentName": "x"},
        },
        {
            "type": "subagent.completed",
            "timestamp": "2026-05-23T10:01:00.000Z",
            "data": {"toolCallId": "agent-ok"},
        },
    ]
    _write_events(tmp_path, "sess-ok", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-ok")
    assert log.subagents[0].status == "completed"
    assert log.subagents[0].error == ""


def test_subagent_messages_capture_full_assistant_content(tmp_path, monkeypatch):
    """Substantive assistant messages from a subagent are kept full-length
    in SubagentLog.messages so the UI can render the LLM's output without
    truncation (separate from the 130-char activity-log summary)."""
    from src import event_log

    long_text = "Findings: " + ("- bullet point in the conclusion " * 20)
    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "a1", "agentName": "x"},
        },
        # First assistant message — short intent-style text
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:01.000Z",
            "agentId": "a1",
            "data": {"content": "Looking at the diff."},
        },
        # Substantive final answer — must be preserved verbatim
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:05.000Z",
            "agentId": "a1",
            "data": {"content": long_text},
        },
        # Tool-only message (no content, just tool requests) — skipped
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:02.000Z",
            "agentId": "a1",
            "data": {"content": "", "toolRequests": [{"name": "view"}]},
        },
    ]
    _write_events(tmp_path, "sess-msgs", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-msgs")
    sub = log.subagents[0]
    # Only the 2 messages with real text content are captured; the empty/
    # tool-only one is skipped.
    assert len(sub.messages) == 2
    assert sub.messages[0].content == "Looking at the diff."
    # Full text preserved, not truncated to 130 chars (whitespace stripped)
    assert sub.messages[1].content == long_text.strip()
    assert len(sub.messages[1].content) > 200
    # Timestamps preserved in chronological order
    assert sub.messages[0].timestamp < sub.messages[1].timestamp


def test_main_assistant_messages_not_added_to_any_subagent(tmp_path, monkeypatch):
    from src import event_log

    events = [
        # Parent assistant message — no agentId
        {
            "type": "assistant.message",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"content": "Parent talking"},
        },
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:01.000Z",
            "data": {"toolCallId": "a1", "agentName": "x"},
        },
    ]
    _write_events(tmp_path, "sess-parent", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-parent")
    assert log.subagents[0].messages == []


def test_subagent_total_events_counts_all_not_just_capped(tmp_path, monkeypatch):
    """When a subagent has more events than the per-subagent cap, the
    SubagentLog.total_events reflects the real total — not the capped
    events list length — so the UI header reads 'N events' truthfully."""
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "busy-agent", "agentName": "busy"},
        },
    ]
    # 50 paired tool calls inside this subagent — well above limit_subagent=30
    for i in range(50):
        events.append({
            "type": "tool.execution_start",
            "timestamp": f"2026-05-23T10:01:{i:02d}.000Z",
            "agentId": "busy-agent",
            "data": {"toolCallId": f"t{i}", "toolName": "view", "arguments": {"path": f"/f{i}.py"}},
        })
        events.append({
            "type": "tool.execution_complete",
            "timestamp": f"2026-05-23T10:01:{i:02d}.500Z",
            "agentId": "busy-agent",
            "data": {"toolCallId": f"t{i}", "success": True},
        })
    _write_events(tmp_path, "sess-busy", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-busy", limit_subagent=30)
    sub = log.subagents[0]
    assert sub.total_events == 50
    assert len(sub.events) == 30  # capped list still capped


def test_subagent_prompt_captured_from_task_tool_call(tmp_path, monkeypatch):
    """The subagent's prompt lives on the parent's task-tool call, keyed by
    toolCallId. The parser attaches it to the SubagentLog."""
    from src import event_log

    events = [
        # Parent dispatches a task tool — this carries the prompt
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {
                "toolCallId": "task-call-1",
                "toolName": "task",
                "arguments": {
                    "name": "code-review",
                    "prompt": "Review the recent diff and flag any logic errors.",
                },
            },
        },
        # The subagent.started event arrives with matching toolCallId
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.500Z",
            "data": {
                "toolCallId": "task-call-1",
                "agentName": "code-review",
                "agentDescription": "Reviews code",
            },
        },
    ]
    _write_events(tmp_path, "sess-prompt", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-prompt")
    assert len(log.subagents) == 1
    sub = log.subagents[0]
    assert sub.prompt == "Review the recent diff and flag any logic errors."


def test_subagent_prompt_empty_when_no_task_call(tmp_path, monkeypatch):
    """A subagent.started without a preceding task-tool call still works;
    the prompt is just empty."""
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "lone-agent", "agentName": "x"},
        },
    ]
    _write_events(tmp_path, "sess-no-prompt", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-no-prompt")
    assert log.subagents[0].prompt == ""


def test_running_subagent_has_status_running(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "agent-live", "agentName": "x"},
        },
    ]
    _write_events(tmp_path, "sess-live", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-live")
    assert log.subagents[0].status == "running"


def test_failed_subagents_sort_with_completed_not_running(tmp_path, monkeypatch):
    from src import event_log

    events = [
        # Failed one
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T08:00:00.000Z",
            "data": {"toolCallId": "agent-fail", "agentName": "f"},
        },
        {
            "type": "subagent.failed",
            "timestamp": "2026-05-23T08:01:00.000Z",
            "data": {"toolCallId": "agent-fail", "error": "boom"},
        },
        # Still-running one with older start
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T07:00:00.000Z",
            "data": {"toolCallId": "agent-live", "agentName": "l"},
        },
    ]
    _write_events(tmp_path, "sess-mix", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-mix")
    # The still-running one (even though older) should sort before the failed one
    assert [s.agent_id for s in log.subagents] == ["agent-live", "agent-fail"]


def test_running_subagents_come_before_completed(tmp_path, monkeypatch):
    """Running subagents (no completed_at) appear first regardless of start
    time. Within each group, most-recent started_at wins."""
    from src import event_log

    events = [
        # Old completed
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T08:00:00.000Z",
            "data": {"toolCallId": "done-old", "agentName": "x"},
        },
        {
            "type": "subagent.completed",
            "timestamp": "2026-05-23T08:01:00.000Z",
            "data": {"toolCallId": "done-old"},
        },
        # Newer completed
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T09:00:00.000Z",
            "data": {"toolCallId": "done-new", "agentName": "y"},
        },
        {
            "type": "subagent.completed",
            "timestamp": "2026-05-23T09:01:00.000Z",
            "data": {"toolCallId": "done-new"},
        },
        # Oldest still-running
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T07:00:00.000Z",
            "data": {"toolCallId": "live-old", "agentName": "a"},
        },
        # Newest still-running
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "live-new", "agentName": "b"},
        },
    ]
    _write_events(tmp_path, "sess-order", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-order")
    ids = [s.agent_id for s in log.subagents]
    # Running first (newest → oldest), then completed (newest → oldest)
    assert ids == ["live-new", "live-old", "done-new", "done-old"]


def test_subagents_sorted_most_recent_first(tmp_path, monkeypatch):
    from src import event_log

    events = [
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T10:00:00.000Z",
            "data": {"toolCallId": "agent-old", "agentName": "alpha"},
        },
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T11:00:00.000Z",
            "data": {"toolCallId": "agent-new", "agentName": "beta"},
        },
    ]
    _write_events(tmp_path, "sess-many-subs", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-many-subs")
    assert [s.agent_id for s in log.subagents] == ["agent-new", "agent-old"]


def test_limit_main_keeps_most_recent_entries(tmp_path, monkeypatch):
    from src import event_log

    events = []
    for i in range(120):
        events.append({
            "type": "user.message",
            "timestamp": f"2026-05-23T10:{i:02d}:00.000Z",
            "data": {"content": f"msg {i}"},
        })
    _write_events(tmp_path, "sess-bulk", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    log = get_session_event_log("sess-bulk", limit_main=50)
    assert len(log.main) == 50
    # Most recent kept (msg 119 is the last by timestamp)
    assert log.main[-1].summary == "msg 119"
    assert log.main[0].summary == "msg 70"


def test_subagents_from_start_of_long_file_are_surfaced(tmp_path, monkeypatch):
    """Subagents dispatched near the start of a large events.jsonl must still
    appear in the log, even if their lifecycle events fall outside the
    most-recent main-log window."""
    from src import event_log

    events = [
        # Ancient subagent right at the start, before lots of activity
        {
            "type": "subagent.started",
            "timestamp": "2026-05-23T08:00:00.000Z",
            "data": {
                "toolCallId": "ancient-agent",
                "agentName": "old-agent",
                "agentDisplayName": "Ancient Agent",
                "agentDescription": "Did stuff long ago",
            },
        },
        {
            "type": "tool.execution_start",
            "timestamp": "2026-05-23T08:00:01.000Z",
            "agentId": "ancient-agent",
            "data": {"toolCallId": "old-t1", "toolName": "view", "arguments": {"path": "/old.py"}},
        },
        {
            "type": "tool.execution_complete",
            "timestamp": "2026-05-23T08:00:01.500Z",
            "agentId": "ancient-agent",
            "data": {"toolCallId": "old-t1", "success": True},
        },
        {
            "type": "subagent.completed",
            "timestamp": "2026-05-23T08:00:02.000Z",
            "data": {"toolCallId": "ancient-agent"},
        },
    ]
    # Push the file past 1.2 MiB so the ancient subagent at the start falls
    # outside the legacy 1 MiB tail window — proves we're reading the full
    # file for subagent metadata, not just the tail.
    big_filler = "x" * 2000
    for i in range(700):
        events.append({
            "type": "user.message",
            "timestamp": f"2026-05-23T09:{(i // 60):02d}:{(i % 60):02d}.000Z",
            "data": {"content": f"filler-{i}-{big_filler}"},
        })
    # A recent subagent at the end
    events.append({
        "type": "subagent.started",
        "timestamp": "2026-05-23T10:00:00.000Z",
        "data": {
            "toolCallId": "recent-agent",
            "agentName": "fresh-agent",
            "agentDisplayName": "Recent Agent",
        },
    })

    _write_events(tmp_path, "sess-historic", events)
    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))

    # Sanity-check: file is bigger than the legacy tail window
    file_size = os.path.getsize(os.path.join(str(tmp_path), "sess-historic", "events.jsonl"))
    assert file_size > 1_200_000, f"test setup error: file only {file_size} bytes"

    log = get_session_event_log("sess-historic")
    agent_ids = [s.agent_id for s in log.subagents]
    assert "ancient-agent" in agent_ids
    assert "recent-agent" in agent_ids
    ancient = next(s for s in log.subagents if s.agent_id == "ancient-agent")
    assert ancient.agent_name == "Ancient Agent"
    assert ancient.agent_description == "Did stuff long ago"
    assert ancient.completed_at == "2026-05-23T08:00:02.000Z"
    # The tool call that ran inside the ancient subagent is still attached
    assert len(ancient.events) == 1
    assert "view" in ancient.events[0].summary


def test_malformed_lines_skipped(tmp_path, monkeypatch):
    from src import event_log

    d = tmp_path / "sess-bad"
    d.mkdir()
    with open(d / "events.jsonl", "w") as f:
        f.write('{"type":"user.message","timestamp":"2026-05-23T10:00:00.000Z","data":{"content":"ok"}}\n')
        f.write("not json at all\n")
        f.write("\n")
        f.write('{"type":"user.message","timestamp":"2026-05-23T10:00:01.000Z","data":{"content":"also ok"}}\n')

    monkeypatch.setattr(event_log, "EVENTS_DIR", str(tmp_path))
    log = get_session_event_log("sess-bad")
    assert [e.summary for e in log.main] == ["ok", "also ok"]
