"""Turning stored records into solver input, and plan-level operations.

Pure functions over a ``Repository``: build the solver document for a month, validate
a version, "who can cover?", diffs, publishing, CSV export and leave balances.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
from collections.abc import Iterable

from scheduler_solver.checker import WEEKDAY_NAMES, check
from scheduler_solver.cover import who_can_cover
from scheduler_solver.schema import (
    Assignment,
    DateOverride,
    Leave,
    LeaveType,
    SolveResult,
    SolverInput,
)
from scheduler_solver.schema import Employee as SolverEmployee

from scheduler_backend.holidays import holiday_dates
from scheduler_backend.models import (
    ANONYMOUS_NAME,
    AssignmentChange,
    CoverRequest,
    CoverResponse,
    Employee,
    LeaveBalance,
    LeaveRecord,
    PlanDiff,
    PlanResult,
    PlanSource,
    PlanVersion,
    Publication,
    ValidationResult,
)
from scheduler_backend.months import (
    ONE_DAY,
    month_dates,
    month_of,
    previous_month,
    week_dates,
    week_start,
)
from scheduler_backend.repository import ConflictError, NotFoundError, Repository, utcnow

HISTORY_DAYS = 7


class InvalidRequestError(ValueError):
    pass


def solver_input(
    repo: Repository,
    month: str,
    *,
    previous: Iterable[Assignment] = (),
    freeze_before: dt.date | None = None,
    frozen_dates: Iterable[dt.date] = (),
) -> SolverInput:
    """The solver document for ``month`` built from the current gym configuration.

    Only active employees are scheduled; anything referring to inactive or deleted
    employees (rules, leave, history, previous assignments) is left out.
    """
    dates = month_dates(month)
    employees = [e for e in repo.list_employees() if e.active]
    if not employees:
        raise InvalidRequestError("add at least one active employee first")
    active = {e.id for e in employees}
    first, last = dates[0], dates[-1]
    history_from = first - dt.timedelta(days=HISTORY_DAYS)

    history: list[Assignment] = []
    planned: set[dt.date] = set()
    try:
        before = repo.get_plan(previous_month(month))
        planned = set(month_dates(previous_month(month)))
        history = [
            a.model_copy(update={"locked": False})
            for a in before.assignments
            if history_from <= a.date < first and a.employee_id in active
        ]
    except NotFoundError:
        pass
    # Weeks imported from the manager's sheet fill in days no stored plan covers (FR-31).
    for week in repo.list_history_weeks():
        history += [
            a
            for a in week.assignments
            if history_from <= a.date < first and a.employee_id in active and a.date not in planned
        ]

    rules = [
        r
        for r in repo.list_rules()
        if r.employee_id in active and str(r.params.get("otherEmployeeId", r.employee_id)) in active
    ]
    leave = [
        Leave(employee_id=lv.employee_id, start=lv.start, end=lv.end, type=lv.type)
        for lv in repo.list_leave()
        if lv.employee_id in active and lv.end >= history_from and lv.start <= last
    ]
    overrides = [
        DateOverride.model_validate(o.model_dump(exclude={"id"}))
        for o in repo.list_overrides()
        if first <= o.date <= last
    ]
    seen: set[tuple[str, dt.date]] = set()
    kept_previous: list[Assignment] = []
    for a in previous:
        if a.employee_id in active and a.date in dates and (a.employee_id, a.date) not in seen:
            seen.add((a.employee_id, a.date))
            kept_previous.append(a)

    return SolverInput(
        dates=dates,
        shift_types=repo.list_shift_types(),
        staffing_curve=repo.get_curve(),
        overrides=overrides,
        employees=[
            SolverEmployee(
                id=e.id,
                name=e.name,
                contract_hours=e.contract_hours,
                days_per_week=e.days_per_week,
            )
            for e in employees
        ],
        leave=leave,
        rules=rules,
        settings=repo.get_settings(),
        history=history,
        history_from=history_from if history else None,
        previous=kept_previous,
        freeze_before=freeze_before,
        frozen_dates=sorted(set(frozen_dates)),
    )


def published_dates(repo: Repository, month: str) -> list[dt.date]:
    """Days of ``month`` in weeks that were already published (frozen on re-plan)."""
    weeks = {p.week_start for p in repo.list_publications() if p.month == month}
    return [d for monday in sorted(weeks) for d in week_dates(monday)]


def store_version(
    repo: Repository,
    month: str,
    assignments: list[Assignment],
    result: PlanResult,
    source: PlanSource,
    based_on: int | None,
) -> PlanVersion:
    """Save as the next version; retries once if another version landed meanwhile."""
    for attempt in range(2):
        head = repo.plan_head(month) or 0
        plan = PlanVersion(
            month=month,
            version=head + 1,
            based_on=based_on,
            source=source,
            created_at=utcnow(),
            dates=month_dates(month),
            assignments=sorted(assignments, key=lambda a: (a.date, a.start, a.employee_id)),
            result=result,
        )
        try:
            repo.save_plan(plan)
            return plan
        except ConflictError:
            if attempt == 1 or source == "edit":
                raise
    raise AssertionError("unreachable")


def solved_version(
    repo: Repository,
    month: str,
    result: SolveResult,
    source: PlanSource,
    based_on: int | None,
) -> PlanVersion:
    return store_version(repo, month, result.assignments, PlanResult.of(result), source, based_on)


def check_result(inp: SolverInput, assignments: list[Assignment]) -> PlanResult:
    report = check(inp, assignments)
    return PlanResult(
        shortfalls=report.shortfalls,
        extra_days=report.extra_days,
        violations=report.violations,
        summary=report.summary,
    )


def _inside_month(month: str, assignments: list[Assignment]) -> None:
    dates = set(month_dates(month))
    outside = sorted({a.date for a in assignments if a.date not in dates})
    if outside:
        raise InvalidRequestError(f"dates outside the planning month: {outside[0]}")


def save_edit(
    repo: Repository, month: str, base_version: int, assignments: list[Assignment]
) -> PlanVersion:
    """Manual edits become version n+1; they must start from the head (FR-23)."""
    head = repo.plan_head(month)
    if head is None:
        raise NotFoundError(f"no plan for {month} yet")
    if base_version != head:
        raise ConflictError(f"edit is based on v{base_version} but the latest is v{head}")
    _inside_month(month, assignments)
    inp = solver_input(repo, month)
    return store_version(
        repo, month, assignments, check_result(inp, assignments), "edit", base_version
    )


def validate(repo: Repository, plan: PlanVersion) -> ValidationResult:
    return check_unsaved(repo, plan.month, plan.assignments)


def check_unsaved(repo: Repository, month: str, assignments: list[Assignment]) -> ValidationResult:
    """Check edits before they are saved, so warnings show while the manager edits (FR-23)."""
    _inside_month(month, assignments)
    report = check(solver_input(repo, month), assignments)
    return ValidationResult(
        hard=report.by_severity("hard"),
        warnings=[v for v in report.violations if v.severity != "hard"],
        shortfalls=report.shortfalls,
        extra_days=report.extra_days,
        summary=report.summary,
    )


def cover(repo: Repository, plan: PlanVersion, req: CoverRequest) -> CoverResponse:
    if req.date not in plan.dates:
        raise InvalidRequestError(f"{req.date} is not in planning month {plan.month}")
    if req.shift is not None:
        try:
            start, end = req.shift.split("-")
        except ValueError:
            raise InvalidRequestError("shift must look like HH:MM-HH:MM") from None
    else:
        own = next(
            (
                a
                for a in plan.assignments
                if a.employee_id == req.employee_id and a.date == req.date
            ),
            None,
        )
        if own is None:
            raise InvalidRequestError(f"{req.employee_id} does not work on {req.date}")
        start, end = own.start, own.end
    inp = solver_input(repo, plan.month)
    candidates = who_can_cover(
        inp,
        plan.assignments,
        req.date,
        start,
        end,
        req.employee_id,
        mark_unavailable=req.mark_unavailable,
        show_all=req.show_all,
    )
    return CoverResponse(date=req.date, start=start, end=end, candidates=candidates)


def _cells(assignments: Iterable[Assignment]) -> dict[tuple[str, dt.date], str]:
    return {(a.employee_id, a.date): a.label for a in assignments}


def changes_between(
    before: Iterable[Assignment], after: Iterable[Assignment], names: dict[str, str]
) -> list[AssignmentChange]:
    old, new = _cells(before), _cells(after)
    out = [
        AssignmentChange(
            employee_id=emp,
            name=names.get(emp, ANONYMOUS_NAME),
            date=day,
            before=old.get((emp, day)),
            after=new.get((emp, day)),
        )
        for emp, day in sorted(set(old) | set(new), key=lambda k: (k[1], k[0]))
        if old.get((emp, day)) != new.get((emp, day))
    ]
    return sorted(out, key=lambda c: (c.name, c.date))


def names_of(repo: Repository) -> dict[str, str]:
    return {e.id: e.name for e in repo.list_employees()}


def diff(repo: Repository, month: str, from_version: int, to_version: int) -> PlanDiff:
    a, b = repo.get_plan(month, from_version), repo.get_plan(month, to_version)
    return PlanDiff(
        month=month,
        from_version=from_version,
        to_version=to_version,
        changes=changes_between(a.assignments, b.assignments, names_of(repo)),
    )


def publish_week(repo: Repository, plan: PlanVersion, monday: dt.date) -> Publication:
    """Freeze one week of ``plan`` as the next immutable publication (FR-27)."""
    if monday.weekday() != 0 or month_of(monday) != plan.month:
        raise InvalidRequestError(f"{monday} is not a Monday of planning month {plan.month}")
    days = week_dates(monday)
    week = [a for a in plan.assignments if a.date in days]
    names = names_of(repo)
    people = {a.employee_id for a in week}
    leave: dict[str, list[dt.date]] = {}
    for lv in repo.list_leave():
        hit = [d for d in days if lv.start <= d <= lv.end]
        if hit and lv.employee_id in names:
            leave.setdefault(lv.employee_id, []).extend(hit)
            people.add(lv.employee_id)
    published = [p for p in repo.list_publications(monday)]
    last = published[-1] if published else None
    pub = Publication(
        week_start=monday,
        version=(last.version + 1) if last else 1,
        month=plan.month,
        plan_version=plan.version,
        published_at=utcnow(),
        dates=days,
        assignments=week,
        names={e: names.get(e, ANONYMOUS_NAME) for e in sorted(people)},
        leave={k: sorted(set(v)) for k, v in leave.items()},
        changes_since_previous=changes_between(last.assignments, week, names) if last else [],
    )
    repo.add_publication(pub)
    return pub


def publication_csv(pub: Publication) -> str:
    """Raw export: one row per person per day (FR-28)."""
    cells = _cells(pub.assignments)
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["date", "weekday", "employee", "shift", "start", "end"])
    for emp, name in sorted(pub.names.items(), key=lambda kv: kv[1]):
        on_leave = set(pub.leave.get(emp, []))
        for day in pub.dates:
            label = cells.get((emp, day))
            status = label or ("leave" if day in on_leave else "off")
            start, end = label.split("-") if label else ("", "")
            writer.writerow(
                [day.isoformat(), WEEKDAY_NAMES[day.weekday()], name, status, start, end]
            )
    return out.getvalue()


def leave_balance(repo: Repository, employee_id: str, year: int) -> LeaveBalance:
    """Working days of leave in ``year`` by type; only annual leave uses the allowance (FR-13).

    Public holidays inside a leave period are not leave days.
    """
    employee = repo.get_employee(employee_id)
    return _balance(
        employee,
        year,
        repo.list_leave(employee_id),
        repo.get_settings().leave_counting_basis,
        holiday_dates(dt.date(year, 1, 1), dt.date(year, 12, 31)),
    )


def leave_balances(repo: Repository, year: int) -> list[LeaveBalance]:
    """Every trainer's balance for ``year`` in one go, for the Leave page's table (FR-15)."""
    leave = repo.list_leave()
    basis = repo.get_settings().leave_counting_basis
    holidays = holiday_dates(dt.date(year, 1, 1), dt.date(year, 12, 31))
    return [
        _balance(e, year, [lv for lv in leave if lv.employee_id == e.id], basis, holidays)
        for e in repo.list_employees()
    ]


def _balance(
    employee: Employee,
    year: int,
    leave: list[LeaveRecord],
    basis: int,
    holidays: set[dt.date],
) -> LeaveBalance:
    by_type = {t.value: 0.0 for t in LeaveType}
    start, end = dt.date(year, 1, 1), dt.date(year, 12, 31)
    skipped = 0
    for lv in leave:
        day = max(lv.start, start)
        while day <= min(lv.end, end):
            if day.weekday() < basis:
                if day in holidays:
                    skipped += lv.type is LeaveType.ANNUAL
                else:
                    by_type[lv.type.value] += 1
            day += ONE_DAY
    allowance = employee.leave_allowance.get(year)
    used = by_type[LeaveType.ANNUAL.value]
    return LeaveBalance(
        employee_id=employee.id,
        year=year,
        allowance=allowance,
        used=used,
        remaining=None if allowance is None else allowance - used,
        by_type=by_type,
        counting_basis=basis,
        holidays_skipped=skipped,
    )


def leave_warnings(repo: Repository, leave: LeaveRecord) -> list[str]:
    """What to tell the manager after saving leave (FR-14): it is saved either way."""
    warnings = []
    for other in repo.list_leave(leave.employee_id):
        if other.id != leave.id and other.start <= leave.end and leave.start <= other.end:
            warnings.append(
                f"Overlaps other {other.type.value} leave, "
                f"{other.start:%d/%m} to {other.end:%d/%m/%Y}"
            )
    if leave.type is LeaveType.ANNUAL:
        for year in range(leave.start.year, leave.end.year + 1):
            balance = leave_balance(repo, leave.employee_id, year)
            if balance.remaining is not None and balance.remaining < 0:
                warnings.append(
                    f"{year}: {balance.used:g} annual-leave days used, "
                    f"{-balance.remaining:g} over the allowance of {balance.allowance:g}"
                )
    return warnings


__all__ = ["week_start"]
