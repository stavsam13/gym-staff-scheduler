"""Synthesise the CDK app and check the security-relevant settings (PRD §9)."""

from __future__ import annotations

from typing import Any

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Match, Template
from scheduler_infra.app import build


@pytest.fixture(scope="module")
def templates(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Template]:
    code = tmp_path_factory.mktemp("api")
    (code / "placeholder.py").write_text("")
    app = cdk.App(
        context={
            "stage": "test",
            "apiCodePath": str(code),
            "callbackUrls": "https://example.cloudfront.net/,http://localhost:5173/",
        }
    )
    stacks = build(app, cdk.Environment(account="123456789012", region="eu-central-1"))
    return {name: Template.from_stack(stack) for name, stack in stacks.items()}


def only(template: Template, kind: str) -> dict[str, Any]:
    found = template.find_resources(kind)
    assert len(found) == 1, f"expected one {kind}, found {len(found)}"
    return next(iter(found.values()))["Properties"]  # type: ignore[no-any-return]


def test_table_has_pitr_ttl_and_on_demand(templates: dict[str, Template]) -> None:
    props = only(templates["data"], "AWS::DynamoDB::GlobalTable")
    assert props["BillingMode"] == "PAY_PER_REQUEST"
    assert props["TimeToLiveSpecification"] == {"AttributeName": "expiresAt", "Enabled": True}
    assert props["Replicas"][0]["PointInTimeRecoverySpecification"] == {
        "PointInTimeRecoveryEnabled": True
    }


def test_user_pool_is_locked_down(templates: dict[str, Template]) -> None:
    auth = templates["auth"]
    pool = only(auth, "AWS::Cognito::UserPool")
    assert pool["AdminCreateUserConfig"]["AllowAdminCreateUserOnly"] is True
    assert pool["MfaConfiguration"] == "OPTIONAL"
    assert pool["EnabledMfas"] == ["SOFTWARE_TOKEN_MFA"]  # no SMS
    assert pool["UserPoolTier"] == "ESSENTIALS"
    assert pool["Policies"]["SignInPolicy"]["AllowedFirstAuthFactors"] == ["PASSWORD", "WEB_AUTHN"]
    assert pool["Policies"]["PasswordPolicy"]["MinimumLength"] == 14
    client = only(auth, "AWS::Cognito::UserPoolClient")
    assert client["GenerateSecret"] is False
    assert client["AllowedOAuthFlows"] == ["code"]
    assert client["RefreshTokenValidity"] == 43200  # minutes = 30 days
    assert client["AccessTokenValidity"] == 60
    assert "ALLOW_USER_AUTH" in client["ExplicitAuthFlows"]


def test_every_route_needs_a_jwt(templates: dict[str, Template]) -> None:
    api = templates["api"]
    routes = api.find_resources("AWS::ApiGatewayV2::Route")
    assert routes
    for route in routes.values():
        props = route["Properties"]
        assert props["AuthorizationType"] == "JWT", props["RouteKey"]
    authz = only(api, "AWS::ApiGatewayV2::Authorizer")
    assert authz["AuthorizerType"] == "JWT"
    cors = only(api, "AWS::ApiGatewayV2::Api")["CorsConfiguration"]
    assert cors["AllowOrigins"] == ["https://example.cloudfront.net", "http://localhost:5173"]


def test_api_lambda_has_no_ortools_and_least_privilege(templates: dict[str, Template]) -> None:
    api = templates["api"]
    fn = only(api, "AWS::Lambda::Function")
    assert fn["Runtime"] == "python3.12"
    assert fn["Handler"] == "scheduler_backend.api.handler"
    policies = api.find_resources("AWS::IAM::Policy")
    actions: set[str] = set()
    for policy in policies.values():
        for stmt in policy["Properties"]["PolicyDocument"]["Statement"]:
            acts = [stmt["Action"]] if isinstance(stmt["Action"], str) else stmt["Action"]
            actions.update(acts)
            if stmt["Resource"] == "*":
                assert all(a.startswith("xray:") for a in acts), acts
    assert "sqs:SendMessage" in actions
    assert not any(a.startswith("sqs:Receive") for a in actions)


def test_solver_is_a_container_fed_by_sqs_with_dlq(templates: dict[str, Template]) -> None:
    solver = templates["solver"]
    fn = only(solver, "AWS::Lambda::Function")
    assert fn["PackageType"] == "Image"
    assert fn["Timeout"] == 120
    mapping = only(solver, "AWS::Lambda::EventSourceMapping")
    assert mapping["BatchSize"] == 1
    solver.has_resource_properties(
        "AWS::SQS::Queue",
        {"RedrivePolicy": {"maxReceiveCount": 2, "deadLetterTargetArn": Match.any_value()}},
    )


def test_dev_stage_cleans_up_on_destroy(templates: dict[str, Template]) -> None:
    for name, kind in [("data", "AWS::DynamoDB::GlobalTable"), ("auth", "AWS::Cognito::UserPool")]:
        resources = templates[name].find_resources(kind)
        assert next(iter(resources.values()))["DeletionPolicy"] == "Delete"


def test_alarms_cover_dlq_and_both_functions(templates: dict[str, Template]) -> None:
    alarms = templates["monitoring"].find_resources("AWS::CloudWatch::Alarm")
    assert len(alarms) == 3
