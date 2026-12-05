"""Turning stored records into solver input, and plan-level operations.

Pure functions over a ``Repository``: build the solver document for a month, validate
a version, "who can cover?", diffs, publishing, CSV export and leave balances.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
from collections.abc import Iterable

from scheduler_solver.checker import WEEKDAY_NAMES, check, fmt_day
from scheduler_solver.cover import drop_targets, who_can_cover
from scheduler_solver.rules import describe
from scheduler_solver.schema import (
    Assignment,
    DateOverride,
    Leave,
    LeaveType,
    Rule,
    RuleType,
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
    DropCheck,
    DropResponse,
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
    week_dates,
    week_start,
)
from scheduler_backend.repository import ConflictError, NotFoundError, Repository, utcnow

HISTORY_DAYS = 7


class InvalidRequestError(ValueError):
    pass


def worked_on(
    repo: Repository,
    month: str,
    own: Iterable[Assignment] | None,
    days: Iterable[dt.date],
) -> list[Assignment]:
    """Who worked what on ``days``: ``own`` (a version of ``month``) for its own days, the
    latest plan of any other month, and imported sheet weeks for days no plan covers."""
    wanted = set(days)
    plans: dict[str, list[Assignment] | None] = {month: None if own is None else list(own)}
    for day in sorted(wanted):
        other = month_of(day)
        if other not in plans:
            try:
                plans[other] = repo.get_plan(other).assignments
            except NotFoundError:
                plans[other] = None
    out: list[Assignment] = []
    covered: set[dt.date] = set()
    for other, assignments in plans.items():
        if assignments is None:
            continue
        covered |= wanted & set(month_dates(other))
        out += [a.model_copy(update={"locked": False}) for a in assignments if a.date in wanted]
    # Weeks imported from the manager's sheet fill in days no stored plan covers (FR-31).
    for week in repo.list_history_weeks():
        out += [a for a in week.assignments if a.date in wanted and a.date not in covered]
    return out


def repeat_week(week: Iterable[Assignment], dates: Iterable[dt.date]) -> list[Assignment]:
    """``week``'s shifts moved onto the same weekday of every one of ``dates``."""
    by_weekday = {(a.employee_id, a.date.weekday()): a for a in week}
    return [
        Assignment(date=d, employee_id=emp, start=a.start, end=a.end)
        for d in dates
        for (emp, weekday), a in sorted(by_weekday.items())
        if weekday == d.weekday()
    ]


def solver_input(
    repo: Repository,
    month: str,
    *,
    dates: Iterable[dt.date] | None = None,
    base: Iterable[Assignment] | None = None,
    previous: Iterable[Assignment] = (),
    freeze_before: dt.date | None = None,
    frozen_dates: Iterable[dt.date] = (),
    follow_last_week: bool = False,
) -> SolverInput:
    """The solver document for ``month`` built from the current gym configuration.

    ``dates`` narrows it to some weeks of the month; the days before them come from
    ``base`` (this month's version) or the previous month. With ``follow_last_week`` the
    week before the first date becomes the template to repeat.

    Only active employees are scheduled; anything referring to inactive or deleted
    employees (rules, leave, history, previous assignments) is left out.
    """
    dates = sorted(set(dates)) if dates is not None else month_dates(month)
    employees = [e for e in repo.list_employees() if e.active]
    if not employees:
        raise InvalidRequestError("add at least one active employee first")
    active = {e.id for e in employees}
    first, last = dates[0], dates[-1]
    history_from = first - dt.timedelta(days=HISTORY_DAYS)
    history = [
        a
        for a in worked_on(
            repo, month, base, (history_from + ONE_DAY * i for i in range(HISTORY_DAYS))
        )
        if a.employee_id in active
    ]
    template = repeat_week(history, dates) if follow_last_week else []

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
        template=template,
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
    *,
    weeks: list[dt.date] | None = None,
    follow_last_week: bool = False,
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
            weeks=weeks,
            follow_last_week=follow_last_week,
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


def solved_weeks(
    repo: Repository,
    month: str,
    inp: SolverInput,
    result: SolveResult,
    base: PlanVersion | None,
    weeks: list[dt.date],
) -> PlanVersion:
    """Store a solve of some weeks: the rest of ``base`` stays as it was (FR-22a)."""
    solved = set(inp.dates)
    kept = [a for a in (base.assignments if base else []) if a.date not in solved]
    assignments = kept + result.assignments
    checked = check_result(solver_input(repo, month), assignments)
    first = weeks[0]
    span = f"the week of {first:%d/%m}" if len(weeks) == 1 else f"{len(weeks)} weeks"
    before = [a for a in (base.assignments if base else []) if a.date in solved]
    if before:
        changed = count_changes(before, result.assignments)
        shifts = "1 shift changed" if changed == 1 else f"{changed} shifts changed"
        notes = [f"Re-planned {span}: {shifts}; the other weeks are as they were."]
    else:
        notes = [f"Planned {span} only; the other weeks are as they were."]
    notes += request_notes(inp, checked)
    if inp.template:
        template = {(a.employee_id, a.date): a.label for a in inp.template}
        new = {(a.employee_id, a.date): a.label for a in result.assignments}
        differ = sum(1 for k in template.keys() | new.keys() if template.get(k) != new.get(k))
        notes.append(
            f"Started from the week of {first - dt.timedelta(days=7):%d/%m}: "
            + (
                "every shift repeats it."
                if not differ
                else f"{differ} {'day differs' if differ == 1 else 'days differ'} from it."
            )
        )
    plan_result = checked.model_copy(
        update={
            "status": result.status,
            "solve_seconds": result.solve_seconds,
            "explanations": notes + result.explanations,
        }
    )
    return store_version(
        repo,
        month,
        assignments,
        plan_result,
        "generate",
        base.version if base else None,
        weeks=weeks,
        follow_last_week=bool(inp.template),
    )


def count_changes(before: Iterable[Assignment], after: Iterable[Assignment]) -> int:
    """People-days whose shift (or day off) differs between two lists."""
    old = {(a.employee_id, a.date): a.label for a in before}
    new = {(a.employee_id, a.date): a.label for a in after}
    return sum(1 for k in old.keys() | new.keys() if old.get(k) != new.get(k))


def request_notes(inp: SolverInput, checked: PlanResult) -> list[str]:
    """Which of the trainers' change requests for the solved days the plan meets (FR-22b)."""
    days = set(inp.dates)
    names = {e.id: e.name for e in inp.employees}
    requests = [
        r
        for r in inp.rules
        if r.request
        and (
            dt.date.fromisoformat(r.params["date"]) in days
            if r.type is RuleType.PINNED_ASSIGNMENT
            else any(r.active_on(d) for d in days)
        )
    ]
    if not requests:
        return []
    broken = {v.rule_id for v in checked.violations if v.rule_id}
    pins = {(v.employee_id, v.date) for v in checked.violations if v.code == "PINNED_ASSIGNMENT"}

    def unmet(r: Rule) -> bool:
        if r.type is RuleType.PINNED_ASSIGNMENT:
            return (r.employee_id, dt.date.fromisoformat(r.params["date"])) in pins
        return r.id in broken

    missed = [r for r in requests if unmet(r)]
    if not missed:
        return [
            "Every change request is met." if len(requests) > 1 else "The change request is met."
        ]

    def text(r: Rule) -> str:
        when = f" on {fmt_day(r.from_date)}" if r.from_date else ""
        return f"{names.get(r.employee_id, r.employee_id)}: {describe(r)}{when}"

    return [
        f"{len(requests) - len(missed)} of {len(requests)} change requests are met. "
        f"Not met, because meeting them would leave hours short or break a firmer rule: "
        + "; ".join(text(r) for r in missed)
        + "."
    ]


def planned_weeks(assignments: Iterable[Assignment]) -> set[dt.date]:
    """Weeks with at least one shift; the others are "not planned yet" (FR-22a)."""
    return {week_start(a.date) for a in assignments}


def check_result(inp: SolverInput, assignments: list[Assignment]) -> PlanResult:
    """The checker's report, leaving out weeks that are not planned yet: an empty week
    would otherwise read as every hour short and every trainer under contract."""
    report = check(inp, assignments)
    weeks = planned_weeks(assignments)

    def planned(day: dt.date | None) -> bool:
        return day is None or week_start(day) in weeks

    return PlanResult(
        shortfalls=[s for s in report.shortfalls if planned(s.date)],
        extra_days=[x for x in report.extra_days if planned(x.week_start)],
        violations=[v for v in report.violations if planned(v.date)],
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
    if head is None and base_version != 0:
        raise NotFoundError(f"no plan for {month} yet")
    if base_version != (head or 0):
        raise ConflictError(f"edit is based on v{base_version} but the latest is v{head}")
    _inside_month(month, assignments)
    inp = solver_input(repo, month)
    return store_version(
        repo, month, assignments, check_result(inp, assignments), "edit", base_version or None
    )


def validate(repo: Repository, plan: PlanVersion) -> ValidationResult:
    return check_unsaved(repo, plan.month, plan.assignments)


def check_unsaved(repo: Repository, month: str, assignments: list[Assignment]) -> ValidationResult:
    """Check edits before they are saved, so warnings show while the manager edits (FR-23)."""
    _inside_month(month, assignments)
    report = check_result(solver_input(repo, month), assignments)
    return ValidationResult(
        hard=[v for v in report.violations if v.severity == "hard"],
        warnings=[v for v in report.violations if v.severity != "hard"],
        shortfalls=report.shortfalls,
        extra_days=report.extra_days,
        summary=report.summary,
    )


def cover(repo: Repository, plan: PlanVersion, req: CoverRequest) -> CoverResponse:
    return cover_unsaved(repo, plan.month, plan.assignments, req)


def cover_unsaved(
    repo: Repository, month: str, assignments: list[Assignment], req: CoverRequest
) -> CoverResponse:
    """FR-21 on any assignment list of ``month``: a saved version or unsaved edits."""
    if req.date not in month_dates(month):
        raise InvalidRequestError(f"{req.date} is not in planning month {month}")
    _inside_month(month, assignments)
    if req.shift is not None:
        try:
            start, end = req.shift.split("-")
        except ValueError:
            raise InvalidRequestError("shift must look like HH:MM-HH:MM") from None
    else:
        own = next(
            (a for a in assignments if a.employee_id == req.employee_id and a.date == req.date),
            None,
        )
        if own is None:
            raise InvalidRequestError(f"{req.employee_id} does not work on {req.date}")
        start, end = own.start, own.end
    inp = solver_input(repo, month)
    candidates = who_can_cover(
        inp,
        assignments,
        req.date,
        start,
        end,
        req.employee_id,
        mark_unavailable=req.mark_unavailable,
        show_all=req.show_all,
    )
    return CoverResponse(date=req.date, start=start, end=end, candidates=candidates)


def drops_unsaved(repo: Repository, month: str, req: DropCheck) -> DropResponse:
    """Where the shift of ``req.employee_id`` on ``req.date`` can be dragged to."""
    if not 1 <= len(req.dates) <= 7:
        raise InvalidRequestError("dates must be the days of one week")
    days = set(month_dates(month))
    outside = [d for d in [req.date, *req.dates] if d not in days]
    if outside:
        raise InvalidRequestError(f"{outside[0]} is not in planning month {month}")
    _inside_month(month, req.assignments)
    if not any(a.employee_id == req.employee_id and a.date == req.date for a in req.assignments):
        raise InvalidRequestError(f"{req.employee_id} does not work on {req.date}")
    inp = solver_input(repo, month)
    targets = drop_targets(inp, req.assignments, req.date, req.employee_id, req.dates)
    return DropResponse(date=req.date, employee_id=req.employee_id, targets=targets)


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
    if not week:
        raise InvalidRequestError(f"the week of {monday:%d/%m} has no shifts to publish")
    employees = repo.list_employees()
    names = {e.id: e.name for e in employees}
    # everyone on the team is on the roster, even with a whole week of ΡΕΠΟ
    people = {e.id for e in employees if e.active} | {a.employee_id for a in week}
    leave: dict[str, list[dt.date]] = {}
    for lv in repo.list_leave():
        hit = [d for d in days if lv.start <= d <= lv.end]
        if hit and lv.employee_id in names:
            leave.setdefault(lv.employee_id, []).extend(hit)
            people.add(lv.employee_id)
    away: dict[str, list[dt.date]] = {}
    for r in repo.list_rules():
        if r.type is RuleType.UNAVAILABLE_DATE and r.params.get("away") and r.employee_id in people:
            hit = [d for d in days if r.active_on(d)]
            if hit:
                away.setdefault(r.employee_id, []).extend(hit)
    order = {e.id: i for i, e in enumerate(employees)}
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
        # in the order of the team list, like the roster grid
        names={
            e: names.get(e, ANONYMOUS_NAME)
            for e in sorted(people, key=lambda e: (order.get(e, len(order)), e))
        },
        leave={k: sorted(set(v)) for k, v in leave.items()},
        away={k: sorted(set(v)) for k, v in away.items()},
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
    for emp, name in pub.names.items():
        on_leave = set(pub.leave.get(emp, []))
        away = set(pub.away.get(emp, []))
        for day in pub.dates:
            label = cells.get((emp, day))
            status = label or ("leave" if day in on_leave else "away" if day in away else "off")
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
