"""``/setup/import/*``: preview saves nothing, commit saves only what was confirmed."""

from __future__ import annotations

import base64
import datetime as dt
from typing import Any

from backend_testkit import Env
from scheduler_backend import planning
from sheet_factory import MONDAY, normal_week

LAST_WEEK = dt.date(2026, 12, 28)  # the week before the planning month 2027-01


def item_count(env: Env) -> int:
    return int(env.repo.db.scan(TableName=env.repo.table, Select="COUNT")["Count"])


def confirm_all(preview: dict[str, Any], *, rules: bool = False) -> dict[str, Any]:
    """What the wizard sends when the manager accepts everything."""
    return {
        "employees": [
            {
                "key": e["key"],
                "name": e["name"],
                "contractHours": e["contractHours"] or 8,
                "existingId": e.get("existingId"),
            }
            for e in preview["employees"]
        ],
        "historyWeek": preview["historyWeek"],
        "leave": preview["leave"],
        "rules": [
            {"employeeKey": r["employeeKey"], "type": r["type"], "params": r["params"]}
            for r in preview["suggestedRules"]
        ]
        if rules
        else [],
    }


def test_preview_saves_nothing(env: Env) -> None:
    before = item_count(env)
    reply = env.client.upload("/setup/import/excel", normal_week())
    assert reply.status == 200, reply.body
    p = reply.json
    assert len(p["employees"]) == 7
    assert p["dates"][0] == MONDAY.isoformat()
    assert {"employees", "historyWeek", "leave", "suggestedRules", "warnings", "skipped"} <= set(p)
    assert item_count(env) == before


def test_preview_accepts_json_base64(env: Env) -> None:
    encoded = base64.b64encode(normal_week()).decode()
    reply = env.client.post("/setup/import/excel", {"fileBase64": encoded})
    assert reply.status == 200
    assert len(reply.json["historyWeek"]) > 0


def test_preview_rejects_bad_uploads(env: Env) -> None:
    c = env.client
    assert c.upload("/setup/import/excel", b"not a spreadsheet").status == 422
    assert c.post("/setup/import/excel", {"fileBase64": "%%%"}).status == 422
    assert c.post("/setup/import/excel", {}).status == 422
    too_big = c.upload("/setup/import/excel", b"x" * 1_000_001)
    assert (too_big.status, too_big.json["message"]) == (422, "the file is larger than 1 MB")


def test_commit_creates_records_once(env: Env) -> None:
    c = env.client
    c.post("/employees", {"name": "Άλφα", "contractHours": 8})
    p = c.upload("/setup/import/excel", normal_week(LAST_WEEK)).json
    assert sum(e["existingId"] is not None for e in p["employees"]) == 1

    reply = c.post("/setup/import/commit", confirm_all(p, rules=True))
    assert reply.status == 201, reply.body
    result = reply.json
    assert len(result["created"]) == 6
    assert [e["name"] for e in result["matched"]] == ["Άλφα"]
    assert result["historyWeek"]["weekStart"] == LAST_WEEK.isoformat()
    assert len(result["leave"]) == 1
    assert {r["type"] for r in result["rules"]} == {"FAMILY_ONLY"}
    assert len(c.get("/employees").json) == 7
    assert len(c.get("/history").json) == 1

    # importing the same sheet again matches everyone and adds no duplicate leave
    p2 = c.upload("/setup/import/excel", normal_week(LAST_WEEK)).json
    assert all(e["existingId"] for e in p2["employees"])
    again = c.post("/setup/import/commit", confirm_all(p2)).json
    assert again["created"] == []
    assert again["leave"] == []
    assert len(c.get("/employees").json) == 7
    assert len(c.get("/history").json) == 1  # replaced, not added


def test_imported_week_is_history_for_the_next_month(env: Env) -> None:
    c = env.client
    p = c.upload("/setup/import/excel", normal_week(LAST_WEEK)).json
    c.post("/setup/import/commit", confirm_all(p))
    inp = planning.solver_input(env.repo, "2027-01")
    assert inp.dates[0] == dt.date(2027, 1, 4)
    assert inp.history_from == LAST_WEEK
    assert len(inp.history) == len(p["historyWeek"])
    assert all(a.date < inp.dates[0] for a in inp.history)


def test_unticked_people_and_merges(env: Env) -> None:
    c = env.client
    p = c.upload("/setup/import/excel", normal_week(LAST_WEEK)).json
    keys = {e["name"]: e["key"] for e in p["employees"]}
    body = confirm_all(p)
    # the manager drops ΩΜΕΓΑ (and his shift) and says ΖΗΤΑ is the same person as ΕΨΙΛΟΝ
    body["employees"] = [e for e in body["employees"] if e["key"] != keys["ΩΜΕΓΑ"]]
    body["historyWeek"] = [s for s in body["historyWeek"] if s["employeeKey"] != keys["ΩΜΕΓΑ"]]
    for e in body["employees"]:
        if e["key"] == keys["ΖΗΤΑ"]:
            e["sameAs"] = keys["ΕΨΙΛΟΝ"]
    result = c.post("/setup/import/commit", body).json
    assert sorted(e["name"] for e in result["created"]) == [
        "ΑΛΦΑ",
        "ΒΗΤΑ",
        "ΓΑΜΜΑ",
        "ΔΕΛΤΑ",
        "ΕΨΙΛΟΝ",
    ]
    days = [(a["employeeId"], a["date"]) for a in result["historyWeek"]["assignments"]]
    assert len(days) == len(set(days))  # merged rows keep one shift per day


def test_commit_validation(env: Env) -> None:
    c = env.client
    emp = {"key": "a", "name": "Alpha", "contractHours": 8}
    shift = {"employeeKey": "zz", "date": "2027-01-04", "start": "07:00", "end": "15:00"}
    unknown_key = c.post("/setup/import/commit", {"employees": [emp], "historyWeek": [shift]})
    assert unknown_key.status == 422
    two_weeks = [
        {**shift, "employeeKey": "a"},
        {**shift, "employeeKey": "a", "date": "2027-01-11"},
    ]
    bad = c.post("/setup/import/commit", {"employees": [emp], "historyWeek": two_weeks})
    assert bad.status == 422
    bad_rule = {"employeeKey": "a", "type": "FAMILY_ONLY", "params": {}}
    assert c.post("/setup/import/commit", {"employees": [emp], "rules": [bad_rule]}).status == 422
    missing = {**emp, "existingId": "nope"}
    assert c.post("/setup/import/commit", {"employees": [missing]}).status == 404


def test_deleting_an_employee_removes_their_history(env: Env) -> None:
    c = env.client
    p = c.upload("/setup/import/excel", normal_week(LAST_WEEK)).json
    result = c.post("/setup/import/commit", confirm_all(p)).json
    victim = result["created"][0]["id"]
    assert c.delete(f"/employees/{victim}").status == 204
    [week] = c.get("/history").json
    assert victim not in {a["employeeId"] for a in week["assignments"]}
    assert c.delete(f"/history/{LAST_WEEK.isoformat()}").status == 204
    assert c.get("/history").json == []
    assert c.delete(f"/history/{LAST_WEEK.isoformat()}").status == 404
