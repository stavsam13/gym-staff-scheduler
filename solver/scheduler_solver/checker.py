"""Rule checker: lists every rule a plan breaks (PRD §8.5).

Pure Python, no OR-Tools. It powers live validation of manual edits, "who can cover?",
and serves as the test oracle for the solver's output.
"""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from collections.abc import Iterable

from scheduler_solver.context import (
    DAY,
    SATURDAY,
    Context,
    Shift,
    assignments_by_key,
    rest_minutes,
)
from scheduler_solver.rules import describe, violates
from scheduler_solver.schema import (
    Assignment,
    CheckReport,
    EmployeeSummary,
    ExtraDay,
    Family,
    RuleType,
    Severity,
    Shortfall,
    SolverInput,
    Violation,
)

WEEKDAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def fmt_day(day: dt.date) -> str:
    return f"{WEEKDAY_NAMES[day.weekday()]} {day:%d/%m}"


def fmt_hours(first: int, last: int) -> str:
    return f"{first:02d}:00-{last + 1:02d}:00"


class _Collector:
    def __init__(self, ctx: Context) -> None:
        self.ctx = ctx
        self.items: list[Violation] = []

    def name(self, employee_id: str) -> str:
        employee = self.ctx.employees.get(employee_id)
        return employee.name if employee else employee_id

    def add(
        self,
        code: str,
        severity: Severity,
        message: str,
        employee_id: str | None = None,
        day: dt.date | None = None,
        rule_id: str | None = None,
    ) -> None:
        self.items.append(
            Violation(
                code=code,
                severity=severity,
                message=message,
                employee_id=employee_id,
                date=day,
                rule_id=rule_id,
            )
        )


def check(inp: SolverInput, plan: Iterable[Assignment], ctx: Context | None = None) -> CheckReport:
    """Check ``plan`` (assignments on ``inp.dates``) against every rule in ``inp``."""
    ctx = ctx or Context(inp)
    plan = [a for a in plan if a.date in ctx.date_set]
    out = _Collector(ctx)

    worked: dict[tuple[str, dt.date], Shift] = dict(ctx.history)
    for (emp_id, day), items in assignments_by_key(plan).items():
        if emp_id not in ctx.employees:
            out.add("UNKNOWN_EMPLOYEE", "hard", f"Unknown employee {emp_id}", emp_id, day)
            continue
        if len(items) > 1:
            out.add(
                "DOUBLE_SHIFT",
                "hard",
                f"{out.name(emp_id)} has {len(items)} shifts on {fmt_day(day)}",
                emp_id,
                day,
            )
        worked[(emp_id, day)] = Shift.of(items[0])

    _check_assignments(ctx, plan, out)
    _check_pins(ctx, worked, out)
    _check_rest_and_runs(ctx, worked, out)
    extra_days = _check_weeks(ctx, worked, out)
    _check_month_and_pairs(ctx, worked, out)
    shortfalls = _check_coverage(ctx, worked, out)
    summary = _summary(ctx, worked, extra_days)
    return CheckReport(
        violations=out.items, shortfalls=shortfalls, extra_days=extra_days, summary=summary
    )


def _check_assignments(ctx: Context, plan: list[Assignment], out: _Collector) -> None:
    for a in plan:
        employee = ctx.employees.get(a.employee_id)
        if employee is None:
            continue
        shift, day, name = Shift.of(a), a.date, employee.name
        if not ctx.is_open(day):
            out.add(
                "CLOSED_DAY",
                "hard",
                f"{name} works on {fmt_day(day)}, a closed day",
                a.employee_id,
                day,
            )
        elif not ctx.shift_fits_opening(day, shift):
            out.add(
                "OUTSIDE_OPENING",
                "hard",
                f"{name}'s {shift.label} on {fmt_day(day)} is outside opening hours",
                a.employee_id,
                day,
            )
        if shift.minutes != employee.contract_hours * 60:
            out.add(
                "LENGTH_MISMATCH",
                "hard",
                f"{name}'s {shift.label} on {fmt_day(day)} is {shift.minutes / 60:g}h,"
                f" contract is {employee.contract_hours}h",
                a.employee_id,
                day,
            )
        if ctx.on_leave(a.employee_id, day):
            out.add("ON_LEAVE", "hard", f"{name} is on leave on {fmt_day(day)}", a.employee_id, day)
        for rule in ctx.rules_by_employee.get(a.employee_id, []):
            if violates(rule, day, shift):
                out.add(
                    rule.type.value,
                    "hard" if rule.is_hard else "soft",
                    f"{name} on {fmt_day(day)} {shift.label}: {describe(rule)}",
                    a.employee_id,
                    day,
                    rule.id,
                )


def _check_pins(ctx: Context, worked: dict[tuple[str, dt.date], Shift], out: _Collector) -> None:
    for (emp_id, day), shift in ctx.pins.items():
        if worked.get((emp_id, day)) != shift:
            out.add(
                "PINNED_ASSIGNMENT",
                "hard",
                f"{out.name(emp_id)} is pinned to {shift.label} on {fmt_day(day)}",
                emp_id,
                day,
            )


def _check_rest_and_runs(
    ctx: Context, worked: dict[tuple[str, dt.date], Shift], out: _Collector
) -> None:
    settings = ctx.inp.settings
    min_rest = round(settings.min_rest_hours * 60)
    for emp_id in ctx.employees:
        days = {d for (e, d) in worked if e == emp_id}
        days |= {d for d in ctx.known_days if ctx.away(emp_id, d)}
        for day in sorted(days):
            nxt = day + DAY
            if (emp_id, day) in worked and (emp_id, nxt) in worked and nxt in ctx.date_set:
                gap = rest_minutes(worked[(emp_id, day)], day, worked[(emp_id, nxt)], nxt)
                if gap < min_rest:
                    out.add(
                        "MIN_REST",
                        "hard",
                        f"{out.name(emp_id)} rests only {gap / 60:g}h between {fmt_day(day)}"
                        f" ({worked[(emp_id, day)].label}) and {fmt_day(nxt)}"
                        f" ({worked[(emp_id, nxt)].label})",
                        emp_id,
                        nxt,
                    )
        run = 0
        previous: dt.date | None = None
        for day in sorted(days):
            run = run + 1 if previous is not None and day - previous == DAY else 1
            previous = day
            if run == settings.max_consecutive_days + 1 and day in ctx.date_set:
                out.add(
                    "MAX_CONSECUTIVE",
                    "hard",
                    f"{out.name(emp_id)} works more than {settings.max_consecutive_days}"
                    f" days in a row (up to {fmt_day(day)})",
                    emp_id,
                    day,
                )


def _check_weeks(
    ctx: Context, worked: dict[tuple[str, dt.date], Shift], out: _Collector
) -> list[ExtraDay]:
    extra: list[ExtraDay] = []
    for monday in ctx.weeks:
        week = ctx.week_days(monday)
        complete = ctx.week_is_complete(monday)
        for emp_id in ctx.employees:
            name = out.name(emp_id)
            days = sum(
                1
                for d in week
                if (emp_id, d) in worked or (d in ctx.known_days and ctx.away(emp_id, d))
            )
            required = ctx.required_days(emp_id, monday)
            if days > required:
                extra.append(
                    ExtraDay(
                        employee_id=emp_id,
                        week_start=monday,
                        days_worked=days,
                        days_required=required,
                    )
                )
                severity: Severity = "policy" if days == required + 1 else "hard"
                code = "EXTRA_DAY" if severity == "policy" else "TOO_MANY_DAYS"
                out.add(
                    code,
                    severity,
                    f"{name} works {days} days in the week of {monday:%d/%m}"
                    f" (contract after leave: {required})",
                    emp_id,
                    monday,
                )
            elif complete and days < required:
                out.add(
                    "UNDER_DAYS",
                    "policy",
                    f"{name} works {days} days in the week of {monday:%d/%m},"
                    f" contract needs {required}",
                    emp_id,
                    monday,
                )
            for rule in ctx.rules(emp_id, RuleType.MAX_NIGHTS_WEEK):
                nights = sum(
                    1
                    for d in week
                    if rule.active_on(d)
                    and (s := worked.get((emp_id, d))) is not None
                    and s.family is Family.NIGHT
                )
                if nights > rule.params["max"]:
                    out.add(
                        rule.type.value,
                        "hard" if rule.is_hard else "soft",
                        f"{name} has {nights} night shifts in the week of {monday:%d/%m}"
                        f" (max {rule.params['max']})",
                        emp_id,
                        monday,
                        rule.id,
                    )
    return extra


def _check_month_and_pairs(
    ctx: Context, worked: dict[tuple[str, dt.date], Shift], out: _Collector
) -> None:
    for rule in ctx.inp.rules:
        emp_id, name = rule.employee_id, out.name(rule.employee_id)
        severity: Severity = "hard" if rule.is_hard else "soft"
        if rule.type is RuleType.MAX_SATURDAYS_MONTH:
            saturdays = sum(
                1
                for d in ctx.dates
                if d.weekday() == SATURDAY and rule.active_on(d) and (emp_id, d) in worked
            )
            if saturdays > rule.params["max"]:
                out.add(
                    rule.type.value,
                    severity,
                    f"{name} works {saturdays} Saturdays (max {rule.params['max']})",
                    emp_id,
                    None,
                    rule.id,
                )
        elif rule.type in (RuleType.NOT_WITH, RuleType.ALWAYS_WITH):
            other = rule.params["otherEmployeeId"]
            for day in ctx.dates:
                if not rule.active_on(day):
                    continue
                mine, theirs = worked.get((emp_id, day)), worked.get((other, day))
                if mine is None:
                    continue
                same = theirs is not None and theirs.family is mine.family
                if rule.type is RuleType.NOT_WITH and same:
                    message = (
                        f"{name} and {out.name(other)} both work {mine.family.value}"
                        f" on {fmt_day(day)}"
                    )
                elif rule.type is RuleType.ALWAYS_WITH and not same:
                    message = (
                        f"{name} works {mine.family.value} on {fmt_day(day)}"
                        f" without {out.name(other)}"
                    )
                else:
                    continue
                out.add(rule.type.value, severity, message, emp_id, day, rule.id)


def _check_coverage(
    ctx: Context, worked: dict[tuple[str, dt.date], Shift], out: _Collector
) -> list[Shortfall]:
    shortfalls: list[Shortfall] = []
    by_day: dict[dt.date, list[tuple[str, Shift]]] = defaultdict(list)
    for (emp_id, day), shift in worked.items():
        by_day[day].append((emp_id, shift))
    for day in ctx.dates:
        short_hours: list[Shortfall] = []
        floor_hours: list[int] = []
        senior_hours: list[int] = []
        for slot in ctx.slots(day):
            on_duty = [e for e, s in by_day[day] if s.covers_hour(slot.hour)]
            if len(on_duty) < slot.min_staff:
                short_hours.append(
                    Shortfall(
                        date=day,
                        hour=slot.hour,
                        required=slot.min_staff,
                        assigned=len(on_duty),
                        priority=slot.priority,
                    )
                )
                floor = ctx.floor_for(day, slot)
                if floor is not None and len(on_duty) < floor:
                    floor_hours.append(slot.hour)
            if ctx.inp.settings.senior_coverage and not any(
                ctx.employees[e].is_senior for e in on_duty if e in ctx.employees
            ):
                senior_hours.append(slot.hour)
        shortfalls += short_hours
        for first, last, label in _runs(
            [(s.hour, f"{s.assigned}/{s.required}") for s in short_hours]
        ):
            out.add(
                "UNDERSTAFFED",
                "policy",
                f"{fmt_day(day)} {fmt_hours(first, last)}: {label} people",
                None,
                day,
            )
        for first, last, _ in _runs([(h, "") for h in floor_hours]):
            out.add(
                "FLOOR_BREACH",
                "policy",
                f"{fmt_day(day)} {fmt_hours(first, last)}: below the peak floor",
                None,
                day,
            )
        for first, last, _ in _runs([(h, "") for h in senior_hours]):
            out.add(
                "SENIOR_MISSING",
                "soft",
                f"{fmt_day(day)} {fmt_hours(first, last)}: no senior on duty",
                None,
                day,
            )
    return shortfalls


def _runs(hours: list[tuple[int, str]]) -> list[tuple[int, int, str]]:
    """Group consecutive hours with the same label: [(8,"5/6"),(9,"5/6")] -> [(8,9,"5/6")]."""
    runs: list[tuple[int, int, str]] = []
    for hour, label in sorted(hours):
        if runs and runs[-1][1] == hour - 1 and runs[-1][2] == label:
            runs[-1] = (runs[-1][0], hour, label)
        else:
            runs.append((hour, hour, label))
    return runs


def _summary(
    ctx: Context, worked: dict[tuple[str, dt.date], Shift], extra_days: list[ExtraDay]
) -> list[EmployeeSummary]:
    out: list[EmployeeSummary] = []
    for emp in ctx.inp.employees:
        shifts = [(d, s) for (e, d), s in worked.items() if e == emp.id and d in ctx.date_set]
        out.append(
            EmployeeSummary(
                employee_id=emp.id,
                name=emp.name,
                hours=sum(s.minutes for _, s in shifts) / 60,
                days=len(shifts),
                saturdays=sum(1 for d, _ in shifts if d.weekday() == SATURDAY),
                mornings=sum(
                    1 for d, s in shifts if d.weekday() < SATURDAY and s.family is Family.MORNING
                ),
                nights=sum(
                    1 for d, s in shifts if d.weekday() < SATURDAY and s.family is Family.NIGHT
                ),
                extra_days=sum(
                    x.days_worked - x.days_required for x in extra_days if x.employee_id == emp.id
                ),
                leave_days=ctx.leave_days(emp.id),
            )
        )
    return out
