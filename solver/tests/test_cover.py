"""'Who can cover?' ranks candidates without a solver run."""

from __future__ import annotations

import datetime as dt
import time

from scheduler_solver.cover import DropTarget, drop_targets, who_can_cover
from scheduler_solver.schema import Assignment, Employee, Leave, ShiftType, SolverInput
from solver_testkit import MON, MORNING, NIGHT, TUE, WED, a, day, staff, tiny

PLAN = [a("e0", MON), a("e1", MON, "15:00", "23:00")]


def test_sick_call_prefers_someone_who_is_off() -> None:
    inp = tiny([MON], employees=staff(3))
    result = who_can_cover(inp, PLAN, MON, "07:00", "15:00", "e0", mark_unavailable=True)
    assert [(c.employee_id, c.kind, c.status) for c in result] == [
        ("e2", "fill", "ok"),
        ("e1", "move", "cost"),
    ]
    assert result[0].missing_hours_after == 0
    assert result[1].missing_hours_after == 8  # e1's night is left empty
    assert [x.label for x in result[0].changes] == ["07:00-15:00"]


def test_swap_with_assignee() -> None:
    inp = tiny([MON], employees=staff(3))
    result = who_can_cover(inp, PLAN, MON, "07:00", "15:00", "e0")
    swap = next(c for c in result if c.kind == "swap")
    assert swap.employee_id == "e1"
    assert swap.status == "ok"
    assert {(x.employee_id, x.label) for x in swap.changes} == {
        ("e1", "07:00-15:00"),
        ("e0", "15:00-23:00"),
    }


def test_invalid_candidates_are_hidden_unless_asked() -> None:
    inp = tiny([MON], employees=staff(3), leave=[Leave(employee_id="e2", start=MON, end=MON)])
    visible = who_can_cover(inp, PLAN, MON, "07:00", "15:00", "e0", mark_unavailable=True)
    assert "e2" not in {c.employee_id for c in visible}
    everyone = who_can_cover(
        inp, PLAN, MON, "07:00", "15:00", "e0", mark_unavailable=True, show_all=True
    )
    e2 = next(c for c in everyone if c.employee_id == "e2")
    assert e2.status == "invalid"
    assert any(v.code == "ON_LEAVE" for v in e2.new_violations)


def test_extra_day_is_a_cost() -> None:
    week = [day(i) for i in range(6)]
    plan = [a("e2", d) for d in week[:5]] + PLAN
    inp = tiny(week, employees=staff(3))
    result = who_can_cover(inp, plan, MON, "07:00", "15:00", "e0", mark_unavailable=True)
    assert all(c.employee_id != "e2" or c.kind == "move" for c in result)
    plan_sat = [*plan, a("e0", week[5]), a("e1", week[5], "15:00", "23:00")]
    result = who_can_cover(inp, plan_sat, week[5], "07:00", "15:00", "e0", mark_unavailable=True)
    e2 = next(c for c in result if c.employee_id == "e2")
    assert e2.status == "cost"
    assert any(v.code == "EXTRA_DAY" for v in e2.new_violations)
    # a 6th day that fills the gap beats moving e1, which leaves the night empty
    assert result[0].employee_id == "e2"


def test_shift_fitted_to_contract_length() -> None:
    short = ShiftType(id="m7", name="m7", start="08:00", end="15:00", weekdays=[0])
    employees = [*staff(2), Employee(id="e2", name="E2", contract_hours=7)]
    inp = tiny([MON], employees=employees, shift_types=[MORNING, NIGHT, short])
    result = who_can_cover(inp, PLAN, MON, "07:00", "15:00", "e0", mark_unavailable=True)
    e2 = next(c for c in result if c.employee_id == "e2")
    assert e2.shift == "08:00-15:00"
    assert e2.missing_hours_after == 1  # 07:00-08:00 stays empty


def test_fast_on_a_full_month() -> None:
    from scheduler_solver import samples

    inp = samples.month_normal()
    week_plan = [a(e.id, d) for e in inp.employees[:13] for d in inp.dates]
    started = time.perf_counter()
    who_can_cover(inp, week_plan, inp.dates[2], "07:00", "15:00", "e01", mark_unavailable=True)
    assert time.perf_counter() - started < 0.5


def _targets(inp: SolverInput, plan: list[Assignment]) -> dict[tuple[str, dt.date], DropTarget]:
    found = drop_targets(inp, plan, MON, "e0", [MON, TUE, WED])
    return {(t.employee_id, t.date): t for t in found}


def test_drop_on_the_same_day_gives_or_swaps() -> None:
    inp = tiny([MON, TUE, WED], employees=staff(3))
    targets = _targets(inp, PLAN)
    give = targets[("e2", MON)]
    assert (give.kind, give.status) == ("give", "ok")
    assert [(x.employee_id, x.label) for x in give.changes] == [("e2", "07:00-15:00")]
    swap = targets[("e1", MON)]
    assert (swap.kind, swap.status) == ("swap", "ok")
    assert {(x.employee_id, x.label) for x in swap.changes} == {
        ("e1", "07:00-15:00"),
        ("e0", "15:00-23:00"),
    }
    assert "e0" not in {e for e, _ in targets}


def test_swap_across_days() -> None:
    inp = tiny([MON, TUE, WED], employees=staff(3))
    plan = [*PLAN, a("e2", WED, "15:00", "23:00")]
    targets = _targets(inp, plan)
    swap = targets[("e2", WED)]
    assert (swap.kind, swap.status) == ("swap_days", "ok")
    assert {(x.employee_id, x.date, x.label) for x in swap.changes} == {
        ("e2", MON, "07:00-15:00"),
        ("e0", WED, "15:00-23:00"),
    }
    off = targets[("e2", TUE)]
    assert (off.kind, off.status) == ("none", "invalid")
    assert off.reason == "E2 has no shift that day to swap"
    busy = targets[("e1", MON)]
    assert busy.kind == "swap"


def test_cross_day_swap_needs_both_free() -> None:
    inp = tiny([MON, TUE, WED], employees=staff(3))
    plan = [*PLAN, a("e1", TUE), a("e0", WED), a("e2", WED, "15:00", "23:00")]
    targets = _targets(inp, plan)
    assert targets[("e1", TUE)].reason == "E1 already works Mon 01/02"
    assert targets[("e2", WED)].reason == "E0 already works Wed 03/02"


def test_cross_day_swap_checks_the_rules() -> None:
    leave = [Leave(employee_id="e2", start=MON, end=MON)]
    inp = tiny([MON, TUE, WED], employees=staff(3), leave=leave)
    plan = [*PLAN, a("e2", WED, "15:00", "23:00")]
    swap = _targets(inp, plan)[("e2", WED)]
    assert swap.status == "invalid"
    assert any(v.code == "ON_LEAVE" for v in swap.new_violations)


def test_drop_targets_fast_on_a_full_week() -> None:
    from scheduler_solver import samples

    inp = samples.month_normal()
    plan = [a(e.id, d) for e in inp.employees[:13] for d in inp.dates]
    started = time.perf_counter()
    drop_targets(inp, plan, inp.dates[2], "e01", inp.dates[:6])
    assert time.perf_counter() - started < 3
