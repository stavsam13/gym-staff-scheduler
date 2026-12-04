"""The rule checker flags every rule type (pure Python, no solver)."""

from __future__ import annotations

import datetime as dt
from typing import Any

import pytest
from scheduler_solver.checker import check
from scheduler_solver.schema import (
    Assignment,
    DateOverride,
    Employee,
    Leave,
    Rule,
    Severity,
    SolverInput,
)
from solver_testkit import MON, SAT, TUE, a, curve, day, staff, tiny

COVERAGE = {"UNDERSTAFFED", "FLOOR_BREACH"}


def codes(inp: SolverInput, plan: list[Assignment], severity: Severity | None = None) -> set[str]:
    """Violation codes of a plan, ignoring coverage (tested separately)."""
    report = check(inp, plan)
    return {
        v.code
        for v in report.violations
        if (severity is None or v.severity == severity) and v.code not in COVERAGE
    }


def rule(
    type_: str, params: dict[str, Any] | None = None, employee: str = "e0", **extra: Any
) -> Rule:
    return Rule.model_validate(
        {"id": f"r-{type_}", "type": type_, "employeeId": employee, "params": params or {}, **extra}
    )


def test_clean_plan_has_no_violations() -> None:
    inp = tiny([MON])
    assert check(inp, [a("e0", MON), a("e1", MON, "15:00", "23:00")]).violations == []


def test_double_shift_and_length_mismatch() -> None:
    inp = tiny([MON], employees=[Employee(id="e0", name="E0", contract_hours=7), *staff(2)[1:]])
    found = codes(inp, [a("e0", MON), a("e0", MON, "15:00", "23:00")])
    assert {"DOUBLE_SHIFT", "LENGTH_MISMATCH"} <= found


def test_closed_day_and_outside_opening() -> None:
    inp = tiny(
        [MON, TUE], overrides=[DateOverride(date=TUE, closed=True)], staffing=curve(range(8, 23))
    )
    assert "OUTSIDE_OPENING" in codes(inp, [a("e0", MON)])
    assert "CLOSED_DAY" in codes(inp, [a("e0", TUE, "15:00", "23:00")])


def test_on_leave() -> None:
    inp = tiny([MON], leave=[Leave(employee_id="e0", start=MON, end=MON)])
    assert "ON_LEAVE" in codes(inp, [a("e0", MON)], "hard")


def test_min_rest_including_history() -> None:
    inp = tiny([TUE], history=[a("e0", MON, "15:00", "23:00")], history_from=MON)
    report = check(inp, [a("e0", TUE)])
    rest = [v for v in report.violations if v.code == "MIN_REST"]
    assert len(rest) == 1
    assert "8h" in rest[0].message
    # 13-21 then 08-16 is exactly 11h: allowed
    inp2 = tiny([TUE], history=[a("e0", MON, "13:00", "21:00")])
    assert "MIN_REST" not in codes(inp2, [a("e0", TUE, "08:00", "16:00")])


def test_max_consecutive_days() -> None:
    inp = tiny([MON, TUE, day(2)], settings={"max_consecutive_days": 2})
    assert "MAX_CONSECUTIVE" in codes(inp, [a("e0", MON), a("e0", TUE), a("e0", day(2))])


def week() -> list[dt.date]:
    return [day(i) for i in range(6)]


def test_extra_day_is_policy_and_seventh_is_hard() -> None:
    inp = tiny(week())
    six = [a("e0", d) for d in week()]
    report = check(inp, six)
    extra = [v for v in report.violations if v.code == "EXTRA_DAY"]
    assert extra
    assert extra[0].severity == "policy"
    assert report.extra_days[0].days_worked == 6
    inp4 = tiny(
        week(),
        employees=[Employee(id="e0", name="E0", contract_hours=8, days_per_week=4), *staff(2)[1:]],
    )
    assert "TOO_MANY_DAYS" in codes(inp4, six, "hard")


def test_under_days_only_in_complete_weeks() -> None:
    one = staff(1)
    assert "UNDER_DAYS" in codes(tiny(week(), employees=one), [a("e0", d) for d in week()[:4]])
    assert "UNDER_DAYS" not in codes(
        tiny(week()[:4], employees=one), [a("e0", d) for d in week()[:4]]
    )


def test_leave_reduces_contract_days() -> None:
    inp = tiny(week(), employees=staff(1), leave=[Leave(employee_id="e0", start=MON, end=day(1))])
    assert "UNDER_DAYS" not in codes(inp, [a("e0", d) for d in week()[2:5]])


def test_away_days_count_as_worked() -> None:
    away = rule("UNAVAILABLE_DATE", {"away": True}, **{"from": str(MON), "to": str(TUE)})
    inp = tiny(week(), employees=staff(1), rules=[away])
    assert codes(inp, [a("e0", d) for d in week()[2:5]]) == set()  # 2 away + 3 worked = 5
    assert "EXTRA_DAY" in codes(inp, [a("e0", d) for d in week()[2:6]])  # 2 away + 4 worked


def test_understaffed_and_floor() -> None:
    inp = tiny(
        [MON],
        staffing=curve(range(8, 10), min_staff=3),
        settings={"peak_floor": {"weekdays": [0], "fromHour": 8, "toHour": 10, "minStaff": 2}},
    )
    report = check(inp, [a("e0", MON, "08:00", "16:00")])
    assert {"UNDERSTAFFED", "FLOOR_BREACH"} <= {v.code for v in report.violations}
    assert sum(s.missing for s in report.shortfalls) == 4
    understaffed = [v for v in report.violations if v.code == "UNDERSTAFFED"]
    assert len(understaffed) == 1  # consecutive hours are grouped
    assert "08:00-10:00: 1/3" in understaffed[0].message


def test_senior_missing() -> None:
    inp = tiny([MON], settings={"senior_coverage": True}, staffing=curve(range(7, 15)))
    assert "SENIOR_MISSING" in codes(inp, [a("e0", MON)], "soft")


PER_ASSIGNMENT_CASES = [
    ("FAMILY_ONLY", {"family": "night"}, "hard"),
    ("ALLOWED_SHIFTS", {"shifts": ["15:00-23:00"]}, "hard"),
    ("EARLIEST_START", {"time": "08:00"}, "hard"),
    ("LATEST_END", {"time": "14:00"}, "hard"),
    ("NEVER_WEEKDAY", {"weekdays": [0]}, "hard"),
    ("FIXED_DAY_OFF", {"weekday": 0}, "soft"),
    ("PREFER_FAMILY", {"family": "night"}, "soft"),
    ("AVOID_FAMILY", {"family": "morning"}, "soft"),
]


@pytest.mark.parametrize(("type_", "params", "severity"), PER_ASSIGNMENT_CASES)
def test_per_assignment_rules(type_: str, params: dict[str, Any], severity: Severity) -> None:
    inp = tiny([MON], rules=[rule(type_, params)])
    report = check(inp, [a("e0", MON)])  # 07:00-15:00 morning on a Monday breaks each case
    found = [v for v in report.violations if v.code == type_]
    assert len(found) == 1
    assert found[0].severity == severity
    assert found[0].rule_id == f"r-{type_}"


def test_unavailable_date() -> None:
    inp = tiny([MON, TUE], rules=[rule("UNAVAILABLE_DATE", None, **{"from": str(TUE)})])
    assert codes(inp, [a("e0", MON)]) == set()
    assert "UNAVAILABLE_DATE" in codes(inp, [a("e0", TUE)], "hard")


def test_rule_date_window() -> None:
    inp = tiny(
        [MON, TUE], rules=[rule("NEVER_WEEKDAY", {"weekdays": [0, 1]}, **{"from": str(TUE)})]
    )
    assert codes(inp, [a("e0", MON)]) == set()


def test_max_saturdays_and_nights() -> None:
    sats = [SAT, SAT + dt.timedelta(days=7)]
    inp = tiny(sats, rules=[rule("MAX_SATURDAYS_MONTH", {"max": 1})], staffing=curve(range(7, 15)))
    assert "MAX_SATURDAYS_MONTH" in codes(inp, [a("e0", d) for d in sats])
    inp2 = tiny([MON, TUE], rules=[rule("MAX_NIGHTS_WEEK", {"max": 1})])
    assert "MAX_NIGHTS_WEEK" in codes(inp2, [a("e0", d, "15:00", "23:00") for d in (MON, TUE)])


def test_pair_rules() -> None:
    not_with = tiny([MON], rules=[rule("NOT_WITH", {"otherEmployeeId": "e1"})])
    assert "NOT_WITH" in codes(not_with, [a("e0", MON), a("e1", MON)], "soft")
    assert "NOT_WITH" not in codes(not_with, [a("e0", MON), a("e1", MON, "15:00", "23:00")])
    always = tiny([MON], rules=[rule("ALWAYS_WITH", {"otherEmployeeId": "e1"}, hard=True)])
    assert "ALWAYS_WITH" in codes(always, [a("e0", MON)], "hard")
    assert "ALWAYS_WITH" not in codes(always, [a("e0", MON), a("e1", MON)])


def test_pinned_assignment() -> None:
    pin = rule("PINNED_ASSIGNMENT", {"date": str(MON), "start": "15:00", "end": "23:00"})
    inp = tiny([MON], rules=[pin])
    assert "PINNED_ASSIGNMENT" in codes(inp, [a("e0", MON)], "hard")
    assert "PINNED_ASSIGNMENT" not in codes(inp, [a("e0", MON, "15:00", "23:00")])


def test_locked_previous_is_a_pin() -> None:
    inp = tiny([MON], previous=[a("e0", MON, locked=True)])
    assert "PINNED_ASSIGNMENT" in codes(inp, [])


def test_summary() -> None:
    inp = tiny(week(), leave=[Leave(employee_id="e1", start=MON, end=MON)])
    report = check(inp, [a("e0", MON), a("e0", TUE, "15:00", "23:00"), a("e0", SAT)])
    e0 = report.summary[0]
    assert (e0.hours, e0.days, e0.saturdays, e0.mornings, e0.nights) == (24, 3, 1, 1, 1)
    assert report.summary[1].leave_days == 1
