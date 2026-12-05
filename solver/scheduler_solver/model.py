"""CP-SAT model for month planning (PRD §8.5).

Decision variables ``x[e, d, s]``: employee *e* works shift *s* on date *d*. They exist only
for shifts of the employee's contract length that are allowed that weekday and don't break
a hard limitation. Coverage, contract days and the peak floor all have slack, so the model
always has a solution unless pinned or frozen assignments contradict each other.
"""

from __future__ import annotations

import datetime as dt
import time
from collections import defaultdict
from collections.abc import Callable, Iterable, Sequence

from ortools.sat.python import cp_model

from scheduler_solver.checker import check
from scheduler_solver.context import DAY, SATURDAY, Context, Shift, rest_minutes
from scheduler_solver.explain import explain
from scheduler_solver.rules import violates
from scheduler_solver.schema import (
    Assignment,
    Family,
    Priority,
    RuleType,
    SolveResult,
    SolverInput,
    to_hhmm,
)

Expr = cp_model.IntVar | int
Linear = cp_model.LinearExpr | cp_model.IntVar | int


def total(exprs: Iterable[Linear]) -> cp_model.LinearExpr:
    return cp_model.LinearExpr.sum(list(exprs))


def in_family(family: Family) -> Callable[[Shift], bool]:
    return lambda s: s.family is family


def covering(hour: int) -> Callable[[Shift], bool]:
    return lambda s: s.covers_hour(hour)


DayKey = tuple[str, dt.date]


def solve(inp: SolverInput) -> SolveResult:
    """Build and solve the model; always returns a result, never raises on bad luck."""
    return _Model(Context(inp)).solve()


class _Model:
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx
        self.settings = ctx.inp.settings
        self.w = self.settings.weights
        self.m = cp_model.CpModel()
        self.x: dict[tuple[str, dt.date, Shift], cp_model.IntVar] = {}
        self.options: dict[DayKey, list[Shift]] = defaultdict(list)
        self.fixed: dict[DayKey, Shift | None] = {}
        self.terms: list[tuple[int, Linear]] = []
        self.extra: dict[str, list[cp_model.IntVar]] = defaultdict(list)
        self._build()

    # ------------------------------------------------------------- helpers

    def penalise(self, weight: int, expr: Linear) -> None:
        if weight:
            self.terms.append((weight, expr))

    def options_of(self, emp: str, day: dt.date) -> list[tuple[Shift, Expr]]:
        """Possible shifts for (employee, day) with their 0/1 expression (fixed days: 1)."""
        key = (emp, day)
        if key in self.fixed:
            shift = self.fixed[key]
            return [] if shift is None else [(shift, 1)]
        if key in self.ctx.history:
            return [(self.ctx.history[key], 1)]
        return [(s, self.x[(emp, day, s)]) for s in self.options.get(key, [])]

    def works(
        self, emp: str, day: dt.date, pred: Callable[[Shift], bool] = lambda _: True
    ) -> list[Expr]:
        return [expr for shift, expr in self.options_of(emp, day) if pred(shift)]

    def add_at_most(self, exprs: Iterable[Expr], limit: int) -> None:
        """``total(exprs) <= limit``, loosened when fixed assignments already exceed it."""
        exprs = list(exprs)
        constant = sum(e for e in exprs if isinstance(e, int))
        variables = [e for e in exprs if not isinstance(e, int)]
        if variables:
            self.m.add(total(variables) <= max(limit, constant) - constant)

    def excess(self, exprs: Sequence[Expr], limit: int, upper: int) -> cp_model.IntVar:
        """A variable >= ``total(exprs) - limit`` and >= 0."""
        var = self.m.new_int_var(0, upper, "")
        self.m.add(var >= total(exprs) - limit)
        return var

    # --------------------------------------------------------------- build

    def _build(self) -> None:
        self._fix_days()
        self._create_variables()
        self._one_shift_per_day()
        self._rest()
        self._consecutive_days()
        self._weeks()
        self._limitations()
        self._coverage()
        self._fairness()
        self._stability()
        self._template()
        self.m.minimize(total(w * e for w, e in self.terms))

    def _fix_days(self) -> None:
        ctx = self.ctx
        for day in ctx.frozen_days:
            for emp in ctx.employees:
                previous = ctx.previous.get((emp, day))
                self.fixed[(emp, day)] = Shift.of(previous) if previous else None
        for key, shift in ctx.pins.items():
            self.fixed[key] = shift

    def _create_variables(self) -> None:
        ctx = self.ctx
        for day in ctx.dates:
            types = ctx.shift_types_on(day)
            for emp in ctx.inp.employees:
                if (emp.id, day) in self.fixed:
                    continue
                if ctx.on_leave(emp.id, day) or ctx.away(emp.id, day):
                    continue
                hard_rules = [r for r in ctx.rules_by_employee.get(emp.id, []) if r.is_hard]
                shifts = sorted(
                    {
                        s
                        for t in types
                        if (s := Shift.of(t)).minutes == emp.contract_hours * 60
                        and not any(violates(r, day, s) for r in hard_rules)
                    }
                )
                self.options[(emp.id, day)] = shifts
                for s in shifts:
                    self.x[(emp.id, day, s)] = self.m.new_bool_var(f"x_{emp.id}_{day}_{s.label}")

    def _one_shift_per_day(self) -> None:
        for (emp, day), shifts in self.options.items():
            if len(shifts) > 1:
                self.m.add_at_most_one(self.x[(emp, day, s)] for s in shifts)

    def _rest(self) -> None:
        min_rest = round(self.settings.min_rest_hours * 60)
        days = [self.ctx.dates[0] - DAY, *self.ctx.dates]
        for emp in self.ctx.employees:
            for day in days:
                nxt = day + DAY
                if nxt not in self.ctx.date_set:
                    continue
                for s1, e1 in self.options_of(emp, day):
                    for s2, e2 in self.options_of(emp, nxt):
                        if rest_minutes(s1, day, s2, nxt) < min_rest:
                            self.add_at_most([e1, e2], 1)

    def _day_worked(self, emp: str, day: dt.date) -> list[Expr] | None:
        """Expressions summing to 1 if the employee works (or is away) that day; None if unknown."""
        if day not in self.ctx.known_days:
            return None
        if self.ctx.away(emp, day) and (emp, day) not in self.fixed:
            return [1]
        return self.works(emp, day)

    def _consecutive_days(self) -> None:
        limit = self.settings.max_consecutive_days
        first = self.ctx.dates[0] - limit * DAY
        for emp in self.ctx.employees:
            start = first
            while start <= self.ctx.dates[-1]:
                window = [start + i * DAY for i in range(limit + 1)]
                if any(d in self.ctx.date_set for d in window):
                    parts = [self._day_worked(emp, d) for d in window]
                    if all(p is not None for p in parts):
                        self.add_at_most([e for p in parts if p for e in p], limit)
                start += DAY

    def _weeks(self) -> None:
        ctx = self.ctx
        for monday in ctx.weeks:
            complete = ctx.week_is_complete(monday)
            for emp in ctx.employees:
                parts = [self._day_worked(emp, d) for d in ctx.week_days(monday)]
                exprs = [e for p in parts if p for e in p]
                if all(isinstance(e, int) for e in exprs):
                    continue
                required = ctx.required_days(emp, monday)
                extra = self.m.new_int_var(0, 1 if self.settings.allow_extra_day else 0, "")
                beyond = self.m.new_int_var(0, 7, "")
                self.extra[emp].append(extra)
                self.penalise(self.w.extra_day, extra)
                self.penalise(self.w.contract_breach, beyond)
                if complete:
                    deficit = self.m.new_int_var(0, required, "")
                    self.penalise(self.w.contract_breach, deficit)
                    self.m.add(total(exprs) == required + extra + beyond - deficit)
                else:
                    self.m.add(total(exprs) <= required + extra + beyond)

    def _limitations(self) -> None:
        ctx = self.ctx
        unit = self.w.preference_unit
        for rule in ctx.inp.rules:
            emp = rule.employee_id
            weight = unit * rule.weight
            if not rule.is_hard:
                for day in ctx.dates:
                    for shift in self.options.get((emp, day), []):
                        if violates(rule, day, shift):
                            self.penalise(weight, self.x[(emp, day, shift)])
            if rule.type is RuleType.MAX_NIGHTS_WEEK:
                for monday in ctx.weeks:
                    nights = [
                        e
                        for d in ctx.week_days(monday)
                        if rule.active_on(d)
                        for e in self.works(emp, d, in_family(Family.NIGHT))
                    ]
                    self._limit(rule.is_hard, nights, rule.params["max"], weight)
            elif rule.type is RuleType.MAX_SATURDAYS_MONTH:
                saturdays = [
                    e
                    for d in ctx.dates
                    if d.weekday() == SATURDAY and rule.active_on(d)
                    for e in self.works(emp, d)
                ]
                self._limit(rule.is_hard, saturdays, rule.params["max"], weight)
            elif rule.type in (RuleType.NOT_WITH, RuleType.ALWAYS_WITH):
                other = rule.params["otherEmployeeId"]
                for day in ctx.dates:
                    if not rule.active_on(day):
                        continue
                    for family in Family:
                        mine = self.works(emp, day, in_family(family))
                        theirs = self.works(other, day, in_family(family))
                        if not mine:
                            continue
                        if rule.type is RuleType.NOT_WITH:
                            if rule.is_hard:
                                self.add_at_most([*mine, *theirs], 1)
                            else:
                                self.penalise(weight, self.excess([*mine, *theirs], 1, 1))
                        else:
                            gap = self.m.new_bool_var("")
                            self.m.add(gap >= total(mine) - total(theirs))
                            if rule.is_hard:
                                self.m.add(gap == 0)
                            else:
                                self.penalise(weight, gap)

    def _limit(self, hard: bool, exprs: list[Expr], limit: int, weight: int) -> None:
        if not exprs:
            return
        if hard:
            self.add_at_most(exprs, limit)
        else:
            self.penalise(weight, self.excess(exprs, limit, len(exprs)))

    def _coverage(self) -> None:
        ctx, w = self.ctx, self.w
        short_weight = {
            Priority.LOW: w.short_low,
            Priority.NORMAL: w.short_normal,
            Priority.PEAK: w.short_peak,
        }
        for day in ctx.dates:
            for slot in ctx.slots(day):
                on_duty = [
                    e for emp in ctx.employees for e in self.works(emp, day, covering(slot.hour))
                ]
                coverage = total(on_duty)
                short = self.m.new_int_var(0, slot.min_staff, "")
                self.m.add(coverage + short >= slot.min_staff)
                self.penalise(short_weight[slot.priority], short)
                if slot.min_staff > 1:
                    deeper = self.excess([short], 1, slot.min_staff - 1)
                    self.penalise(short_weight[slot.priority] * (w.short_escalation - 1), deeper)
                floor = ctx.floor_for(day, slot)
                if floor is not None:
                    breach = self.m.new_int_var(0, floor, "")
                    self.m.add(breach >= short - (slot.min_staff - floor))
                    self.penalise(w.floor_breach, breach)
                if slot.priority is not Priority.PEAK:
                    surplus = self.m.new_int_var(0, len(ctx.employees), "")
                    self.m.add(surplus >= coverage - slot.min_staff)
                    self.penalise(w.surplus_off_peak, surplus)

    def _fairness(self) -> None:
        ctx, w = self.ctx, self.w
        employees = list(ctx.employees)
        if self.settings.fair_saturdays:
            counts = [
                [e for d in ctx.dates if d.weekday() == SATURDAY for e in self.works(emp, d)]
                for emp in employees
            ]
            counts = [c for c in counts if any(not isinstance(e, int) for e in c)]
            if len(counts) > 1:
                hi = self.m.new_int_var(0, len(ctx.dates), "")
                lo = self.m.new_int_var(0, len(ctx.dates), "")
                for c in counts:
                    self.m.add(hi >= total(c))
                    self.m.add(lo <= total(c))
                self.penalise(w.saturday_spread, hi - lo)
        if self.settings.balance_families:
            for emp in employees:
                if any(r.is_hard for r in ctx.rules(emp, RuleType.FAMILY_ONLY)):
                    continue
                weekdays = [d for d in ctx.dates if d.weekday() < SATURDAY]
                mornings = [
                    e for d in weekdays for e in self.works(emp, d, in_family(Family.MORNING))
                ]
                nights = [e for d in weekdays for e in self.works(emp, d, in_family(Family.NIGHT))]
                gap = self.m.new_int_var(0, len(weekdays), "")
                self.m.add(gap >= total(mornings) - total(nights))
                self.m.add(gap >= total(nights) - total(mornings))
                self.penalise(w.family_balance, gap)
        totals = [total(v) for v in self.extra.values() if v]
        if totals:
            most = self.m.new_int_var(0, len(ctx.weeks), "")
            for count in totals:
                self.m.add(most >= count)
            self.penalise(w.extra_day_spread, most)

    def _stability(self) -> None:
        ctx = self.ctx
        if not ctx.inp.previous:
            return
        for (emp, day), shifts in self.options.items():
            previous = ctx.previous.get((emp, day))
            if previous is None:
                for s in shifts:
                    self.penalise(self.w.stability_change, self.x[(emp, day, s)])
            elif (var := self.x.get((emp, day, Shift.of(previous)))) is not None:
                self.penalise(self.w.stability_change, 1 - var)

    def _template(self) -> None:
        """Prefer repeating the template: same day off, same shift on the same weekday."""
        ctx = self.ctx
        if not ctx.inp.template:
            return
        weight = self.w.template_change
        template = {(a.employee_id, a.date): Shift.of(a) for a in ctx.inp.template}
        for (emp, day), shifts in self.options.items():
            if (emp, day) in self.fixed or not shifts:
                continue
            works = [self.x[(emp, day, s)] for s in shifts]
            wanted = template.get((emp, day))
            if wanted is None:
                self.penalise(weight, total(works))
                continue
            self.penalise(weight, 1 - total(works))
            same = self.x.get((emp, day, wanted))
            self.penalise(weight // 2, total(works) - (same if same is not None else 0))

    # --------------------------------------------------------------- solve

    def solve(self) -> SolveResult:
        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = self.settings.time_limit_seconds
        solver.parameters.num_workers = self.settings.num_workers
        solver.parameters.random_seed = self.settings.random_seed
        started = time.perf_counter()
        status = solver.solve(self.m)
        elapsed = round(time.perf_counter() - started, 3)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            return SolveResult(
                status="no_solution",
                solve_seconds=elapsed,
                objective=None,
                assignments=[],
                shortfalls=[],
                extra_days=[],
                violations=[],
                summary=[],
                explanations=[
                    f"The solver found no plan ({solver.status_name(status)}). Pinned or frozen"
                    " assignments probably contradict each other (for example two pins less"
                    " than the minimum rest apart)."
                ],
            )
        assignments = self._assignments(solver)
        report = check(self.ctx.inp, assignments, self.ctx)
        return SolveResult(
            status="optimal" if status == cp_model.OPTIMAL else "feasible",
            solve_seconds=elapsed,
            objective=solver.objective_value,
            assignments=assignments,
            shortfalls=report.shortfalls,
            extra_days=report.extra_days,
            violations=report.violations,
            summary=report.summary,
            explanations=explain(self.ctx, report),
            changed_assignments=count_changes(self.ctx.inp.previous, assignments),
        )

    def _assignments(self, solver: cp_model.CpSolver) -> list[Assignment]:
        ctx = self.ctx
        order = {e.id: i for i, e in enumerate(ctx.inp.employees)}
        out: list[Assignment] = []
        for (emp, day), shift in self.fixed.items():
            if shift is not None and day in ctx.date_set:
                previous = ctx.previous.get((emp, day))
                locked = (emp, day) in ctx.pins or bool(previous and previous.locked)
                out.append(_assignment(emp, day, shift, locked))
        for (emp, day, shift), var in self.x.items():
            if solver.value(var):
                out.append(_assignment(emp, day, shift, False))
        return sorted(out, key=lambda a: (a.date, order[a.employee_id]))


def _assignment(emp: str, day: dt.date, shift: Shift, locked: bool) -> Assignment:
    return Assignment(
        date=day, employee_id=emp, start=to_hhmm(shift.start), end=to_hhmm(shift.end), locked=locked
    )


def count_changes(previous: Iterable[Assignment], current: Iterable[Assignment]) -> int:
    """Number of (employee, date) cells whose shift differs between two plans."""
    before = {(a.employee_id, a.date): a.label for a in previous}
    after = {(a.employee_id, a.date): a.label for a in current}
    if not before:
        return 0
    return sum(1 for key in before.keys() | after.keys() if before.get(key) != after.get(key))
