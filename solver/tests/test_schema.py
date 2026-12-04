from __future__ import annotations

import datetime as dt
from typing import Any

import pytest
from pydantic import ValidationError
from scheduler_solver.schema import Leave, Rule, RuleType, ShiftType, to_hhmm, to_minutes
from solver_testkit import MON, a, staff, tiny


def rule(type_: str, params: dict[str, Any], **extra: Any) -> Rule:
    return Rule.model_validate(
        {"id": "r", "type": type_, "employeeId": "e0", "params": params, **extra}
    )


def test_time_round_trip() -> None:
    assert to_minutes("07:30") == 450
    assert to_hhmm(450) == "07:30"
    with pytest.raises(ValueError, match="invalid time"):
        to_minutes("7:30")


def test_shift_type_must_end_after_start() -> None:
    with pytest.raises(ValidationError, match="end must be after start"):
        ShiftType(id="x", name="x", start="15:00", end="07:00", weekdays=[0])


def test_leave_end_not_before_start() -> None:
    with pytest.raises(ValidationError, match="before its start"):
        Leave(employee_id="e0", start=dt.date(2027, 2, 2), end=dt.date(2027, 2, 1))


@pytest.mark.parametrize(
    ("type_", "params", "extra"),
    [
        ("FAMILY_ONLY", {"family": "afternoon"}, {}),
        ("ALLOWED_SHIFTS", {"shifts": ["7-15"]}, {}),
        ("EARLIEST_START", {}, {}),
        ("NEVER_WEEKDAY", {"weekdays": [7]}, {}),
        ("FIXED_DAY_OFF", {"weekday": 9}, {}),
        ("UNAVAILABLE_DATE", {}, {}),
        ("MAX_NIGHTS_WEEK", {"max": -1}, {}),
        ("NOT_WITH", {"otherEmployeeId": "e0"}, {}),
        ("PINNED_ASSIGNMENT", {"date": "2027-02-01", "start": "15:00", "end": "07:00"}, {}),
        ("PREFER_FAMILY", {"family": "night"}, {"from": "2027-02-05", "to": "2027-02-01"}),
    ],
)
def test_invalid_rule_params_are_rejected(
    type_: str, params: dict[str, Any], extra: dict[str, Any]
) -> None:
    with pytest.raises(ValidationError):
        rule(type_, params, **extra)


def test_rule_hard_defaults() -> None:
    assert rule("FAMILY_ONLY", {"family": "night"}).is_hard
    assert not rule("PREFER_FAMILY", {"family": "night"}).is_hard
    assert not rule("FAMILY_ONLY", {"family": "night"}, hard=False).is_hard
    assert rule("PREFER_FAMILY", {"family": "night"}).type is RuleType.PREFER_FAMILY


def test_unknown_employee_reference_is_rejected() -> None:
    with pytest.raises(ValidationError, match="unknown employee ids: ghost"):
        tiny([MON], leave=[Leave(employee_id="ghost", start=MON, end=MON)])


def test_duplicate_previous_assignment_is_rejected() -> None:
    with pytest.raises(ValidationError, match="two previous assignments"):
        tiny([MON], previous=[a("e0", MON), a("e0", MON, "15:00", "23:00")])


def test_history_must_precede_dates() -> None:
    with pytest.raises(ValidationError, match="history must end before"):
        tiny([MON], history=[a("e0", MON)])


def test_employee_ids_unique() -> None:
    with pytest.raises(ValidationError, match="unique"):
        tiny([MON], employees=[*staff(1), *staff(1)])
