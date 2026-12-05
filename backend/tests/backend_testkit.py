"""Shared helpers for backend tests: a moto DynamoDB table + SQS queue and an HTTP client."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, cast

import boto3
import pytest
from aws_lambda_powertools.utilities.typing import LambdaContext
from moto import mock_aws
from scheduler_backend import api
from scheduler_backend.repository import Repository

TABLE = "Scheduler-test"
REGION = "eu-central-1"


def create_table(client: Any, name: str = TABLE) -> None:
    """Same key schema as the CDK data stack."""
    client.create_table(
        TableName=name,
        KeySchema=[
            {"AttributeName": "PK", "KeyType": "HASH"},
            {"AttributeName": "SK", "KeyType": "RANGE"},
        ],
        AttributeDefinitions=[
            {"AttributeName": "PK", "AttributeType": "S"},
            {"AttributeName": "SK", "AttributeType": "S"},
        ],
        BillingMode="PAY_PER_REQUEST",
    )


def _encode(body: Any, raw: bytes | None) -> str | None:
    if raw is not None:
        return base64.b64encode(raw).decode()
    return None if body is None else json.dumps(body)


@dataclass
class Reply:
    status: int
    body: str
    headers: dict[str, str]

    @property
    def json(self) -> Any:
        return json.loads(self.body) if self.body else None


class Client:
    """Calls the API Lambda handler with API Gateway HTTP API (v2) events."""

    def __init__(self, svc: api.Services) -> None:
        self.svc = svc

    def call(self, method: str, path: str, body: Any = None, *, raw: bytes | None = None) -> Reply:
        raw_path, _, qs = path.partition("?")
        params = dict(p.split("=", 1) for p in qs.split("&")) if qs else None
        event = {
            "version": "2.0",
            "routeKey": "$default",
            "rawPath": raw_path,
            "rawQueryString": qs,
            "queryStringParameters": params,
            "headers": {"content-type": "application/octet-stream" if raw else "application/json"},
            "requestContext": {
                "http": {"method": method, "path": raw_path, "sourceIp": "127.0.0.1"},
                "requestId": "req-1",
                "stage": "$default",
                "authorizer": {"jwt": {"claims": {"sub": "manager"}, "scopes": None}},
            },
            "body": _encode(body, raw),
            "isBase64Encoded": raw is not None,
        }
        out = api.handler(event, cast(LambdaContext, LambdaContextStub()))
        return Reply(out["statusCode"], out.get("body") or "", out.get("headers") or {})

    def get(self, path: str) -> Reply:
        return self.call("GET", path)

    def post(self, path: str, body: Any = None) -> Reply:
        return self.call("POST", path, body if body is not None else {})

    def upload(self, path: str, data: bytes) -> Reply:
        """POST a binary body the way API Gateway passes it on (base64-encoded)."""
        return self.call("POST", path, raw=data)

    def put(self, path: str, body: Any) -> Reply:
        return self.call("PUT", path, body)

    def delete(self, path: str) -> Reply:
        return self.call("DELETE", path)


class LambdaContextStub:
    function_name = "api"
    memory_limit_in_mb = 512
    invoked_function_arn = "arn:aws:lambda:eu-central-1:123456789012:function:api"
    aws_request_id = "req-1"


@dataclass
class Env:
    repo: Repository
    client: Client
    sqs: Any
    queue_url: str

    def queued_job_ids(self) -> list[str]:
        out = self.sqs.receive_message(QueueUrl=self.queue_url, MaxNumberOfMessages=10)
        return [json.loads(m["Body"])["jobId"] for m in out.get("Messages", [])]


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Iterator[Env]:
    monkeypatch.setenv("AWS_DEFAULT_REGION", REGION)
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("POWERTOOLS_METRICS_NAMESPACE", "GymScheduler")
    with mock_aws():
        db = boto3.client("dynamodb", region_name=REGION)
        create_table(db)
        sqs = boto3.client("sqs", region_name=REGION)
        queue_url = sqs.create_queue(QueueName="jobs")["QueueUrl"]
        repo = Repository(TABLE, client=db)
        repo.seed_defaults()
        svc = api.Services(repo, queue_url, sqs)
        api.use_services(svc)
        yield Env(repo, Client(svc), sqs, queue_url)
        api.use_services(None)
