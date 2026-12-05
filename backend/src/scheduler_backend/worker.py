"""Solver worker: SQS -> solve -> new plan version (PRD §8.2).

Runs in the container Lambda that has OR-Tools. A job that fails for a known reason
(bad input, no solution) is marked ``failed`` and not retried. Unexpected crashes and
timeouts make SQS redeliver the message; after the queue's max receives it lands in
the dead-letter queue, which has an alarm.
"""

from __future__ import annotations

import json
from typing import Any

from aws_lambda_powertools import Logger, Metrics
from aws_lambda_powertools.metrics import MetricUnit
from aws_lambda_powertools.utilities.typing import LambdaContext
from pydantic import ValidationError

from scheduler_backend.config import Config
from scheduler_backend.models import Job
from scheduler_backend.months import week_dates
from scheduler_backend.planning import (
    InvalidRequestError,
    published_dates,
    solved_version,
    solved_weeks,
    solver_input,
)
from scheduler_backend.repository import NotFoundError, Repository

logger = Logger(service="solver")
metrics = Metrics(namespace="GymScheduler", service="solver")

_repo: Repository | None = None


def repository() -> Repository:
    global _repo
    if _repo is None:
        cfg = Config.from_env()
        _repo = Repository(cfg.table_name, cfg.gym_id)
    return _repo


def run_job(repo: Repository, job: Job) -> Job:
    """Solve ``job`` and store the result as the month's next plan version."""
    from scheduler_solver.model import solve  # OR-Tools: only in the solver image

    if job.status in ("succeeded", "failed"):
        logger.info("job already finished, skipping", job_id=job.id, status=job.status)
        return job
    job = repo.update_job(job, status="running")
    try:
        base = repo.get_plan(job.month, job.base_version) if job.base_version else None
        previous = base.assignments if base else []
        dates = [d for w in job.weeks for d in week_dates(w)] if job.weeks else None
        # a week asked for by name is re-planned even if it was published: publishing
        # it again lists what changed (FR-22b)
        frozen = [d for d in published_dates(repo, job.month) if not dates or d not in dates]
        frozen = frozen if base else []
        inp = solver_input(
            repo,
            job.month,
            dates=dates,
            base=previous if base else None,
            previous=previous,
            freeze_before=job.from_date if job.kind == "replan" else None,
            frozen_dates=frozen,
            follow_last_week=job.follow_last_week,
        )
        result = solve(inp)
        if result.status == "no_solution":
            musts = [r for r in inp.rules if r.request and r.is_hard]
            raise InvalidRequestError(
                "no plan satisfies the hard rules within the time limit; "
                + (
                    "try making some change requests 'if possible' instead of 'must', "
                    "or check locked shifts"
                    if musts
                    else "check pinned shifts and limitations"
                )
            )
        if job.weeks:
            plan = solved_weeks(repo, job.month, inp, result, base, job.weeks)
        else:
            plan = solved_version(repo, job.month, result, job.kind, job.base_version)
    except (InvalidRequestError, NotFoundError, ValidationError, ValueError) as exc:
        logger.warning("job failed", job_id=job.id, error=str(exc))
        metrics.add_metric(name="SolverJobFailed", unit=MetricUnit.Count, value=1)
        return repo.update_job(job, status="failed", error=str(exc))
    logger.info(
        "job succeeded",
        job_id=job.id,
        version=plan.version,
        solve_seconds=result.solve_seconds,
        status=result.status,
        missing_hours=sum(s.missing for s in result.shortfalls),
        extra_days=len(result.extra_days),
    )
    metrics.add_metric(name="SolveSeconds", unit=MetricUnit.Seconds, value=result.solve_seconds)
    return repo.update_job(job, status="succeeded", plan_version=plan.version)


@metrics.log_metrics
@logger.inject_lambda_context
def handler(event: dict[str, Any], context: LambdaContext) -> dict[str, Any]:
    repo = repository()
    for record in event.get("Records", []):
        job_id = json.loads(record["body"])["jobId"]
        run_job(repo, repo.get_job(job_id))
    return {"batchItemFailures": []}
