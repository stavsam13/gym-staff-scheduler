""" "Who can cover?" suggestions for one slot (PRD FR-21).

No solver run: each candidate change is checked with the rule checker and ranked by
what it newly breaks. Pure Python, so it runs in the API Lambda.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import Field

from scheduler_solver.checker import check, fmt_day
from scheduler_solver.context import Context, Shift
from scheduler_solver.schema import (
    Assignment,
    Model,
    Shortfall,
    SolverInput,
    Violation,
    to_hhmm,
)

CandidateKind = Literal["fill", "swap", "move"]
CandidateStatus = Literal["ok", "cost", "invalid"]
DropKind = Literal["give", "swap", "swap_days", "none"]


class Candidate(Model):
    employee_id: str
    name: str
    kind: CandidateKind
    """fill: off that day and takes the slot; swap: exchanges shifts with the assignee;
    move: leaves their own shift that day to take the slot."""
    status: CandidateStatus
    shift: str
    """The shift they would work, ``HH:MM-HH:MM`` (their own contract length)."""
    new_violations: list[Violation] = Field(default_factory=list)
    missing_hours_after: int
    """Total understaffed person-hours that day after the change."""
    score: int
    """Lower is better: the change's cost in the planner's weights (PRD §8.5)."""
    changes: list[Assignment] = Field(default_factory=list)
    """The resulting assignments for that date for the people involved."""


_HARD_COST = 1_000_000
_OTHER_POLICY_COST = 500


def _cost(ctx: Context, violations: list[Violation], shortfalls: list[Shortfall]) -> int:
    """What a change costs in the planner's own weights (PRD §8.5): a 6th day against
    the missing person-hours it leaves, so a move that only shifts the gap ranks below
    someone who fills it with an extra day when the gap costs more."""
    w = ctx.inp.settings.weights
    short_weight = {"peak": w.short_peak, "normal": w.short_normal, "low": w.short_low}
    cost = sum(short_weight[str(s.priority)] * s.missing for s in shortfalls)
    for v in violations:
        if v.severity == "hard":
            cost += _HARD_COST
        elif v.code == "UNDERSTAFFED":
            continue  # counted through the shortfalls
        elif v.code == "EXTRA_DAY":
            cost += w.extra_day
        elif v.code == "FLOOR_BREACH":
            cost += w.floor_breach
        elif v.severity == "policy":
            cost += _OTHER_POLICY_COST
        else:
            cost += w.preference_unit * 10
    return cost


def who_can_cover(
    inp: SolverInput,
    plan: list[Assignment],
    day: dt.date,
    start: str,
    end: str,
    assignee_id: str | None = None,
    mark_unavailable: bool = False,
    show_all: bool = False,
) -> list[Candidate]:
    """Rank everyone who could work ``start-end`` on ``day`` instead of (or with) ``assignee_id``.

    With ``mark_unavailable`` the assignee's shift that day is removed first (sick call).
    Candidates that would break a hard rule are left out unless ``show_all``.
    """
    ctx = Context(inp)
    slot = Shift.of(Assignment(date=day, employee_id="_", start=start, end=end))
    base = [
        a for a in plan if not (mark_unavailable and a.employee_id == assignee_id and a.date == day)
    ]
    before = check(inp, base, ctx)
    known = {v.key for v in before.violations}
    on_day = {a.employee_id: a for a in base if a.date == day}
    assignee_shift = on_day.get(assignee_id) if assignee_id else None

    candidates: list[Candidate] = []
    for emp in inp.employees:
        if emp.id == assignee_id:
            continue
        own = on_day.get(emp.id)
        shift = _fit(ctx, day, slot, emp.contract_hours * 60)
        if own is None:
            trial = [*base, _assign(day, emp.id, shift)]
            kind: CandidateKind = "fill"
            changed = [emp.id]
        elif assignee_shift is not None and not mark_unavailable:
            if own.label == assignee_shift.label:
                continue
            trial = [
                a for a in base if not (a.date == day and a.employee_id in (emp.id, assignee_id))
            ]
            trial += [
                _assign(day, emp.id, Shift.of(assignee_shift)),
                _assign(day, assignee_shift.employee_id, Shift.of(own)),
            ]
            kind = "swap"
            shift = Shift.of(assignee_shift)
            changed = [emp.id, assignee_shift.employee_id]
        else:
            if Shift.of(own) == shift:
                continue
            trial = [a for a in base if not (a.date == day and a.employee_id == emp.id)]
            trial.append(_assign(day, emp.id, shift))
            kind = "move"
            changed = [emp.id]
        after = check(inp, trial, ctx)
        new = [v for v in after.violations if v.key not in known]
        short = [s for s in after.shortfalls if s.date == day]
        missing = sum(s.missing for s in short)
        status: CandidateStatus = (
            "invalid" if any(v.severity == "hard" for v in new) else "cost" if new else "ok"
        )
        if status == "invalid" and not show_all:
            continue
        candidates.append(
            Candidate(
                employee_id=emp.id,
                name=emp.name,
                kind=kind,
                status=status,
                shift=shift.label,
                new_violations=new,
                missing_hours_after=missing,
                score=_cost(ctx, new, short),
                changes=[a for a in trial if a.date == day and a.employee_id in changed],
            )
        )
    kind_rank = {"fill": 0, "swap": 1, "move": 2}
    return sorted(
        candidates,
        key=lambda c: (c.status == "invalid", c.score, kind_rank[c.kind], c.name),
    )


class DropTarget(Model):
    """Where one person's shift can go when the manager drags it onto another cell."""

    employee_id: str
    date: dt.date
    kind: DropKind
    """give: the target is off that day and takes the shift; swap: both work that day and
    trade shifts; swap_days: they trade across days (the target's shift on ``date`` for the
    dragged one); none: nothing to drop there (``reason`` says why)."""
    status: CandidateStatus
    reason: str | None = None
    """Why a ``none`` target can't take the shift."""
    new_violations: list[Violation] = Field(default_factory=list)
    missing_hours_after: int = 0
    """Understaffed person-hours on the days involved after the change."""
    score: int = 0
    changes: list[Assignment] = Field(default_factory=list)
    """The new shifts of both people on the days involved; their other shifts those days
    are gone."""


def drop_targets(
    inp: SolverInput,
    plan: list[Assignment],
    day: dt.date,
    employee_id: str,
    dates: list[dt.date],
) -> list[DropTarget]:
    """Every cell of ``dates`` the shift of ``employee_id`` on ``day`` could be dropped on.

    The same day: the target takes it (give) or trades shifts (swap). Another day: the two
    trade days (swap_days), which needs the target off on ``day`` and the dragged person
    off on the other day. Each change is checked like a "who can cover?" candidate.
    """
    ctx = Context(inp)
    names = {e.id: e.name for e in inp.employees}
    by_cell = {(a.employee_id, a.date): a for a in plan}
    source = by_cell.get((employee_id, day))
    if source is None:
        raise ValueError(f"{employee_id} does not work on {day}")
    before = check(inp, plan, ctx)
    known = {v.key for v in before.violations}
    moving = Shift.of(source)
    who = names.get(employee_id, employee_id)

    targets: list[DropTarget] = []
    for emp in inp.employees:
        if emp.id == employee_id:
            continue
        for date in dates:
            theirs = by_cell.get((emp.id, date))
            involved = {employee_id, emp.id}
            days = {day, date}
            new: list[Assignment]
            kind: DropKind
            reason: str | None = None
            if date == day:
                if theirs is None:
                    kind = "give"
                    new = [_assign(day, emp.id, _fit(ctx, day, moving, emp.contract_hours * 60))]
                elif theirs.label == source.label:
                    kind, reason = "none", "Already works the same shift"
                else:
                    kind = "swap"
                    new = [
                        _assign(day, emp.id, moving),
                        _assign(day, employee_id, Shift.of(theirs)),
                    ]
            elif theirs is None:
                kind, reason = "none", f"{emp.name} has no shift that day to swap"
            elif (emp.id, day) in by_cell:
                kind, reason = "none", f"{emp.name} already works {fmt_day(day)}"
            elif (employee_id, date) in by_cell:
                kind, reason = "none", f"{who} already works {fmt_day(date)}"
            else:
                kind = "swap_days"
                new = [_assign(day, emp.id, moving), _assign(date, employee_id, Shift.of(theirs))]
            if kind == "none":
                targets.append(
                    DropTarget(
                        employee_id=emp.id, date=date, kind=kind, status="invalid", reason=reason
                    )
                )
                continue
            trial = [a for a in plan if not (a.employee_id in involved and a.date in days)]
            trial += new
            after = check(inp, trial, ctx)
            fresh = [v for v in after.violations if v.key not in known]
            short = [s for s in after.shortfalls if s.date in days]
            status: CandidateStatus = (
                "invalid" if any(v.severity == "hard" for v in fresh) else "cost" if fresh else "ok"
            )
            targets.append(
                DropTarget(
                    employee_id=emp.id,
                    date=date,
                    kind=kind,
                    status=status,
                    new_violations=fresh,
                    missing_hours_after=sum(s.missing for s in short),
                    score=_cost(ctx, fresh, short),
                    changes=new,
                )
            )
    return targets


def _fit(ctx: Context, day: dt.date, slot: Shift, minutes: int) -> Shift:
    """The slot if its length matches, else the shift type of that length overlapping it most."""
    if slot.minutes == minutes:
        return slot
    options = [s for t in ctx.shift_types_on(day) if (s := Shift.of(t)).minutes == minutes]
    if not options:
        return slot
    return max(
        options,
        key=lambda s: (min(s.end, slot.end) - max(s.start, slot.start), -abs(s.start - slot.start)),
    )


def _assign(day: dt.date, employee_id: str, shift: Shift) -> Assignment:
    return Assignment(
        date=day, employee_id=employee_id, start=to_hhmm(shift.start), end=to_hhmm(shift.end)
    )
