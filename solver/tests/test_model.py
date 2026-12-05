"""The CP-SAT model honours every rule type (small instances, solved to optimality)."""

from __future__ import annotations

import datetime as dt
from typing import Any

import pytest
from scheduler_solver.checker import check
from scheduler_solver.model import solve
from scheduler_solver.schema import (
    Leave,
    Rule,
    ShiftType,
    Slot,
    SolveResult,
    SolverInput,
)
from solver_testkit import MON, MORNING, SAT, TUE, WED, a, curve, day, shifts_of, staff, tiny

M, N = "07:00-15:00", "15:00-23:00"
MORNING_ONLY = curve(range(7, 15))
NIGHT_ONLY = curve(range(15, 23))


def rule(
    type_: str, params: dict[str, Any] | None = None, employee: str = "e0", **extra: Any
) -> Rule:
    return Rule.model_validate(
        {"id": f"r-{type_}", "type": type_, "employeeId": employee, "params": params or {}, **extra}
    )


def run(inp: SolverInput) -> SolveResult:
    result = solve(inp)
    assert result.status == "optimal"
    # Oracle: the solver never breaks a hard rule by itself.
    assert check(inp, result.assignments).by_severity("hard") == []
    assert [v for v in result.violations if v.severity == "hard"] == []
    return result


def test_one_day_two_people_cover_both_shifts() -> None:
    result = run(tiny([MON]))
    assert sorted(x.label for x in result.assignments) == [M, N]
    assert result.shortfalls == []


@pytest.mark.parametrize(
    ("type_", "params"),
    [
        ("FAMILY_ONLY", {"family": "night"}),
        ("ALLOWED_SHIFTS", {"shifts": [N]}),
        ("EARLIEST_START", {"time": "12:00"}),
        ("AVOID_FAMILY", {"family": "morning"}),
        ("PREFER_FAMILY", {"family": "night"}),
    ],
)
def test_rules_steer_e0_to_nights(type_: str, params: dict[str, Any]) -> None:
    result = run(tiny([MON], rules=[rule(type_, params)]))
    assert shifts_of(result.assignments, "e0") == {MON: N}
    assert shifts_of(result.assignments, "e1") == {MON: M}


def test_latest_end_steers_e0_to_mornings() -> None:
    result = run(tiny([MON], rules=[rule("LATEST_END", {"time": "16:00"})]))
    assert shifts_of(result.assignments, "e0") == {MON: M}


@pytest.mark.parametrize(
    ("type_", "params", "extra"),
    [
        ("NEVER_WEEKDAY", {"weekdays": [0]}, {}),
        ("UNAVAILABLE_DATE", {}, {"from": str(MON)}),
    ],
)
def test_hard_unavailability_leaves_a_shortfall(
    type_: str, params: dict[str, Any], extra: dict[str, Any]
) -> None:
    result = run(tiny([MON], rules=[rule(type_, params, **extra)]))
    assert "e0" not in {x.employee_id for x in result.assignments}
    assert sum(s.missing for s in result.shortfalls) == 8
    assert any("Mon 01/02 short" in line for line in result.explanations)


def test_fixed_day_off_is_soft() -> None:
    day_off = rule("FIXED_DAY_OFF", {"weekday": 0})
    spare = run(tiny([MON], employees=staff(3), rules=[day_off]))
    assert "e0" not in {x.employee_id for x in spare.assignments}
    needed = run(tiny([MON], rules=[day_off]))  # only 2 people for 2 shifts: e0 must work
    assert "e0" in {x.employee_id for x in needed.assignments}
    assert any(v.code == "FIXED_DAY_OFF" and v.severity == "soft" for v in needed.violations)


def test_leave_blocks_work() -> None:
    result = run(tiny([MON], leave=[Leave(employee_id="e0", start=MON, end=MON)]))
    assert "e0" not in {x.employee_id for x in result.assignments}
    assert any("leave E0" in line for line in result.explanations)


def test_max_saturdays_month() -> None:
    sats = [SAT, SAT + dt.timedelta(days=7)]
    inp = tiny(
        sats,
        employees=staff(1),
        staffing=MORNING_ONLY,
        rules=[rule("MAX_SATURDAYS_MONTH", {"max": 1})],
    )
    assert len(run(inp).assignments) == 1


def test_max_nights_week() -> None:
    inp = tiny(
        [MON, TUE],
        employees=staff(1),
        staffing=NIGHT_ONLY,
        rules=[rule("MAX_NIGHTS_WEEK", {"max": 1})],
    )
    assert len(run(inp).assignments) == 1


def test_not_with_hard_and_always_with_soft() -> None:
    not_with = rule("NOT_WITH", {"otherEmployeeId": "e1"}, hard=True)
    result = run(
        tiny(
            [MON], employees=staff(3), staffing=curve(range(15, 23), min_staff=2), rules=[not_with]
        )
    )
    night = {x.employee_id for x in result.assignments}
    assert night != {"e0", "e1"}
    assert len(night) == 2
    always = rule("ALWAYS_WITH", {"otherEmployeeId": "e1"}, weight=100)
    mixed = {0: [Slot(hour=h, min_staff=1 if h < 15 else 2) for h in range(7, 23)]}
    result = run(
        tiny(
            [MON],
            employees=staff(3),
            staffing=mixed,
            rules=[always, rule("FAMILY_ONLY", {"family": "night"})],
        )
    )
    assert shifts_of(result.assignments, "e0") == {MON: N}
    assert shifts_of(result.assignments, "e1") == {MON: N}


def test_pinned_assignment_wins() -> None:
    pin = rule("PINNED_ASSIGNMENT", {"date": str(MON), "start": "07:00", "end": "15:00"})
    result = run(tiny([MON], rules=[pin, rule("PREFER_FAMILY", {"family": "night"}, weight=100)]))
    assert shifts_of(result.assignments, "e0") == {MON: M}
    assert next(x for x in result.assignments if x.employee_id == "e0").locked


def test_min_rest_against_history() -> None:
    inp = tiny(
        [TUE], employees=staff(1), history=[a("e0", MON, "15:00", "23:00")], history_from=MON
    )
    result = run(inp)
    assert shifts_of(result.assignments, "e0") == {TUE: N}  # 07-15 would leave only 8h rest


def test_bridge_shift_respects_rest() -> None:
    """After a 13-21 bridge, 08-16 is allowed (11h) but 07-15 is not (10h)."""
    morning8 = ShiftType(id="M8", name="M8", start="08:00", end="16:00", weekdays=[1])
    inp = tiny(
        [TUE],
        employees=staff(1),
        shift_types=[MORNING, morning8],
        history=[a("e0", MON, "13:00", "21:00")],
        staffing={1: curve(range(7, 16))[1]},
    )
    assert shifts_of(run(inp).assignments, "e0") == {TUE: "08:00-16:00"}


def test_max_consecutive_days() -> None:
    inp = tiny(
        [MON, TUE, WED],
        employees=staff(1),
        staffing=MORNING_ONLY,
        settings={"max_consecutive_days": 2},
    )
    assert len(run(inp).assignments) == 2


def week() -> list[dt.date]:
    return [day(i) for i in range(6)]


def test_full_week_gives_exact_contract_days() -> None:
    inp = tiny(
        week(), employees=staff(1), staffing=MORNING_ONLY, settings={"allow_extra_day": False}
    )
    result = run(inp)
    assert len(result.assignments) == 5
    assert result.extra_days == []


def test_extra_day_used_when_short() -> None:
    inp = tiny(week(), employees=staff(1), staffing=MORNING_ONLY)
    result = run(inp)
    assert len(result.assignments) == 6
    assert [(x.employee_id, x.days_worked) for x in result.extra_days] == [("e0", 6)]
    assert any("E0: 6 days (+8h)" in line for line in result.explanations)


def test_coverage_never_fails_on_impossible_demand() -> None:
    result = run(tiny([MON], staffing=curve(min_staff=5)))
    assert len(result.assignments) == 2
    assert sum(s.missing for s in result.shortfalls) == 16 * 5 - 16
    assert any("person-hours" in line for line in result.explanations)


def test_gaps_are_spread_thin() -> None:
    """2 people for a demand of 2 per hour: each hour misses one person, never two."""
    inp = tiny([MON], staffing=curve(min_staff=2))
    result = run(inp)
    assert max(s.missing for s in result.shortfalls) == 1


def test_peak_floor_prefers_extra_day() -> None:
    inp = tiny(
        week(),
        employees=staff(2),
        staffing=curve(range(7, 15), min_staff=2),
        settings={
            "peak_floor": {
                "weekdays": [0, 1, 2, 3, 4, 5],
                "fromHour": 7,
                "toHour": 15,
                "minStaff": 2,
            }
        },
    )
    result = run(inp)
    assert len(result.extra_days) == 2
    assert result.shortfalls == []


def test_fair_saturdays() -> None:
    sats = [SAT, SAT + dt.timedelta(days=7)]
    inp = tiny(sats, staffing=MORNING_ONLY, settings={"fair_saturdays": True})
    result = run(inp)
    assert sorted(x.employee_id for x in result.assignments) == ["e0", "e1"]


def test_balance_families() -> None:
    # Mon and Wed: no rest conflict, so each person can do one morning and one night.
    inp = tiny([MON, WED], settings={"balance_families": True}, employees=staff(2))
    result = run(inp)
    for emp in ("e0", "e1"):
        assert sorted(shifts_of(result.assignments, emp).values()) == [M, N]


def test_stability_keeps_previous_plan() -> None:
    previous = [a("e1", MON), a("e0", MON, "15:00", "23:00")]
    result = run(tiny([MON], previous=previous))
    assert shifts_of(result.assignments, "e0") == {MON: N}
    assert result.changed_assignments == 0


def test_template_repeats_last_weeks_shifts() -> None:
    # Either way round covers the day; the template decides who takes the night.
    template = [a("e0", MON, "15:00", "23:00"), a("e1", MON)]
    result = run(tiny([MON], template=template))
    assert shifts_of(result.assignments, "e0") == {MON: N}
    assert shifts_of(result.assignments, "e1") == {MON: M}


def test_template_gives_way_to_the_rules() -> None:
    # e0 worked nights last week but is unavailable for nights now: the rule wins.
    template = [a("e0", MON, "15:00", "23:00"), a("e1", MON)]
    no_nights = rule("FAMILY_ONLY", {"family": "morning"}, hard=True)
    result = run(tiny([MON], template=template, rules=[no_nights]))
    assert shifts_of(result.assignments, "e0") == {MON: M}


def test_template_dates_must_be_planning_dates() -> None:
    with pytest.raises(ValueError, match="template"):
        tiny([MON], template=[a("e0", TUE)])


def test_replan_freezes_earlier_days_and_keeps_locks() -> None:
    previous = [
        a("e0", MON),
        a("e1", MON, "15:00", "23:00"),
        a("e0", TUE, locked=True),
        a("e1", TUE, "15:00", "23:00"),
    ]
    # e1 becomes unavailable on Monday after the fact; Monday is frozen so it stays.
    inp = tiny(
        [MON, TUE],
        previous=previous,
        freeze_before=TUE,
        rules=[rule("PREFER_FAMILY", {"family": "night"}, weight=100)],
    )
    result = solve(inp)
    assert shifts_of(result.assignments, "e0") == {MON: M, TUE: M}
    assert shifts_of(result.assignments, "e1") == {MON: N, TUE: N}


def test_no_solution_is_reported_not_raised() -> None:
    hard_pair = rule("ALWAYS_WITH", {"otherEmployeeId": "e1"}, hard=True)
    pin = rule("PINNED_ASSIGNMENT", {"date": str(MON), "start": "07:00", "end": "15:00"})
    pin_e1 = rule(
        "PINNED_ASSIGNMENT", {"date": str(MON), "start": "15:00", "end": "23:00"}, employee="e1"
    )
    result = solve(tiny([MON], rules=[hard_pair, pin, pin_e1]))
    assert result.status == "no_solution"
    assert "contradict" in result.explanations[0]


def test_on_weekdays_limits_a_rule_to_those_weekdays() -> None:
    # "no mornings on Wednesdays": e0 does the night on Wednesday only
    no_wed_mornings = rule("AVOID_FAMILY", {"family": "morning", "onWeekdays": [2]}, hard=True)
    previous = [a("e0", MON), a("e1", MON, "15:00", "23:00")]
    previous += [a("e0", WED), a("e1", WED, "15:00", "23:00")]
    result = run(tiny([MON, WED], rules=[no_wed_mornings], previous=previous))
    assert shifts_of(result.assignments, "e0") == {MON: M, WED: N}


def test_a_soft_request_beats_stability() -> None:
    # e0 asked to avoid the morning "if possible": swapping two shifts is worth it
    request = rule(
        "AVOID_FAMILY", {"family": "morning"}, request=True, weight=100, **{"from": MON.isoformat()}
    )
    previous = [a("e0", MON), a("e1", MON, "15:00", "23:00")]
    result = run(tiny([MON], rules=[request], previous=previous))
    assert shifts_of(result.assignments, "e0") == {MON: N}
    assert result.changed_assignments == 2


@pytest.mark.parametrize("days", [[], [7], ["1"], [True], "1"])
def test_on_weekdays_is_validated(days: Any) -> None:
    with pytest.raises(ValueError, match="onWeekdays"):
        rule("AVOID_FAMILY", {"family": "morning", "onWeekdays": days})
