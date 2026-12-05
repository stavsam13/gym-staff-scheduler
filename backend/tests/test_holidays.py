"""Greek public holidays and their effect on leave balances."""

from __future__ import annotations

import datetime as dt

import pytest
from backend_testkit import Env
from scheduler_backend.holidays import LABOUR_DAY_NOTE, orthodox_easter, public_holidays

D = dt.date


@pytest.mark.parametrize(
    ("year", "easter"),
    [
        (2021, D(2021, 5, 2)),
        (2024, D(2024, 5, 5)),
        (2025, D(2025, 4, 20)),
        (2026, D(2026, 4, 12)),
        (2027, D(2027, 5, 2)),
        (2028, D(2028, 4, 16)),
    ],
)
def test_orthodox_easter(year: int, easter: dt.date) -> None:
    assert orthodox_easter(year) == easter


def test_holidays_2026() -> None:
    days = {h.date: h.name for h in public_holidays(2026)}
    assert days == {
        D(2026, 1, 1): "New Year's Day",
        D(2026, 1, 6): "Epiphany",
        D(2026, 2, 23): "Clean Monday",
        D(2026, 3, 25): "Independence Day",
        D(2026, 4, 10): "Good Friday",
        D(2026, 4, 12): "Easter Sunday",
        D(2026, 4, 13): "Easter Monday",
        D(2026, 5, 1): "Labour Day",
        D(2026, 6, 1): "Whit Monday",
        D(2026, 8, 15): "Assumption of Mary",
        D(2026, 10, 28): "Ochi Day",
        D(2026, 12, 25): "Christmas Day",
        D(2026, 12, 26): "Synaxis of the Mother of God",
    }
    assert all(h.note is None for h in public_holidays(2026))


def test_labour_day_in_easter_week_is_flagged() -> None:
    # 2027: Easter is 2 May, so 1 May is Holy Saturday
    may_day = next(h for h in public_holidays(2027) if h.date == D(2027, 5, 1))
    assert may_day.note == LABOUR_DAY_NOTE


def test_holidays_route(env: Env) -> None:
    reply = env.client.get("/holidays?year=2027")
    assert reply.status == 200
    first = reply.json[0]
    assert first == {
        "date": "2027-01-01",
        "name": "New Year's Day",
        "localName": "Πρωτοχρονιά",
        "note": None,
    }
    assert env.client.get("/holidays?year=1800").status == 422
    assert env.client.get("/holidays?year=abc").status == 422


def test_holidays_inside_leave_are_not_leave_days(env: Env) -> None:
    c = env.client
    emp = c.post(
        "/employees", {"name": "Ada", "contractHours": 8, "leaveAllowance": {"2027": 20}}
    ).json
    # Mon 26 Apr - Fri 7 May 2027: ten weekdays, two of them holidays
    # (Good Friday 30 Apr and Easter Monday 3 May; 1 May is a Saturday)
    c.post(
        "/leave",
        {"employeeId": emp["id"], "start": "2027-04-26", "end": "2027-05-07", "type": "annual"},
    )
    balance = c.get(f"/employees/{emp['id']}/leave-balance?year=2027").json
    assert (balance["used"], balance["remaining"], balance["holidaysSkipped"]) == (8.0, 12.0, 2)
