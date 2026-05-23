/**
 * Session tile — compact card for the grid/tile view.
 */

import type { Session, ProcessInfo } from "../types";
import { COPY_FEEDBACK_MS } from "../constants";
import { TILE_STATE_CLASS } from "../utils";
import { formatRelativeTime } from "../utils/helpers";
import { useAppState, useAppDispatch } from "../state";
import { focusSession, killSession } from "../api";
import { showToast } from "./Toast";
import BgTaskPopover from "./BgTaskPopover";

interface SessionTileProps {
  session: Session;
  processInfo: ProcessInfo | undefined;
  onOpenDetail: (id: string, title: string) => void;
  /**
   * Render a slimmer variant for dense layouts (e.g. the Running strip in
   * cli-grouping mode). Hides secondary chrome: started-ago line, branch,
   * recent-activity, turn/checkpoint badges, MCP badges, star/copy buttons.
   * Keeps the things that matter for live triage: title, state, last output,
   * waiting context, bg-tasks, focus + kill.
   */
  compact?: boolean;
}

export default function SessionTile({ session: s, processInfo, onOpenDetail, compact = false }: SessionTileProps) {
  const { starredSessions } = useAppState();
  const dispatch = useAppDispatch();

  const isRunning = !!processInfo;
  const isRemote = !!s.machine_name;
  const state = isRunning ? (processInfo!.state || "unknown") : (isRemote && s.state ? s.state : "");
  const isWaiting = (isRunning || isRemote) && state === "waiting";
  const isStarred = starredSessions.has(s.id);
  const tileClass = (isRunning || isRemote) ? (TILE_STATE_CLASS[state] || "") : "";

  const displayTitle = (isRunning || isRemote) && s.intent ? s.intent : s.summary || "(Untitled)";
  const handleClick = () => {
    if (!isRemote) onOpenDetail(s.id, displayTitle);
  };
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  const handleCopy = (e: React.MouseEvent) => {
    stop(e);
    navigator.clipboard.writeText(s.restart_cmd).catch(() => {});
    const btn = e.currentTarget;
    const orig = btn.textContent;
    btn.textContent = "✓";
    setTimeout(() => { btn.textContent = orig; }, COPY_FEEDBACK_MS);
  };

  const handleCopyId = (e: React.MouseEvent) => {
    stop(e);
    navigator.clipboard.writeText(s.id).catch(() => {});
    const btn = e.currentTarget;
    btn.textContent = "✓";
    setTimeout(() => { btn.textContent = "🪪"; }, COPY_FEEDBACK_MS);
  };

  // Prefer the instance label in compact mode — it's the unit the user
  // thinks in (e.g. "DSL · Compiler TDD"). Fall back to summary/untitled.
  const compactTitle =
    (s.instance_label && s.instance_label.trim()) ||
    s.summary ||
    "(Untitled)";

  return (
    <div
      className={`tile-card ${tileClass}${compact ? " tile-card-compact" : ""}`}
      data-source={s.source || "copilot"}
      onClick={handleClick}
    >
      {!compact && (
        <div className="tile-subtitle" style={{ fontSize: 11, opacity: 0.7 }}>
          started {s.created_ago}
        </div>
      )}

      {/* Title row */}
      <div className="tile-top">
        {(isRunning || isRemote) && (
          <span
            className={`live-dot ${isWaiting ? "waiting" : state === "idle" ? "idle" : ""}`}
            style={{ flexShrink: 0 }}
          />
        )}
        <div
          className="tile-title"
          data-tip={
            (isRunning || isRemote) && s.intent
              ? `Intent: ${s.intent}`
              : `Session: ${s.summary || "(Untitled session)"}`
          }
        >
          {compact
            ? compactTitle
            : (isRunning || isRemote) && s.intent
              ? `🤖 ${s.intent}`
              : s.summary || "(Untitled session)"}
        </div>
        {!compact && isRunning && processInfo?.window_title && processInfo.window_title !== s.summary && !(s.intent && processInfo.window_title.includes(s.intent)) && (
          <div className="tile-subtitle" style={{ opacity: 0.7 }} data-tip={`Window: ${processInfo.window_title}`}>
            🪟 {processInfo.window_title}
          </div>
        )}
        {isRunning && processInfo!.yolo && (
          <span className="badge badge-yolo" style={{ flexShrink: 0 }} data-tip="YOLO mode enabled">🔥</span>
        )}
      </div>

      {/* Branch — hidden in compact */}
      {!compact && s.branch && (
        <div className="tile-subtitle">
          <span
            className="branch-badge"
            data-tip={`Repository/Branch: ${s.repository ? s.repository + "/" : ""}${s.branch}`}
          >
            ⎇ {s.repository ? s.repository + "/" : ""}{s.branch}
          </span>
        </div>
      )}

      {/* Recent activity — hidden in compact */}
      {!compact && s.recent_activity && (
        <div className="tile-subtitle" style={{ color: "var(--accent)" }} data-tip={`Latest checkpoint: ${s.recent_activity}`}>
          {s.recent_activity}
        </div>
      )}

      {/* Last tool output timestamp — always shown when present (key for hang detection) */}
      {s.last_output_at && (
        <div
          className="tile-subtitle"
          style={{ color: "var(--text2)" }}
          data-tip={`Last tool output: ${s.last_output_at}`}
        >
          📟 last output {formatRelativeTime(s.last_output_at)}
        </div>
      )}

      {/* Waiting context — always shown when present (actionable) */}
      {isWaiting && processInfo!.waiting_context && (
        <div className="tile-subtitle" style={{ color: "var(--yellow)" }} data-tip={`Waiting for: ${processInfo!.waiting_context}`}>
          {processInfo!.waiting_context.substring(0, 80)}
          {processInfo!.waiting_context.length > 80 ? "..." : ""}
        </div>
      )}

      {/* Badge row */}
      <div className="tile-meta">
        {/* State is already shown by the live-dot — no badge needed here */}
        {isRunning && processInfo!.bg_tasks > 0 && (
          <BgTaskPopover
            count={processInfo!.bg_tasks}
            tasks={processInfo!.bg_task_list || []}
            label={`⚙️ ${processInfo!.bg_tasks} bg`}
          />
        )}
        {!compact && <span className="badge badge-turns">💬 {s.turn_count}</span>}
        {!compact && s.checkpoint_count > 0 && (
          <span className="badge badge-cp" data-tip={`${s.checkpoint_count} checkpoint${s.checkpoint_count !== 1 ? "s" : ""}`}>
            🏁 {s.checkpoint_count}
          </span>
        )}
        {!compact && s.mcp_servers?.map((m) => (
          <span key={m} className="badge badge-mcp">🔌 {m}</span>
        ))}
        {isRunning && !isRemote && (
          <span className="badge badge-focus" onClick={(e) => { stop(e); focusSession(s.id).then((r) => { if (!r.success) showToast(r.message || "Could not focus window", "error"); }).catch(() => showToast("Focus request failed", "error")); }} data-tip="Focus terminal window">
            👁️
          </span>
        )}
        {!compact && !isRemote && <span className="badge badge-focus" onClick={handleCopy} data-tip="Copy resume command">📋</span>}
        {!compact && <span className="badge badge-focus" onClick={handleCopyId} data-tip="Copy session ID">🪪</span>}
        {!compact && (
          <span
            className="badge badge-focus star-btn"
            onClick={(e) => { stop(e); dispatch({ type: "TOGGLE_STAR", sessionId: s.id }); }}
            data-tip={isStarred ? "Unpin session" : "Pin session"}
          >
            {isStarred ? "⭐" : "☆"}
          </span>
        )}
        {isRemote && (
          <span className="badge badge-mcp" data-tip={`Remote machine: ${s.machine_name}`}>
            🖥️ {s.machine_name}
          </span>
        )}
      </div>

      {/* PID + kill button — kept in compact (it's a primary action for live procs) */}
      {isRunning && !isRemote && processInfo!.pid > 0 && (
        <div className="tile-pid-kill" onClick={stop}>
          PID {processInfo!.pid}{" "}
          <span
            className="tile-kill-x"
            onClick={() => {
              if (confirm(`Kill process PID ${processInfo!.pid}?`)) {
                killSession(s.id).catch(() => {});
              }
            }}
            data-tip="Kill process"
          >
            ✕
          </span>
        </div>
      )}

      {/* Source badge */}
      {s.source === "claude" && (
        <div className="tile-source-badge">
          <span className="badge badge-claude">✦ Claude</span>
        </div>
      )}
    </div>
  );
}
