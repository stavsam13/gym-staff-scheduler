"""Derived facts about a solver input, shared by the model, the checker and "who can cover?".

Pure Python: nothing here imports OR-Tools, so the API Lambda can use it (PRD D22).
"""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import cached_property

from scheduler_solver.schema import (
    Assignment,
    Employee,
    Family,
    Priority,
    Rule,
    RuleType,
    ShiftType,
    Slot,
    SolverInput,
    family_of,
    to_minutes,
)

SATURDAY = 5
DAY = dt.timedelta(days=1)


def week_start(day: dt.date) -> dt.date:
    return day - dt.timedelta(days=day.weekday())


@dataclass(frozen=True, order=True)
class Shift:
    """A continuous block of work on one day, in minutes since midnight."""

    start: int
    end: int

    @classmethod
    def of(cls, item: Assignment | ShiftType) -> Shift:
        return cls(to_minutes(item.start), to_minutes(item.end))

    @property
    def minutes(self) -> int:
        return self.end - self.start

    @property
    def family(self) -> Family:
        return family_of(self.start)

    def covers_hour(self, hour: int) -> bool:
        return self.start <= hour * 60 and (hour + 1) * 60 <= self.end

    @property
    def label(self) -> str:
        return (
            f"{self.start // 60:02d}:{self.start % 60:02d}-{self.end // 60:02d}:{self.end % 60:02d}"
        )


def rest_minutes(earlier: Shift, earlier_day: dt.date, later: Shift, later_day: dt.date) -> int:
    return (later_day - earlier_day).days * 24 * 60 + later.start - earlier.end


@dataclass
class Context:
    inp: SolverInput
    employees: dict[str, Employee] = field(init=False)

    def __post_init__(self) -> None:
        self.employees = {e.id: e for e in self.inp.employees}

    # ------------------------------------------------------------------ calendar

    @property
    def dates(self) -> list[dt.date]:
        return self.inp.dates

    @cached_property
    def date_set(self) -> frozenset[dt.date]:
        return frozenset(self.inp.dates)

    @cached_property
    def known_days(self) -> frozenset[dt.date]:
        """Days whose assignments are fully known: planning dates plus complete history."""
        days = set(self.inp.dates)
        if self.inp.history_from is not None:
            day = self.inp.history_from
            while day < self.inp.dates[0]:
                days.add(day)
                day += DAY
        return frozenset(days)

    @cached_property
    def weeks(self) -> list[dt.date]:
        """Monday of every week that contains a planning date."""
        return sorted({week_start(d) for d in self.inp.dates})

    def week_days(self, monday: dt.date) -> list[dt.date]:
        return [monday + i * DAY for i in range(7)]

    def week_is_complete(self, monday: dt.date) -> bool:
        """True when every open day of the week is known, so day counts are exact."""
        return all(d in self.known_days for d in self.week_days(monday) if self.is_open(d))

    # ------------------------------------------------------------ opening hours

    @cached_property
    def _overrides(self) -> dict[dt.date, list[Slot] | None]:
        out: dict[dt.date, list[Slot] | None] = {}
        for o in self.inp.overrides:
            out[o.date] = [] if o.closed else o.slots
        return out

    def slots(self, day: dt.date) -> list[Slot]:
        override = self._overrides.get(day)
        if override is not None:
            return list(override)
        return list(self.inp.staffing_curve.get(day.weekday(), []))

    def is_open(self, day: dt.date) -> bool:
        return bool(self.slots(day))

    def open_hours(self, day: dt.date) -> frozenset[int]:
        return frozenset(s.hour for s in self.slots(day))

    def shift_fits_opening(self, day: dt.date, shift: Shift) -> bool:
        hours = self.open_hours(day)
        first, last = shift.start // 60, (shift.end - 1) // 60
        return all(h in hours for h in range(first, last + 1))

    def shift_types_on(self, day: dt.date) -> list[ShiftType]:
        return [
            t
            for t in self.inp.shift_types
            if day.weekday() in t.weekdays and self.shift_fits_opening(day, Shift.of(t))
        ]

    def floor_for(self, day: dt.date, slot: Slot) -> int | None:
        """Protected minimum for a slot, or None when the peak floor doesn't apply."""
        floor = self.inp.settings.peak_floor
        if floor is None or day.weekday() not in floor.weekdays:
            return None
        if not floor.from_hour <= slot.hour < floor.to_hour:
            return None
        return min(floor.min_staff, slot.min_staff)

    # ------------------------------------------------------------ availability

    @cached_property
    def rules_by_employee(self) -> dict[str, list[Rule]]:
        out: dict[str, list[Rule]] = defaultdict(list)
        for rule in self.inp.rules:
            out[rule.employee_id].append(rule)
        return out

    def rules(self, employee_id: str, *types: RuleType) -> list[Rule]:
        return [r for r in self.rules_by_employee.get(employee_id, []) if r.type in types]

    def on_leave(self, employee_id: str, day: dt.date) -> bool:
        return any(lv.employee_id == employee_id and lv.covers(day) for lv in self.inp.leave)

    def away(self, employee_id: str, day: dt.date) -> bool:
        """Unavailable but counted as a worked day (for example lent to another branch)."""
        return any(
            r.active_on(day) and bool(r.params.get("away", False))
            for r in self.rules(employee_id, RuleType.UNAVAILABLE_DATE)
        )

    def counted_weekdays(self) -> range:
        return range(self.inp.settings.leave_counting_basis)

    def required_days(self, employee_id: str, monday: dt.date) -> int:
        """Working days the contract asks for in this week, after leave and closures.

        Leave and closures reduce the count on Mon-Fri (or Mon-Sat with the 6-day basis).
        Away days are not subtracted here: they count as worked days instead.
        """
        employee = self.employees[employee_id]
        counted = set(self.counted_weekdays())
        reduced = sum(
            1
            for day in self.week_days(monday)
            if day.weekday() in counted
            and not self.away(employee_id, day)
            and (self.on_leave(employee_id, day) or not self.is_open(day))
        )
        return max(0, employee.days_per_week - reduced)

    def leave_days(self, employee_id: str) -> int:
        counted = set(self.counted_weekdays())
        return sum(
            1 for d in self.inp.dates if d.weekday() in counted and self.on_leave(employee_id, d)
        )

    # ------------------------------------------------------------------ history

    @cached_property
    def history(self) -> dict[tuple[str, dt.date], Shift]:
        return {(a.employee_id, a.date): Shift.of(a) for a in self.inp.history}

    @cached_property
    def previous(self) -> dict[tuple[str, dt.date], Assignment]:
        return {(a.employee_id, a.date): a for a in self.inp.previous}

    @cached_property
    def frozen_days(self) -> frozenset[dt.date]:
        frozen = {d for d in self.inp.frozen_dates if d in self.date_set}
        if self.inp.freeze_before is not None:
            frozen |= {d for d in self.inp.dates if d < self.inp.freeze_before}
        return frozenset(frozen)

    @cached_property
    def pins(self) -> dict[tuple[str, dt.date], Shift]:
        """Fixed assignments on non-frozen planning days: locks and PINNED_ASSIGNMENT rules."""
        out: dict[tuple[str, dt.date], Shift] = {}
        for a in self.inp.previous:
            if a.locked and a.date in self.date_set and a.date not in self.frozen_days:
                out[(a.employee_id, a.date)] = Shift.of(a)
        for rule in self.inp.rules:
            if rule.type is RuleType.PINNED_ASSIGNMENT:
                day = dt.date.fromisoformat(rule.params["date"])
                if day in self.date_set and day not in self.frozen_days:
                    out[(rule.employee_id, day)] = Shift(
                        to_minutes(rule.params["start"]), to_minutes(rule.params["end"])
                    )
        return out


def assignments_by_key(items: Iterable[Assignment]) -> dict[tuple[str, dt.date], list[Assignment]]:
    out: dict[tuple[str, dt.date], list[Assignment]] = defaultdict(list)
    for a in items:
        out[(a.employee_id, a.date)].append(a)
    return out


PRIORITY_ORDER = {Priority.LOW: 0, Priority.NORMAL: 1, Priority.PEAK: 2}
