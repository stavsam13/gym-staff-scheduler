"""Greek public holidays, including the ones that move with Orthodox Easter.

The app never closes the gym on its own: the manager decides per holiday (closed, or
different hours) and that becomes a date override (FR-7). Holidays also don't count as
annual-leave days when they fall inside a leave period (Greek practice).
"""

from __future__ import annotations

import datetime as dt
from functools import cache

from scheduler_backend.models import PublicHoliday

FIRST_YEAR, LAST_YEAR = 1900, 2099
"""The Julian-to-Gregorian offset used below (13 days) holds for these years."""

LABOUR_DAY_NOTE = (
    "May 1 falls in Holy Week or on Easter Monday this year, so the government usually "
    "moves the holiday to a later date. Check the official announcement."
)

# (month, day, English name, Greek name)
_FIXED = [
    (1, 1, "New Year's Day", "Πρωτοχρονιά"),
    (1, 6, "Epiphany", "Θεοφάνεια"),
    (3, 25, "Independence Day", "25η Μαρτίου"),
    (5, 1, "Labour Day", "Πρωτομαγιά"),
    (8, 15, "Assumption of Mary", "Κοίμηση της Θεοτόκου"),
    (10, 28, "Ochi Day", "28η Οκτωβρίου"),
    (12, 25, "Christmas Day", "Χριστούγεννα"),
    (12, 26, "Synaxis of the Mother of God", "Σύναξη της Θεοτόκου"),
]

# (days from Orthodox Easter Sunday, English name, Greek name)
_MOVEABLE = [
    (-48, "Clean Monday", "Καθαρά Δευτέρα"),
    (-2, "Good Friday", "Μεγάλη Παρασκευή"),
    (0, "Easter Sunday", "Κυριακή του Πάσχα"),
    (1, "Easter Monday", "Δευτέρα του Πάσχα"),
    (50, "Whit Monday", "Αγίου Πνεύματος"),
]


def orthodox_easter(year: int) -> dt.date:
    """Orthodox Easter Sunday (Meeus' Julian algorithm, shifted to the Gregorian calendar)."""
    if not FIRST_YEAR <= year <= LAST_YEAR:
        raise ValueError(f"year must be between {FIRST_YEAR} and {LAST_YEAR}")
    a, b, c = year % 4, year % 7, year % 19
    d = (19 * c + 15) % 30
    e = (2 * a + 4 * b - d + 34) % 7
    month, day = divmod(d + e + 114, 31)
    return dt.date(year, month, day + 1) + dt.timedelta(days=13)


@cache
def public_holidays(year: int) -> tuple[PublicHoliday, ...]:
    """Every national public holiday of ``year``, in date order."""
    easter = orthodox_easter(year)
    out = [
        PublicHoliday(date=easter + dt.timedelta(days=offset), name=name, local_name=local)
        for offset, name, local in _MOVEABLE
    ]
    for month, day, name, local in _FIXED:
        date = dt.date(year, month, day)
        note = None
        if (month, day) == (5, 1) and -6 <= (date - easter).days <= 1:
            note = LABOUR_DAY_NOTE
        out.append(PublicHoliday(date=date, name=name, local_name=local, note=note))
    return tuple(sorted(out, key=lambda h: h.date))


def holiday_dates(start: dt.date, end: dt.date) -> set[dt.date]:
    """Public holidays between ``start`` and ``end``, both included."""
    return {
        h.date
        for year in range(start.year, end.year + 1)
        for h in public_holidays(year)
        if start <= h.date <= end
    }
