"""Input and output documents of the solver (PRD §8.5).

All documents are plain JSON with camelCase keys. Times are ``"HH:MM"`` strings,
dates are ISO ``"YYYY-MM-DD"`` and weekdays are integers with Monday = 0.
"""

from __future__ import annotations

import datetime as dt
import re
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

_TIME_RE = re.compile(r"^([01]\d|2[0-4]):([0-5]\d)$")


class Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        frozen=True,
    )


def to_minutes(value: str) -> int:
    """``"07:30"`` -> 450."""
    match = _TIME_RE.match(value)
    if match is None:
        raise ValueError(f"invalid time {value!r}, expected HH:MM")
    minutes = int(match.group(1)) * 60 + int(match.group(2))
    if minutes > 24 * 60:
        raise ValueError(f"invalid time {value!r}")
    return minutes


def to_hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _check_time(value: str) -> str:
    to_minutes(value)
    return value


class Priority(StrEnum):
    LOW = "low"
    NORMAL = "normal"
    PEAK = "peak"


class Family(StrEnum):
    MORNING = "morning"
    NIGHT = "night"


NIGHT_STARTS_AT = 12 * 60
"""Shifts starting at or after 12:00 belong to the night family (PRD §5)."""


def family_of(start_minutes: int) -> Family:
    return Family.NIGHT if start_minutes >= NIGHT_STARTS_AT else Family.MORNING


# --------------------------------------------------------------------------- input


class ShiftType(Model):
    id: str
    name: str
    start: str
    end: str
    weekdays: list[int] = Field(min_length=1)

    @field_validator("start", "end")
    @classmethod
    def _valid_time(cls, value: str) -> str:
        return _check_time(value)

    @field_validator("weekdays")
    @classmethod
    def _weekdays_in_range(cls, value: list[int]) -> list[int]:
        if any(not 0 <= d <= 6 for d in value):
            raise ValueError("weekdays must be 0 (Mon) to 6 (Sun)")
        return sorted(set(value))

    @model_validator(mode="after")
    def _end_after_start(self) -> ShiftType:
        if to_minutes(self.end) <= to_minutes(self.start):
            raise ValueError(f"shift type {self.id}: end must be after start")
        return self


class Slot(Model):
    """One opening hour ``[hour:00, hour+1:00)`` and its minimum headcount."""

    hour: int = Field(ge=0, le=23)
    min_staff: int = Field(ge=0)
    priority: Priority = Priority.NORMAL


class DateOverride(Model):
    date: dt.date
    closed: bool = False
    slots: list[Slot] | None = None
    """Replaces the weekday's staffing curve for this date when given."""


class Employee(Model):
    id: str
    name: str
    contract_hours: int = Field(ge=1, le=12)
    """Hours per working day; every shift this person works has this length."""
    days_per_week: int = Field(default=5, ge=0, le=6)


class LeaveType(StrEnum):
    ANNUAL = "annual"
    SICK = "sick"
    OTHER = "other"


class Leave(Model):
    employee_id: str
    start: dt.date
    end: dt.date
    type: LeaveType = LeaveType.ANNUAL

    @model_validator(mode="after")
    def _end_not_before_start(self) -> Leave:
        if self.end < self.start:
            raise ValueError("leave end date is before its start date")
        return self

    def covers(self, day: dt.date) -> bool:
        return self.start <= day <= self.end


class RuleType(StrEnum):
    FAMILY_ONLY = "FAMILY_ONLY"
    ALLOWED_SHIFTS = "ALLOWED_SHIFTS"
    EARLIEST_START = "EARLIEST_START"
    LATEST_END = "LATEST_END"
    NEVER_WEEKDAY = "NEVER_WEEKDAY"
    FIXED_DAY_OFF = "FIXED_DAY_OFF"
    UNAVAILABLE_DATE = "UNAVAILABLE_DATE"
    MAX_SATURDAYS_MONTH = "MAX_SATURDAYS_MONTH"
    MAX_NIGHTS_WEEK = "MAX_NIGHTS_WEEK"
    PREFER_FAMILY = "PREFER_FAMILY"
    AVOID_FAMILY = "AVOID_FAMILY"
    NOT_WITH = "NOT_WITH"
    ALWAYS_WITH = "ALWAYS_WITH"
    PINNED_ASSIGNMENT = "PINNED_ASSIGNMENT"


DEFAULT_HARD: dict[RuleType, bool] = {
    RuleType.FAMILY_ONLY: True,
    RuleType.ALLOWED_SHIFTS: True,
    RuleType.EARLIEST_START: True,
    RuleType.LATEST_END: True,
    RuleType.NEVER_WEEKDAY: True,
    RuleType.FIXED_DAY_OFF: False,
    RuleType.UNAVAILABLE_DATE: True,
    RuleType.MAX_SATURDAYS_MONTH: True,
    RuleType.MAX_NIGHTS_WEEK: True,
    RuleType.PREFER_FAMILY: False,
    RuleType.AVOID_FAMILY: False,
    RuleType.NOT_WITH: False,
    RuleType.ALWAYS_WITH: False,
    RuleType.PINNED_ASSIGNMENT: True,
}

_SHIFT_RE = re.compile(r"^\d{2}:\d{2}-\d{2}:\d{2}$")


def _require(params: dict[str, Any], key: str, kind: type | tuple[type, ...]) -> Any:
    if key not in params:
        raise ValueError(f"missing parameter {key!r}")
    value = params[key]
    if not isinstance(value, kind) or (isinstance(value, bool) and kind is int):
        raise ValueError(f"parameter {key!r} has the wrong type")
    return value


class Rule(Model):
    """A per-employee limitation or preference (PRD §6.3)."""

    id: str
    type: RuleType
    employee_id: str
    params: dict[str, Any] = Field(default_factory=dict)
    from_date: dt.date | None = Field(default=None, alias="from")
    to_date: dt.date | None = Field(default=None, alias="to")
    hard: bool | None = None
    """``None`` means the rule type's default (see ``DEFAULT_HARD``)."""
    weight: int = Field(default=10, ge=0, le=1000)
    request: bool = False
    """A trainer's change request, added from the plan (FR-22b): for one date, or for a
    weekday every week. The solver treats it like any other rule."""

    @model_validator(mode="after")
    def _validate(self) -> Rule:
        if self.from_date and self.to_date and self.to_date < self.from_date:
            raise ValueError(f"rule {self.id}: 'to' is before 'from'")
        p = self.params
        if "onWeekdays" in p:
            days = p["onWeekdays"]
            if (
                not isinstance(days, list)
                or not days
                or any(
                    not isinstance(d, int) or isinstance(d, bool) or not 0 <= d <= 6 for d in days
                )
            ):
                raise ValueError("'onWeekdays' must be a non-empty list of 0..6")
        match self.type:
            case RuleType.FAMILY_ONLY | RuleType.PREFER_FAMILY | RuleType.AVOID_FAMILY:
                Family(_require(p, "family", str))
            case RuleType.ALLOWED_SHIFTS:
                shifts = _require(p, "shifts", list)
                if not shifts or any(
                    not isinstance(s, str) or not _SHIFT_RE.match(s) for s in shifts
                ):
                    raise ValueError("'shifts' must be a non-empty list of 'HH:MM-HH:MM'")
            case RuleType.EARLIEST_START | RuleType.LATEST_END:
                to_minutes(_require(p, "time", str))
            case RuleType.NEVER_WEEKDAY:
                days = _require(p, "weekdays", list)
                if not days or any(not isinstance(d, int) or not 0 <= d <= 6 for d in days):
                    raise ValueError("'weekdays' must be a non-empty list of 0..6")
            case RuleType.FIXED_DAY_OFF:
                day = _require(p, "weekday", int)
                if not 0 <= day <= 6:
                    raise ValueError("'weekday' must be 0..6")
            case RuleType.UNAVAILABLE_DATE:
                if self.from_date is None:
                    raise ValueError("UNAVAILABLE_DATE needs 'from' (and optionally 'to')")
                if not isinstance(p.get("away", False), bool):
                    raise ValueError("'away' must be a boolean")
            case RuleType.MAX_SATURDAYS_MONTH | RuleType.MAX_NIGHTS_WEEK:
                if _require(p, "max", int) < 0:
                    raise ValueError("'max' must be >= 0")
            case RuleType.NOT_WITH | RuleType.ALWAYS_WITH:
                if _require(p, "otherEmployeeId", str) == self.employee_id:
                    raise ValueError("a pair rule needs two different employees")
            case RuleType.PINNED_ASSIGNMENT:
                dt.date.fromisoformat(_require(p, "date", str))
                start = to_minutes(_require(p, "start", str))
                if to_minutes(_require(p, "end", str)) <= start:
                    raise ValueError("pinned shift must end after it starts")
        return self

    @property
    def is_hard(self) -> bool:
        return DEFAULT_HARD[self.type] if self.hard is None else self.hard

    def active_on(self, day: dt.date) -> bool:
        if self.type is RuleType.UNAVAILABLE_DATE:
            assert self.from_date is not None
            return self.from_date <= day <= (self.to_date or self.from_date)
        if "onWeekdays" in self.params and day.weekday() not in self.params["onWeekdays"]:
            return False
        if self.from_date and day < self.from_date:
            return False
        return not (self.to_date and day > self.to_date)


class Weights(Model):
    """Objective weights, heaviest first (PRD §8.5). All are configurable."""

    floor_breach: int = 100_000
    """Per person-hour below the peak floor."""
    short_peak: int = 6_000
    short_normal: int = 3_000
    short_low: int = 1_000
    """Per missing person-hour, by hour priority (the first missing person in an hour)."""
    short_escalation: int = 4
    """Each further missing person in the same hour costs this many times more,
    so gaps are spread thin instead of hollowing out one hour."""
    extra_day: int = 8_000
    """Per 6th working day in a week."""
    extra_day_spread: int = 2_000
    """Per extra day above the fairest spread across people."""
    contract_breach: int = 200_000
    """Per working day below contract, or per day beyond a 6th."""
    preference_unit: int = 10
    """Multiplied by a soft rule's ``weight`` per violation."""
    saturday_spread: int = 200
    family_balance: int = 20
    stability_change: int = 100
    template_change: int = 60
    """Per day that does not repeat ``template`` (for example last week's shifts);
    half of it when the person works that day but on another shift."""
    surplus_off_peak: int = 1


class PeakFloor(Model):
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])
    from_hour: int = 8
    to_hour: int = 21
    """Exclusive: the default protects 08:00-21:00."""
    min_staff: int = 5


class Settings(Model):
    min_rest_hours: float = 11
    max_consecutive_days: int = 6
    allow_extra_day: bool = True
    leave_counting_basis: Literal[5, 6] = 5
    peak_floor: PeakFloor | None = Field(default_factory=PeakFloor)
    fair_saturdays: bool = True
    balance_families: bool = True
    weights: Weights = Field(default_factory=Weights)
    time_limit_seconds: float = Field(default=20, gt=0)
    num_workers: int = Field(default=8, ge=1)
    random_seed: int = 0


class Assignment(Model):
    """One employee working one continuous shift on one date."""

    date: dt.date
    employee_id: str
    start: str
    end: str
    locked: bool = False
    """Pinned by the manager: kept as-is on regenerate / re-plan."""

    @field_validator("start", "end")
    @classmethod
    def _valid_time(cls, value: str) -> str:
        return _check_time(value)

    @model_validator(mode="after")
    def _end_after_start(self) -> Assignment:
        if to_minutes(self.end) <= to_minutes(self.start):
            raise ValueError("assignment must end after it starts")
        return self

    @property
    def start_min(self) -> int:
        return to_minutes(self.start)

    @property
    def end_min(self) -> int:
        return to_minutes(self.end)

    @property
    def family(self) -> Family:
        return family_of(self.start_min)

    @property
    def label(self) -> str:
        return f"{self.start}-{self.end}"


class SolverInput(Model):
    """Everything the solver needs; a pure JSON document with no AWS references."""

    dates: list[dt.date] = Field(min_length=1)
    """The dates to plan (normally all Mon-Sat days of a planning month)."""
    shift_types: list[ShiftType]
    staffing_curve: dict[int, list[Slot]]
    """Weekday (0 = Mon) -> opening hours with their minimum headcount."""
    overrides: list[DateOverride] = Field(default_factory=list)
    employees: list[Employee] = Field(min_length=1)
    leave: list[Leave] = Field(default_factory=list)
    rules: list[Rule] = Field(default_factory=list)
    settings: Settings = Field(default_factory=Settings)
    history: list[Assignment] = Field(default_factory=list)
    """Worked shifts before ``dates`` (fixed context for rest, weeks, consecutive days)."""
    history_from: dt.date | None = None
    """History is complete from this date up to the day before ``dates[0]``."""
    previous: list[Assignment] = Field(default_factory=list)
    """The previous plan version for ``dates``: stability, locks and frozen days."""
    freeze_before: dt.date | None = None
    """Re-plan from this date: earlier days keep ``previous`` exactly."""
    frozen_dates: list[dt.date] = Field(default_factory=list)
    """Further days that keep ``previous`` exactly (for example published weeks)."""
    template: list[Assignment] = Field(default_factory=list)
    """Shifts to repeat where the rules allow: normally last week's, moved onto the same
    weekday of each planning week. A day with no entry here is a day off to repeat."""

    @field_validator("dates")
    @classmethod
    def _sorted_unique(cls, value: list[dt.date]) -> list[dt.date]:
        return sorted(set(value))

    @model_validator(mode="after")
    def _references(self) -> SolverInput:
        ids = [e.id for e in self.employees]
        if len(ids) != len(set(ids)):
            raise ValueError("employee ids must be unique")
        known = set(ids)
        refs = [lv.employee_id for lv in self.leave]
        refs += [r.employee_id for r in self.rules]
        refs += [
            str(r.params["otherEmployeeId"]) for r in self.rules if "otherEmployeeId" in r.params
        ]
        refs += [a.employee_id for a in [*self.history, *self.previous, *self.template]]
        unknown = sorted(set(refs) - known)
        if unknown:
            raise ValueError(f"unknown employee ids: {', '.join(unknown)}")
        if any(not 0 <= d <= 6 for d in self.staffing_curve):
            raise ValueError("staffing curve weekdays must be 0..6")
        type_ids = [t.id for t in self.shift_types]
        if len(type_ids) != len(set(type_ids)):
            raise ValueError("shift type ids must be unique")
        seen: set[tuple[str, dt.date]] = set()
        for a in self.previous:
            if (a.employee_id, a.date) in seen:
                raise ValueError(f"two previous assignments for {a.employee_id} on {a.date}")
            seen.add((a.employee_id, a.date))
        template_keys = [(a.employee_id, a.date) for a in self.template]
        if len(template_keys) != len(set(template_keys)):
            raise ValueError("two template assignments for one person on one day")
        if any(a.date not in self.dates for a in self.template):
            raise ValueError("template assignments must fall on planning dates")
        if self.history and min(a.date for a in self.history) < (self.history_from or dt.date.min):
            raise ValueError("history contains assignments before history_from")
        if any(a.date >= self.dates[0] for a in self.history):
            raise ValueError("history must end before the first planning date")
        return self


# -------------------------------------------------------------------------- output

Severity = Literal["hard", "policy", "soft"]
"""hard: a rule broken; policy: allowed by the shortage policy (understaffing,
6th day); soft: a preference not met."""


class Violation(Model):
    code: str
    severity: Severity
    message: str
    employee_id: str | None = None
    date: dt.date | None = None
    rule_id: str | None = None

    @property
    def key(self) -> tuple[str, str | None, dt.date | None, str | None, str]:
        return (self.code, self.employee_id, self.date, self.rule_id, self.message)


class Shortfall(Model):
    date: dt.date
    hour: int
    required: int
    assigned: int
    priority: Priority

    @property
    def missing(self) -> int:
        return self.required - self.assigned


class ExtraDay(Model):
    employee_id: str
    week_start: dt.date
    days_worked: int
    days_required: int


class EmployeeSummary(Model):
    employee_id: str
    name: str
    hours: float
    days: int
    saturdays: int
    mornings: int
    nights: int
    extra_days: int
    leave_days: int


class CheckReport(Model):
    violations: list[Violation]
    shortfalls: list[Shortfall]
    extra_days: list[ExtraDay]
    summary: list[EmployeeSummary]

    def by_severity(self, severity: Severity) -> list[Violation]:
        return [v for v in self.violations if v.severity == severity]


SolveStatus = Literal["optimal", "feasible", "no_solution"]


class SolveResult(Model):
    status: SolveStatus
    solve_seconds: float
    objective: float | None
    assignments: list[Assignment]
    shortfalls: list[Shortfall]
    extra_days: list[ExtraDay]
    violations: list[Violation]
    summary: list[EmployeeSummary]
    explanations: list[str]
    changed_assignments: int = 0
    """How many assignments differ from ``previous`` (re-plan stability)."""
