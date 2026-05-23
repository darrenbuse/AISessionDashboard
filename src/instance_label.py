"""Compute the CLI-instance label and attach process-identification fields
to session records. Used by both Copilot (dashboard_api.py) and Claude
(claude_code.py) session builders so the API exposes them uniformly.
"""
from __future__ import annotations

from .models import ProcessInfo

SHORT_ID_LEN = 8


def build_instance_label(session: dict, proc: ProcessInfo | None) -> str:
    """Return a human-readable label for a running CLI instance.

    Prefers the session summary so the dashboard headers read naturally
    ("Design DSL for Bicep Generation"). Falls back to the first 8
    characters of the session id when no summary is available. Returns
    "" when the session is not running.
    """
    if proc is None:
        return ""
    summary = (session.get("summary") or "").strip()
    if summary:
        return summary
    sid = session.get("id") or ""
    return sid[:SHORT_ID_LEN]


def apply_instance_fields(session: dict, proc: ProcessInfo | None) -> None:
    """Attach pid/terminal/instance_label fields to a session dict in place."""
    session["pid"] = proc.pid if proc else 0
    session["terminal_pid"] = proc.terminal_pid if proc else 0
    session["terminal_name"] = proc.terminal_name if proc else ""
    session["instance_label"] = build_instance_label(session, proc)
