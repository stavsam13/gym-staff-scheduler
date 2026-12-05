"""Synthetic weekly sheets in the manager's layout, with fake names only (FR-33).

Layout: two bands of three day blocks (Mon-Wed on top, Thu-Sat below). Each block is
12 columns wide: the hour labels, eight name columns, a gap, the notes column and a
gap. The header row holds the weekday name and the date; the 16 hourly rows below it
run from ``7:30 - 8:30`` to ``22:00 - 23:00``.
"""

from __future__ import annotations

import datetime as dt
import io
from dataclasses import dataclass, field

from openpyxl import Workbook

DAY_NAMES = ["ΔΕΥΤΕΡΑ", "ΤΡΙΤΗ", "ΤΕΤΑΡΤΗ", "ΠΕΜΠΤΗ", "ΠΑΡΑΣΚΕΥΗ", "ΣΑΒΒΑΤΟ"]
BLOCK_WIDTH = 12
BAND_ROWS = 18
NOTES_OFFSET = 10
HOURS = list(range(7, 23))


def hour_label(hour: int) -> str:
    return "7:30 - 8:30" if hour == 7 else f"{hour:02d}:00 - {hour + 1:02d}:00"


@dataclass
class Day:
    shifts: list[tuple[str, int, int]] = field(default_factory=list)
    """(name, start hour, end hour) drawn in the hourly grid."""
    notes: list[str] = field(default_factory=list)
    """Cells of the notes column from the top, e.g. ``ΑΔΕΙΑ Name``, a name, ``8:00 - 16:00``."""
    extra: dict[tuple[int, int], str | int] = field(default_factory=dict)
    """(hour row index from 0, name column from 0) -> raw value, for odd cells."""


def make_sheet(monday: dt.date, days: dict[int, Day], *, title: str = "week") -> bytes:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = title
    for weekday in range(6):
        band, pos = divmod(weekday, 3)
        top = 1 + band * BAND_ROWS
        left = 1 + pos * BLOCK_WIDTH
        ws.cell(top, left + 1, DAY_NAMES[weekday])
        ws.cell(top, left + 2, dt.datetime.combine(monday + dt.timedelta(days=weekday), dt.time()))
        for i, hour in enumerate(HOURS):
            ws.cell(top + 2 + i, left, hour_label(hour))
        day = days.get(weekday, Day())
        for col, (name, start, end) in enumerate(day.shifts):
            assert col < 8, "at most eight people per day block"
            for hour in range(start, end):
                ws.cell(top + 2 + HOURS.index(hour), left + 1 + col, name)
        for i, text in enumerate(day.notes):
            ws.cell(top + 3 + i, left + NOTES_OFFSET, text)
        for (row, col), value in day.extra.items():
            ws.cell(top + 2 + row, left + 1 + col, value)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


MONDAY = dt.date(2027, 1, 4)

# Fake staff: name -> contract hours.
STAFF = {
    "ΑΛΦΑ": 8,
    "ΒΗΤΑ": 8,
    "ΓΑΜΜΑ": 8,
    "ΔΕΛΤΑ": 8,
    "ΕΨΙΛΟΝ": 7,
    "ΖΗΤΑ": 6,
}


def normal_week(monday: dt.date = MONDAY) -> bytes:
    """Five working days each; ΔΕΛΤΑ on leave Mon-Tue; ΕΨΙΛΟΝ off on Monday;
    the manager ΩΜΕΓΑ works 08-16 from the notes column on Monday."""
    days: dict[int, Day] = {}
    for weekday in range(5):
        shifts = [("ΑΛΦΑ", 7, 15), ("ΒΗΤΑ", 15, 23), ("ΓΑΜΜΑ", 8, 16)]
        if weekday >= 2:
            shifts.append(("ΔΕΛΤΑ", 15, 23))
        if weekday != 0:
            shifts.append(("ΕΨΙΛΟΝ", 8, 15))
        shifts.append(("ΖΗΤΑ", 17, 23))
        notes = []
        if weekday < 2:
            notes.append("ΑΔΕΙΑ ΔΕΛΤΑ")
        if weekday == 0:
            notes += ["ΡΕΠΟ ΕΨΙΛΟΝ", "ΩΜΕΓΑ", "8:00 - 16:00"]
        days[weekday] = Day(shifts=shifts, notes=notes)
    days[5] = Day(shifts=[("ΔΕΛΤΑ", 10, 18), ("ΕΨΙΛΟΝ", 10, 17)])
    return make_sheet(monday, days)


def broken_week() -> bytes:
    """Mirrors the hand-made 07-12/12 week: a night then a morning (8h rest), a 6-day
    week, and a 7h trainer working 07-15."""
    days = {
        0: Day(shifts=[("ΑΛΦΑ", 15, 23), ("ΕΨΙΛΟΝ", 8, 15)]),
        1: Day(shifts=[("ΑΛΦΑ", 7, 15), ("ΕΨΙΛΟΝ", 8, 15)]),  # 8h rest for ΑΛΦΑ
        2: Day(shifts=[("ΑΛΦΑ", 7, 15), ("ΕΨΙΛΟΝ", 8, 15)]),
        3: Day(shifts=[("ΑΛΦΑ", 7, 15), ("ΕΨΙΛΟΝ", 7, 15)]),  # 8h on a 7h contract
        4: Day(shifts=[("ΑΛΦΑ", 7, 15), ("ΕΨΙΛΟΝ", 8, 15)]),
        5: Day(shifts=[("ΑΛΦΑ", 10, 18)]),  # sixth day
    }
    return make_sheet(MONDAY, days)
