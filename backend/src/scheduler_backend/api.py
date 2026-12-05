"""HTTP API Lambda: every route in PRD §8.4 behind the API Gateway JWT authorizer.

Bodies are validated with the same Pydantic models the database and solver use.
OR-Tools is never imported here: validation and "who can cover?" use the pure-Python
checker, and generation goes through SQS to the solver Lambda.
"""

from __future__ import annotations

import base64
import binascii
import datetime as dt
import json
from collections.abc import Callable
from typing import Any

import boto3
from aws_lambda_powertools import Logger
from aws_lambda_powertools.event_handler import APIGatewayHttpResolver, Response
from aws_lambda_powertools.logging import correlation_paths
from aws_lambda_powertools.utilities.typing import LambdaContext
from pydantic import BaseModel, TypeAdapter, ValidationError
from scheduler_solver.schema import Rule, Settings, ShiftType

from scheduler_backend import holidays, planning, setup_import
from scheduler_backend.config import Config
from scheduler_backend.excel_import import name_key
from scheduler_backend.models import (
    CoverCheck,
    CoverRequest,
    DropCheck,
    Employee,
    EmployeeQuickAdd,
    GenerateRequest,
    ImportCommit,
    Job,
    JobAccepted,
    JobKind,
    LeaveRecord,
    OverrideRecord,
    PlanEdit,
    ReplanRequest,
    StaffingCurve,
)
from scheduler_backend.months import mondays, month_dates, parse_month
from scheduler_backend.planning import InvalidRequestError
from scheduler_backend.repository import (
    ConflictError,
    NotFoundError,
    Repository,
    new_id,
    utcnow,
)

logger = Logger(service="api")
app = APIGatewayHttpResolver()


class Services:
    """Wired once per cold start; tests replace it with moto-backed clients."""

    def __init__(self, repo: Repository, queue_url: str | None, sqs: Any = None) -> None:
        self.repo = repo
        self.queue_url = queue_url
        self.sqs = sqs or boto3.client("sqs")

    @classmethod
    def from_env(cls) -> Services:
        cfg = Config.from_env()
        return cls(Repository(cfg.table_name, cfg.gym_id), cfg.queue_url)


_services: Services | None = None


def services() -> Services:
    global _services
    if _services is None:
        _services = Services.from_env()
        _services.repo.seed_defaults()
    return _services


def use_services(svc: Services | None) -> None:
    global _services
    _services = svc


def repo() -> Repository:
    return services().repo


# ------------------------------------------------------------------- helpers


def _json(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json", by_alias=True)
    if isinstance(value, list):
        return [_json(v) for v in value]
    if isinstance(value, dict):
        return {k: _json(v) for k, v in value.items()}
    return value


def ok(value: Any, status: int = 200) -> Response[str]:
    return Response(
        status_code=status,
        content_type="application/json",
        body=json.dumps(_json(value), ensure_ascii=False),
    )


def body() -> Any:
    raw = app.current_event.body
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        raise InvalidRequestError("body is not valid JSON") from None


def parse[M: BaseModel](cls: type[M], **extra: Any) -> M:
    data = body()
    if not isinstance(data, dict):
        raise InvalidRequestError("body must be a JSON object")
    return cls.model_validate({**data, **extra})


def query(name: str) -> str | None:
    return app.current_event.get_query_string_value(name)


def month_arg(month: str) -> str:
    try:
        parse_month(month)
    except ValueError as exc:
        raise InvalidRequestError(str(exc)) from None
    return month


def date_arg(value: str, name: str) -> dt.date:
    try:
        return dt.date.fromisoformat(value)
    except ValueError:
        raise InvalidRequestError(f"{name} must be YYYY-MM-DD") from None


def int_arg(value: str | None, name: str) -> int:
    try:
        return int(value or "")
    except ValueError:
        raise InvalidRequestError(f"{name} must be a number") from None


def error(status: int, message: str, details: Any = None) -> Response[str]:
    payload: dict[str, Any] = {"message": message}
    if details is not None:
        payload["details"] = details
    return Response(status_code=status, content_type="application/json", body=json.dumps(payload))


_STATUS: dict[type[Exception], int] = {
    NotFoundError: 404,
    ConflictError: 409,
    InvalidRequestError: 422,
}


@app.exception_handler([NotFoundError, ConflictError, InvalidRequestError])  # type: ignore[untyped-decorator]
def _known_error(exc: Exception) -> Response[str]:
    return error(_STATUS[type(exc)], str(exc))


@app.exception_handler(ValidationError)  # type: ignore[untyped-decorator]
def _invalid_body(exc: ValidationError) -> Response[str]:
    details = [
        {"loc": [str(p) for p in e["loc"]], "message": e["msg"]}
        for e in exc.errors(include_url=False)
    ]
    return error(422, "invalid request body", details)


# ------------------------------------------------------------- setup / import


def upload_bytes() -> bytes:
    """The uploaded .xlsx: a raw binary body, or JSON ``{"fileBase64": ...}``.

    The bytes stay in memory for this request only: never stored, never logged (FR-33).
    """
    event = app.current_event
    if event.is_base64_encoded:
        encoded = event.body or ""
    else:
        payload = body()
        if not isinstance(payload, dict) or not isinstance(payload.get("fileBase64"), str):
            raise InvalidRequestError("send the .xlsx file as the body, or as fileBase64")
        encoded = payload["fileBase64"]
    try:
        data = base64.b64decode(encoded, validate=True)
    except binascii.Error:
        raise InvalidRequestError("the file could not be decoded") from None
    if not data:
        raise InvalidRequestError("the file is empty")
    return data


@app.post("/setup/import/excel")
def import_excel_preview() -> Response[str]:
    return ok(setup_import.preview(repo(), upload_bytes()))


@app.post("/setup/import/commit")
def import_commit() -> Response[str]:
    return ok(setup_import.commit(repo(), parse(ImportCommit)), 201)


@app.get("/history")
def list_history() -> Response[str]:
    return ok(repo().list_history_weeks())


@app.delete("/history/<week_start>")
def delete_history(week_start: str) -> Response[str]:
    repo().delete_history_week(date_arg(week_start, "weekStart"))
    return ok(None, 204)


# ------------------------------------------------------------------ settings


@app.get("/settings")
def get_settings() -> Response[str]:
    return ok(repo().get_settings())


@app.put("/settings")
def put_settings() -> Response[str]:
    settings = parse(Settings)
    repo().put_settings(settings)
    return ok(settings)


@app.get("/shift-types")
def list_shift_types() -> Response[str]:
    return ok(repo().list_shift_types())


@app.post("/shift-types")
def create_shift_type() -> Response[str]:
    st = parse(ShiftType, id=new_id())
    repo().put_shift_type(st)
    return ok(st, 201)


@app.get("/shift-types/<type_id>")
def get_shift_type(type_id: str) -> Response[str]:
    return ok(repo().get_shift_type(type_id))


@app.put("/shift-types/<type_id>")
def put_shift_type(type_id: str) -> Response[str]:
    repo().get_shift_type(type_id)
    st = parse(ShiftType, id=type_id)
    repo().put_shift_type(st)
    return ok(st)


@app.delete("/shift-types/<type_id>")
def delete_shift_type(type_id: str) -> Response[str]:
    repo().delete_shift_type(type_id)
    return ok(None, 204)


@app.get("/staffing-curve")
def get_curve() -> Response[str]:
    return ok(StaffingCurve(weekdays=repo().get_curve()))


@app.put("/staffing-curve")
def put_curve() -> Response[str]:
    curve = parse(StaffingCurve)
    repo().put_curve(curve.weekdays)
    return ok(curve)


@app.get("/overrides")
def list_overrides() -> Response[str]:
    return ok(repo().list_overrides())


@app.post("/overrides")
def create_override() -> Response[str]:
    override = parse(OverrideRecord, id=new_id())
    repo().put_override(override)
    return ok(override, 201)


@app.delete("/overrides/<override_id>")
def delete_override(override_id: str) -> Response[str]:
    repo().delete_override(override_id)
    return ok(None, 204)


@app.get("/holidays")
def list_holidays() -> Response[str]:
    year = int_arg(query("year") or str(dt.date.today().year), "year")
    if not holidays.FIRST_YEAR <= year <= holidays.LAST_YEAR:
        raise InvalidRequestError(
            f"year must be between {holidays.FIRST_YEAR} and {holidays.LAST_YEAR}"
        )
    return ok(list(holidays.public_holidays(year)))


# ----------------------------------------------------------------- employees


@app.get("/employees")
def list_employees() -> Response[str]:
    return ok(repo().list_employees())


@app.post("/employees")
def create_employee() -> Response[str]:
    employee = parse(Employee, id=new_id())
    repo().put_employee(employee)
    return ok(employee, 201)


@app.post("/employees/bulk")
def bulk_add_employees() -> Response[str]:
    rows = TypeAdapter(list[EmployeeQuickAdd]).validate_python(body())
    if not rows:
        raise InvalidRequestError("send at least one row")
    existing = {name_key(e.name) for e in repo().list_employees()}
    created = []
    for row in rows:
        if name_key(row.name) in existing:
            continue  # already there (ignoring case and accents): match, don't duplicate
        employee = Employee(id=new_id(), name=row.name.strip(), contract_hours=row.contract_hours)
        repo().put_employee(employee)
        existing.add(name_key(employee.name))
        created.append(employee)
    return ok(created, 201)


@app.get("/employees/<employee_id>")
def get_employee(employee_id: str) -> Response[str]:
    return ok(repo().get_employee(employee_id))


@app.put("/employees/<employee_id>")
def put_employee(employee_id: str) -> Response[str]:
    repo().get_employee(employee_id)
    employee = parse(Employee, id=employee_id)
    repo().put_employee(employee)
    return ok(employee)


@app.delete("/employees/<employee_id>")
def delete_employee(employee_id: str) -> Response[str]:
    repo().delete_employee(employee_id)
    return ok(None, 204)


@app.get("/employees/<employee_id>/leave-balance")
def leave_balance(employee_id: str) -> Response[str]:
    year = int_arg(query("year") or str(dt.date.today().year), "year")
    return ok(planning.leave_balance(repo(), employee_id, year))


# --------------------------------------------------------------------- rules


def _check_rule_refs(rule: Rule) -> Rule:
    """FR-9: referenced employees must exist."""
    ids = {e.id for e in repo().list_employees()}
    for ref in (rule.employee_id, rule.params.get("otherEmployeeId")):
        if ref is not None and ref not in ids:
            raise InvalidRequestError(f"unknown employee {ref}")
    return rule


@app.get("/rules")
def list_rules() -> Response[str]:
    rules = repo().list_rules()
    employee_id = query("employeeId")
    if employee_id:
        rules = [r for r in rules if r.employee_id == employee_id]
    return ok(rules)


@app.post("/rules")
def create_rule() -> Response[str]:
    rule = _check_rule_refs(parse(Rule, id=new_id()))
    repo().put_rule(rule)
    return ok(rule, 201)


@app.get("/rules/<rule_id>")
def get_rule(rule_id: str) -> Response[str]:
    return ok(repo().get_rule(rule_id))


@app.put("/rules/<rule_id>")
def put_rule(rule_id: str) -> Response[str]:
    repo().get_rule(rule_id)
    rule = _check_rule_refs(parse(Rule, id=rule_id))
    repo().put_rule(rule)
    return ok(rule)


@app.delete("/rules/<rule_id>")
def delete_rule(rule_id: str) -> Response[str]:
    repo().delete_rule(rule_id)
    return ok(None, 204)


# --------------------------------------------------------------------- leave


@app.get("/leave")
def list_leave() -> Response[str]:
    leave = repo().list_leave(query("employeeId"))
    year = query("year")
    if year:
        y = int_arg(year, "year")
        leave = [lv for lv in leave if lv.start.year <= y <= lv.end.year]
    return ok(leave)


@app.get("/leave/balances")
def list_leave_balances() -> Response[str]:
    year = int_arg(query("year") or str(dt.date.today().year), "year")
    return ok(planning.leave_balances(repo(), year))


@app.post("/leave")
def create_leave() -> Response[str]:
    leave = parse(LeaveRecord, id=new_id())
    repo().get_employee(leave.employee_id)
    repo().put_leave(leave)
    # FR-14: warn, never block
    return ok({"leave": leave, "warnings": planning.leave_warnings(repo(), leave)}, 201)


@app.put("/leave/<leave_id>")
def put_leave(leave_id: str) -> Response[str]:
    old = repo().get_leave(leave_id)
    leave = parse(LeaveRecord, id=leave_id)
    repo().get_employee(leave.employee_id)
    repo().delete_leave(old.id)  # the key holds the employee and start date
    repo().put_leave(leave)
    return ok({"leave": leave, "warnings": planning.leave_warnings(repo(), leave)})


@app.delete("/leave/<leave_id>")
def delete_leave(leave_id: str) -> Response[str]:
    repo().delete_leave(leave_id)
    return ok(None, 204)


# ------------------------------------------------------------- generation jobs


def _enqueue(
    month: str,
    kind: JobKind,
    base: int | None,
    from_date: dt.date | None,
    weeks: list[dt.date] | None = None,
    follow_last_week: bool = False,
) -> Job:
    svc = services()
    if not svc.queue_url:
        raise InvalidRequestError("solver queue is not configured")
    if base is not None:
        svc.repo.get_plan(month, base)
    now = utcnow()
    job = Job(
        id=new_id(),
        kind=kind,
        month=month,
        base_version=base,
        from_date=from_date,
        weeks=weeks,
        follow_last_week=follow_last_week,
        created_at=now,
        updated_at=now,
    )
    svc.repo.put_job(job)
    svc.sqs.send_message(QueueUrl=svc.queue_url, MessageBody=json.dumps({"jobId": job.id}))
    logger.info("job queued", job_id=job.id, kind=kind, month=month)
    return job


@app.post("/plans/<month>/generate")
def generate(month: str) -> Response[str]:
    req = parse(GenerateRequest)
    month = month_arg(month)
    weeks = sorted(set(req.weeks)) if req.weeks else None
    if weeks:
        allowed = mondays(month)
        wrong = [w for w in weeks if w not in allowed]
        if wrong:
            raise InvalidRequestError(f"{wrong[0]} is not a Monday of planning month {month}")
    job = _enqueue(month, "generate", req.base_version, None, weeks, req.follow_last_week)
    return ok(JobAccepted(job_id=job.id, status=job.status), 202)


@app.post("/plans/<month>/replan")
def replan(month: str) -> Response[str]:
    req = parse(ReplanRequest)
    if req.from_date not in month_dates(month_arg(month)):
        raise InvalidRequestError(f"{req.from_date} is not in planning month {month}")
    job = _enqueue(month, "replan", req.base_version, req.from_date)
    return ok(JobAccepted(job_id=job.id, status=job.status), 202)


@app.get("/jobs/<job_id>")
def get_job(job_id: str) -> Response[str]:
    return ok(repo().get_job(job_id))


# --------------------------------------------------------------------- plans


@app.get("/plans/<month>")
def plan_index(month: str) -> Response[str]:
    return ok(repo().plan_index(month_arg(month)))


def _plan(month: str, version: str) -> Any:
    return repo().get_plan(month_arg(month), int_arg(version, "version"))


@app.get("/plans/<month>/v/<version>")
def get_plan(month: str, version: str) -> Response[str]:
    return ok(_plan(month, version))


@app.put("/plans/<month>/v/<version>")
def edit_plan(month: str, version: str) -> Response[str]:
    edit = parse(PlanEdit)
    plan = planning.save_edit(
        repo(), month_arg(month), int_arg(version, "version"), edit.assignments
    )
    return ok(plan, 201)


@app.post("/plans/<month>/check")
def check_plan(month: str) -> Response[str]:
    edit = parse(PlanEdit)
    return ok(planning.check_unsaved(repo(), month_arg(month), edit.assignments))


@app.post("/plans/<month>/v/<version>/validate")
def validate_plan(month: str, version: str) -> Response[str]:
    return ok(planning.validate(repo(), _plan(month, version)))


@app.post("/plans/<month>/cover")
def cover_unsaved(month: str) -> Response[str]:
    req = parse(CoverCheck)
    return ok(planning.cover_unsaved(repo(), month_arg(month), req.assignments, req))


@app.post("/plans/<month>/drops")
def drops_unsaved(month: str) -> Response[str]:
    return ok(planning.drops_unsaved(repo(), month_arg(month), parse(DropCheck)))


@app.post("/plans/<month>/v/<version>/cover")
def cover(month: str, version: str) -> Response[str]:
    return ok(planning.cover(repo(), _plan(month, version), parse(CoverRequest)))


@app.get("/plans/<month>/v/<version>/diff")
def plan_diff(month: str, version: str) -> Response[str]:
    from_version = int_arg(query("from"), "from")
    return ok(planning.diff(repo(), month_arg(month), from_version, int_arg(version, "version")))


@app.post("/plans/<month>/v/<version>/weeks/<week_start>/publish")
def publish(month: str, version: str, week_start: str) -> Response[str]:
    plan = _plan(month, version)
    pub = planning.publish_week(repo(), plan, date_arg(week_start, "weekStart"))
    return ok(pub, 201)


@app.get("/publications")
def list_publications() -> Response[str]:
    week = query("weekStart")
    return ok(repo().list_publications(date_arg(week, "weekStart") if week else None))


@app.get("/publications/<week_start>/v/<version>/export.csv")
def export_csv(week_start: str, version: str) -> Response[str]:
    pub = repo().get_publication(date_arg(week_start, "weekStart"), int_arg(version, "version"))
    return Response(
        status_code=200,
        content_type="text/csv; charset=utf-8",
        body=planning.publication_csv(pub),
        headers={
            "Content-Disposition": f'attachment; filename="roster-{week_start}-v{version}.csv"'
        },
    )


# ------------------------------------------------------------------- handler

Handler = Callable[[dict[str, Any], LambdaContext], dict[str, Any]]


@logger.inject_lambda_context(correlation_id_path=correlation_paths.API_GATEWAY_HTTP)
def handler(event: dict[str, Any], context: LambdaContext) -> dict[str, Any]:
    return app.resolve(event, context)
