import datetime as dt

import pytest
from backend_testkit import Env
from scheduler_backend.models import Employee, PlanVersion, Publication
from scheduler_backend.repository import ConflictError, NotFoundError, utcnow
from scheduler_solver.schema import Assignment, Rule, RuleType


def plan(month: str, version: int) -> PlanVersion:
    return PlanVersion(
        month=month,
        version=version,
        source="generate",
        created_at=utcnow(),
        dates=[dt.date(2027, 2, 1)],
        assignments=[],
    )


def test_seed_is_idempotent(env: Env) -> None:
    assert env.repo.is_seeded()
    assert len(env.repo.list_shift_types()) == 10
    assert sorted(env.repo.get_curve()) == [0, 1, 2, 3, 4, 5]
    env.repo.delete_shift_type("m07")
    assert env.repo.seed_defaults() is False
    assert len(env.repo.list_shift_types()) == 9  # nothing overwritten


def test_plan_versions_use_optimistic_locking(env: Env) -> None:
    env.repo.save_plan(plan("2027-02", 1))
    env.repo.save_plan(plan("2027-02", 2))
    with pytest.raises(ConflictError):
        env.repo.save_plan(plan("2027-02", 2))
    with pytest.raises(ConflictError):
        env.repo.save_plan(plan("2027-02", 4))
    assert env.repo.plan_head("2027-02") == 2
    assert [v.version for v in env.repo.plan_index("2027-02").versions] == [1, 2]
    assert env.repo.get_plan("2027-02").version == 2
    with pytest.raises(NotFoundError):
        env.repo.get_plan("2027-03")


def test_delete_employee_removes_personal_data(env: Env) -> None:
    repo = env.repo
    for i, name in enumerate(["Ada", "Bo"]):
        repo.put_employee(Employee(id=f"e{i}", name=name, contract_hours=8))
    repo.put_rule(
        Rule(id="r1", type=RuleType.NOT_WITH, employee_id="e1", params={"otherEmployeeId": "e0"})
    )
    repo.put_rule(
        Rule(id="r2", type=RuleType.NEVER_WEEKDAY, employee_id="e1", params={"weekdays": [5]})
    )
    day = dt.date(2027, 2, 1)
    repo.add_publication(
        Publication(
            week_start=day,
            version=1,
            month="2027-02",
            plan_version=1,
            published_at=utcnow(),
            dates=[day],
            assignments=[Assignment(date=day, employee_id="e0", start="07:00", end="15:00")],
            names={"e0": "Ada"},
        )
    )
    repo.delete_employee("e0")
    assert [e.id for e in repo.list_employees()] == ["e1"]
    assert [r.id for r in repo.list_rules()] == ["r2"]
    assert repo.get_publication(day).names == {"e0": "Former employee"}
    with pytest.raises(NotFoundError):
        repo.delete_employee("e0")
