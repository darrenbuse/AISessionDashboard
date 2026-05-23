/**
 * Session grid — tile view. Renders sessions as compact cards in a CSS grid.
 *
 * Supports optional grouping by project, machine, or CLI instance. Starred
 * sessions sort first within each group. Clicking a tile opens the detail
 * modal.
 *
 * In CLI grouping mode the layout switches: running sessions collapse into a
 * single dense "Running" strip at the top (one compact tile each — each
 * running session IS its own CLI instance), and closed sessions cluster
 * underneath as "History · <project>" sub-groups.
 */

import { useState } from "react";
import type { Session, ProcessMap } from "../types";
import { groupSessionsBy, sortStarredFirst } from "../utils";
import { useAppState, useAppDispatch } from "../state";
import SessionTile from "./SessionTile";
import DetailModal from "./DetailModal";

interface SessionGridProps {
  sessions: Session[];
  processes: ProcessMap;
  isActive: boolean;
}

const HISTORY_PREFIX = "History · ";

export default function SessionGrid({ sessions, processes, isActive }: SessionGridProps) {
  const { starredSessions, groupBy, collapsedGroups, lastFetchedAt } = useAppState();
  const dispatch = useAppDispatch();
  const [modalSession, setModalSession] = useState<{ id: string; title: string } | null>(null);

  if (sessions.length === 0) {
    if (isActive && lastFetchedAt === null) {
      return <div className="loading">Loading sessions…</div>;
    }
    return (
      <div className="empty">
        {isActive ? "No active sessions detected." : "No previous sessions."}
      </div>
    );
  }

  const groups = groupSessionsBy(sessions, groupBy);
  const showGroupHeaders = groupBy !== "none";

  if (groupBy === "cli") {
    return (
      <CliModeLayout
        groups={groups}
        processes={processes}
        starredSessions={starredSessions}
        collapsedGroups={collapsedGroups}
        dispatch={dispatch}
        onOpenDetail={(id, title) => setModalSession({ id, title })}
        modalSession={modalSession}
        sessions={sessions}
        closeModal={() => setModalSession(null)}
      />
    );
  }

  return (
    <>
      {groups.map(([groupName, items]) => {
        const sorted = sortStarredFirst(items, starredSessions);
        const gid = `tile-${groupName}`.replace(/[^a-zA-Z0-9]/g, "_");
        const isCollapsed = collapsedGroups.has(gid);

        return (
          <div key={gid}>
            {showGroupHeaders && (
              <div
                className={`group-header ${isCollapsed ? "collapsed" : ""}`}
                onClick={() => dispatch({ type: "TOGGLE_GROUP", groupId: gid })}
              >
                <span className="arrow">▼</span>
                {groupName}
                <span className="group-count">({items.length})</span>
              </div>
            )}
            {!isCollapsed && (
              <div className="tile-grid">
                {sorted.map((s) => (
                  <SessionTile
                    key={s.id}
                    session={s}
                    processInfo={processes[s.id]}
                    onOpenDetail={(id, title) => setModalSession({ id, title })}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {modalSession && (
        <DetailModal
          sessionId={modalSession.id}
          title={modalSession.title}
          processes={processes}
          sessions={sessions}
          onClose={() => setModalSession(null)}
        />
      )}
    </>
  );
}

interface CliModeLayoutProps {
  groups: [string, Session[]][];
  processes: ProcessMap;
  starredSessions: Set<string>;
  collapsedGroups: Set<string>;
  dispatch: ReturnType<typeof useAppDispatch>;
  onOpenDetail: (id: string, title: string) => void;
  modalSession: { id: string; title: string } | null;
  sessions: Session[];
  closeModal: () => void;
}

/**
 * Layout for CLI grouping mode: dense Running strip + History · X sub-groups.
 *
 * Flattens the per-instance running groups (each has exactly 1 tile in CLI
 * mode) into a single grid so the user sees every live CLI at a glance with
 * no per-instance header noise.
 */
function CliModeLayout({
  groups,
  processes,
  starredSessions,
  collapsedGroups,
  dispatch,
  onOpenDetail,
  modalSession,
  sessions,
  closeModal,
}: CliModeLayoutProps) {
  const runningTiles: Session[] = [];
  const historyGroups: [string, Session[]][] = [];
  for (const [key, items] of groups) {
    if (key.startsWith(HISTORY_PREFIX)) {
      historyGroups.push([key, items]);
    } else {
      // Each non-history group represents one running CLI instance — flatten.
      runningTiles.push(...items);
    }
  }

  const runningSorted = sortStarredFirst(runningTiles, starredSessions);
  const runningGid = "tile-Running";
  const runningCollapsed = collapsedGroups.has(runningGid);

  return (
    <>
      <div>
        <div
          className={`group-header ${runningCollapsed ? "collapsed" : ""}`}
          onClick={() => dispatch({ type: "TOGGLE_GROUP", groupId: runningGid })}
        >
          <span className="arrow">▼</span>
          Running
          <span className="group-count">({runningTiles.length})</span>
        </div>
        {!runningCollapsed && runningTiles.length > 0 && (
          <div className="tile-grid tile-grid-compact">
            {runningSorted.map((s) => (
              <SessionTile
                key={s.id}
                session={s}
                processInfo={processes[s.id]}
                onOpenDetail={onOpenDetail}
                compact={true}
              />
            ))}
          </div>
        )}
        {!runningCollapsed && runningTiles.length === 0 && (
          <div className="empty" style={{ padding: "8px 0" }}>
            No CLI sessions running right now.
          </div>
        )}
      </div>

      {historyGroups.map(([groupName, items]) => {
        const sorted = sortStarredFirst(items, starredSessions);
        const gid = `tile-${groupName}`.replace(/[^a-zA-Z0-9]/g, "_");
        const isCollapsed = collapsedGroups.has(gid);
        return (
          <div key={gid}>
            <div
              className={`group-header ${isCollapsed ? "collapsed" : ""}`}
              onClick={() => dispatch({ type: "TOGGLE_GROUP", groupId: gid })}
            >
              <span className="arrow">▼</span>
              {groupName}
              <span className="group-count">({items.length})</span>
            </div>
            {!isCollapsed && (
              <div className="tile-grid">
                {sorted.map((s) => (
                  <SessionTile
                    key={s.id}
                    session={s}
                    processInfo={processes[s.id]}
                    onOpenDetail={onOpenDetail}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {modalSession && (
        <DetailModal
          sessionId={modalSession.id}
          title={modalSession.title}
          processes={processes}
          sessions={sessions}
          onClose={closeModal}
        />
      )}
    </>
  );
}
