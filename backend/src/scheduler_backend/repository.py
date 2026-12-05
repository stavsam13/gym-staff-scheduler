"""DynamoDB access for the single ``Scheduler`` table (PRD §8.3).

Every item has ``PK``/``SK`` keys and a ``doc`` attribute holding the record as camelCase
JSON (the same document the API returns). Keeping the document as JSON avoids float <->
Decimal conversions and keeps one schema (Pydantic) for API, storage and solver.
"""

from __future__ import annotations

import datetime as dt
import json
import uuid
from collections.abc import Iterator
from typing import TYPE_CHECKING, Any, TypeVar

import boto3
from pydantic import BaseModel
from scheduler_solver.defaults import default_shift_types, default_staffing_curve
from scheduler_solver.schema import Rule, Settings, ShiftType, Slot

from scheduler_backend.models import (
    Employee,
    HistoryWeek,
    Job,
    LeaveRecord,
    OverrideRecord,
    PlanIndex,
    PlanVersion,
    PlanVersionInfo,
    Publication,
)

if TYPE_CHECKING:
    from mypy_boto3_dynamodb.client import DynamoDBClient
    from mypy_boto3_dynamodb.type_defs import AttributeValueTypeDef, TransactWriteItemTypeDef

M = TypeVar("M", bound=BaseModel)

JOB_TTL = dt.timedelta(days=90)


class NotFoundError(Exception):
    pass


class ConflictError(Exception):
    pass


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.UTC).replace(microsecond=0)


def _dump(model: BaseModel) -> str:
    return model.model_dump_json(by_alias=True)


def _vsk(prefix: str, version: int) -> str:
    return f"{prefix}#v{version:04d}"


class Repository:
    def __init__(self, table_name: str, gym_id: str = "main", client: DynamoDBClient | None = None):
        self.table = table_name
        self.pk = f"GYM#{gym_id}"
        self.db: DynamoDBClient = client or boto3.client("dynamodb")

    # ------------------------------------------------------------- generic helpers

    def _key(self, sk: str, pk: str | None = None) -> dict[str, AttributeValueTypeDef]:
        return {"PK": {"S": pk or self.pk}, "SK": {"S": sk}}

    def _item(self, sk: str, model: BaseModel, pk: str | None = None) -> dict[str, Any]:
        return {**self._key(sk, pk), "doc": {"S": _dump(model)}}

    def _get(self, sk: str, cls: type[M], pk: str | None = None) -> M | None:
        item = self.db.get_item(TableName=self.table, Key=self._key(sk, pk), ConsistentRead=True)
        if "Item" not in item:
            return None
        return cls.model_validate_json(item["Item"]["doc"]["S"])

    def _require(self, sk: str, cls: type[M], what: str) -> M:
        found = self._get(sk, cls)
        if found is None:
            raise NotFoundError(f"{what} not found")
        return found

    def _put(self, sk: str, model: BaseModel, pk: str | None = None, *, new: bool = False) -> None:
        extra: dict[str, Any] = {}
        if new:
            extra["ConditionExpression"] = "attribute_not_exists(SK)"
        try:
            self.db.put_item(TableName=self.table, Item=self._item(sk, model, pk), **extra)
        except self.db.exceptions.ConditionalCheckFailedException:
            raise ConflictError(f"{sk} already exists") from None

    def _delete(self, sk: str) -> bool:
        out = self.db.delete_item(TableName=self.table, Key=self._key(sk), ReturnValues="ALL_OLD")
        return "Attributes" in out

    def _query(self, prefix: str, *, newest_first: bool = False) -> Iterator[dict[str, Any]]:
        kwargs: dict[str, Any] = {
            "TableName": self.table,
            "KeyConditionExpression": "PK = :pk AND begins_with(SK, :sk)",
            "ExpressionAttributeValues": {":pk": {"S": self.pk}, ":sk": {"S": prefix}},
            "ScanIndexForward": not newest_first,
            "ConsistentRead": True,
        }
        while True:
            page = self.db.query(**kwargs)
            yield from page.get("Items", [])
            if "LastEvaluatedKey" not in page:
                return
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def _list(self, prefix: str, cls: type[M]) -> list[M]:
        return [cls.model_validate_json(i["doc"]["S"]) for i in self._query(prefix)]

    # -------------------------------------------------------------------- seeding

    def is_seeded(self) -> bool:
        return self._get("SETTINGS", Settings) is not None

    def seed_defaults(self) -> bool:
        """Write default settings, shift types and staffing curve once (FR-4 to FR-6).

        Returns False when the gym was already seeded; nothing is overwritten then.
        """
        if self.is_seeded():
            return False
        for st in default_shift_types():
            self.put_shift_type(st)
        self.put_curve(default_staffing_curve())
        try:
            self._put("SETTINGS", Settings(), new=True)
        except ConflictError:
            return False
        return True

    # ---------------------------------------------------------- settings & setup

    def get_settings(self) -> Settings:
        return self._get("SETTINGS", Settings) or Settings()

    def put_settings(self, settings: Settings) -> None:
        self._put("SETTINGS", settings)

    def list_shift_types(self) -> list[ShiftType]:
        return self._list("STYPE#", ShiftType)

    def get_shift_type(self, type_id: str) -> ShiftType:
        return self._require(f"STYPE#{type_id}", ShiftType, "shift type")

    def put_shift_type(self, shift_type: ShiftType) -> None:
        self._put(f"STYPE#{shift_type.id}", shift_type)

    def delete_shift_type(self, type_id: str) -> None:
        if not self._delete(f"STYPE#{type_id}"):
            raise NotFoundError("shift type not found")

    def get_curve(self) -> dict[int, list[Slot]]:
        out: dict[int, list[Slot]] = {}
        for item in self._query("CURVE#"):
            weekday = int(item["SK"]["S"].removeprefix("CURVE#"))
            out[weekday] = [Slot.model_validate(s) for s in json.loads(item["doc"]["S"])]
        return out

    def put_curve(self, curve: dict[int, list[Slot]]) -> None:
        for weekday in range(7):
            slots = sorted(curve.get(weekday, []), key=lambda s: s.hour)
            if not slots:
                self._delete(f"CURVE#{weekday}")
                continue
            doc = json.dumps([s.model_dump(by_alias=True, mode="json") for s in slots])
            self.db.put_item(
                TableName=self.table,
                Item={**self._key(f"CURVE#{weekday}"), "doc": {"S": doc}},
            )

    def list_overrides(self) -> list[OverrideRecord]:
        return self._list("OVR#", OverrideRecord)

    def put_override(self, override: OverrideRecord) -> None:
        self._put(f"OVR#{override.date.isoformat()}#{override.id}", override)

    def delete_override(self, override_id: str) -> None:
        for o in self.list_overrides():
            if o.id == override_id:
                self._delete(f"OVR#{o.date.isoformat()}#{o.id}")
                return
        raise NotFoundError("override not found")

    # ------------------------------------------------------------------ employees

    def list_employees(self) -> list[Employee]:
        return self._list("EMP#", Employee)

    def get_employee(self, employee_id: str) -> Employee:
        return self._require(f"EMP#{employee_id}", Employee, "employee")

    def put_employee(self, employee: Employee) -> None:
        self._put(f"EMP#{employee.id}", employee)

    def delete_employee(self, employee_id: str) -> None:
        """Remove the employee and all their personal data (FR-3).

        Their rules and leave go too; rules of others that name them are removed, and
        past publications keep only an anonymous placeholder name.
        """
        if not self._delete(f"EMP#{employee_id}"):
            raise NotFoundError("employee not found")
        for rule in self.list_rules():
            if employee_id in (rule.employee_id, rule.params.get("otherEmployeeId")):
                self._delete(f"RULE#{rule.id}")
        for leave in self.list_leave(employee_id):
            self._delete(self._leave_sk(leave))
        for week in self.list_history_weeks():
            kept = [a for a in week.assignments if a.employee_id != employee_id]
            if len(kept) != len(week.assignments):
                self.put_history_week(week.model_copy(update={"assignments": kept}))
        from scheduler_backend.models import ANONYMOUS_NAME

        for pub in self.list_publications():
            if employee_id in pub.names:
                names = {**pub.names, employee_id: ANONYMOUS_NAME}
                self._put(
                    _vsk(f"PUB#{pub.week_start}", pub.version),
                    pub.model_copy(update={"names": names}),
                )

    # -------------------------------------------------------------------- history

    def list_history_weeks(self) -> list[HistoryWeek]:
        return self._list("HISTORY#", HistoryWeek)

    def put_history_week(self, week: HistoryWeek) -> None:
        """Store an imported past week; importing the same week again replaces it."""
        self._put(f"HISTORY#{week.week_start.isoformat()}", week)

    def delete_history_week(self, week_start: dt.date) -> None:
        if not self._delete(f"HISTORY#{week_start.isoformat()}"):
            raise NotFoundError("history week not found")

    # ---------------------------------------------------------------------- rules

    def list_rules(self) -> list[Rule]:
        return self._list("RULE#", Rule)

    def get_rule(self, rule_id: str) -> Rule:
        return self._require(f"RULE#{rule_id}", Rule, "rule")

    def put_rule(self, rule: Rule) -> None:
        self._put(f"RULE#{rule.id}", rule)

    def delete_rule(self, rule_id: str) -> None:
        if not self._delete(f"RULE#{rule_id}"):
            raise NotFoundError("rule not found")

    # ---------------------------------------------------------------------- leave

    @staticmethod
    def _leave_sk(leave: LeaveRecord) -> str:
        return f"LEAVE#{leave.employee_id}#{leave.start.isoformat()}#{leave.id}"

    def list_leave(self, employee_id: str | None = None) -> list[LeaveRecord]:
        prefix = f"LEAVE#{employee_id}#" if employee_id else "LEAVE#"
        return self._list(prefix, LeaveRecord)

    def put_leave(self, leave: LeaveRecord) -> None:
        self._put(self._leave_sk(leave), leave)

    def get_leave(self, leave_id: str) -> LeaveRecord:
        for leave in self.list_leave():
            if leave.id == leave_id:
                return leave
        raise NotFoundError("leave not found")

    def delete_leave(self, leave_id: str) -> None:
        self._delete(self._leave_sk(self.get_leave(leave_id)))

    # ---------------------------------------------------------------------- plans

    def plan_head(self, month: str) -> int | None:
        item = self.db.get_item(
            TableName=self.table, Key=self._key(f"PLAN#{month}#HEAD"), ConsistentRead=True
        )
        return int(item["Item"]["version"]["N"]) if "Item" in item else None

    def plan_index(self, month: str) -> PlanIndex:
        versions = [
            PlanVersionInfo.model_validate(json.loads(i["info"]["S"]))
            for i in self._query(f"PLAN#{month}#v")
        ]
        return PlanIndex(month=month, head=self.plan_head(month), versions=versions)

    def get_plan(self, month: str, version: int | None = None) -> PlanVersion:
        """A version of a month's plan; the head (latest) when ``version`` is None."""
        if version is None:
            version = self.plan_head(month)
            if version is None:
                raise NotFoundError(f"no plan for {month} yet")
        return self._require(_vsk(f"PLAN#{month}", version), PlanVersion, "plan version")

    def save_plan(self, plan: PlanVersion) -> None:
        """Store ``plan`` as the new head. It must be exactly head + 1 (optimistic lock)."""
        expected = plan.version - 1
        info = PlanVersionInfo(
            version=plan.version,
            based_on=plan.based_on,
            source=plan.source,
            created_at=plan.created_at,
        )
        head_update: TransactWriteItemTypeDef
        if expected == 0:
            head_update = {
                "Put": {
                    "TableName": self.table,
                    "Item": {**self._key(f"PLAN#{plan.month}#HEAD"), "version": {"N": "1"}},
                    "ConditionExpression": "attribute_not_exists(SK)",
                }
            }
        else:
            head_update = {
                "Update": {
                    "TableName": self.table,
                    "Key": self._key(f"PLAN#{plan.month}#HEAD"),
                    "UpdateExpression": "SET version = :new",
                    "ConditionExpression": "version = :old",
                    "ExpressionAttributeValues": {
                        ":new": {"N": str(plan.version)},
                        ":old": {"N": str(expected)},
                    },
                }
            }
        item = self._item(_vsk(f"PLAN#{plan.month}", plan.version), plan)
        item["info"] = {"S": _dump(info)}
        try:
            self.db.transact_write_items(
                TransactItems=[
                    {
                        "Put": {
                            "TableName": self.table,
                            "Item": item,
                            "ConditionExpression": "attribute_not_exists(SK)",
                        }
                    },
                    head_update,
                ]
            )
        except self.db.exceptions.TransactionCanceledException:
            raise ConflictError(
                f"plan {plan.month} changed meanwhile (expected head v{expected})"
            ) from None

    # --------------------------------------------------------------- publications

    def list_publications(self, week_start: dt.date | None = None) -> list[Publication]:
        prefix = f"PUB#{week_start.isoformat()}#" if week_start else "PUB#"
        return self._list(prefix, Publication)

    def get_publication(self, week_start: dt.date, version: int | None = None) -> Publication:
        if version is None:
            pubs = self.list_publications(week_start)
            if not pubs:
                raise NotFoundError("publication not found")
            return pubs[-1]
        return self._require(
            _vsk(f"PUB#{week_start.isoformat()}", version), Publication, "publication"
        )

    def add_publication(self, pub: Publication) -> None:
        self._put(_vsk(f"PUB#{pub.week_start.isoformat()}", pub.version), pub, new=True)

    # ----------------------------------------------------------------------- jobs

    def put_job(self, job: Job) -> None:
        item = self._item("META", job, pk=f"JOB#{job.id}")
        item["expiresAt"] = {"N": str(int((job.created_at + JOB_TTL).timestamp()))}
        self.db.put_item(TableName=self.table, Item=item)

    def get_job(self, job_id: str) -> Job:
        job = self._get("META", Job, pk=f"JOB#{job_id}")
        if job is None:
            raise NotFoundError("job not found")
        return job

    def update_job(self, job: Job, **changes: Any) -> Job:
        updated = job.model_copy(update={**changes, "updated_at": utcnow()})
        self.put_job(updated)
        return updated
