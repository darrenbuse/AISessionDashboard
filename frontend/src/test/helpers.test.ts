/**
 * Tests for utility/helper functions — all pure, no mocking needed.
 */

import { describe, it, expect } from "vitest";
import {
  esc,
  filterSessions,
  splitActivePrevious,
  groupSessions,
  groupSessionsBy,
  sortStarredFirst,
  listCardClass,
  STATE_LABELS,
  formatRelativeTime,
  partitionRecentSubagents,
} from "../utils/helpers";
import type { Session, ProcessInfo } from "../types";

/** Minimal session factory for tests. */
function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "test-id",
    cwd: null,
    repository: null,
    branch: null,
    summary: "Test session",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T01:00:00Z",
    created_ago: "1 hour ago",
    time_ago: "1 hour ago",
    turn_count: 5,
    file_count: 3,
    checkpoint_count: 1,
    is_running: false,
    state: null,
    waiting_context: "",
    bg_tasks: 0,
    group: "General",
    recent_activity: null,
    restart_cmd: "copilot",
    mcp_servers: [],
    tool_calls: 10,
    subagent_runs: 2,
    intent: "",
    source: "copilot",
    machine_name: "",
    pid: 0,
    terminal_pid: 0,
    terminal_name: "",
    instance_label: "",
    last_output_at: "",
    ...overrides,
  };
}

describe("esc()", () => {
  it("escapes HTML special characters", () => {
    expect(esc("<script>alert('xss')</script>")).toBe(
      "&lt;script&gt;alert('xss')&lt;/script&gt;",
    );
  });

  it("returns empty string for null/undefined", () => {
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
    expect(esc("")).toBe("");
  });

  it("passes through safe strings unchanged", () => {
    expect(esc("hello world")).toBe("hello world");
  });
});

describe("filterSessions()", () => {
  const sessions = [
    makeSession({ id: "1", summary: "Fix auth bug", repository: "org/auth" }),
    makeSession({ id: "2", summary: "Update docs", cwd: "/home/homer/docs" }),
    makeSession({ id: "3", summary: "Deploy service", branch: "main" }),
  ];

  it("returns all sessions when filter is empty", () => {
    expect(filterSessions(sessions, "")).toHaveLength(3);
  });

  it("filters by summary", () => {
    expect(filterSessions(sessions, "auth")).toHaveLength(1);
  });

  it("filters by repository", () => {
    expect(filterSessions(sessions, "org/auth")).toHaveLength(1);
  });

  it("is case-insensitive", () => {
    expect(filterSessions(sessions, "FIX")).toHaveLength(1);
  });

  it("filters by cwd", () => {
    expect(filterSessions(sessions, "homer")).toHaveLength(1);
  });
});

describe("splitActivePrevious()", () => {
  it("splits sessions by process presence", () => {
    const sessions = [
      makeSession({ id: "active-1", updated_at: new Date().toISOString() }),
      makeSession({ id: "prev-1", updated_at: new Date().toISOString() }),
    ];
    const processes: Record<string, ProcessInfo> = {
      "active-1": {
        pid: 100,
        parent_pid: 0,
        terminal_pid: 0,
        terminal_name: "",
        cmdline: "",
        yolo: false,
        state: "working",
        waiting_context: "",
        bg_tasks: 0,
        bg_task_list: [],
        mcp_servers: [],
        window_title: "",
      },
    };

    const { active, previous } = splitActivePrevious(sessions, processes);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe("active-1");
    expect(previous).toHaveLength(1);
    expect(previous[0].id).toBe("prev-1");
  });

  it("excludes sessions older than 5 days from previous", () => {
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const sessions = [makeSession({ id: "old", updated_at: oldDate })];
    const { previous } = splitActivePrevious(sessions, {});
    expect(previous).toHaveLength(0);
  });
});

describe("groupSessions()", () => {
  it("groups by the group field", () => {
    const sessions = [
      makeSession({ id: "1", group: "ProjectA" }),
      makeSession({ id: "2", group: "ProjectB" }),
      makeSession({ id: "3", group: "ProjectA" }),
    ];
    const groups = groupSessions(sessions);
    expect(groups).toHaveLength(2);
    // Sorted by size descending
    expect(groups[0][0]).toBe("ProjectA");
    expect(groups[0][1]).toHaveLength(2);
  });

  it("uses 'General' for missing group", () => {
    const sessions = [makeSession({ group: "" })];
    const groups = groupSessions(sessions);
    expect(groups[0][0]).toBe("General");
  });
});

describe("partitionRecentSubagents()", () => {
  // Sessions with lots of subagents become unscrollable; the helper
  // splits them into "visible at a glance" and "older, behind show-more".
  const fifteenMin = 15 * 60 * 1000;

  function makeSub(over: Partial<{
    agent_id: string;
    started_at: string;
    completed_at: string;
    status: string;
  }>) {
    return {
      agent_id: over.agent_id ?? "a",
      agent_name: "Agent",
      agent_description: "",
      started_at: over.started_at ?? "",
      completed_at: over.completed_at ?? "",
      status: over.status ?? "completed",
      error: "",
      prompt: "",
      total_events: 0,
      messages: [],
      events: [],
    };
  }

  it("returns ({visible, hidden}) with running subagents always visible", () => {
    const subs = [
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      // Completed 30 min before the anchor — outside window
      makeSub({ agent_id: "old", status: "completed", started_at: "2026-05-24T09:00:00Z", completed_at: "2026-05-24T09:25:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    expect(visible.map((s) => s.agent_id)).toEqual(["r1"]);
    expect(hidden.map((s) => s.agent_id)).toEqual(["old"]);
  });

  it("includes completed subagents that finished within window of the latest start", () => {
    const subs = [
      // Latest start: 10:00 → window cutoff = 09:45
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      makeSub({ agent_id: "recent", status: "completed", started_at: "2026-05-24T09:50:00Z", completed_at: "2026-05-24T09:55:00Z" }),
      makeSub({ agent_id: "edge", status: "completed", started_at: "2026-05-24T09:30:00Z", completed_at: "2026-05-24T09:46:00Z" }),
      makeSub({ agent_id: "old", status: "completed", started_at: "2026-05-24T08:00:00Z", completed_at: "2026-05-24T09:00:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    const ids = visible.map((s) => s.agent_id).sort();
    expect(ids).toEqual(["edge", "r1", "recent"]);
    expect(hidden.map((s) => s.agent_id)).toEqual(["old"]);
  });

  it("treats failed subagents the same as completed for the window check", () => {
    const subs = [
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      makeSub({ agent_id: "fresh-fail", status: "failed", started_at: "2026-05-24T09:50:00Z", completed_at: "2026-05-24T09:55:00Z" }),
      makeSub({ agent_id: "old-fail", status: "failed", started_at: "2026-05-24T08:00:00Z", completed_at: "2026-05-24T08:05:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    expect(visible.map((s) => s.agent_id).sort()).toEqual(["fresh-fail", "r1"]);
    expect(hidden.map((s) => s.agent_id)).toEqual(["old-fail"]);
  });

  it("anchors on latest started_at, not completed_at", () => {
    // Latest start is the running one at 10:00; the completed sub started
    // EARLIER but finished AFTER 10:00 — still inside window.
    const subs = [
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      makeSub({ agent_id: "long", status: "completed", started_at: "2026-05-24T09:50:00Z", completed_at: "2026-05-24T10:02:00Z" }),
      // Started earlier than r1 but completed at 09:44 → outside window
      makeSub({ agent_id: "boundary", status: "completed", started_at: "2026-05-24T09:30:00Z", completed_at: "2026-05-24T09:44:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    expect(visible.map((s) => s.agent_id).sort()).toEqual(["long", "r1"]);
    expect(hidden.map((s) => s.agent_id)).toEqual(["boundary"]);
  });

  it("returns everything visible when there are no completed subagents", () => {
    const subs = [
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      makeSub({ agent_id: "r2", status: "running", started_at: "2026-05-24T05:00:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    expect(visible).toHaveLength(2);
    expect(hidden).toHaveLength(0);
  });

  it("preserves input order within each partition", () => {
    const subs = [
      makeSub({ agent_id: "r1", status: "running", started_at: "2026-05-24T10:00:00Z" }),
      makeSub({ agent_id: "r2", status: "running", started_at: "2026-05-24T09:00:00Z" }),
      makeSub({ agent_id: "old1", status: "completed", started_at: "2026-05-24T07:00:00Z", completed_at: "2026-05-24T07:05:00Z" }),
      makeSub({ agent_id: "old2", status: "completed", started_at: "2026-05-24T06:00:00Z", completed_at: "2026-05-24T06:05:00Z" }),
    ];
    const { visible, hidden } = partitionRecentSubagents(subs, fifteenMin);
    expect(visible.map((s) => s.agent_id)).toEqual(["r1", "r2"]);
    expect(hidden.map((s) => s.agent_id)).toEqual(["old1", "old2"]);
  });
});

describe("formatRelativeTime()", () => {
  const now = new Date("2026-05-23T12:00:00Z");

  it("returns empty string for null/undefined/empty input", () => {
    expect(formatRelativeTime(null, now)).toBe("");
    expect(formatRelativeTime(undefined, now)).toBe("");
    expect(formatRelativeTime("", now)).toBe("");
  });

  it("returns seconds for recent times", () => {
    expect(formatRelativeTime("2026-05-23T11:59:55Z", now)).toBe("5s ago");
  });

  it("returns minutes for sub-hour gaps", () => {
    expect(formatRelativeTime("2026-05-23T11:57:00Z", now)).toBe("3m ago");
  });

  it("returns hours for sub-day gaps", () => {
    expect(formatRelativeTime("2026-05-23T09:00:00Z", now)).toBe("3h ago");
  });

  it("returns days for older times", () => {
    expect(formatRelativeTime("2026-05-21T12:00:00Z", now)).toBe("2d ago");
  });

  it("returns empty string for unparseable input", () => {
    expect(formatRelativeTime("not-a-date", now)).toBe("");
  });
});

describe("groupSessionsBy('cli')", () => {
  it("gives each running session its own group keyed by instance_label", () => {
    const sessions = [
      makeSession({
        id: "1",
        is_running: true,
        instance_label: "Design DSL",
        group: "projA",
        updated_at: "2026-05-23T11:00:00Z",
      }),
      makeSession({
        id: "2",
        is_running: true,
        instance_label: "Analyze Graph",
        group: "projB",
        updated_at: "2026-05-23T10:00:00Z",
      }),
    ];
    const groups = groupSessionsBy(sessions, "cli");
    expect(groups).toHaveLength(2);
    expect(groups[0][0]).toBe("Design DSL");
    expect(groups[1][0]).toBe("Analyze Graph");
  });

  it("collapses non-running sessions into History · <project> groups", () => {
    const sessions = [
      makeSession({ id: "1", is_running: true, instance_label: "Live", group: "projA" }),
      makeSession({ id: "2", is_running: false, group: "projA" }),
      makeSession({ id: "3", is_running: false, group: "projB" }),
      makeSession({ id: "4", is_running: false, group: "projA" }),
    ];
    const groups = groupSessionsBy(sessions, "cli");
    const keys = groups.map(([k]) => k);
    expect(keys).toContain("Live");
    expect(keys).toContain("History · projA");
    expect(keys).toContain("History · projB");
    const histA = groups.find(([k]) => k === "History · projA")!;
    expect(histA[1]).toHaveLength(2);
  });

  it("sorts running groups before History groups", () => {
    const sessions = [
      makeSession({ id: "a", is_running: false, group: "projA" }),
      makeSession({ id: "b", is_running: false, group: "projA" }),
      makeSession({ id: "c", is_running: false, group: "projA" }),
      makeSession({ id: "d", is_running: true, instance_label: "Live X" }),
    ];
    const groups = groupSessionsBy(sessions, "cli");
    expect(groups[0][0]).toBe("Live X");
    expect(groups[1][0]).toBe("History · projA");
  });

  it("sorts running groups by updated_at desc", () => {
    const sessions = [
      makeSession({
        id: "older",
        is_running: true,
        instance_label: "Older",
        updated_at: "2026-05-23T09:00:00Z",
      }),
      makeSession({
        id: "newer",
        is_running: true,
        instance_label: "Newer",
        updated_at: "2026-05-23T11:00:00Z",
      }),
    ];
    const groups = groupSessionsBy(sessions, "cli");
    expect(groups[0][0]).toBe("Newer");
    expect(groups[1][0]).toBe("Older");
  });

  it("falls back to short session id when instance_label is empty", () => {
    const sessions = [
      makeSession({
        id: "abcdef0123456789",
        is_running: true,
        instance_label: "",
      }),
    ];
    const groups = groupSessionsBy(sessions, "cli");
    expect(groups[0][0]).toBe("abcdef01");
  });
});

describe("sortStarredFirst()", () => {
  it("puts starred sessions first", () => {
    const sessions = [
      makeSession({ id: "a", updated_at: "2026-01-01T03:00:00Z" }),
      makeSession({ id: "b", updated_at: "2026-01-01T02:00:00Z" }),
      makeSession({ id: "c", updated_at: "2026-01-01T01:00:00Z" }),
    ];
    const starred = new Set(["c"]);
    const sorted = sortStarredFirst(sessions, starred);
    expect(sorted[0].id).toBe("c");
  });

  it("puts running sessions before non-running", () => {
    const sessions = [
      makeSession({ id: "a", is_running: false, updated_at: "2026-01-01T03:00:00Z" }),
      makeSession({ id: "b", is_running: true, updated_at: "2026-01-01T01:00:00Z" }),
      makeSession({ id: "c", is_running: false, updated_at: "2026-01-01T02:00:00Z" }),
    ];
    const sorted = sortStarredFirst(sessions, new Set());
    expect(sorted[0].id).toBe("b");
  });

  it("sorts by updated_at within same priority", () => {
    const sessions = [
      makeSession({ id: "a", updated_at: "2026-01-01T01:00:00Z" }),
      makeSession({ id: "b", updated_at: "2026-01-01T03:00:00Z" }),
      makeSession({ id: "c", updated_at: "2026-01-01T02:00:00Z" }),
    ];
    const sorted = sortStarredFirst(sessions, new Set());
    expect(sorted.map(s => s.id)).toEqual(["b", "c", "a"]);
  });
});

describe("listCardClass()", () => {
  it("returns waiting-session for waiting state", () => {
    expect(listCardClass(true, "waiting")).toBe("waiting-session");
  });

  it("returns idle-session for idle state", () => {
    expect(listCardClass(true, "idle")).toBe("idle-session");
  });

  it("returns active-session for working state", () => {
    expect(listCardClass(true, "working")).toBe("active-session");
  });

  it("returns empty string when not running", () => {
    expect(listCardClass(false, "working")).toBe("");
  });
});

describe("STATE_LABELS", () => {
  it("has labels for all known states", () => {
    expect(STATE_LABELS.waiting).toContain("Waiting");
    expect(STATE_LABELS.working).toContain("Working");
    expect(STATE_LABELS.thinking).toContain("Thinking");
    expect(STATE_LABELS.idle).toContain("Idle");
  });
});
