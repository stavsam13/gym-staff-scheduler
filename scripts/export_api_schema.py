"""Write the API's JSON Schema and the mock API's seed data for the frontend.

- ``frontend/src/api/schema.json``: JSON Schema of every request and response body.
- ``frontend/src/mocks/seed.json``: the default gym (settings, shift types, staffing
  curve) plus the 15 fake trainers, so the mock API starts like a seeded backend, and
  the Greek public holidays of the years around now (computed in Python only).
- ``frontend/src/api/rule-defaults.json``: which rule types are hard by default.

The frontend generates ``types.gen.ts`` from it (``pnpm api-types``), so the React app
and the Lambda share one schema: the Pydantic models. Run ``make api-types`` after
changing a model; a test fails while the committed files are out of date.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel
from pydantic.json_schema import JsonSchemaMode, models_json_schema
from scheduler_backend import models as m
from scheduler_backend.holidays import public_holidays
from scheduler_solver.defaults import default_shift_types, default_staffing_curve
from scheduler_solver.samples import STAFF
from scheduler_solver.schema import DEFAULT_HARD, Rule, Settings, ShiftType, Slot

FRONTEND = Path(__file__).resolve().parents[1] / "frontend" / "src"
OUT = FRONTEND / "api" / "schema.json"
SEED_OUT = FRONTEND / "mocks" / "seed.json"
RULES_OUT = FRONTEND / "api" / "rule-defaults.json"
HOLIDAY_YEARS = range(2025, 2036)
"""Fixed so the committed seed doesn't change with the clock."""

# What the API returns (and what PUT routes take back whole).
RESPONSES: list[type[BaseModel]] = [
    Settings,
    ShiftType,
    Slot,
    Rule,
    m.Employee,
    m.LeaveRecord,
    m.OverrideRecord,
    m.LeaveBalance,
    m.PublicHoliday,
    m.StaffingCurve,
    m.PlanVersion,
    m.PlanIndex,
    m.PlanDiff,
    m.CoverResponse,
    m.DropResponse,
    m.ValidationResult,
    m.Publication,
    m.Job,
    m.JobAccepted,
    m.HistoryWeek,
    m.ImportPreview,
    m.ImportResult,
]
# Request bodies with optional fields.
REQUESTS: list[type[BaseModel]] = [
    m.EmployeeQuickAdd,
    m.PlanEdit,
    m.GenerateRequest,
    m.ReplanRequest,
    m.CoverRequest,
    m.CoverCheck,
    m.DropCheck,
    m.ImportCommit,
]


def build() -> dict[str, Any]:
    items: list[tuple[type[BaseModel], JsonSchemaMode]] = [
        *((model, "serialization") for model in RESPONSES),
        *((model, "validation") for model in REQUESTS),
    ]
    _, schema = models_json_schema(items, by_alias=True, title="GymSchedulerApi")
    stripped: dict[str, Any] = _strip_field_titles(schema)
    return stripped


def _strip_field_titles(node: Any, *, is_def: bool = False) -> Any:
    """Keep model titles only: field titles would become stray TypeScript aliases."""
    if isinstance(node, list):
        return [_strip_field_titles(x) for x in node]
    if not isinstance(node, dict):
        return node
    out = {}
    for key, value in node.items():
        if key == "title" and not is_def:
            continue
        if key == "$defs":
            out[key] = {name: _strip_field_titles(d, is_def=True) for name, d in value.items()}
        elif key == "properties":
            out[key] = {name: _strip_field_titles(p) for name, p in value.items()}
        else:
            out[key] = _strip_field_titles(value)
    return out


def seed() -> dict[str, Any]:
    def dump(model: BaseModel) -> Any:
        return model.model_dump(mode="json", by_alias=True)

    curve = m.StaffingCurve(weekdays=default_staffing_curve())
    return {
        "settings": dump(Settings()),
        "shiftTypes": [dump(st) for st in default_shift_types()],
        "staffingCurve": dump(curve)["weekdays"],
        "employees": [dump(m.Employee(id=i, name=n, contract_hours=h)) for i, n, h in STAFF],
        "holidays": {str(year): [dump(h) for h in public_holidays(year)] for year in HOLIDAY_YEARS},
    }


def _json(value: Any) -> str:
    return json.dumps(value, indent=2, ensure_ascii=False, sort_keys=True) + "\n"


def outputs() -> dict[Path, str]:
    hard = {t.value: is_hard for t, is_hard in DEFAULT_HARD.items()}
    return {OUT: _json(build()), SEED_OUT: _json(seed()), RULES_OUT: _json(hard)}


def main(argv: list[str]) -> int:
    stale = [p for p, text in outputs().items() if not p.exists() or p.read_text("utf-8") != text]
    if "--check" in argv:
        for path in stale:
            print(f"{path} is out of date: run `make api-types`", file=sys.stderr)
        return 1 if stale else 0
    for path, text in outputs().items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
