"""Best-effort reader for the manager's weekly roster sheet (PRD §6.9, FR-31 to FR-33).

The layout it understands is the one he uses today:

- one block per weekday, laid out side by side (three blocks per row of blocks);
- each block has a header with the weekday name and the date, then one row per hour
  (``7:30 - 8:30``, ``08:00 - 09:00`` … ``22:00 - 23:00``) in its first column;
- names in the cells to the right: a person works the hours whose rows hold their name;
- a side column per block with notes: ``ΑΔΕΙΑ <name>`` (leave), ``ΡΕΠΟ <name>`` (day
  off), or a name with its hours in the cell below (``8:00 - 16:00``) for someone who is
  not drawn in the hourly grid.

Nothing here touches AWS, the database or the logs: the file is read from bytes in
memory and only the preview leaves this module. Cells that can't be read are reported
as skipped, never silently dropped (FR-32).
"""

from __future__ import annotations

import datetime as dt
import io
import re
import unicodedata
import zipfile
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet
from scheduler_solver.checker import check
from scheduler_solver.schema import (
    Assignment,
    Employee,
    Family,
    Leave,
    RuleType,
    Settings,
    ShiftType,
    Slot,
    SolverInput,
    family_of,
)

from scheduler_backend.models import (
    ImportedDayOff,
    ImportedEmployee,
    ImportedLeave,
    ImportedShift,
    ImportPreview,
    ImportWarning,
    SkippedCell,
    SuggestedRule,
)

MAX_BYTES = 1_000_000
"""Uploads above 1 MB are refused (PRD §8.4)."""

ONE_WEEK_NOTE = (
    "Suggestions come from a single week, which is weak evidence: they are off by "
    "default, tick only the ones you know are true."
)
FIRST_ROW_NOTE = (
    "The first hourly row ({label}) is read as starting at {hour:02d}:00, like the 07:00 shifts."
)
DEFAULT_HOURS = 8
"""Contract hours assumed when checking the week for someone who never worked in it."""

_HM = r"(\d{1,2})(?:[:.](\d{2}))?"
_TIME_RANGE = re.compile(rf"^\s*{_HM}\s*[-\u2013\u2014]\s*{_HM}\s*$")
_DATE_TEXT = re.compile(r"^\s*(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{2,4}))?\s*$")
_NOTE_WORDS = {"ΡΕΠΟ": "dayoff", "REPO": "dayoff", "ΑΔΕΙΑ": "leave", "ADEIA": "leave"}
_DIGIT = re.compile(r"\d")


class SheetError(ValueError):
    """The upload can't be read at all (not an .xlsx, too big, no week found)."""


# --------------------------------------------------------------------- helpers


def fold(text: str) -> str:
    """Upper-case without accents and with single spaces: ``maría`` -> ``MARIA``."""
    decomposed = unicodedata.normalize("NFD", text)
    bare = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(bare.upper().split())


def name_key(name: str) -> str:
    """How names are matched: case, accents and spacing are ignored."""
    return fold(name).casefold()


def _time_range(value: Any) -> tuple[int, int, int, int] | None:
    if not isinstance(value, str):
        return None
    m = _TIME_RANGE.match(value)
    if not m:
        return None
    h1, m1, h2, m2 = (int(g) if g else 0 for g in m.groups())
    if not (0 <= h1 <= 24 and 0 <= h2 <= 24 and m1 < 60 and m2 < 60):
        return None
    return h1, m1, h2, m2


def _as_date(value: Any, year_hint: int | None) -> dt.date | None:
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    if isinstance(value, str):
        m = _DATE_TEXT.match(value)
        if m:
            day, month = int(m.group(1)), int(m.group(2))
            year = int(m.group(3)) if m.group(3) else year_hint
            if year is None:
                return None
            if year < 100:
                year += 2000
            try:
                return dt.date(year, month, day)
            except ValueError:
                return None
    return None


def _note(value: Any) -> tuple[str, str] | None:
    """``ΑΔΕΙΑ Μαρία`` -> ("leave", "Μαρία")."""
    if not isinstance(value, str):
        return None
    words = value.split()
    if len(words) < 2:
        return None
    kind = _NOTE_WORDS.get(fold(words[0]))
    return (kind, " ".join(words[1:])) if kind else None


def _clean_name(value: Any) -> str | None:
    """A cell that holds a person's name, or ``None`` when it doesn't look like one."""
    if not isinstance(value, str):
        return None
    name = " ".join(value.split())
    if not name or _DIGIT.search(name) or len(name) > 80:
        return None
    return name


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


# --------------------------------------------------------------------- parsing


@dataclass
class _Block:
    date: dt.date
    header_row: int
    time_col: int
    last_col: int
    hour_rows: dict[int, int]  # row -> hour the row starts at
    first_label: str
    end_row: int


@dataclass
class ParsedWeek:
    """What was read from the sheet, before matching against stored employees."""

    sheet: str
    dates: list[dt.date]
    names: dict[str, str] = field(default_factory=dict)  # key -> name as first written
    hours: dict[tuple[str, dt.date], set[int]] = field(default_factory=dict)
    side_shifts: dict[tuple[str, dt.date], tuple[int, int]] = field(default_factory=dict)
    leave: set[tuple[str, dt.date]] = field(default_factory=set)
    days_off: set[tuple[str, dt.date]] = field(default_factory=set)
    skipped: list[SkippedCell] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def person(self, raw: str) -> str:
        key = name_key(raw)
        self.names.setdefault(key, raw)
        return key

    def skip(self, row: int, col: int, reason: str) -> None:
        self.skipped.append(SkippedCell(cell=f"{get_column_letter(col)}{row}", reason=reason))

    def shifts(self) -> list[ImportedShift]:
        """One continuous shift per person and day (the longest run of hours)."""
        out: dict[tuple[str, dt.date], tuple[int, int]] = {}
        for (key, day), hours in self.hours.items():
            runs: list[tuple[int, int]] = []
            for h in sorted(hours):
                if runs and runs[-1][1] == h:
                    runs[-1] = (runs[-1][0], h + 1)
                else:
                    runs.append((h, h + 1))
            best = max(runs, key=lambda r: (r[1] - r[0], -r[0]))
            out[(key, day)] = (best[0] * 60, best[1] * 60)
        for slot, span in self.side_shifts.items():
            out.setdefault(slot, span)
        return [
            ImportedShift(employee_key=key, date=day, start=_hhmm(s), end=_hhmm(e))
            for (key, day), (s, e) in sorted(out.items(), key=lambda kv: (kv[0][1], kv[0][0]))
        ]


def _cells(ws: Worksheet) -> dict[tuple[int, int], Any]:
    grid: dict[tuple[int, int], Any] = {}
    for row in ws.iter_rows():
        for cell in row:
            value = cell.value
            if value is None or (isinstance(value, str) and not value.strip()):
                continue
            if cell.row is not None and cell.column is not None:
                grid[(cell.row, cell.column)] = value
    return grid


def _blocks(grid: dict[tuple[int, int], Any]) -> list[_Block]:
    year_hint = next((v.year for v in grid.values() if isinstance(v, dt.date | dt.datetime)), None)
    max_row = max((r for r, _ in grid), default=0)
    max_col = max((c for _, c in grid), default=0)

    found: list[tuple[int, int, dt.date]] = []  # header row, time column, date
    for (r, c), value in sorted(grid.items()):
        day = _as_date(value, year_hint)
        if day is None:
            continue
        for tc in range(c - 1, max(c - 4, 0), -1):  # time labels sit just left of it
            if any(_time_range(grid.get((r + k, tc))) for k in (1, 2, 3)):
                found.append((r, tc, day))
                break

    blocks: list[_Block] = []
    for r, tc, day in found:
        same_band = sorted(t for rr, t, _ in found if rr == r and t > tc)
        last_col = (same_band[0] - 1) if same_band else max_col
        next_header = min((rr for rr, _, _ in found if rr > r), default=max_row + 1)
        hour_rows: dict[int, int] = {}
        first_label = ""
        for row in range(r + 1, next_header):
            label = grid.get((row, tc))
            span = _time_range(label)
            if span:
                hour_rows[row] = span[0]
                first_label = first_label or str(label).strip()
        if hour_rows:
            blocks.append(_Block(day, r, tc, last_col, hour_rows, first_label, next_header - 1))
    return blocks


def _side_offsets(grid: dict[tuple[int, int], Any], blocks: list[_Block]) -> set[int]:
    """Columns (relative to the time column) that hold notes rather than the grid."""
    offsets: set[int] = set()
    for b in blocks:
        for row in range(b.header_row + 1, b.end_row + 1):
            for col in range(b.time_col + 1, b.last_col + 1):
                value = grid.get((row, col))
                if _note(value) or _time_range(value):
                    offsets.add(col - b.time_col)
    return offsets


def parse_week(data: bytes) -> ParsedWeek:
    """Read one weekly sheet. Raises ``SheetError`` when no week can be found."""
    if len(data) > MAX_BYTES:
        raise SheetError("the file is larger than 1 MB")
    try:
        wb = load_workbook(io.BytesIO(data), data_only=True, read_only=False)
    except (zipfile.BadZipFile, KeyError, OSError, ValueError):
        raise SheetError("this is not an Excel .xlsx file") from None

    sheets = [wb.active, *[ws for ws in wb.worksheets if ws is not wb.active]]
    for ws in sheets:
        if not isinstance(ws, Worksheet):
            continue
        grid = _cells(ws)
        blocks = _blocks(grid)
        if blocks:
            return _read(ws.title, grid, blocks)
    raise SheetError("no week found: expected day blocks with a date in the header and hourly rows")


def _read(sheet: str, grid: dict[tuple[int, int], Any], blocks: list[_Block]) -> ParsedWeek:
    dates = sorted({b.date for b in blocks})
    week = ParsedWeek(sheet=sheet, dates=dates)
    side = _side_offsets(grid, blocks)
    used: set[tuple[int, int]] = set()

    first = min(blocks, key=lambda b: (b.date, b.header_row))
    first_span = _time_range(first.first_label)
    if first_span:
        h, m, *_ = first_span
        if m:
            week.notes.append(FIRST_ROW_NOTE.format(label=first.first_label, hour=h))

    for b in blocks:
        used.update((b.header_row, c) for c in range(b.time_col, b.last_col + 1))
        for row, hour in b.hour_rows.items():
            used.add((row, b.time_col))
            seen: set[str] = set()
            for col in range(b.time_col + 1, b.last_col + 1):
                if col - b.time_col in side or (row, col) not in grid:
                    continue
                used.add((row, col))
                value = grid[(row, col)]
                name = _clean_name(value)
                if name is None:
                    week.skip(row, col, "not a name")
                    continue
                key = week.person(name)
                if key in seen:
                    continue
                seen.add(key)
                week.hours.setdefault((key, b.date), set()).add(hour)

        for offset in sorted(side):
            col = b.time_col + offset
            pending: tuple[int, str] | None = None  # a name waiting for its hours below

            def drop_pending(col: int = col) -> None:
                nonlocal pending
                if pending:
                    week.skip(pending[0], col, "name without hours below it")
                pending = None

            for row in range(b.header_row + 1, b.end_row + 1):
                value = grid.get((row, col))
                if value is None:
                    continue
                used.add((row, col))
                note, span, name = _note(value), _time_range(value), _clean_name(value)
                if note:
                    drop_pending()
                    kind, raw = note
                    who = _clean_name(raw)
                    if who is None:
                        week.skip(row, col, "note without a readable name")
                    else:
                        (week.leave if kind == "leave" else week.days_off).add(
                            (week.person(who), b.date)
                        )
                elif span:
                    if pending is None:
                        week.skip(row, col, "hours without a name above them")
                        continue
                    h1, m1, h2, m2 = span
                    start, end = h1 * 60 + m1, h2 * 60 + m2
                    if end <= start:
                        week.skip(row, col, "hours end before they start")
                    else:
                        week.side_shifts[(week.person(pending[1]), b.date)] = (start, end)
                    pending = None
                elif name is not None:
                    drop_pending()
                    pending = (row, name)
                else:
                    drop_pending()
                    week.skip(row, col, "not a name or a note")
            drop_pending()

        for row in range(b.header_row + 1, b.end_row + 1):
            if row in b.hour_rows:
                continue
            for col in range(b.time_col, b.last_col + 1):
                if (row, col) in grid and (row, col) not in used and col - b.time_col not in side:
                    used.add((row, col))
                    week.skip(row, col, "outside the hourly rows")

    for (key, day), hours in week.hours.items():
        ordered = sorted(hours)
        if ordered[-1] - ordered[0] + 1 != len(ordered):
            week.notes.append(
                f"{week.names[key]} on {day:%d/%m}: the hours are not continuous; the "
                "longest stretch was kept"
            )
    return week


# --------------------------------------------------------------------- preview


def _merge_days(days: Iterable[dt.date]) -> list[tuple[dt.date, dt.date]]:
    """Group dates into ranges; a Sunday in between does not break a range."""
    ranges: list[tuple[dt.date, dt.date]] = []
    for day in sorted(set(days)):
        if ranges:
            start, end = ranges[-1]
            gap = (day - end).days
            if gap == 1 or (gap == 2 and (end + dt.timedelta(days=1)).weekday() == 6):
                ranges[-1] = (start, day)
                continue
        ranges.append((day, day))
    return ranges


def _usual_length(shifts: list[ImportedShift]) -> int | None:
    lengths = Counter((_minutes(s.end) - _minutes(s.start)) // 60 for s in shifts)
    if not lengths:
        return None
    best = max(lengths.items(), key=lambda kv: (kv[1], kv[0]))[0]
    return min(max(best, 1), 12)


def build_preview(
    week: ParsedWeek,
    existing: Iterable[Any],
    *,
    shift_types: list[ShiftType],
    staffing_curve: dict[int, list[Slot]],
    settings: Settings,
) -> ImportPreview:
    """Match names to stored employees, infer hours, and check the week (FR-31)."""
    by_key = {name_key(e.name): e for e in existing}
    shifts = week.shifts()
    per_person: dict[str, list[ImportedShift]] = defaultdict(list)
    for s in shifts:
        per_person[s.employee_key].append(s)

    employees: list[ImportedEmployee] = []
    for key, name in sorted(week.names.items(), key=lambda kv: kv[1]):
        match = by_key.get(key)
        inferred = _usual_length(per_person[key])
        employees.append(
            ImportedEmployee(
                key=key,
                name=match.name if match else name,
                contract_hours=match.contract_hours if match else inferred,
                shifts=len(per_person[key]),
                existing_id=match.id if match else None,
            )
        )

    leave_by_person: dict[str, list[dt.date]] = defaultdict(list)
    for key, day in week.leave:
        leave_by_person[key].append(day)
    leave = [
        ImportedLeave(employee_key=key, start=a, end=b)
        for key in sorted(leave_by_person)
        for a, b in _merge_days(leave_by_person[key])
    ]
    days_off = [
        ImportedDayOff(employee_key=k, date=d)
        for k, d in sorted(week.days_off, key=lambda x: (x[1], x[0]))
    ]

    return ImportPreview(
        sheet=week.sheet,
        dates=week.dates,
        employees=employees,
        history_week=shifts,
        leave=leave,
        days_off=days_off,
        suggested_rules=_suggest(employees, per_person),
        warnings=[
            *_possible_duplicates(employees),
            *_check_week(week, employees, shifts, leave, shift_types, staffing_curve, settings),
        ],
        skipped=week.skipped,
        notes=[*week.notes, ONE_WEEK_NOTE],
    )


def _possible_duplicates(employees: list[ImportedEmployee]) -> list[ImportWarning]:
    """``MARIA`` and ``MARIA K.`` in one sheet are probably the same person."""
    words = {e.key: set(e.key.replace(".", " ").split()) for e in employees}
    out = []
    for a in employees:
        for b in employees:
            if words[a.key] < words[b.key]:
                out.append(
                    ImportWarning(
                        code="POSSIBLE_DUPLICATE",
                        message=f"'{a.name}' and '{b.name}' may be the same person",
                        employee_key=a.key,
                    )
                )
    return out


def _suggest(
    employees: list[ImportedEmployee], per_person: dict[str, list[ImportedShift]]
) -> list[SuggestedRule]:
    """Patterns worth asking about. One week is weak evidence, so all are off by default."""
    out: list[SuggestedRule] = []
    for emp in employees:
        weekday_shifts = [s for s in per_person[emp.key] if s.date.weekday() < 5]
        if len(weekday_shifts) < 3:
            continue
        families = {family_of(_minutes(s.start)) for s in weekday_shifts}
        if len(families) != 1:
            continue
        family = families.pop()
        spans = sorted({f"{s.start[:2]}-{s.end[:2]}" for s in weekday_shifts})
        label = "mornings" if family is Family.MORNING else "nights"
        out.append(
            SuggestedRule(
                employee_key=emp.key,
                type=RuleType.FAMILY_ONLY,
                params={"family": family.value},
                message=(
                    f"{emp.name} only worked {label} ({', '.join(spans)}) this week: "
                    f"add '{label} only'?"
                ),
            )
        )
    return out


def _check_week(
    week: ParsedWeek,
    employees: list[ImportedEmployee],
    shifts: list[ImportedShift],
    leave: list[ImportedLeave],
    shift_types: list[ShiftType],
    staffing_curve: dict[int, list[Slot]],
    settings: Settings,
) -> list[ImportWarning]:
    """Run the rule checker over the imported week. Information only (FR-31 step 5)."""
    inp = SolverInput(
        dates=week.dates,
        shift_types=shift_types,
        staffing_curve=staffing_curve,
        employees=[
            Employee(id=e.key, name=e.name, contract_hours=e.contract_hours or DEFAULT_HOURS)
            for e in employees
        ],
        leave=[Leave(employee_id=lv.employee_key, start=lv.start, end=lv.end) for lv in leave],
        settings=settings,
    )
    plan = [
        Assignment(date=s.date, employee_id=s.employee_key, start=s.start, end=s.end)
        for s in shifts
    ]
    report = check(inp, plan)
    warnings = [
        ImportWarning(code=v.code, message=v.message, employee_key=v.employee_id, date=v.date)
        for v in report.violations
        if v.code != "UNDERSTAFFED"
    ]
    if report.shortfalls:
        missing = sum(s.missing for s in report.shortfalls)
        warnings.append(
            ImportWarning(
                code="UNDERSTAFFED",
                message=(
                    f"{len(report.shortfalls)} hours were below the current minimum staffing "
                    f"({missing} person-hours short in total)"
                ),
            )
        )
    return warnings
