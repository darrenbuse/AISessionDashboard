/**
 * Session detail panel — shown when a session card is expanded (list view)
 * or when a tile is clicked (modal view).
 *
 * Fetches /api/session/:id and renders checkpoints, refs, recent output,
 * conversation turns, and tool usage bars.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSessionDetail } from "../api";
import type {
  SessionDetail as SessionDetailType,
  SessionEventLog,
  EventLogEntry,
  SubagentLog,
} from "../types";
import { formatRelativeTime, partitionRecentSubagents } from "../utils/helpers";
import { useStickyScroll } from "../utils/useStickyScroll";

// Subagents that completed more than this far before the latest dispatch
// get hidden behind a show-more toggle. Keeps long sessions scannable.
const SUBAGENT_RECENT_WINDOW_MS = 15 * 60 * 1000;

// Poll the detail endpoint every 3s while the modal is open so the user sees
// live activity arrive without re-opening. Paused when the tab is hidden.
const POLL_MS = 3000;

/**
 * Lifted disclosure state — survives data refreshes (which would otherwise
 * reset useState inside each Disclosure). Keys are stable strings like
 * `<agent_id>::activity`; values are booleans (true = expanded).
 *
 * The map only contains entries the user has explicitly toggled. Untouched
 * disclosures fall back to their per-component `defaultOpen`.
 */
type OpenMap = Record<string, boolean>;

interface DisclosureCtx {
  isOpen: (id: string, defaultOpen: boolean) => boolean;
  setOpen: (id: string, value: boolean) => void;
}

function useOpenMap(): DisclosureCtx {
  const [openMap, setOpenMap] = useState<OpenMap>({});
  const isOpen = useCallback(
    (id: string, defaultOpen: boolean) =>
      id in openMap ? openMap[id] : defaultOpen,
    [openMap],
  );
  const setOpen = useCallback((id: string, value: boolean) => {
    setOpenMap((m) => ({ ...m, [id]: value }));
  }, []);
  return { isOpen, setOpen };
}

interface SessionDetailProps {
  sessionId: string;
}

export default function SessionDetail({ sessionId }: SessionDetailProps) {
  const [data, setData] = useState<SessionDetailType | null>(null);
  const [error, setError] = useState(false);
  // Tracks whether we've ever loaded data — distinguishes a fatal initial
  // failure from a transient polling failure (where we keep showing stale).
  const hasLoadedRef = useRef(false);
  const disclosure = useOpenMap();

  useEffect(() => {
    let cancelled = false;

    const fetchOnce = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchSessionDetail(sessionId)
        .then((d) => {
          if (cancelled) return;
          hasLoadedRef.current = true;
          setData(d);
          setError(false);
        })
        .catch(() => {
          if (cancelled) return;
          // Only surface an error if we've never successfully loaded.
          // Polling hiccups should not blow away the user's view.
          if (!hasLoadedRef.current) setError(true);
        });
    };

    fetchOnce();
    const intervalId = window.setInterval(fetchOnce, POLL_MS);

    // Re-poll immediately when the tab becomes visible again so the user
    // sees fresh data without waiting for the next interval tick.
    const onVisibility = () => {
      if (!document.hidden) fetchOnce();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [sessionId]);

  if (error) return <div className="empty">Error loading details.</div>;
  if (!data) return <div className="loading">Loading...</div>;

  const events = data.events ?? { main: [], subagents: [] };
  const hasContent =
    data.checkpoints.length > 0 ||
    data.refs.length > 0 ||
    data.recent_output.length > 0 ||
    data.turns.length > 0 ||
    data.tool_counts.length > 0 ||
    events.main.length > 0 ||
    events.subagents.length > 0;

  if (!hasContent) {
    return <div className="empty">No additional details for this session.</div>;
  }

  return (
    <>
      <RefsSection refs={data.refs} />
      <EventLogSection events={events} disclosure={disclosure} />
      <RecentOutputSection lines={data.recent_output} lastAt={data.recent_output_at} />
      <TurnsSection turns={data.turns} />
      <ToolCountsSection toolCounts={data.tool_counts} />
      <CheckpointsSection checkpoints={data.checkpoints} sessionId={sessionId} />
    </>
  );
}

// ── Sub-sections — each renders one block of the detail panel ────────────────

function CheckpointsSection({
  checkpoints,
  sessionId,
}: {
  checkpoints: SessionDetailType["checkpoints"];
  sessionId: string;
}) {
  if (checkpoints.length === 0) return null;

  return (
    <div className="detail-section">
      <h3>🏁 Checkpoints</h3>
      {checkpoints.map((cp, i) => (
        <CheckpointItem key={i} cp={cp} id={`cp-${sessionId}-${i}`} />
      ))}
    </div>
  );
}

function CheckpointItem({
  cp,
  id,
}: {
  cp: SessionDetailType["checkpoints"][number];
  id: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="cp-item" onClick={() => setOpen(!open)}>
      <strong>
        #{cp.checkpoint_number}: {cp.title || "Checkpoint"}
      </strong>
      {open && (
        <div id={id}>
          {cp.overview && <div className="cp-body">{cp.overview}</div>}
          {cp.next_steps && (
            <div className="cp-body" style={{ marginTop: 4, color: "var(--yellow)" }}>
              <strong>Next:</strong> {cp.next_steps}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RefsSection({ refs }: { refs: SessionDetailType["refs"] }) {
  if (refs.length === 0) return null;

  return (
    <div className="detail-section">
      <h3>🔗 References</h3>
      <div className="file-list">
        {refs.map((r, i) => (
          <span key={i} className="ref-tag">
            {r.ref_type}: {r.ref_value}
          </span>
        ))}
      </div>
    </div>
  );
}

function RecentOutputSection({
  lines,
  lastAt,
}: {
  lines: string[];
  lastAt: string;
}) {
  if (lines.length === 0) return null;
  const ago = formatRelativeTime(lastAt);

  return (
    <div className="detail-section">
      <h3>
        📟 Recent Output{" "}
        {ago && (
          <span
            style={{ fontWeight: "normal", color: "var(--text2)", fontSize: "0.85em" }}
            title={lastAt}
          >
            · last output {ago}
          </span>
        )}
      </h3>
      <pre
        style={{
          background: "var(--surface2)",
          borderRadius: 6,
          padding: 12,
          fontSize: 13,
          fontFamily: "'Cascadia Code','Fira Code',monospace",
          color: "var(--text2)",
          overflowX: "auto",
          whiteSpace: "pre-wrap",
          maxHeight: 300,
          overflowY: "auto",
        }}
      >
        {lines.map((line, i) => (
          <span key={i}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

function TurnsSection({ turns }: { turns: SessionDetailType["turns"] }) {
  if (turns.length === 0) return null;

  return (
    <div className="detail-section">
      <h3>💬 Conversation (last 10)</h3>
      {turns.map((t, i) => {
        const u = (t.user_message || "").substring(0, 250);
        const a = (t.assistant_response || "").substring(0, 250);
        const ago = formatRelativeTime(t.timestamp);
        return (
          <div key={i} className="turn-item">
            {ago && (
              <div
                className="turn-time"
                style={{ color: "var(--text2)", fontSize: "0.8em", marginBottom: 4 }}
                title={t.timestamp ?? ""}
              >
                {ago}
              </div>
            )}
            <div className="turn-user">
              👤 {u}
              {t.user_message && t.user_message.length > 250 ? "..." : ""}
            </div>
            <div className="turn-assistant">
              🤖 {a}
              {t.assistant_response && t.assistant_response.length > 250 ? "..." : ""}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ToolCountsSection({
  toolCounts,
}: {
  toolCounts: SessionDetailType["tool_counts"];
}) {
  if (toolCounts.length === 0) return null;

  const maxCount = toolCounts[0].count;

  return (
    <div className="detail-section">
      <h3>🔧 Tools used</h3>
      {toolCounts.map((t) => {
        const pct = Math.round((t.count / maxCount) * 100);
        return (
          <div
            key={t.name}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginBottom: 4,
              fontSize: 13,
            }}
          >
            <span
              style={{
                minWidth: 160,
                fontFamily: "monospace",
                color: "var(--text2)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {t.name}
            </span>
            <div
              style={{
                flex: 1,
                height: 8,
                background: "var(--surface2)",
                borderRadius: 4,
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  background: "var(--accent)",
                  borderRadius: 4,
                }}
              />
            </div>
            <span
              style={{ minWidth: 30, textAlign: "right", color: "var(--text)" }}
            >
              {t.count}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── EventLogSection ─────────────────────────────────────────────────────────

function formatClock(iso: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatDuration(ms: number | null): string {
  if (ms == null) return "";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m${Math.floor((ms % 60_000) / 1000)}s`;
}

const TYPE_ICON: Record<string, string> = {
  "tool.execution_start": "▶",
  "assistant.message": "💬",
  "user.message": "👤",
  "subagent.started": "🚀",
  "subagent.completed": "🎯",
  "subagent.failed": "⚠️",
  "session.compaction_start": "🗜",
  "session.compaction_complete": "🗜",
  "session.task_complete": "✅",
  "session.error": "⚠️",
  "skill.invoked": "✨",
};

function EventLogRow({ entry }: { entry: EventLogEntry }) {
  const icon = TYPE_ICON[entry.type] ?? "·";
  const clock = formatClock(entry.timestamp);
  const dur = formatDuration(entry.duration_ms);
  const failed = entry.success === false;
  const showStatus = entry.type === "tool.execution_start";
  return (
    <div
      className="event-log-row"
      style={{
        display: "grid",
        gridTemplateColumns: "62px 18px 1fr auto",
        gap: 8,
        padding: "2px 0",
        fontSize: 12,
        fontFamily: "'Cascadia Code','Fira Code',monospace",
        color: failed ? "var(--red, #e85555)" : "var(--text1)",
        borderBottom: "1px solid var(--border)",
      }}
      title={entry.timestamp}
    >
      <span style={{ color: "var(--text2)" }}>{clock}</span>
      <span aria-hidden="true">{icon}</span>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {entry.summary || entry.type}
        {showStatus && entry.success === false && (
          <span style={{ marginLeft: 6, color: "var(--red, #e85555)" }}>✗</span>
        )}
        {showStatus && entry.success === true && entry.duration_ms != null && (
          <span style={{ marginLeft: 6, color: "var(--green, #4caf50)" }}>✓</span>
        )}
      </span>
      <span style={{ color: "var(--text2)", minWidth: 50, textAlign: "right" }}>{dur}</span>
    </div>
  );
}

// Reusable collapsible sub-section inside a SubagentBlock. Controlled —
// open state lives in the parent's OpenMap so it survives data refreshes.
function Disclosure({
  id,
  label,
  defaultOpen = false,
  disclosure,
  children,
}: {
  id: string;
  label: string;
  defaultOpen?: boolean;
  disclosure: DisclosureCtx;
  children: React.ReactNode;
}) {
  const open = disclosure.isOpen(id, defaultOpen);
  return (
    <div style={{ marginBottom: 6 }}>
      <div
        onClick={() => disclosure.setOpen(id, !open)}
        style={{
          cursor: "pointer",
          fontSize: 11,
          color: "var(--text2)",
          userSelect: "none",
          padding: "2px 0",
        }}
      >
        {open ? "▼" : "▶"} {label}
      </div>
      {open && <div style={{ marginTop: 4 }}>{children}</div>}
    </div>
  );
}

function ConversationEntry({
  kind,
  timestamp,
  content,
}: {
  kind: "input" | "output";
  timestamp: string;
  content: string;
}) {
  const label = kind === "input" ? "📥 input" : "💬 output";
  return (
    <div>
      <div className="conv-label" title={timestamp}>
        <span className="conv-label-kind">{label}</span>
        <span>{formatClock(timestamp)}</span>
      </div>
      <div className={`conv-entry conv-entry-${kind}`}>{content}</div>
    </div>
  );
}

function SubagentBlock({
  sub,
  disclosure,
}: {
  sub: SubagentLog;
  disclosure: DisclosureCtx;
}) {
  // Subagent block collapsed by default. State lifted into `disclosure` so
  // it survives data refreshes; key is unique per subagent.
  const blockId = `${sub.agent_id}::block`;
  const expanded = disclosure.isOpen(blockId, false);
  const convRef = useRef<HTMLDivElement>(null);
  const messageCount = sub.messages?.length ?? 0;
  // Sticky-tail scroll: park at the latest message on expand and on new
  // messages arriving, but only if the user was already at the bottom.
  useStickyScroll(convRef, [expanded, messageCount, sub.prompt]);
  const startedClock = formatClock(sub.started_at);
  const totalMs = sub.completed_at && sub.started_at
    ? Date.parse(sub.completed_at) - Date.parse(sub.started_at)
    : null;
  const status = sub.status || (sub.completed_at ? "completed" : "running");
  const statusColor =
    status === "failed"
      ? "var(--red, #e85555)"
      : status === "completed"
      ? "var(--green, #4caf50)"
      : "var(--accent)";
  const statusLabel = status === "completed" ? "done" : status;
  // Use the real total event count if the backend supplied it; otherwise
  // fall back to the length of the (capped) events list.
  const eventCount = sub.total_events || sub.events.length;
  return (
    <div style={{ marginTop: 8, border: "1px solid var(--border)", borderRadius: 6 }}>
      <div
        onClick={() => disclosure.setOpen(blockId, !expanded)}
        style={{
          cursor: "pointer",
          padding: "6px 10px",
          background: "var(--surface2)",
          display: "flex",
          gap: 8,
          alignItems: "center",
          fontSize: 12,
          fontFamily: "'Cascadia Code','Fira Code',monospace",
        }}
        title={sub.agent_description}
      >
        <span aria-hidden="true">{expanded ? "▼" : "▶"}</span>
        <span style={{ color: "var(--text2)" }}>{startedClock}</span>
        <span aria-hidden="true">🚀</span>
        <strong style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {sub.agent_name || "(unknown agent)"}
          {sub.agent_description ? `: ${sub.agent_description.substring(0, 80)}` : ""}
        </strong>
        <span style={{ color: statusColor, fontWeight: 600 }}>{statusLabel}</span>
        {totalMs != null && (
          <span style={{ color: "var(--text2)" }}>{formatDuration(totalMs)}</span>
        )}
        <span style={{ color: "var(--text2)" }}>· {eventCount} events</span>
      </div>
      {expanded && (
        <div style={{ padding: "8px 10px" }}>
          {/* Error first — most important when present */}
          {status === "failed" && sub.error && (
            <div
              style={{
                padding: "6px 8px",
                marginBottom: 8,
                background: "var(--surface)",
                border: "1px solid var(--red, #e85555)",
                borderRadius: 4,
                color: "var(--red, #e85555)",
                fontSize: 12,
                whiteSpace: "pre-wrap",
              }}
            >
              ⚠️ {sub.error}
            </div>
          )}

          {/* Chronological conversation: prompt (input) interleaved with
              the agent's assistant messages (output), each colour-coded so
              you can scan input-vs-output at a glance. */}
          {(() => {
            const conv: Array<{ kind: "input" | "output"; timestamp: string; content: string }> = [];
            if (sub.prompt) {
              conv.push({ kind: "input", timestamp: sub.started_at, content: sub.prompt });
            }
            for (const m of sub.messages ?? []) {
              conv.push({ kind: "output", timestamp: m.timestamp, content: m.content });
            }
            conv.sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
            if (conv.length === 0) {
              return (
                <div style={{ color: "var(--text2)", fontSize: 12, marginBottom: 8 }}>
                  No prompt or LLM output captured yet.
                </div>
              );
            }
            return (
              <div ref={convRef} className="conv-timeline">
                {conv.map((c, i) => (
                  <ConversationEntry
                    key={`${c.timestamp}-${i}`}
                    kind={c.kind}
                    timestamp={c.timestamp}
                    content={c.content}
                  />
                ))}
              </div>
            );
          })()}

          {/* ⚙️ Activity log — tool calls and other timestamped events.
              Collapsed by default; expand to see what the agent did along
              the way. */}
          {sub.events.length > 0 && (
            <Disclosure
              id={`${sub.agent_id}::activity`}
              label={`⚙️ Activity (${eventCount} event${eventCount === 1 ? "" : "s"})`}
              disclosure={disclosure}
            >
              <div
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 4,
                  padding: "4px 8px",
                  maxHeight: 320,
                  overflowY: "auto",
                }}
              >
                {sub.events.map((e, i) => (
                  <EventLogRow key={`${e.timestamp}-${i}`} entry={e} />
                ))}
              </div>
            </Disclosure>
          )}
        </div>
      )}
    </div>
  );
}

function EventLogSection({
  events,
  disclosure,
}: {
  events: SessionEventLog;
  disclosure: DisclosureCtx;
}) {
  const mainLogRef = useRef<HTMLDivElement>(null);
  // Sticky-tail: park at the latest event on open and on poll updates,
  // but only if the user was already at the bottom (so reading history
  // upstream isn't yanked).
  useStickyScroll(mainLogRef, [events.main.length]);

  if (events.main.length === 0 && events.subagents.length === 0) return null;
  const lastMain = events.main[events.main.length - 1];
  const ago = lastMain ? formatRelativeTime(lastMain.timestamp) : "";
  return (
    <div className="detail-section">
      <h3>
        📜 Activity log{" "}
        {ago && (
          <span style={{ fontWeight: "normal", color: "var(--text2)", fontSize: "0.85em" }}>
            · last event {ago}
          </span>
        )}
      </h3>
      {events.main.length > 0 && (
        <div
          ref={mainLogRef}
          style={{
            background: "var(--surface2)",
            borderRadius: 6,
            padding: "6px 10px",
            maxHeight: 320,
            overflowY: "auto",
          }}
        >
          {events.main.map((e, i) => (
            <EventLogRow key={`${e.timestamp}-${i}`} entry={e} />
          ))}
        </div>
      )}
      {events.subagents.length > 0 && (
        <SubagentList subagents={events.subagents} disclosure={disclosure} />
      )}
    </div>
  );
}

function SubagentList({
  subagents,
  disclosure,
}: {
  subagents: SubagentLog[];
  disclosure: DisclosureCtx;
}) {
  const { visible, hidden } = partitionRecentSubagents(
    subagents,
    SUBAGENT_RECENT_WINDOW_MS,
  );
  const showAllId = "subagents::show-all";
  const showAll = disclosure.isOpen(showAllId, false);
  // When the user clicks "show older", render the full list (preserving the
  // sort order we already established). When collapsed, show only `visible`.
  const list = showAll ? subagents : visible;
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, color: "var(--text2)", marginBottom: 4 }}>
        Background tasks ({subagents.length}
        {hidden.length > 0 ? ` · showing ${list.length}` : ""})
      </div>
      {list.map((sub) => (
        <SubagentBlock key={sub.agent_id} sub={sub} disclosure={disclosure} />
      ))}
      {hidden.length > 0 && (
        <button
          type="button"
          onClick={() => disclosure.setOpen(showAllId, !showAll)}
          style={{
            marginTop: 8,
            width: "100%",
            padding: "6px 10px",
            background: "var(--surface2)",
            color: "var(--text2)",
            border: "1px solid var(--border)",
            borderRadius: 4,
            cursor: "pointer",
            fontSize: 12,
            fontFamily: "'Cascadia Code','Fira Code',monospace",
          }}
        >
          {showAll
            ? `Hide ${hidden.length} older task${hidden.length === 1 ? "" : "s"}`
            : `Show ${hidden.length} older task${hidden.length === 1 ? "" : "s"}`}
        </button>
      )}
    </div>
  );
}
