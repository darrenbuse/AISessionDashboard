"""Tests for the instance_label helper used by both Copilot and Claude paths."""
from src.instance_label import build_instance_label, apply_instance_fields
from src.models import ProcessInfo


def test_build_instance_label_uses_summary_when_present():
    proc = ProcessInfo(pid=12345)
    session = {"id": "abc123def456", "summary": "Design DSL"}
    assert build_instance_label(session, proc) == "Design DSL"


def test_build_instance_label_falls_back_to_short_id_when_no_summary():
    proc = ProcessInfo(pid=12345)
    session = {"id": "abc123def456-7890", "summary": ""}
    assert build_instance_label(session, proc) == "abc123de"


def test_build_instance_label_falls_back_when_summary_none():
    proc = ProcessInfo(pid=12345)
    session = {"id": "abc123def456-7890", "summary": None}
    assert build_instance_label(session, proc) == "abc123de"


def test_build_instance_label_empty_when_proc_is_none():
    session = {"id": "abc123def456", "summary": "Anything"}
    assert build_instance_label(session, None) == ""


def test_apply_instance_fields_populates_running_fields():
    proc = ProcessInfo(pid=12345, terminal_pid=999, terminal_name="iTerm")
    s = {"id": "abc12345", "summary": "Design DSL"}
    apply_instance_fields(s, proc)
    assert s["pid"] == 12345
    assert s["terminal_pid"] == 999
    assert s["terminal_name"] == "iTerm"
    assert s["instance_label"] == "iTerm · Design DSL"


def test_apply_instance_fields_zeros_when_proc_is_none():
    s = {"id": "abc12345", "summary": "Design DSL"}
    apply_instance_fields(s, None)
    assert s["pid"] == 0
    assert s["terminal_pid"] == 0
    assert s["terminal_name"] == ""
    assert s["instance_label"] == ""


def test_build_instance_label_prefixes_terminal_name():
    """When the process lives in a tmux pane or named terminal, prefix the label."""
    proc = ProcessInfo(pid=12345, terminal_pid=999, terminal_name="DSX")
    session = {"id": "abc123", "summary": "Design DSL for Bicep Generation"}
    assert build_instance_label(session, proc) == "DSX · Design DSL for Bicep Generation"


def test_build_instance_label_prefix_uses_short_id_when_no_summary():
    proc = ProcessInfo(pid=12345, terminal_name="DSX")
    session = {"id": "abcdef0123456789", "summary": ""}
    assert build_instance_label(session, proc) == "DSX · abcdef01"


def test_build_instance_label_no_prefix_when_terminal_name_empty():
    proc = ProcessInfo(pid=12345, terminal_name="")
    session = {"id": "abc123", "summary": "Design DSL"}
    assert build_instance_label(session, proc) == "Design DSL"


def test_claude_unindexed_transcript_carries_instance_fields(tmp_path, monkeypatch):
    """A Claude session discovered via raw JSONL (unindexed) exposes the new fields."""
    from src import claude_code

    proj_dir = tmp_path / "-Users-x-proj"
    proj_dir.mkdir()
    sid = "11111111-2222-3333-4444-555555555555"
    jsonl = proj_dir / f"{sid}.jsonl"
    jsonl.write_text(
        '{"type":"user","message":{"content":"Investigate I2629"},'
        '"timestamp":"2026-05-23T10:00:00Z"}\n'
    )
    monkeypatch.setattr(claude_code, "CLAUDE_PROJECTS_DIR", str(tmp_path))

    proc = ProcessInfo(pid=49378, terminal_pid=42, terminal_name="iTerm")
    running = {f"cc:{sid}": proc}
    sessions = claude_code.get_claude_sessions(running)
    match = next(s for s in sessions if s["id"] == f"cc:{sid}")
    assert match["pid"] == 49378
    assert match["terminal_pid"] == 42
    assert match["terminal_name"] == "iTerm"
    assert match["instance_label"] == "iTerm · Investigate I2629"


def test_claude_unindexed_transcript_zeros_when_not_running(tmp_path, monkeypatch):
    from src import claude_code

    proj_dir = tmp_path / "-Users-x-proj"
    proj_dir.mkdir()
    sid = "22222222-3333-4444-5555-666666666666"
    jsonl = proj_dir / f"{sid}.jsonl"
    jsonl.write_text(
        '{"type":"user","message":{"content":"Past work"},'
        '"timestamp":"2026-05-22T10:00:00Z"}\n'
    )
    monkeypatch.setattr(claude_code, "CLAUDE_PROJECTS_DIR", str(tmp_path))

    sessions = claude_code.get_claude_sessions({})
    match = next(s for s in sessions if s["id"] == f"cc:{sid}")
    assert match["pid"] == 0
    assert match["terminal_pid"] == 0
    assert match["terminal_name"] == ""
    assert match["instance_label"] == ""
