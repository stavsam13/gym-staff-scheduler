import datetime as dt

import pytest
from scheduler_backend.months import mondays, month_dates, month_of, previous_month


def test_planning_month_is_whole_weeks_starting_in_the_month() -> None:
    # December 2026: Tue 1st -> the week of Mon 30/11 belongs to November (D21)
    assert mondays("2026-12") == [dt.date(2026, 12, d) for d in (7, 14, 21, 28)]
    dates = month_dates("2026-12")
    assert dates[0] == dt.date(2026, 12, 7)
    assert dates[-1] == dt.date(2027, 1, 2)  # last week runs into January
    assert len(dates) == 24
    assert all(d.weekday() != 6 for d in dates)


def test_month_of_and_previous() -> None:
    assert month_of(dt.date(2027, 1, 2)) == "2026-12"
    assert month_of(dt.date(2026, 12, 1)) == "2026-11"
    assert previous_month("2027-01") == "2026-12"
    assert previous_month("2027-03") == "2027-02"


@pytest.mark.parametrize("bad", ["2027-13", "2027-1", "27-01", "abcd-ef"])
def test_bad_month(bad: str) -> None:
    with pytest.raises(ValueError):  # noqa: PT011
        month_dates(bad)
