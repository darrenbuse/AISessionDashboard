"""Tests for the instance_label helper used by both Copilot and Claude paths."""
from src.instance_label import build_instance_label, apply_instance_fields
from src.models import ProcessInfo


def test_build_instance_label_uses_summary_when_present():
    proc = ProcessInfo(pid=12345, terminal_pid=999, terminal_name="iTerm")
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
    assert s["instance_label"] == "Design DSL"


def test_apply_instance_fields_zeros_when_proc_is_none():
    s = {"id": "abc12345", "summary": "Design DSL"}
    apply_instance_fields(s, None)
    assert s["pid"] == 0
    assert s["terminal_pid"] == 0
    assert s["terminal_name"] == ""
    assert s["instance_label"] == ""
