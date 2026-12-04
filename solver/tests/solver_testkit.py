from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from scheduler_solver.schema import (
    Assignment,
    Employee,
    Settings,
    ShiftType,
    Slot,
    SolverInput,
)

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"

MON = dt.date(2027, 2, 1)
TUE = dt.date(2027, 2, 2)
WED = dt.date(2027, 2, 3)
SAT = dt.date(2027, 2, 6)


def day(offset: int) -> dt.date:
    return MON + dt.timedelta(days=offset)


def staff(count: int, hours: int = 8) -> list[Employee]:
    return [Employee(id=f"e{i}", name=f"E{i}", contract_hours=hours) for i in range(count)]


def curve(
    hours: range = range(7, 23), min_staff: int = 1, weekdays: range = range(6)
) -> dict[int, list[Slot]]:
    return {d: [Slot(hour=h, min_staff=min_staff) for h in hours] for d in weekdays}


MORNING = ShiftType(id="M", name="M", start="07:00", end="15:00", weekdays=[0, 1, 2, 3, 4, 5])
NIGHT = ShiftType(id="N", name="N", start="15:00", end="23:00", weekdays=[0, 1, 2, 3, 4, 5])


def tiny(
    dates: list[dt.date],
    employees: list[Employee] | None = None,
    staffing: dict[int, list[Slot]] | None = None,
    shift_types: list[ShiftType] | None = None,
    settings: dict[str, Any] | None = None,
    **extra: Any,
) -> SolverInput:
    """A small instance that solves to optimality in well under a second."""
    base: dict[str, Any] = {
        "time_limit_seconds": 10,
        "num_workers": 4,
        "fair_saturdays": False,
        "balance_families": False,
        "peak_floor": None,
    }
    base.update(settings or {})
    return SolverInput(
        dates=dates,
        employees=employees if employees is not None else staff(2),
        staffing_curve=staffing if staffing is not None else curve(),
        shift_types=shift_types if shift_types is not None else [MORNING, NIGHT],
        settings=Settings(**base),
        **extra,
    )


def a(
    employee: str, when: dt.date, start: str = "07:00", end: str = "15:00", **kw: Any
) -> Assignment:
    return Assignment(employee_id=employee, date=when, start=start, end=end, **kw)


def load_example(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((EXAMPLES / name).read_text(encoding="utf-8"))
    return data


def shifts_of(result_assignments: list[Assignment], employee: str) -> dict[dt.date, str]:
    return {x.date: x.label for x in result_assignments if x.employee_id == employee}
