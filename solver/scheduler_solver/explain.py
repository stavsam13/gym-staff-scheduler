"""Human-readable explanations of shortfalls and extra days (PRD FR-20)."""

from __future__ import annotations

import datetime as dt
from collections import defaultdict

from scheduler_solver.checker import fmt_day, fmt_hours
from scheduler_solver.context import Context
from scheduler_solver.schema import CheckReport, RuleType, Shortfall


def explain(ctx: Context, report: CheckReport) -> list[str]:
    lines: list[str] = []
    short_by_week: dict[dt.date, list[Shortfall]] = defaultdict(list)
    for s in report.shortfalls:
        short_by_week[s.date - dt.timedelta(days=s.date.weekday())].append(s)
    extra_by_week = defaultdict(list)
    for x in report.extra_days:
        extra_by_week[x.week_start].append(x)

    for monday in ctx.weeks:
        shortfalls, extras = short_by_week.get(monday, []), extra_by_week.get(monday, [])
        if not shortfalls and not extras:
            continue
        lines.append(_capacity_line(ctx, monday))
        for x in extras:
            employee = ctx.employees[x.employee_id]
            lines.append(
                f"  {employee.name}: {x.days_worked} days"
                f" (+{(x.days_worked - x.days_required) * employee.contract_hours}h)"
                " to cover the gap."
            )
        by_day: dict[dt.date, list[Shortfall]] = defaultdict(list)
        for s in shortfalls:
            by_day[s.date].append(s)
        for day, items in sorted(by_day.items()):
            hours = ", ".join(
                f"{fmt_hours(s.hour, s.hour)} {s.assigned}/{s.required}"
                for s in sorted(items, key=lambda s: s.hour)
            )
            unavailable = _unavailable(ctx, day)
            lines.append(
                f"  {fmt_day(day)} short: {hours}."
                + (f" Not available: {unavailable}." if unavailable else "")
            )

    hard = report.by_severity("hard")
    if hard:
        lines.append(f"{len(hard)} hard-rule violation(s) come from pinned or frozen assignments.")
    if not lines:
        lines.append("Every hour is covered and everyone works exactly their contract days.")
    return lines


def _capacity_line(ctx: Context, monday: dt.date) -> str:
    week = [d for d in ctx.week_days(monday) if d in ctx.date_set]
    needed = sum(slot.min_staff for d in week for slot in ctx.slots(d))
    available = sum(ctx.required_days(e.id, monday) * e.contract_hours for e in ctx.inp.employees)
    out = sorted(
        {ctx.employees[lv.employee_id].name for lv in ctx.inp.leave for d in week if lv.covers(d)}
    )
    label = f"Week of {monday:%d/%m}: {available} person-hours available vs {needed} needed"
    if not ctx.week_is_complete(monday) or len(week) < len(
        [d for d in ctx.week_days(monday) if ctx.is_open(d)]
    ):
        label += " (partial week)"
    if available < needed:
        label += f", {needed - available}h short of capacity"
    else:
        label += "; enough in total, but rest rules, limitations or shift shapes leave gaps"
    if out:
        label += f". On leave: {', '.join(out)}"
    return label + "."


def _unavailable(ctx: Context, day: dt.date) -> str:
    groups: dict[str, list[str]] = defaultdict(list)
    for e in ctx.inp.employees:
        if ctx.on_leave(e.id, day):
            groups["leave"].append(e.name)
        elif ctx.away(e.id, day):
            groups["away"].append(e.name)
        elif any(
            r.is_hard and r.active_on(day) for r in ctx.rules(e.id, RuleType.UNAVAILABLE_DATE)
        ):
            groups["unavailable"].append(e.name)
    return "; ".join(f"{k} {', '.join(v)}" for k, v in groups.items())
