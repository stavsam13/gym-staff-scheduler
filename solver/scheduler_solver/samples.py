"""Synthetic sample inputs with fake staff (PRD §12 Phase 1).

Used by the tests and written to ``solver/examples/`` by
``uv run python -m scheduler_solver.samples``.
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from scheduler_solver.defaults import default_shift_types, default_staffing_curve
from scheduler_solver.schema import Employee, Leave, LeaveType, Rule, RuleType, SolverInput

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"

# 15 fake trainers: 11 x 8h, 2 x 7h, 2 x 6h. "Manos" is the manager (PRD D3).
STAFF = [
    ("e01", "Manos", 8, ["manager", "senior"]),
    ("e02", "Daphne", 8, ["senior"]),
    ("e03", "Fotis", 8, []),
    ("e04", "Giorgos", 8, []),
    ("e05", "Ioanna", 8, ["senior"]),
    ("e06", "Kostas", 8, []),
    ("e07", "Nefeli", 8, []),
    ("e08", "Orestis", 8, []),
    ("e09", "Petros", 8, []),
    ("e10", "Alexis", 8, []),
    ("e11", "Eleni", 8, []),
    ("e12", "Lena", 7, []),
    ("e13", "Rena", 7, []),
    ("e14", "Stelios", 6, []),
    ("e15", "Thalia", 6, []),
]


def employees(count: int = 15) -> list[Employee]:
    out = [Employee(id=i, name=n, contract_hours=h, tags=t) for i, n, h, t in STAFF]
    for k in range(len(out), count):  # extra fake 8h trainers for performance tests
        out.append(Employee(id=f"e{k + 1:02d}", name=f"Trainer {k + 1}", contract_hours=8))
    return out[:count]


def open_days(start: dt.date, end: dt.date) -> list[dt.date]:
    days = [start + dt.timedelta(days=i) for i in range((end - start).days + 1)]
    return [d for d in days if d.weekday() != 6]


def base_input(dates: list[dt.date], **extra: Any) -> SolverInput:
    return SolverInput(
        dates=dates,
        shift_types=default_shift_types(),
        staffing_curve=default_staffing_curve(),
        employees=employees(),
        **extra,
    )


def month_normal() -> SolverInput:
    """February 2027 (4 full weeks); one 6h trainer on leave in week 2.

    With all 15 trainers a week has 570 person-hours for 530 needed. One 8h trainer
    on leave leaves exactly zero slack (see ``week_one_8h_out``), so the "normal"
    month uses a 6h trainer's leave.
    """
    return base_input(
        open_days(dt.date(2027, 2, 1), dt.date(2027, 2, 27)),
        leave=[Leave(employee_id="e15", start=dt.date(2027, 2, 8), end=dt.date(2027, 2, 13))],
    )


def week_one_8h_out() -> SolverInput:
    """One week with one 8h trainer on leave: 530 person-hours for 530 needed."""
    return base_input(
        open_days(dt.date(2027, 2, 8), dt.date(2027, 2, 13)),
        leave=[Leave(employee_id="e06", start=dt.date(2027, 2, 8), end=dt.date(2027, 2, 13))],
    )


def week_two_out() -> SolverInput:
    """One week with two 8h trainers on leave: capacity is below demand."""
    return base_input(
        open_days(dt.date(2027, 2, 1), dt.date(2027, 2, 6)),
        leave=[
            Leave(employee_id="e06", start=dt.date(2027, 2, 1), end=dt.date(2027, 2, 6)),
            Leave(
                employee_id="e10",
                start=dt.date(2027, 2, 1),
                end=dt.date(2027, 2, 6),
                type=LeaveType.SICK,
            ),
        ],
    )


def week_limitations() -> SolverInput:
    """One week exercising per-trainer limitations."""
    rules = [
        Rule(id="r1", type=RuleType.FAMILY_ONLY, employee_id="e13", params={"family": "morning"}),
        Rule(id="r2", type=RuleType.NEVER_WEEKDAY, employee_id="e03", params={"weekdays": [5]}),
        Rule(id="r3", type=RuleType.NOT_WITH, employee_id="e07", params={"otherEmployeeId": "e09"}),
        Rule(
            id="r4",
            type=RuleType.ALLOWED_SHIFTS,
            employee_id="e15",
            params={"shifts": ["16:00-22:00"]},
        ),
        Rule.model_validate(
            {"id": "r5", "type": "UNAVAILABLE_DATE", "employeeId": "e04", "from": "2027-02-03"}
        ),
        Rule(
            id="r6",
            type=RuleType.PINNED_ASSIGNMENT,
            employee_id="e01",
            params={"date": "2027-02-04", "start": "08:00", "end": "16:00"},
        ),
        Rule(
            id="r7",
            type=RuleType.PREFER_FAMILY,
            employee_id="e11",
            params={"family": "night"},
            weight=20,
        ),
        Rule(id="r8", type=RuleType.MAX_NIGHTS_WEEK, employee_id="e02", params={"max": 2}),
    ]
    return base_input(open_days(dt.date(2027, 2, 1), dt.date(2027, 2, 6)), rules=rules)


def write(name: str, doc: SolverInput) -> None:
    data = doc.model_dump(mode="json", by_alias=True, exclude_defaults=True)
    (EXAMPLES / name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def main() -> None:
    write("month_normal.json", month_normal())
    write("week_one_8h_out.json", week_one_8h_out())
    write("week_two_out.json", week_two_out())
    write("week_limitations.json", week_limitations())


if __name__ == "__main__":
    main()
