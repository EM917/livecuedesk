# -*- coding: utf-8 -*-
"""自检行只管显示的几个字段（app/selfcheck.py _check 的 state / note / more / more_label / dot）：没给就不带键，
给了不影响等级、计数和审计；顶上那条自检提示在没有 fix 时用 more。"""
import pytest

from app import i18n, selfcheck
from app.audit import AuditLog
from app.i18n import L
from app.pipeline import Pipeline

NAME = selfcheck.NAMES["disk"]
FULL = dict(state=L("剩余 4.0 GB", "4.0 GB left"), note=L("小字", "Small print"),
            more=[L("第一行", "Line one"), L("第二行", "Line two")], more_label=L("详情", "Details"), dot="off")


def test_a_row_without_the_new_fields_is_unchanged():
    assert selfcheck._check(NAME, selfcheck.OK, "x") == {"name": NAME, "level": "ok", "detail": "x", "fix": ""}


def test_the_new_fields_are_carried_and_the_lines_are_joined_in_both_languages():
    row = selfcheck._check(NAME, selfcheck.WARN, "x", **FULL)
    assert set(row) == {"name", "level", "detail", "fix", "state", "note", "more", "more_label", "dot"}
    assert (row["detail"], row["more"]) == ("x", "第一行\n第二行")
    en = i18n.render({"type": "selfcheck", "checks": [row]}, i18n.EN)["checks"][0]
    assert (en["state"], en["note"], en["more"], en["more_label"]) == (
        "4.0 GB left", "Small print", "Line one\nLine two", "Details")
    assert selfcheck._check(NAME, selfcheck.OK, "x", more=L("一段", "One"))["more"].en == "One"
    assert "more" not in selfcheck._check(NAME, selfcheck.OK, "x", more=[])


def test_only_off_is_accepted_as_a_dot():
    with pytest.raises(ValueError):
        selfcheck._check(NAME, selfcheck.OK, "x", dot="red")


def test_summary_and_audit_do_not_see_the_new_fields(tmp_path):
    plain = [selfcheck._check(NAME, selfcheck.WARN, "x")]
    shown = [selfcheck._check(NAME, selfcheck.WARN, "x", **FULL)]
    assert selfcheck.summarize(plain) == selfcheck.summarize(shown)
    written = []

    class Audit(AuditLog):
        def __init__(self):
            pass

        def _write(self, record):
            written.append(record["checks"])

    for checks in (plain, shown):
        Audit().selfcheck(checks, selfcheck.summarize(checks))
    assert written[0] == written[1] == [{"name": NAME, "level": "warn", "detail": "x"}]


def test_the_strip_uses_more_when_there_is_no_fix():
    def text(**kw):
        return Pipeline._selfcheck_incident_text([selfcheck._check(NAME, selfcheck.FAIL, "看到的", **kw)])

    assert text(fix="办法", more="详情").endswith("办法")
    assert text(more="详情").endswith("详情")
    assert text().endswith("看到的")
