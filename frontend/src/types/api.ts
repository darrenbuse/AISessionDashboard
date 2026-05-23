/**
 * TypeScript type definitions matching the Python API responses.
 *
 * These interfaces mirror the Pydantic models in src/schemas.py. Keep them
 * in sync whenever the backend API changes.
 */

/** A single running background subagent task. */
export interface BackgroundTask {
  agent_name: string;
  description: string;
}

/** Matches Python ProcessInfo model (src/schemas.py). */
export interface ProcessInfo {
  pid: number;
  parent_pid: number;
  terminal_pid: number;
  terminal_name: string;
  cmdline: string;
  yolo: boolean;
  state: "waiting" | "working" | "thinking" | "idle" | "unknown";
  waiting_context: string;
  bg_tasks: number;
  bg_task_list: BackgroundTask[];
  mcp_servers: string[];
  window_title: string;
}

/** A session as returned by GET /api/sessions. */
export interface Session {
  id: string;
  cwd: string | null;
  repository: string | null;
  branch: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
  created_ago: string;
  time_ago: string;
  turn_count: number;
  file_count: number;
  checkpoint_count: number;
  is_running: boolean;
  state: string | null;
  waiting_context: string;
  bg_tasks: number;
  group: string;
  recent_activity: string | null;
  restart_cmd: string;
  mcp_servers: string[];
  tool_calls: number;
  subagent_runs: number;
  intent: string;
  source: "copilot" | "claude";
  machine_name: string;
  pid: number;
  terminal_pid: number;
  terminal_name: string;
  instance_label: string;
  last_output_at: string;
}

/** Checkpoint detail returned within GET /api/session/:id. */
export interface Checkpoint {
  checkpoint_number: number;
  title: string | null;
  overview: string | null;
  next_steps: string | null;
}

/** Reference (commit, PR, issue) returned within GET /api/session/:id. */
export interface Ref {
  ref_type: string;
  ref_value: string;
}

/** Conversation turn returned within GET /api/session/:id. */
export interface Turn {
  turn_index: number;
  user_message: string | null;
  assistant_response: string | null;
  timestamp: string | null;
}

/** One entry in a session's timestamped event log. */
export interface EventLogEntry {
  timestamp: string;
  type: string;
  summary: string;
  tool_call_id: string;
  duration_ms: number | null;
  success: boolean | null;
  agent_id: string;
}

/** Substantive assistant message text produced by a subagent. */
export interface SubagentMessage {
  timestamp: string;
  content: string;
}

/** Event stream for a single dispatched subagent. */
export interface SubagentLog {
  agent_id: string;
  agent_name: string;
  agent_description: string;
  started_at: string;
  completed_at: string;
  status: "running" | "completed" | "failed" | string;
  error: string;
  prompt: string;
  total_events: number;
  messages: SubagentMessage[];
  events: EventLogEntry[];
}

/** A session's timestamped activity, split between main process and subagents. */
export interface SessionEventLog {
  main: EventLogEntry[];
  subagents: SubagentLog[];
}

/** Tool usage count returned within GET /api/session/:id. */
export interface ToolCount {
  name: string;
  count: number;
}

/** Full response from GET /api/session/:id. */
export interface SessionDetail {
  checkpoints: Checkpoint[];
  refs: Ref[];
  turns: Turn[];
  recent_output: string[];
  recent_output_at: string;
  tool_counts: ToolCount[];
  files: string[];
  events: SessionEventLog;
}

/** Map of session_id → ProcessInfo from GET /api/processes. */
export type ProcessMap = Record<string, ProcessInfo>;

/** File frequency from GET /api/files. */
export interface FileFrequency {
  file_path: string;
  session_count: number;
}

/** GET /api/version response. */
export interface VersionInfo {
  current: string;
  latest: string | null;
  update_available: boolean;
}

/** GET /api/server-info response. */
export interface ServerInfo {
  pid: number;
  port: string;
  sync_folder: string | null;
  log_file: string | null;
  log_level: string;
}

/** GET /api/autostart response. */
export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
}

/** GET/PUT /api/settings response. */
export interface DashboardSettings {
  sync_enabled: boolean;
  log_level: string;
}
