"""CRUD routes, validation at the edge, and error codes (PRD §8.4)."""

from backend_testkit import Env


def test_settings_round_trip(env: Env) -> None:
    c = env.client
    settings = c.get("/settings").json
    assert settings["minRestHours"] == 11
    settings["timeLimitSeconds"] = 5
    assert c.put("/settings", settings).status == 200
    assert c.get("/settings").json["timeLimitSeconds"] == 5
    bad = c.put("/settings", {**settings, "leaveCountingBasis": 4})
    assert bad.status == 422
    assert bad.json["details"][0]["loc"] == ["leaveCountingBasis"]


def test_employee_crud_and_bulk(env: Env) -> None:
    c = env.client
    created = c.post("/employees", {"name": "Ada", "contractHours": 8})
    assert created.status == 201
    emp = created.json
    assert emp["daysPerWeek"] == 5
    assert emp["active"] is True

    bulk = c.post(
        "/employees/bulk",
        [
            {"name": "Bo", "contractHours": 7},
            {"name": " ada ", "contractHours": 8},
            {"name": "Μαρία", "contractHours": 6},
            {"name": "ΜΑΡΙΑ", "contractHours": 6},
        ],
    )
    assert bulk.status == 201
    assert [e["name"] for e in bulk.json] == ["Bo", "Μαρία"]  # no case or accent duplicates

    emp["leaveAllowance"] = {"2027": 20}
    assert c.put(f"/employees/{emp['id']}", emp).json["leaveAllowance"] == {"2027": 20}
    assert len(c.get("/employees").json) == 3
    assert c.delete(f"/employees/{emp['id']}").status == 204
    assert c.get(f"/employees/{emp['id']}").status == 404
    assert c.post("/employees", {"name": "", "contractHours": 8}).status == 422
    assert c.post("/employees/bulk", []).status == 422


def test_rules_are_validated_on_save(env: Env) -> None:
    c = env.client
    ada = c.post("/employees", {"name": "Ada", "contractHours": 8}).json["id"]
    ok = c.post(
        "/rules", {"type": "FAMILY_ONLY", "employeeId": ada, "params": {"family": "morning"}}
    )
    assert ok.status == 201
    assert ok.json["hard"] is None
    assert (
        c.post(
            "/rules",
            {"type": "FAMILY_ONLY", "employeeId": "nobody", "params": {"family": "morning"}},
        ).status
        == 422
    )
    assert c.post("/rules", {"type": "FAMILY_ONLY", "employeeId": ada, "params": {}}).status == 422
    bad_range = {
        "type": "NEVER_WEEKDAY",
        "employeeId": ada,
        "params": {"weekdays": [5]},
        "from": "2027-02-10",
        "to": "2027-02-01",
    }
    assert c.post("/rules", bad_range).status == 422
    assert len(c.get(f"/rules?employeeId={ada}").json) == 1


def test_leave_warns_over_allowance_but_saves(env: Env) -> None:
    c = env.client
    ada = c.post(
        "/employees", {"name": "Ada", "contractHours": 8, "leaveAllowance": {"2027": 3}}
    ).json["id"]
    # Mon 1 Feb - Sat 6 Feb 2027: 5 working days on the 5-day basis
    out = c.post("/leave", {"employeeId": ada, "start": "2027-02-01", "end": "2027-02-06"})
    assert out.status == 201
    assert out.json["warnings"] == ["2027: 5 annual-leave days used, 2 over the allowance of 3"]
    c.post(
        "/leave", {"employeeId": ada, "start": "2027-03-01", "end": "2027-03-01", "type": "sick"}
    )
    balance = c.get(f"/employees/{ada}/leave-balance?year=2027").json
    assert balance == {
        "employeeId": ada,
        "year": 2027,
        "allowance": 3.0,
        "used": 5.0,
        "remaining": -2.0,
        "byType": {"annual": 5.0, "sick": 1.0, "other": 0.0},
        "countingBasis": 5,
        "holidaysSkipped": 0,
    }
    settings = c.get("/settings").json
    c.put("/settings", {**settings, "leaveCountingBasis": 6})
    assert c.get(f"/employees/{ada}/leave-balance?year=2027").json["used"] == 6.0
    leave_id = out.json["leave"]["id"]
    assert c.delete(f"/leave/{leave_id}").status == 204
    assert c.delete(f"/leave/{leave_id}").status == 404
    assert (
        c.post(
            "/leave", {"employeeId": "nobody", "start": "2027-02-01", "end": "2027-02-01"}
        ).status
        == 404
    )


def test_shift_types_curve_and_overrides(env: Env) -> None:
    c = env.client
    st = c.post(
        "/shift-types", {"name": "09-17", "start": "09:00", "end": "17:00", "weekdays": [0, 1]}
    )
    assert st.status == 201
    assert (
        c.post(
            "/shift-types", {"name": "x", "start": "17:00", "end": "09:00", "weekdays": [0]}
        ).status
        == 422
    )
    assert len(c.get("/shift-types").json) == 11
    curve = c.get("/staffing-curve").json
    assert sorted(curve["weekdays"]) == ["0", "1", "2", "3", "4", "5"]
    curve["weekdays"]["5"] = [{"hour": 10, "minStaff": 4}]
    c.put("/staffing-curve", curve)
    assert c.get("/staffing-curve").json["weekdays"]["5"] == [
        {"hour": 10, "minStaff": 4, "priority": "normal"}
    ]
    ovr = c.post("/overrides", {"date": "2027-03-25", "closed": True})
    assert ovr.status == 201
    assert c.get("/overrides").json[0]["closed"] is True
    assert c.delete(f"/overrides/{ovr.json['id']}").status == 204


def test_unknown_route_and_bad_input(env: Env) -> None:
    c = env.client
    assert c.get("/nope").status == 404
    assert c.post("/plans/2027-13/generate").status == 422
    assert c.get("/plans/2027-02/v/abc").status == 422
    assert c.get("/jobs/missing").status == 404
    assert c.call("POST", "/employees", None).status == 422


def test_leave_edit_overlap_and_all_balances(env: Env) -> None:
    c = env.client
    ada = c.post(
        "/employees", {"name": "Ada", "contractHours": 8, "leaveAllowance": {"2027": 10}}
    ).json["id"]
    bo = c.post("/employees", {"name": "Bo", "contractHours": 6}).json["id"]
    first = c.post("/leave", {"employeeId": ada, "start": "2027-02-01", "end": "2027-02-05"})
    assert first.json["warnings"] == []
    second = c.post(
        "/leave",
        {"employeeId": ada, "start": "2027-02-04", "end": "2027-02-04", "type": "sick"},
    )
    assert second.json["warnings"] == ["Overlaps other annual leave, 01/02 to 05/02/2027"]

    # moving leave to another trainer and date re-keys it
    leave_id = second.json["leave"]["id"]
    moved = c.put(
        f"/leave/{leave_id}",
        {"employeeId": bo, "start": "2027-03-01", "end": "2027-03-02", "type": "other"},
    )
    assert moved.status == 200
    assert moved.json["warnings"] == []
    assert moved.json["leave"]["id"] == leave_id
    assert [lv["employeeId"] for lv in c.get("/leave").json].count(bo) == 1
    assert len(c.get("/leave").json) == 2
    missing = {"employeeId": bo, "start": "2027-03-01", "end": "2027-03-01"}
    assert c.put("/leave/nope", missing).status == 404

    balances = {b["employeeId"]: b for b in c.get("/leave/balances?year=2027").json}
    assert balances[ada]["used"] == 5.0
    assert balances[ada]["remaining"] == 5.0
    assert balances[bo]["byType"] == {"annual": 0.0, "sick": 0.0, "other": 2.0}
    assert balances[bo]["allowance"] is None
    assert c.get("/leave/balances?year=nope").status == 422
