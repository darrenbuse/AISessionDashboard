/**
 * Shared utility functions used across components.
 *
 * These are pure functions with no React dependency — easy to unit test.
 */

import {
  PREVIOUS_SESSION_WINDOW_MS,
  STATE_BADGE_CLASS,
  STATE_LABELS,
  TILE_STATE_CLASS,
} from "../constants";
import type { Session, ProcessInfo, SubagentLog } from "../types";

// Re-export the constant lookup tables so existing imports keep working
export { STATE_LABELS, STATE_BADGE_CLASS, TILE_STATE_CLASS };

/**
 * HTML-escape a string to prevent XSS.
 */
export function esc(s: string | null | undefined): string {
  if (!s) return "";
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

/**
 * Partition subagents into "visible at a glance" and "hidden behind show-more".
 *
 * Rules:
 *   - Subagents whose status is "running" are always visible (they're the
 *     things you actually care about).
 *   - Subagents with a `completed_at` falling within `windowMs` of the
 *     latest `started_at` across all subagents are visible too — the idea
 *     is that anything finishing close to the current batch is relevant
 *     context. Everything older gets hidden until the user asks for it.
 *   - Subagents without a usable `started_at`/`completed_at` are treated
 *     as visible (better to show than silently swallow).
 *
 * Input order is preserved within each partition so the caller's existing
 * sort (running first, then completed by recency) still holds.
 */
export function partitionRecentSubagents(
  subagents: SubagentLog[],
  windowMs: number,
): { visible: SubagentLog[]; hidden: SubagentLog[] } {
  const startTimes = subagents
    .map((s) => Date.parse(s.started_at || ""))
    .filter((n) => !Number.isNaN(n));
  if (startTimes.length === 0) {
    return { visible: [...subagents], hidden: [] };
  }
  const anchor = Math.max(...startTimes);
  const cutoff = anchor - windowMs;
  const visible: SubagentLog[] = [];
  const hidden: SubagentLog[] = [];
  for (const sub of subagents) {
    if (sub.status === "running") {
      visible.push(sub);
      continue;
    }
    const completedMs = Date.parse(sub.completed_at || "");
    if (Number.isNaN(completedMs)) {
      // No timestamp to compare — keep it visible so we don't lose it.
      visible.push(sub);
      continue;
    }
    if (completedMs >= cutoff) {
      visible.push(sub);
    } else {
      hidden.push(sub);
    }
  }
  return { visible, hidden };
}

/**
 * Render an ISO timestamp as a compact relative-time string anchored at `now`.
 * Returns "" for empty/invalid input so callers can hide the slot.
 */
export function formatRelativeTime(
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const seconds = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/** CSS class for list cards by state. */
export function listCardClass(
  isRunning: boolean,
  state: string,
): string {
  if (!isRunning) return "";
  if (state === "waiting") return "waiting-session";
  if (state === "idle") return "idle-session";
  return "active-session";
}

/**
 * Group sessions by their `group` field, sorted by group size descending.
 * Returns [groupName, sessions][] pairs.
 */
export function groupSessions(
  sessions: Session[],
): [string, Session[]][] {
  return groupSessionsBy(sessions, "project");
}

/**
 * Group sessions by a chosen key: project (repo/cwd), machine, or none.
 * Returns [groupName, sessions][] pairs sorted by group size descending.
 */
export function groupSessionsBy(
  sessions: Session[],
  groupBy: "none" | "project" | "machine" | "cli",
): [string, Session[]][] {
  if (groupBy === "none") return [["All Sessions", sessions]];

  if (groupBy === "cli") {
    const running: [string, Session[]][] = [];
    const historyBuckets: Record<string, Session[]> = {};
    for (const s of sessions) {
      if (s.is_running) {
        const label =
          (s.instance_label && s.instance_label.trim()) ||
          (s.id || "").slice(0, 8) ||
          "(unknown)";
        running.push([label, [s]]);
      } else {
        const projectKey = `History · ${s.group || "General"}`;
        (historyBuckets[projectKey] ??= []).push(s);
      }
    }
    running.sort((a, b) => {
      const ua = a[1][0].updated_at || "";
      const ub = b[1][0].updated_at || "";
      return ub.localeCompare(ua);
    });
    const history = Object.entries(historyBuckets).sort(
      (a, b) => b[1].length - a[1].length,
    );
    return [...running, ...history];
  }

  const groups: Record<string, Session[]> = {};
  for (const s of sessions) {
    let key: string;
    if (groupBy === "machine") {
      key = s.machine_name || "Local";
    } else {
      key = s.group || "General";
    }
    (groups[key] ??= []).push(s);
  }
  return Object.entries(groups).sort((a, b) => b[1].length - a[1].length);
}

/**
 * Filter sessions matching a search string against summary, repo,
 * branch, cwd, group, intent, and MCP servers.
 */
export function filterSessions(
  sessions: Session[],
  filter: string,
): Session[] {
  if (!filter) return sessions;
  const lower = filter.toLowerCase();
  return sessions.filter((s) => {
    const hay = [
      s.summary,
      s.repository,
      s.branch,
      s.cwd,
      s.group,
      s.intent,
      ...(s.mcp_servers || []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(lower);
  });
}

/**
 * Split sessions into active (has running process) and previous
 * (completed within the last 5 days).
 */
export function splitActivePrevious(
  sessions: Session[],
  processes: Record<string, ProcessInfo>,
): { active: Session[]; previous: Session[] } {
  const cutoff = Date.now() - PREVIOUS_SESSION_WINDOW_MS;
  const active: Session[] = [];
  const previous: Session[] = [];

  for (const s of sessions) {
    if (processes[s.id]) {
      active.push(s);
    } else if (new Date(s.updated_at).getTime() >= cutoff) {
      previous.push(s);
    }
  }
  return { active, previous };
}

/**
 * Sort sessions with starred items first.
 * Preserves original order within each group (starred / unstarred).
 */
const STATE_PRIORITY: Record<string, number> = {
  working: 0,
  thinking: 1,
  waiting: 2,
  idle: 3,
  unknown: 4,
};

export function sortStarredFirst(
  sessions: Session[],
  starred: Set<string>,
): Session[] {
  return [...sessions].sort((a, b) => {
    // Running sessions first
    if (a.is_running !== b.is_running) return a.is_running ? -1 : 1;
    // Then starred
    if (starred.size > 0) {
      const sa = starred.has(a.id) ? 1 : 0;
      const sb = starred.has(b.id) ? 1 : 0;
      if (sa !== sb) return sb - sa;
    }
    // Among running: sort by state (working > thinking > waiting > idle)
    if (a.is_running && b.is_running && a.state !== b.state) {
      const pa = STATE_PRIORITY[a.state ?? "unknown"] ?? 4;
      const pb = STATE_PRIORITY[b.state ?? "unknown"] ?? 4;
      if (pa !== pb) return pa - pb;
    }
    // Then by most recent activity (updated_at descending)
    return b.updated_at.localeCompare(a.updated_at);
  });
}
