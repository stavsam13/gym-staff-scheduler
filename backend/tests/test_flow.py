"""End to end against moto: generate -> solve -> cover -> edit -> publish -> CSV -> re-plan."""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
from typing import Any, cast

import pytest
from aws_lambda_powertools.utilities.typing import LambdaContext
from backend_testkit import Env, LambdaContextStub
from scheduler_backend import worker
from scheduler_backend.seed import main as seed_main
from scheduler_solver.samples import STAFF

STAFF_NAMES = [(i, n) for i, n, _ in STAFF]
MONTH = "2027-02"  # Mon 1 Feb - Sat 27 Feb 2027


def run_queued_jobs(env: Env) -> list[dict[str, Any]]:
    """What the SQS trigger does: hand each message to the solver Lambda."""
    ids = env.queued_job_ids()
    assert ids, "no job was queued"
    event = {"Records": [{"body": json.dumps({"jobId": i})} for i in ids]}
    worker._repo = env.repo
    context = cast(LambdaContext, LambdaContextStub())
    assert worker.handler(event, context) == {"batchItemFailures": []}
    return [env.client.get(f"/jobs/{i}").json for i in ids]


@pytest.fixture
def staffed(env: Env, capsys: pytest.CaptureFixture[str]) -> Env:
    assert seed_main(["--table", env.repo.table, "--demo-staff"]) == 0
    assert "Added 15 fake trainers." in capsys.readouterr().out
    settings = env.client.get("/settings").json
    env.client.put("/settings", {**settings, "timeLimitSeconds": 8})
    return env


def test_generate_without_staff_fails_cleanly(env: Env) -> None:
    assert env.client.post(f"/plans/{MONTH}/generate").status == 202
    [job] = run_queued_jobs(env)
    assert job["status"] == "failed"
    assert "add at least one active employee" in job["error"]


def test_monthly_cycle(staffed: Env) -> None:
    c = staffed.client
    c.post("/leave", {"employeeId": "e15", "start": "2027-02-08", "end": "2027-02-13"})

    accepted = c.post(f"/plans/{MONTH}/generate")
    assert accepted.status == 202
    assert accepted.json["status"] == "queued"
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    assert job["planVersion"] == 1

    plan = c.get(f"/plans/{MONTH}/v/1").json
    assert plan["source"] == "generate"
    assert len(plan["dates"]) == 24
    assert plan["result"]["status"] in ("optimal", "feasible")
    assert not [
        a
        for a in plan["assignments"]
        if a["employeeId"] == "e15" and "2027-02-08" <= a["date"] <= "2027-02-13"
    ]
    assert c.post(f"/plans/{MONTH}/v/1/validate").json["hard"] == []

    # Sick call on Wednesday 3/2: who can cover the first morning shift?
    wed = next(a for a in plan["assignments"] if a["date"] == "2027-02-03")
    sick = wed["employeeId"]
    cover = c.post(
        f"/plans/{MONTH}/v/1/cover",
        {"date": "2027-02-03", "employeeId": sick, "markUnavailable": True},
    ).json
    assert (cover["start"], cover["end"]) == (wed["start"], wed["end"])
    best = cover["candidates"][0]
    assert best["status"] in ("ok", "cost")
    # the same question on unsaved edits (here: the saved list) gives the same answer
    body = {"date": "2027-02-03", "employeeId": sick, "markUnavailable": True}
    cover_unsaved = c.post(f"/plans/{MONTH}/cover", {**body, "assignments": plan["assignments"]})
    assert cover_unsaved.json["candidates"] == cover["candidates"]
    cover_outside = {**body, "date": "2027-03-03", "assignments": plan["assignments"]}
    assert c.post(f"/plans/{MONTH}/cover", cover_outside).status == 422

    # Drag the same shift: every other trainer's cell of that week says what dropping does
    week = [f"2027-02-0{d}" for d in range(1, 7)]
    drag = {"date": "2027-02-03", "employeeId": sick, "dates": week}
    drops = c.post(f"/plans/{MONTH}/drops", {**drag, "assignments": plan["assignments"]})
    assert drops.status == 200
    targets = drops.json["targets"]
    assert len(targets) == 14 * 6
    assert {t["kind"] for t in targets} <= {"give", "swap", "swap_days", "none"}
    assert any(t["status"] != "invalid" for t in targets)
    off_day = {**drag, "date": "2027-02-07", "assignments": plan["assignments"]}
    assert c.post(f"/plans/{MONTH}/drops", off_day).status == 422

    # Apply the best candidate as a manual edit -> v2
    edited = [
        a
        for a in plan["assignments"]
        if not (a["date"] == "2027-02-03" and a["employeeId"] in {sick, best["employeeId"]})
    ] + [ch for ch in best["changes"] if ch["employeeId"] != sick]
    v2 = c.put(f"/plans/{MONTH}/v/1", {"assignments": edited})
    assert v2.status == 201
    assert v2.json["version"] == 2
    assert v2.json["source"] == "edit"
    assert c.put(f"/plans/{MONTH}/v/1", {"assignments": edited}).status == 409  # stale base

    diff = c.get(f"/plans/{MONTH}/v/2/diff?from=1").json
    who = {(ch["employeeId"], ch["date"]) for ch in diff["changes"]}
    assert (sick, "2027-02-03") in who
    assert (best["employeeId"], "2027-02-03") in who

    # Publish week 1, then republish after another edit: changes are listed
    pub = c.post(f"/plans/{MONTH}/v/2/weeks/2027-02-01/publish")
    assert pub.status == 201
    assert pub.json["version"] == 1
    assert pub.json["changesSincePrevious"] == []
    assert c.post(f"/plans/{MONTH}/v/2/weeks/2027-02-02/publish").status == 422

    # Take one Friday shift away: that person drops to 4 days
    dropped = next(a for a in edited if a["date"] == "2027-02-05")
    who_off, name_off = dropped["employeeId"], dict(STAFF_NAMES)[dropped["employeeId"]]
    unsaved = [a for a in edited if a is not dropped]
    checked = c.post(f"/plans/{MONTH}/check", {"assignments": unsaved})
    assert checked.status == 200
    flagged = checked.json["hard"] + checked.json["warnings"]
    assert (who_off, "UNDER_DAYS") in {(v["employeeId"], v["code"]) for v in flagged}
    assert c.get(f"/plans/{MONTH}").json["head"] == 2  # checking saves nothing
    outside = [*unsaved, {**dropped, "date": "2027-03-01"}]
    assert c.post(f"/plans/{MONTH}/check", {"assignments": outside}).status == 422
    v3 = c.put(f"/plans/{MONTH}/v/2", {"assignments": unsaved})
    pub2 = c.post(f"/plans/{MONTH}/v/{v3.json['version']}/weeks/2027-02-01/publish").json
    assert pub2["version"] == 2
    assert [(ch["employeeId"], ch["after"]) for ch in pub2["changesSincePrevious"]] == [
        (who_off, None)
    ]
    under = [v for v in v3.json["result"]["violations"] if v["code"] == "UNDER_DAYS"]
    assert who_off in {v["employeeId"] for v in under}  # flagged, not blocked

    export = c.get("/publications/2027-02-01/v/2/export.csv")
    assert export.status == 200
    assert export.headers["Content-Type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(export.body)))
    assert len(rows) == 15 * 6
    friday = next(r for r in rows if r["employee"] == name_off and r["date"] == "2027-02-05")
    assert friday["shift"] == "off"
    assert len(c.get("/publications?weekStart=2027-02-01").json) == 2

    # Re-plan from 10/2 on top of v3: week 1 is published and stays exactly as it is
    v3_plan = v3.json
    assert (
        c.post(f"/plans/{MONTH}/replan", {"baseVersion": 3, "fromDate": "2027-03-10"}).status == 422
    )
    assert (
        c.post(f"/plans/{MONTH}/replan", {"baseVersion": 3, "fromDate": "2027-02-10"}).status == 202
    )
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    v4 = c.get(f"/plans/{MONTH}/v/4").json
    assert v4["source"] == "replan"
    assert v4["basedOn"] == 3

    def before(p: dict[str, Any], day: str) -> set[tuple[str, str, str, str]]:
        return {
            (a["employeeId"], a["date"], a["start"], a["end"])
            for a in p["assignments"]
            if a["date"] < day
        }

    assert before(v4, "2027-02-10") == before(v3_plan, "2027-02-10")
    index = c.get(f"/plans/{MONTH}").json
    assert index["head"] == 4
    assert [v["source"] for v in index["versions"]] == ["generate", "edit", "edit", "replan"]


def test_next_month_uses_history(staffed: Env) -> None:
    c = staffed.client
    c.post("/plans/2027-02/generate")
    run_queued_jobs(staffed)
    c.post("/plans/2027-03/generate")
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    feb = c.get("/plans/2027-02/v/1").json["assignments"]
    mar = c.get("/plans/2027-03/v/1").json["assignments"]
    # 11h rest across the month boundary: Sat 27/2 ends by 18:00, so no conflict is
    # possible; check that March starts Monday 1/3 and validates clean with history
    assert min(a["date"] for a in mar) == "2027-03-01"
    assert feb
    assert c.post("/plans/2027-03/v/1/validate").json["hard"] == []


def test_week_by_week(staffed: Env) -> None:
    """FR-22a: plan one week, then the next one starting from it."""
    c = staffed.client
    week = {"weeks": ["2027-02-03"]}
    assert c.post(f"/plans/{MONTH}/generate", week).status == 422  # a Wednesday

    c.post(f"/plans/{MONTH}/generate", {"weeks": ["2027-02-01"]})
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    v1 = c.get(f"/plans/{MONTH}/v/1").json
    assert v1["assignments"]
    assert all(a["date"] <= "2027-02-06" for a in v1["assignments"])
    assert v1["weeks"] == ["2027-02-01"]
    # weeks not planned yet raise no warnings and no shortfalls
    assert all(v["date"] is None or v["date"] <= "2027-02-06" for v in v1["result"]["violations"])
    assert all(s["date"] <= "2027-02-06" for s in v1["result"]["shortfalls"])

    body = {"baseVersion": 1, "weeks": ["2027-02-08"], "followLastWeek": True}
    c.post(f"/plans/{MONTH}/generate", body)
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    v2 = c.get(f"/plans/{MONTH}/v/2").json
    assert v2["basedOn"] == 1
    assert v2["followLastWeek"]
    assert "Started from the week of 01/02" in v2["result"]["explanations"][1]

    def week_of(plan: dict[str, Any], first: str, last: str) -> dict[tuple[str, int], str]:
        return {
            (a["employeeId"], dt.date.fromisoformat(a["date"]).weekday()): a["start"] + a["end"]
            for a in plan["assignments"]
            if first <= a["date"] <= last
        }

    first, second = week_of(v1, "2027-02-01", "2027-02-06"), week_of(v2, "2027-02-08", "2027-02-13")
    assert week_of(v2, "2027-02-01", "2027-02-06") == first  # week 1 is kept
    assert not week_of(v2, "2027-02-15", "2027-02-27")  # later weeks stay empty
    same = sum(1 for k, label in second.items() if first.get(k) == label)
    assert same >= len(second) * 0.8, (same, len(second))


def test_copy_into_a_month_with_no_plan(staffed: Env) -> None:
    c = staffed.client
    shift = {"employeeId": "e1", "date": "2027-02-01", "start": "07:00", "end": "15:00"}
    assert c.put(f"/plans/{MONTH}/v/1", {"assignments": [shift]}).status == 404
    saved = c.put(f"/plans/{MONTH}/v/0", {"assignments": [shift]})
    assert saved.status == 201, saved.json
    assert saved.json["version"] == 1
    assert saved.json["basedOn"] is None
    assert c.put(f"/plans/{MONTH}/v/0", {"assignments": [shift]}).status == 409


def test_change_requests_replan_the_week(staffed: Env) -> None:
    """FR-22b: trainers' requests for a planned week, then a re-plan that meets them."""
    c = staffed.client
    c.post(f"/plans/{MONTH}/generate", {"weeks": ["2027-02-01"]})
    assert run_queued_jobs(staffed)[0]["status"] == "succeeded"
    v1 = c.get(f"/plans/{MONTH}/v/1").json
    assert c.post(f"/plans/{MONTH}/v/1/weeks/2027-02-01/publish").status == 201

    def shift_of(plan: dict[str, Any], who: str, date: str) -> str | None:
        found = [a for a in plan["assignments"] if a["employeeId"] == who and a["date"] == date]
        return found[0]["start"] if found else None

    morning = next(
        a for a in v1["assignments"] if a["date"] == "2027-02-02" and a["start"] < "12:00"
    )
    worker = next(a for a in v1["assignments"] if a["date"] == "2027-02-04")
    no_mornings = {
        "type": "AVOID_FAMILY",
        "employeeId": morning["employeeId"],
        "params": {"family": "morning"},
        "from": "2027-02-02",
        "to": "2027-02-02",
        "hard": False,
        "weight": 100,
        "request": True,
    }
    day_off = {
        "type": "UNAVAILABLE_DATE",
        "employeeId": worker["employeeId"],
        "from": "2027-02-04",
        "request": True,
    }
    for body in (no_mornings, day_off):
        made = c.post("/rules", body)
        assert made.status == 201, made.json
        assert made.json["request"] is True
    every_week = {
        **no_mornings,
        "from": None,
        "to": None,
        "params": {"family": "morning", "onWeekdays": [9]},
    }
    assert c.post("/rules", every_week).status == 422

    c.post(f"/plans/{MONTH}/generate", {"baseVersion": 1, "weeks": ["2027-02-01"]})
    [job] = run_queued_jobs(staffed)
    assert job["status"] == "succeeded", job
    v2 = c.get(f"/plans/{MONTH}/v/2").json
    # the published week is re-planned all the same: it was asked for by name
    assert shift_of(v2, worker["employeeId"], "2027-02-04") is None
    assert (shift_of(v2, morning["employeeId"], "2027-02-02") or "99") >= "12:00"
    notes = v2["result"]["explanations"]
    assert notes[0].startswith("Re-planned the week of 01/02: "), notes
    assert notes[1] == "Every change request is met.", notes
    changed = int(notes[0].split(": ")[1].split(" ")[0])
    assert 2 <= changed <= 12, notes  # stability: only what the requests need


def test_publish_snapshot(staffed: Env) -> None:
    """FR-27/28: the whole team is on the published roster, with leave and away days."""
    c = staffed.client
    team = c.get("/employees").json
    away = {"type": "UNAVAILABLE_DATE", "employeeId": team[0]["id"], "params": {"away": True}}
    assert c.post("/rules", {**away, "from": "2027-02-02"}).status == 201
    c.post(f"/plans/{MONTH}/generate", {"weeks": ["2027-02-01"]})
    assert run_queued_jobs(staffed)[0]["status"] == "succeeded"
    # nothing to publish in a week that is not planned yet
    empty = c.post(f"/plans/{MONTH}/v/1/weeks/2027-02-08/publish")
    assert empty.status == 422
    assert "no shifts to publish" in empty.json["message"]

    pub = c.post(f"/plans/{MONTH}/v/1/weeks/2027-02-01/publish").json
    assert list(pub["names"]) == [e["id"] for e in team if e["active"]]
    assert pub["away"] == {team[0]["id"]: ["2027-02-02"]}
    rows = list(csv.DictReader(io.StringIO(c.get("/publications/2027-02-01/v/1/export.csv").body)))
    assert [r["employee"] for r in rows[::6]] == [e["name"] for e in team if e["active"]]
    mine = {r["date"]: r["shift"] for r in rows if r["employee"] == team[0]["name"]}
    assert mine["2027-02-02"] == "away"
