"""Phase 1 acceptance: the example inputs give the expected results (PRD §12)."""

from __future__ import annotations

import datetime as dt
import json
from collections import Counter

import pytest
from scheduler_solver import samples
from scheduler_solver.checker import check
from scheduler_solver.model import solve
from scheduler_solver.schema import Assignment, Priority, SolveResult, SolverInput
from solver_testkit import EXAMPLES, load_example


def example_input(name: str) -> SolverInput:
    return SolverInput.model_validate(load_example(name))


def solved(inp: SolverInput, time_limit: float | None = None) -> SolveResult:
    if time_limit is not None:
        settings = inp.settings.model_copy(update={"time_limit_seconds": time_limit})
        inp = inp.model_copy(update={"settings": settings})
    result = solve(inp)
    assert result.status in ("optimal", "feasible")
    assert check(inp, result.assignments).by_severity("hard") == []
    return result


@pytest.mark.parametrize(
    ("name", "build"),
    [
        ("month_normal.json", samples.month_normal),
        ("week_one_8h_out.json", samples.week_one_8h_out),
        ("week_two_out.json", samples.week_two_out),
        ("week_limitations.json", samples.week_limitations),
    ],
)
def test_example_files_are_up_to_date(name: str, build: object) -> None:
    assert callable(build)
    assert example_input(name) == build()


def test_examples_use_fake_names_only() -> None:
    for path in EXAMPLES.glob("*.json"):
        text = path.read_text(encoding="utf-8")
        assert not any("Ͱ" <= ch <= "Ͽ" for ch in text), f"Greek text in {path.name}"


@pytest.fixture(scope="module")
def month_result() -> SolveResult:
    return solved(example_input("month_normal.json"))


def test_month_normal_is_fully_covered(month_result: SolveResult) -> None:
    result = month_result
    assert result.shortfalls == []
    assert result.extra_days == []
    days = {s.employee_id: s.days for s in result.summary}
    assert days.pop("e15") == 15  # on leave in week 2
    assert set(days.values()) == {20}
    assert result.explanations == [
        "Every hour is covered and everyone works exactly their contract days."
    ]


def test_month_normal_rest_and_bridge_pattern(month_result: SolveResult) -> None:
    result = month_result
    labels = Counter(a.label for a in result.assignments)
    assert labels["07:00-15:00"] > 0
    assert labels["15:00-23:00"] > 0
    # nobody goes from a 23:00 finish to a 07:00 or 08:00 start
    by_key = {(a.employee_id, a.date): a for a in result.assignments}
    for (emp, day), shift in by_key.items():
        nxt = by_key.get((emp, day + dt.timedelta(days=1)))
        if shift.end == "23:00" and nxt is not None:
            assert nxt.start >= "10:00"


def test_one_8h_out_has_only_low_priority_gaps() -> None:
    inp = example_input("week_one_8h_out.json")
    result = solved(inp, time_limit=15)
    assert all(s.priority is Priority.LOW and s.missing == 1 for s in result.shortfalls)
    assert not any(v.code == "FLOOR_BREACH" for v in result.violations)


def test_two_out_uses_extra_days_and_explains_capacity() -> None:
    result = solved(example_input("week_two_out.json"), time_limit=15)
    assert result.extra_days, "two people out should trigger 6th days"
    assert len({x.employee_id for x in result.extra_days}) == len(result.extra_days)  # spread
    assert not any(v.code == "FLOOR_BREACH" for v in result.violations)
    assert max((s.missing for s in result.shortfalls), default=0) <= 1
    assert result.explanations[0] == (
        "Week of 01/02: 490 person-hours available vs 530 needed, 40h short of capacity."
        " On leave: Alexis, Kostas."
    )


def test_limitations_are_respected() -> None:
    result = solved(example_input("week_limitations.json"), time_limit=15)
    assert result.shortfalls == []
    assert result.violations == []
    by = {(a.employee_id, a.date): a for a in result.assignments}
    assert all(a.start < "12:00" for a in result.assignments if a.employee_id == "e13")
    assert all(a.date.weekday() != 5 for a in result.assignments if a.employee_id == "e03")
    assert all(a.label == "16:00-22:00" for a in result.assignments if a.employee_id == "e15")
    assert ("e04", dt.date(2027, 2, 3)) not in by
    assert by[("e01", dt.date(2027, 2, 4))].label == "08:00-16:00"


def test_hand_made_week_problems_are_flagged() -> None:
    doc = json.loads((EXAMPLES / "week_hand_made_broken.json").read_text(encoding="utf-8"))
    inp = SolverInput.model_validate(doc["input"])
    plan = [Assignment.model_validate(x) for x in doc["plan"]]
    report = check(inp, plan)
    found = {(v.code, v.employee_id) for v in report.violations if v.code != "UNDERSTAFFED"}
    assert found == {
        ("MIN_REST", "e03"),  # 15-23 then 07-15: 8h rest
        ("EXTRA_DAY", "e03"),
        ("EXTRA_DAY", "e11"),  # 5 days here + 1 day at the other branch
        ("EXTRA_DAY", "e13"),
        ("UNDER_DAYS", "e07"),
        ("LENGTH_MISMATCH", "e12"),  # a 7h contract working 07-15
    }
    assert sorted(x.employee_id for x in report.extra_days) == ["e03", "e11", "e13"]


def test_twenty_employees_month_under_30s() -> None:
    inp = samples.base_input(
        samples.open_days(dt.date(2027, 2, 1), dt.date(2027, 2, 27))
    ).model_copy(update={"employees": samples.employees(20)})
    inp = SolverInput.model_validate(inp.model_dump())
    result = solved(inp)
    assert result.solve_seconds < 30
    assert result.shortfalls == []
