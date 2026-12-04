"""Stored records and API bodies (PRD §8.3, §8.4).

Solver types (shift types, slots, rules, settings, assignments) are reused as-is so the
API, the database and the solver share one schema. Everything is camelCase JSON.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import Field, field_validator, model_validator
from scheduler_solver.cover import Candidate
from scheduler_solver.schema import (
    Assignment,
    DateOverride,
    EmployeeSummary,
    ExtraDay,
    LeaveType,
    Model,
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
    tags: list[str] = Field(default_factory=list)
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


class LeaveBalance(Model):
    employee_id: str
    year: int
    allowance: float | None
    used: float
    remaining: float | None
    by_type: dict[str, float]
    counting_basis: int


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
