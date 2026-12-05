"""The two Excel import steps behind ``/setup/import/*`` (PRD §6.9, FR-31 to FR-33).

``preview`` reads the uploaded bytes and saves nothing. ``commit`` saves only what the
manager confirmed in the preview; the file itself is never stored or logged.
"""

from __future__ import annotations

import datetime as dt

from pydantic import ValidationError
from scheduler_solver.schema import Assignment, Rule

from scheduler_backend.excel_import import SheetError, build_preview, name_key, parse_week
from scheduler_backend.models import (
    Employee,
    HistoryWeek,
    ImportCommit,
    ImportPreview,
    ImportResult,
    LeaveRecord,
)
from scheduler_backend.months import week_start
from scheduler_backend.planning import InvalidRequestError
from scheduler_backend.repository import NotFoundError, Repository, new_id, utcnow


def preview(repo: Repository, data: bytes) -> ImportPreview:
    try:
        week = parse_week(data)
    except SheetError as exc:
        raise InvalidRequestError(str(exc)) from None
    return build_preview(
        week,
        repo.list_employees(),
        shift_types=repo.list_shift_types(),
        staffing_curve=repo.get_curve(),
        settings=repo.get_settings(),
    )


def commit(repo: Repository, body: ImportCommit) -> ImportResult:
    """Create (or match) employees, then store the history week, leave and rules."""
    stored = repo.list_employees()
    by_id = {e.id: e for e in stored}
    by_name = {name_key(e.name): e for e in stored}

    ids: dict[str, str] = {}
    created: list[Employee] = []
    matched: list[Employee] = []
    for row in (r for r in body.employees if not r.same_as):
        if row.existing_id is not None:
            if row.existing_id not in by_id:
                raise NotFoundError(f"employee {row.existing_id} not found")
            employee = by_id[row.existing_id]
        elif (found := by_name.get(name_key(row.name))) is not None:
            employee = found  # same name already stored: match, don't duplicate
        else:
            employee = Employee(
                id=new_id(), name=row.name.strip(), contract_hours=row.contract_hours
            )
            repo.put_employee(employee)
            by_name[name_key(employee.name)] = employee
            created.append(employee)
            ids[row.key] = employee.id
            continue
        ids[row.key] = employee.id
        if employee not in matched:
            matched.append(employee)
    for row in body.employees:
        if row.same_as:
            ids[row.key] = ids[row.same_as]

    history = _history_week(body, ids)
    if history is not None:
        repo.put_history_week(history)

    existing_leave = {(lv.employee_id, lv.start, lv.end) for lv in repo.list_leave()}
    leave: list[LeaveRecord] = []
    for item in body.leave:
        record = LeaveRecord(
            id=new_id(), employee_id=ids[item.employee_key], start=item.start, end=item.end
        )
        if (record.employee_id, record.start, record.end) in existing_leave:
            continue
        existing_leave.add((record.employee_id, record.start, record.end))
        repo.put_leave(record)
        leave.append(record)

    rules: list[Rule] = []
    for suggestion in body.rules:
        try:
            rule = Rule(
                id=new_id(),
                type=suggestion.type,
                employee_id=ids[suggestion.employee_key],
                params=suggestion.params,
            )
        except ValidationError as exc:
            raise InvalidRequestError(
                f"suggested rule is invalid: {exc.errors()[0]['msg']}"
            ) from None
        repo.put_rule(rule)
        rules.append(rule)

    return ImportResult(
        created=created, matched=matched, history_week=history, leave=leave, rules=rules
    )


def _history_week(body: ImportCommit, ids: dict[str, str]) -> HistoryWeek | None:
    if not body.history_week:
        return None
    starts = {week_start(s.date) for s in body.history_week}
    if len(starts) != 1:
        raise InvalidRequestError("the imported shifts must all be in one Monday-Saturday week")
    seen: set[tuple[str, dt.date]] = set()
    assignments: list[Assignment] = []
    for s in sorted(body.history_week, key=lambda x: (x.date, x.employee_key)):
        emp = ids[s.employee_key]
        if (emp, s.date) in seen:
            continue  # two sheet names merged into one person: keep the first shift
        seen.add((emp, s.date))
        try:
            assignments.append(Assignment(date=s.date, employee_id=emp, start=s.start, end=s.end))
        except ValidationError as exc:
            raise InvalidRequestError(f"invalid shift: {exc.errors()[0]['msg']}") from None
    return HistoryWeek(week_start=starts.pop(), assignments=assignments, imported_at=utcnow())
