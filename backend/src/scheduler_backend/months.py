"""Planning months and weeks (PRD D21).

A planning month is the Mon-Sat weeks whose Monday falls in the calendar month, so a
week is never split between two months.
"""

from __future__ import annotations

import datetime as dt

ONE_DAY = dt.timedelta(days=1)


def parse_month(month: str) -> tuple[int, int]:
    if len(month) != 7 or month[4] != "-":
        raise ValueError(f"invalid month {month!r}, expected YYYY-MM")
    year, mon = int(month[:4]), int(month[5:])
    dt.date(year, mon, 1)  # raises on a bad month number
    return year, mon


def mondays(month: str) -> list[dt.date]:
    year, mon = parse_month(month)
    day = dt.date(year, mon, 1)
    day += dt.timedelta(days=(7 - day.weekday()) % 7)
    out = []
    while day.month == mon:
        out.append(day)
        day += dt.timedelta(days=7)
    return out


def week_dates(monday: dt.date) -> list[dt.date]:
    """Mon-Sat of the week starting ``monday`` (Sunday is always closed)."""
    return [monday + dt.timedelta(days=i) for i in range(6)]


def month_dates(month: str) -> list[dt.date]:
    return [d for monday in mondays(month) for d in week_dates(monday)]


def week_start(day: dt.date) -> dt.date:
    return day - dt.timedelta(days=day.weekday())


def month_of(day: dt.date) -> str:
    """The planning month that ``day`` belongs to."""
    return f"{week_start(day):%Y-%m}"


def previous_month(month: str) -> str:
    year, mon = parse_month(month)
    return f"{year - 1}-12" if mon == 1 else f"{year}-{mon - 1:02d}"
