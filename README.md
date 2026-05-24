# AI Session Dashboard

> **Fork of [JeffSteinbok/ghcpCliDashboard](https://github.com/JeffSteinbok/ghcpCliDashboard).** All credit for the original work belongs to Jeff Steinbok — this fork layers on tmux-aware CLI-instance grouping, full per-subagent activity logs (prompt + LLM output), auto-refresh, and a number of UX improvements aimed at heavy multi-session use.

A local web dashboard that monitors all your GitHub Copilot CLI and Claude Code sessions in real-time.
Designed for power users running many AI coding sessions simultaneously across multiple tmux panes.

> [!TIP]
> The dashboard works out of the box by reading `events.jsonl` files from your Copilot session directories. For richer session history (summaries, checkpoints), enable the **SESSION_STORE** experimental feature: add `"experimental": true` to `~/.copilot/config.json` and start a new Copilot session.

![Dashboard Screenshot](https://raw.githubusercontent.com/JeffSteinbok/ghcpCliDashboard/main/screenshot.png)

## What's different in this fork

- **Group by CLI instance** — new option in the group-by dropdown on the Active tab. Each running CLI process becomes its own compact tile in a dense "Running" strip; closed sessions collapse below into `History · <project>` sub-groups.
- **Tmux window prefix on instance labels** — instance labels are prefixed with the tmux window name they're running in (e.g. `DSL · Implement DSL Compiler`, `Neo4j · Refactor Boot`), matching how you actually think about your tabs.
- **Last-output-at on cards** — running sessions show how long ago their last tool output was, surfaced from `events.jsonl`. Useful for spotting hung CLIs at a glance.
- **Timestamped activity log** in the detail modal — pairs `tool.execution_start` / `complete` into single rows with duration; skips noisy hook / turn-boundary events.
- **Per-subagent detail blocks** with the full historic list (not just recent ones). Each block shows:
  - Status (running / done / failed, with the failure error if any)
  - Dispatch prompt as the **Input**
  - Substantive LLM messages as the **Output**, interleaved with the input chronologically and colour-coded (blue = input, green = output)
  - Activity sub-section with the agent's individual tool calls
- **Auto-refresh of the detail modal** — polls `/api/session/:id` every 3 s while open. Preserves which subagents you have expanded, sticky-tail-scrolls the activity log if you're at the bottom, and pauses when the browser tab is hidden.
- **Show-more for long subagent lists** — when a session has 70+ subagents, only the recent ones (running + completed within 15 min of the latest dispatch) show by default; the rest sit behind a `Show N older` button.
- **Warm-up at startup** — the cold-start cost of scanning ~3 GB of `events.jsonl` files runs in a background thread on server boot. First `/api/sessions` request post-launch drops from ~26 s to ~0.5 s.
- **Larger detail modal** — 75 vw × 85 vh so the activity log has room to breathe.
- **Fix: UK-locale `ps lstart`** — the running-process matcher previously parsed `ps lstart` with `%a %b %d %H:%M:%S %Y`, which fails silently on macOS systems set to en_GB. Now tries both date orderings, so live Copilot sessions are correctly tagged on non-US locales.

## Installation

### Option 1: From this fork (source)

```bash
# Clone
git clone git@github.com:darrenbuse/AISessionDashboard.git
cd AISessionDashboard

# Python deps in a venv
python3 -m venv .venv
.venv/bin/pip install -e .

# Frontend build (one-off — required, otherwise the dashboard serves a stub HTML page)
cd frontend
npm install
npm run build
cd ..
```

The `copilot-dashboard` entry point will then live at `.venv/bin/copilot-dashboard`.

### Option 2: From PyPI (upstream — does not include this fork's changes)

```bash
pip install ghcp-cli-dashboard
```

### Option 3: From upstream source

```bash
git clone https://github.com/JeffSteinbok/ghcpCliDashboard.git
cd ghcpCliDashboard
pip install -e .
```

## Usage

```bash
# Start the dashboard
copilot-dashboard start

# Start in background
copilot-dashboard start --background

# Check status
copilot-dashboard status

# Stop
copilot-dashboard stop

# Upgrade to the latest version (restarts automatically if running)
copilot-dashboard upgrade

# Start automatically at login (Windows)
copilot-dashboard autostart
copilot-dashboard autostart --port 8080   # custom port
copilot-dashboard autostart-remove        # remove login startup
```

Open **http://localhost:5111** in your browser.

## Features

### ✨ New in v0.7

- **Claude Code support** — automatically discovers Claude Code sessions from `~/.claude/projects/`. Active Claude sessions appear alongside Copilot sessions with a `✦ Claude` badge.
- **Cross-machine sync** — see active sessions from all your machines in one dashboard, powered by OneDrive or any cloud-synced folder. See [Cross-Machine Sync](#cross-machine-sync) for details.
- **Settings menu** — ☰ hamburger menu in the header with toggles for autostart-on-login and remote sync.
- **Upgrade command** — `copilot-dashboard upgrade` stops the server, upgrades via pip, and restarts automatically.

### Session States
- **Working / Thinking** (green) — session is actively running tools or reasoning
- **Waiting** (yellow) — session needs your input (`ask_user` or `ask_permission` pending)
- **Idle** (blue) — session is done and ready for your next task

### Key Features
- **Desktop notifications** — get alerts when sessions transition between states
- **Focus window** — bring an active session's terminal to the foreground with one click
- **Restart commands** — copy-pasteable `copilot --resume <id>` commands for every session
- **Waiting context** — shows *what* a waiting session is asking (e.g. the `ask_user` question and choices)
- **Background tasks** — shows count of running subagents per session
- **Session details** — click any session to see checkpoints, recent tool output, references, and conversation history
- **Tile & List views** — compact card grid or detailed expandable rows
- **9 color palettes** and light/dark mode

### Cross-Machine Sync

See active sessions from all your machines in one dashboard — powered by OneDrive, Google Drive, or any cloud-synced folder. No Git commits needed.

**How it works:**
- On each poll cycle, the dashboard exports your active sessions as JSON files to a shared cloud folder
- Other machines read those files and display them in a **"Remote Sessions"** section under Active
- Each machine only writes to its own subfolder — no sync conflicts

**Auto-detection (priority order):**
1. `OneDriveCommercial` (preferred — prevents data leakage to personal accounts)
2. `OneDriveConsumer`
3. User Documents folder

**Configuration** (`~/.copilot/dashboard-config.json`):
```json
{
  "sync": {
    "enabled": true,
    "folder": "D:\\MyCloudSync"
  }
}
```
- Set `"enabled": false` to disable sync entirely
- Set `"folder"` to override auto-detection with a specific path

**What remote sessions show:**
- Live state indicators (working, waiting, idle)
- Session summary, intent, branch, MCP servers, turn/checkpoint counts
- Machine name badge (e.g. `🖥️ LAPTOP-HOME`)

**What remote sessions don't show:**
- No detail drill-down (checkpoints, turns, files)
- No focus or kill actions (those are local-only)
- No past/previous sessions from remote machines

## Prerequisites

| Package | Purpose |
|---------|---------|
| `fastapi` | Web framework with auto-generated OpenAPI docs |
| `uvicorn` | ASGI server |
| `pywin32` | Window focus and process detection (Windows-only) |

Both are installed automatically via `pip install ghcp-cli-dashboard`.

For more details on architecture, data sources, and API endpoints, see [DEVELOPMENT.md](DEVELOPMENT.md).
