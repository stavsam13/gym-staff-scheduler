"""The Excel importer on synthetic sheets (fake names only, FR-33)."""

from __future__ import annotations

import datetime as dt
import io

import pytest
from openpyxl import Workbook
from scheduler_backend.excel_import import (
    MAX_BYTES,
    SheetError,
    build_preview,
    fold,
    name_key,
    parse_week,
)
from scheduler_backend.models import Employee, ImportPreview
from scheduler_solver.defaults import default_shift_types, default_staffing_curve
from scheduler_solver.schema import Settings
from sheet_factory import MONDAY, Day, broken_week, make_sheet, normal_week


def preview(data: bytes, existing: list[Employee] | None = None) -> ImportPreview:
    return build_preview(
        parse_week(data),
        existing or [],
        shift_types=default_shift_types(),
        staffing_curve=default_staffing_curve(),
        settings=Settings(),
    )


def by_name(p: ImportPreview) -> dict[str, str]:
    return {e.name: e.key for e in p.employees}


def test_names_match_without_case_or_accents() -> None:
    assert fold("  Μαρία   Κ. ") == "ΜΑΡΙΑ Κ."
    assert name_key("Μαρία") == name_key("ΜΑΡΙΑ")


def test_reads_the_week_people_and_shifts() -> None:
    p = preview(normal_week())
    assert p.dates == [MONDAY + dt.timedelta(days=i) for i in range(6)]
    keys = by_name(p)
    assert set(keys) == {"ΑΛΦΑ", "ΒΗΤΑ", "ΓΑΜΜΑ", "ΔΕΛΤΑ", "ΕΨΙΛΟΝ", "ΖΗΤΑ", "ΩΜΕΓΑ"}
    hours = {e.name: e.contract_hours for e in p.employees}
    assert hours == {
        "ΑΛΦΑ": 8,
        "ΒΗΤΑ": 8,
        "ΓΑΜΜΑ": 8,
        "ΔΕΛΤΑ": 8,
        "ΕΨΙΛΟΝ": 7,
        "ΖΗΤΑ": 6,
        "ΩΜΕΓΑ": 8,
    }
    shifts = {(s.employee_key, s.date): (s.start, s.end) for s in p.history_week}
    assert shifts[(keys["ΑΛΦΑ"], MONDAY)] == ("07:00", "15:00")  # 7:30 row starts at 07
    assert shifts[(keys["ΒΗΤΑ"], MONDAY)] == ("15:00", "23:00")
    assert shifts[(keys["ΔΕΛΤΑ"], MONDAY + dt.timedelta(days=5))] == ("10:00", "18:00")
    # the manager drawn in the notes column with his hours below the name
    assert shifts[(keys["ΩΜΕΓΑ"], MONDAY)] == ("08:00", "16:00")
    assert len(p.history_week) == 3 * 5 + 3 + 4 + 5 + 1 + 2
    assert p.skipped == []


def test_notes_become_leave_and_days_off() -> None:
    p = preview(normal_week())
    keys = by_name(p)
    assert [(lv.employee_key, lv.start, lv.end) for lv in p.leave] == [
        (keys["ΔΕΛΤΑ"], MONDAY, MONDAY + dt.timedelta(days=1))
    ]
    assert [(d.employee_key, d.date) for d in p.days_off] == [(keys["ΕΨΙΛΟΝ"], MONDAY)]


def test_first_row_and_one_week_notes() -> None:
    p = preview(normal_week())
    assert any("7:30 - 8:30" in n for n in p.notes)
    assert any("weak evidence" in n for n in p.notes)


def test_existing_employees_are_matched_not_duplicated() -> None:
    stored = Employee(id="e1", name="Άλφα", contract_hours=7)
    p = preview(normal_week(), [stored])
    alpha = next(e for e in p.employees if e.existing_id == "e1")
    assert (alpha.name, alpha.contract_hours) == ("Άλφα", 7)
    assert sum(e.existing_id is not None for e in p.employees) == 1


def test_suggests_family_only_for_one_sided_weeks() -> None:
    p = preview(normal_week())
    keys = by_name(p)
    suggested = {(r.employee_key, r.params["family"]) for r in p.suggested_rules}
    assert (keys["ΒΗΤΑ"], "night") in suggested
    assert (keys["ΑΛΦΑ"], "morning") in suggested
    assert (keys["ΖΗΤΑ"], "night") in suggested
    assert all(r.type == "FAMILY_ONLY" for r in p.suggested_rules)
    assert keys["ΩΜΕΓΑ"] not in {r.employee_key for r in p.suggested_rules}  # one day only


def test_broken_week_warnings() -> None:
    p = preview(broken_week())
    keys = by_name(p)
    found = {(w.code, w.employee_key) for w in p.warnings if w.code != "UNDERSTAFFED"}
    assert ("MIN_REST", keys["ΑΛΦΑ"]) in found
    assert ("EXTRA_DAY", keys["ΑΛΦΑ"]) in found
    assert ("LENGTH_MISMATCH", keys["ΕΨΙΛΟΝ"]) in found
    assert any(w.code == "UNDERSTAFFED" for w in p.warnings)


def test_odd_cells_are_listed_as_skipped() -> None:
    days = {
        0: Day(
            shifts=[("ΑΛΦΑ", 7, 15)],
            notes=["ΒΗΤΑ", "ΡΕΠΟ 12", "9:00 - 10:00"],
            extra={(3, 5): 42, (4, 6): "Α1"},
        )
    }
    p = preview(make_sheet(MONDAY, days))
    reasons = {s.cell: s.reason for s in p.skipped}
    assert reasons["G6"] == "not a name"  # the number 42
    assert reasons["H7"] == "not a name"  # contains a digit
    assert reasons["K4"] == "name without hours below it"
    assert reasons["K5"] == "note without a readable name"
    assert reasons["K6"] == "hours without a name above them"
    assert {e.name for e in p.employees} == {"ΑΛΦΑ"}


def test_gaps_keep_the_longest_stretch() -> None:
    days = {0: Day(shifts=[("ΑΛΦΑ", 7, 15), ("ΑΛΦΑ", 18, 19)])}
    p = preview(make_sheet(MONDAY, days))
    assert [(s.start, s.end) for s in p.history_week] == [("07:00", "15:00")]
    assert any("not continuous" in n for n in p.notes)


def test_possible_duplicate_names() -> None:
    days = {0: Day(shifts=[("ΑΛΦΑ", 7, 15)]), 1: Day(shifts=[("ΑΛΦΑ Κ.", 7, 15)])}
    p = preview(make_sheet(MONDAY, days))
    assert [w.code for w in p.warnings if w.code == "POSSIBLE_DUPLICATE"] == ["POSSIBLE_DUPLICATE"]


def test_rejects_what_it_cannot_read() -> None:
    with pytest.raises(SheetError, match="not an Excel"):
        parse_week(b"name,hours\nA,8\n")
    with pytest.raises(SheetError, match="1 MB"):
        parse_week(b"x" * (MAX_BYTES + 1))
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws["A1"] = "just a list of names"
    out = io.BytesIO()
    wb.save(out)
    with pytest.raises(SheetError, match="no week found"):
        parse_week(out.getvalue())
