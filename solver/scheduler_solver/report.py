"""Plain-text rendering of plans for the CLI."""

from __future__ import annotations

from collections.abc import Iterable

from scheduler_solver.checker import WEEKDAY_NAMES
from scheduler_solver.context import Context, Shift
from scheduler_solver.cover import Candidate
from scheduler_solver.schema import Assignment, CheckReport, SolveResult, SolverInput


def roster(inp: SolverInput, plan: Iterable[Assignment]) -> str:
    """One table per week: employees x days, cells are shifts, 'off', 'leave' or 'away'."""
    ctx = Context(inp)
    cells = {(a.employee_id, a.date): Shift.of(a).label.replace(":00", "") for a in plan}
    width = max(len(e.name) for e in inp.employees) + 2
    blocks: list[str] = []
    for monday in ctx.weeks:
        days = [d for d in ctx.week_days(monday) if d in ctx.date_set]
        head = " " * width + "".join(
            f"{WEEKDAY_NAMES[d.weekday()]} {d:%d/%m}".ljust(11) for d in days
        )
        lines = [head]
        for emp in inp.employees:
            row = emp.name.ljust(width)
            for d in days:
                if (emp.id, d) in cells:
                    cell = cells[(emp.id, d)]
                elif ctx.on_leave(emp.id, d):
                    cell = "leave"
                elif ctx.away(emp.id, d):
                    cell = "away"
                else:
                    cell = "off" if ctx.is_open(d) else ""
                row += cell.ljust(11)
            lines.append(row.rstrip())
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def violations_text(report: CheckReport | SolveResult) -> str:
    lines = []
    for severity in ("hard", "policy", "soft"):
        items = [v for v in report.violations if v.severity == severity]
        if items:
            lines.append(f"{severity.upper()} ({len(items)}):")
            lines += [f"  - {v.message}" for v in items]
    return "\n".join(lines) if lines else "No violations."


def result_text(inp: SolverInput, result: SolveResult) -> str:
    parts = [
        f"Status: {result.status} in {result.solve_seconds:.1f}s"
        + (f", {result.changed_assignments} changed vs previous" if inp.previous else ""),
        roster(inp, result.assignments),
        "Explanation:\n" + "\n".join(f"  {line}" for line in result.explanations),
        violations_text(result),
        summary_text(result),
    ]
    return "\n\n".join(parts)


def summary_text(report: CheckReport | SolveResult) -> str:
    lines = ["Per person: hours  days  Sat  morn  night  extra  leave"]
    width = max((len(s.name) for s in report.summary), default=4) + 2
    for s in report.summary:
        lines.append(
            f"  {s.name.ljust(width)}{s.hours:5.0f}  {s.days:4d}  {s.saturdays:3d}  {s.mornings:4d}"
            f"  {s.nights:5d}  {s.extra_days:5d}  {s.leave_days:5d}"
        )
    return "\n".join(lines)


def candidates_text(candidates: list[Candidate]) -> str:
    if not candidates:
        return "Nobody can cover this slot without breaking a hard rule (try --all)."
    icons = {"ok": "OK  ", "cost": "COST", "invalid": "NO  "}
    lines = []
    for c in candidates:
        lines.append(
            f"{icons[c.status]} {c.name} ({c.kind}, {c.shift}),"
            f" missing hours that day: {c.missing_hours_after}"
        )
        lines += [f"       - {v.message}" for v in c.new_violations]
    return "\n".join(lines)
