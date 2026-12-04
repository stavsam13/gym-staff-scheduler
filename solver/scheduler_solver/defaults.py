"""Seed data observed in the manager's sheets (PRD FR-4 to FR-6).

Also used by the backend to seed a new gym in Phase 2.
"""

from __future__ import annotations

from scheduler_solver.schema import Priority, ShiftType, Slot

WEEKDAYS = [0, 1, 2, 3, 4]
SATURDAY = [5]


def default_shift_types() -> list[ShiftType]:
    rows = [
        # 8h
        ("m07", "07-15", "07:00", "15:00", WEEKDAYS),
        ("m08", "08-16", "08:00", "16:00", WEEKDAYS),
        ("b13", "13-21", "13:00", "21:00", WEEKDAYS),
        ("n15", "15-23", "15:00", "23:00", WEEKDAYS),
        ("sat8", "Sat 10-18", "10:00", "18:00", SATURDAY),
        # 7h
        ("m08s", "08-15", "08:00", "15:00", WEEKDAYS),
        ("b14", "14-21", "14:00", "21:00", WEEKDAYS),
        ("n16", "16-23", "16:00", "23:00", WEEKDAYS),
        # 6h
        ("n16s", "16-22", "16:00", "22:00", WEEKDAYS),
        ("n17", "17-23", "17:00", "23:00", WEEKDAYS),
    ]
    return [ShiftType(id=i, name=n, start=s, end=e, weekdays=d) for i, n, s, e, d in rows]


def default_weekday_curve() -> list[Slot]:
    """07:00 3 · 08:00-15:00 6 · 15:00-21:00 7 · 21:00 6 · 22:00 5 (98 person-hours)."""
    slots = [Slot(hour=7, min_staff=3, priority=Priority.LOW)]
    slots += [Slot(hour=h, min_staff=6) for h in range(8, 15)]
    slots += [Slot(hour=h, min_staff=7, priority=Priority.PEAK) for h in range(15, 21)]
    slots += [Slot(hour=21, min_staff=6), Slot(hour=22, min_staff=5, priority=Priority.LOW)]
    return slots


def default_saturday_curve() -> list[Slot]:
    return [Slot(hour=h, min_staff=5) for h in range(10, 18)]


def default_staffing_curve() -> dict[int, list[Slot]]:
    curve = {d: default_weekday_curve() for d in WEEKDAYS}
    curve[5] = default_saturday_curve()
    return curve
