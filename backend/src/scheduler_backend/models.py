"""Stored records and API bodies (PRD §8.3, §8.4).

Solver types (shift types, slots, rules, settings, assignments) are reused as-is so the
API, the database and the solver share one schema. Everything is camelCase JSON.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator
from scheduler_solver.cover import Candidate, DropTarget
from scheduler_solver.schema import (
    Assignment,
    DateOverride,
    EmployeeSummary,
    ExtraDay,
    LeaveType,
    Model,
    Rule,
    RuleType,
    Shortfall,
    Slot,
    SolveResult,
    SolveStatus,
    Violation,
)

ANONYMOUS_NAME = "Former employee"
"""Shown in past publications after an employee is deleted (FR-3)."""


class Employee(Model):
    """A trainer (FR-1). Only scheduling data: limitations live in rules, never reasons."""

    id: str
    name: str = Field(min_length=1, max_length=80)
    contract_hours: int = Field(ge=1, le=12)
    days_per_week: int = Field(default=5, ge=0, le=6)
    leave_allowance: dict[int, float] = Field(default_factory=dict)
    """Year -> annual-leave days available (including any starting balance)."""
    active: bool = True
    note: str = Field(default="", max_length=500)


class EmployeeQuickAdd(Model):
    """One row of the bulk quick-add table (FR-30)."""

    name: str = Field(min_length=1, max_length=80)
    contract_hours: int = Field(ge=1, le=12)


class LeaveRecord(Model):
    id: str
    employee_id: str
    start: dt.date
    end: dt.date
    type: LeaveType = LeaveType.ANNUAL
    note: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _end_not_before_start(self) -> LeaveRecord:
        if self.end < self.start:
            raise ValueError("end is before start")
        return self


class OverrideRecord(DateOverride):
    id: str


class PublicHoliday(Model):
    """A Greek national public holiday (``GET /holidays``)."""

    date: dt.date
    name: str
    local_name: str
    note: str | None = None
    """Set when the date may move, for example May 1 in Easter week."""


class LeaveBalance(Model):
    employee_id: str
    year: int
    allowance: float | None
    used: float
    remaining: float | None
    by_type: dict[str, float]
    counting_basis: int
    holidays_skipped: int = 0
    """Public holidays inside the leave that were not counted as leave days."""


# ------------------------------------------------------------------------- plans

PlanSource = Literal["generate", "replan", "edit"]


class PlanResult(Model):
    """What the solver or the checker said about a version (FR-20)."""

    status: SolveStatus | None = None
    solve_seconds: float | None = None
    shortfalls: list[Shortfall] = Field(default_factory=list)
    extra_days: list[ExtraDay] = Field(default_factory=list)
    violations: list[Violation] = Field(default_factory=list)
    summary: list[EmployeeSummary] = Field(default_factory=list)
    explanations: list[str] = Field(default_factory=list)
    changed_assignments: int = 0

    @classmethod
    def of(cls, result: SolveResult) -> PlanResult:
        return cls.model_validate(result.model_dump(exclude={"assignments", "objective"}))


class PlanVersion(Model):
    month: str
    version: int
    based_on: int | None = None
    source: PlanSource
    created_at: dt.datetime
    dates: list[dt.date]
    assignments: list[Assignment]
    result: PlanResult = Field(default_factory=PlanResult)
    weeks: list[dt.date] | None = None
    """Mondays of the weeks a generate job planned, when it planned only some weeks."""
    follow_last_week: bool = False
    """The job started from the week before (same shift on the same weekday)."""


class PlanVersionInfo(Model):
    version: int
    based_on: int | None
    source: PlanSource
    created_at: dt.datetime


class PlanIndex(Model):
    month: str
    head: int | None
    versions: list[PlanVersionInfo]


class PlanEdit(Model):
    """PUT /plans/{month}/v/{n}: the full edited assignment list; saved as version n+1."""

    assignments: list[Assignment]


class GenerateRequest(Model):
    base_version: int | None = None
    weeks: list[dt.date] | None = Field(default=None, min_length=1)
    """Plan only these weeks (Mondays) and keep the rest of ``base_version``;
    ``None`` plans the whole month."""
    follow_last_week: bool = False
    """Prefer the week before's shifts: same shift on the same weekday (FR-22a)."""


class ReplanRequest(Model):
    base_version: int
    from_date: dt.date


class CoverRequest(Model):
    date: dt.date
    shift: str | None = None
    """``HH:MM-HH:MM`` for an empty slot."""
    employee_id: str | None = None
    """The assignee whose shift that day needs covering (instead of ``shift``)."""
    mark_unavailable: bool = False
    show_all: bool = False

    @model_validator(mode="after")
    def _slot_or_assignee(self) -> CoverRequest:
        if self.shift is None and self.employee_id is None:
            raise ValueError("give a shift or an employeeId")
        return self


class CoverCheck(CoverRequest):
    """POST /plans/{month}/cover: "who can cover?" on unsaved edits (FR-21, FR-23)."""

    assignments: list[Assignment]


class DropCheck(Model):
    """POST /plans/{month}/drops: where a shift can be dragged to, on unsaved edits."""

    date: dt.date
    employee_id: str
    """Whose shift on ``date`` is being dragged."""
    dates: list[dt.date]
    """The days on screen (one week) to check."""
    assignments: list[Assignment]


class DropResponse(Model):
    date: dt.date
    employee_id: str
    targets: list[DropTarget]


class CoverResponse(Model):
    date: dt.date
    start: str
    end: str
    candidates: list[Candidate]


class ValidationResult(Model):
    hard: list[Violation]
    warnings: list[Violation]
    shortfalls: list[Shortfall]
    extra_days: list[ExtraDay]
    summary: list[EmployeeSummary]


class AssignmentChange(Model):
    employee_id: str
    name: str
    date: dt.date
    before: str | None
    """``HH:MM-HH:MM`` or None when off."""
    after: str | None


class PlanDiff(Model):
    month: str
    from_version: int
    to_version: int
    changes: list[AssignmentChange]


# ------------------------------------------------------------------- publishing


class Publication(Model):
    week_start: dt.date
    version: int
    month: str
    plan_version: int
    published_at: dt.datetime
    dates: list[dt.date]
    assignments: list[Assignment]
    names: dict[str, str]
    """Snapshot of names, so deleted employees can be anonymised (FR-3)."""
    leave: dict[str, list[dt.date]] = Field(default_factory=dict)
    """Employee id -> leave days in the week (for ΑΔΕΙΑ cells)."""
    away: dict[str, list[dt.date]] = Field(default_factory=dict)
    """Employee id -> away days in the week (for AWAY cells)."""
    changes_since_previous: list[AssignmentChange] = Field(default_factory=list)


# ------------------------------------------------------------------------- jobs

JobStatus = Literal["queued", "running", "succeeded", "failed"]
JobKind = Literal["generate", "replan"]


class Job(Model):
    id: str
    kind: JobKind
    month: str
    status: JobStatus = "queued"
    base_version: int | None = None
    from_date: dt.date | None = None
    weeks: list[dt.date] | None = None
    follow_last_week: bool = False
    created_at: dt.datetime
    updated_at: dt.datetime
    plan_version: int | None = None
    error: str | None = None


class JobAccepted(Model):
    job_id: str
    status: JobStatus


def month_key(value: str) -> str:
    """Validate ``YYYY-MM``."""
    try:
        dt.date.fromisoformat(f"{value}-01")
    except ValueError:
        raise ValueError(f"invalid month {value!r}, expected YYYY-MM") from None
    if len(value) != 7:
        raise ValueError(f"invalid month {value!r}, expected YYYY-MM")
    return value


class StaffingCurve(Model):
    """GET/PUT /staffing-curve body: weekday (0 = Mon) -> slots."""

    weekdays: dict[int, list[Slot]]

    @field_validator("weekdays")
    @classmethod
    def _weekday_keys(cls, value: dict[int, list[Slot]]) -> dict[int, list[Slot]]:
        if any(not 0 <= d <= 6 for d in value):
            raise ValueError("weekdays must be 0..6")
        for slots in value.values():
            hours = [s.hour for s in slots]
            if len(hours) != len(set(hours)):
                raise ValueError("an hour appears twice in one weekday")
        return value


# ------------------------------------------------------------- history & import


class HistoryWeek(Model):
    """A past week imported from the manager's sheet (FR-31): read-only context.

    Plans use it for the 11h rest and consecutive days at the start of the first
    generated month, the same way they use the previous month's plan.
    """

    week_start: dt.date
    assignments: list[Assignment]
    source: Literal["excel"] = "excel"
    imported_at: dt.datetime


class ImportedShift(Model):
    """One worked shift found in the sheet; ``employee_key`` names a preview employee."""

    employee_key: str
    date: dt.date
    start: str
    end: str


class ImportedEmployee(Model):
    key: str
    """Stable handle for this person within one import (normalised sheet name)."""
    name: str
    """The name as written in the sheet; the manager may change it before confirming."""
    contract_hours: int | None = None
    """Inferred from the usual shift length; ``None`` when the person never worked."""
    shifts: int = 0
    existing_id: str | None = None
    """Set when the name matches an employee already in the system (no duplicate)."""


class ImportedLeave(Model):
    employee_key: str
    start: dt.date
    end: dt.date


class ImportedDayOff(Model):
    employee_key: str
    date: dt.date


class SuggestedRule(Model):
    employee_key: str
    type: RuleType
    params: dict[str, Any] = Field(default_factory=dict)
    message: str


class SkippedCell(Model):
    cell: str
    """Spreadsheet address, e.g. ``K7``."""
    reason: str


class ImportWarning(Model):
    code: str
    message: str
    employee_key: str | None = None
    date: dt.date | None = None


class ImportPreview(Model):
    """Everything the importer found. Nothing is saved until ``/setup/import/commit``."""

    sheet: str
    dates: list[dt.date]
    employees: list[ImportedEmployee]
    history_week: list[ImportedShift]
    leave: list[ImportedLeave]
    days_off: list[ImportedDayOff]
    suggested_rules: list[SuggestedRule]
    warnings: list[ImportWarning]
    skipped: list[SkippedCell]
    notes: list[str] = Field(default_factory=list)


class CommitEmployee(Model):
    key: str
    name: str = Field(min_length=1, max_length=80)
    contract_hours: int = Field(ge=1, le=12)
    existing_id: str | None = None
    """Use this stored employee instead of creating a new one."""
    same_as: str | None = None
    """Key of another row in this commit: the two sheet names are one person."""


class CommitRule(Model):
    employee_key: str
    type: RuleType
    params: dict[str, Any] = Field(default_factory=dict)


class ImportCommit(Model):
    """The subset of a preview the manager confirmed (body of ``/setup/import/commit``)."""

    employees: list[CommitEmployee]
    history_week: list[ImportedShift] = Field(default_factory=list)
    leave: list[ImportedLeave] = Field(default_factory=list)
    rules: list[CommitRule] = Field(default_factory=list)

    @model_validator(mode="after")
    def _keys_known(self) -> ImportCommit:
        keys = [e.key for e in self.employees]
        if len(keys) != len(set(keys)):
            raise ValueError("an employee key appears twice")
        known = set(keys)
        refs = [x.employee_key for x in self.history_week]
        refs += [x.employee_key for x in self.leave]
        refs += [x.employee_key for x in self.rules]
        refs += [e.same_as for e in self.employees if e.same_as]
        if any(e.same_as == e.key for e in self.employees):
            raise ValueError("an employee can't be the same as itself")
        targets = {e.key: e.same_as for e in self.employees}
        if any(e.same_as and targets.get(e.same_as) for e in self.employees):
            raise ValueError("same_as must point at a row that is not itself merged")
        missing = sorted({r for r in refs if r not in known})
        if missing:
            raise ValueError(f"unknown employee keys: {', '.join(missing)}")
        return self


class ImportResult(Model):
    created: list[Employee]
    matched: list[Employee]
    history_week: HistoryWeek | None = None
    leave: list[LeaveRecord] = Field(default_factory=list)
    rules: list[Rule] = Field(default_factory=list)
