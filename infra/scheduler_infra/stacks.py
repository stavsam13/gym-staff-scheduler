"""CDK stacks (PRD §8.2, §9): data, auth, solver, api and monitoring.

The frontend stack (S3 + CloudFront) arrives with the UI in Phase 3.
"""

from __future__ import annotations

from pathlib import Path

from aws_cdk import (
    CfnOutput,
    Duration,
    RemovalPolicy,
    Stack,
)
from aws_cdk import aws_apigatewayv2 as apigw
from aws_cdk import aws_apigatewayv2_authorizers as authorizers
from aws_cdk import aws_apigatewayv2_integrations as integrations
from aws_cdk import aws_cloudwatch as cw
from aws_cdk import aws_cloudwatch_actions as cw_actions
from aws_cdk import aws_cognito as cognito
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_ecr_assets as ecr_assets
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_lambda_event_sources as sources
from aws_cdk import aws_logs as logs
from aws_cdk import aws_sns as sns
from aws_cdk import aws_sns_subscriptions as subs
from aws_cdk import aws_sqs as sqs
from constructs import Construct

from scheduler_infra.config import StageConfig

REPO_ROOT = Path(__file__).resolve().parents[2]
SOLVER_TIMEOUT = Duration.seconds(120)
"""Well above the solver's default 20 s limit, plus cold start and DynamoDB writes."""


def _removal(cfg: StageConfig) -> RemovalPolicy:
    return RemovalPolicy.RETAIN if cfg.retain_data else RemovalPolicy.DESTROY


class DataStack(Stack):
    def __init__(self, scope: Construct, cid: str, cfg: StageConfig, **kw: object) -> None:
        super().__init__(scope, cid, **kw)  # type: ignore[arg-type]
        self.table = dynamodb.TableV2(
            self,
            "Table",
            partition_key=dynamodb.Attribute(name="PK", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="SK", type=dynamodb.AttributeType.STRING),
            billing=dynamodb.Billing.on_demand(),
            point_in_time_recovery_specification=dynamodb.PointInTimeRecoverySpecification(
                point_in_time_recovery_enabled=True
            ),
            time_to_live_attribute="expiresAt",
            removal_policy=_removal(cfg),
            deletion_protection=cfg.retain_data,
        )
        CfnOutput(self, "TableName", value=self.table.table_name)


class AuthStack(Stack):
    """One admin-created user; passkey first, password + TOTP as fallback, no SMS (§7)."""

    def __init__(self, scope: Construct, cid: str, cfg: StageConfig, **kw: object) -> None:
        super().__init__(scope, cid, **kw)  # type: ignore[arg-type]
        # The passkey relying-party id is the login host and may be at most 63 characters.
        prefix = cfg.domain_prefix or f"gymsched-{cfg.stage}-{self.account}"
        login_host = f"{prefix}.auth.{self.region}.amazoncognito.com"
        self.user_pool = cognito.UserPool(
            self,
            "UserPool",
            self_sign_up_enabled=False,
            sign_in_aliases=cognito.SignInAliases(email=True),
            feature_plan=cognito.FeaturePlan.ESSENTIALS,
            sign_in_policy=cognito.SignInPolicy(
                allowed_first_auth_factors=cognito.AllowedFirstAuthFactors(
                    password=True, passkey=True
                )
            ),
            passkey_relying_party_id=login_host,
            passkey_user_verification=cognito.PasskeyUserVerification.REQUIRED,
            # Optional MFA: password sign-ins of a user with TOTP set up must pass TOTP;
            # passkey sign-ins (Face ID) are already multi-factor.
            mfa=cognito.Mfa.OPTIONAL,
            mfa_second_factor=cognito.MfaSecondFactor(otp=True, sms=False),
            password_policy=cognito.PasswordPolicy(
                min_length=14,
                require_lowercase=True,
                require_uppercase=True,
                require_digits=True,
                require_symbols=False,
                temp_password_validity=Duration.days(3),
            ),
            account_recovery=cognito.AccountRecovery.EMAIL_ONLY,
            removal_policy=_removal(cfg),
            deletion_protection=cfg.retain_data,
        )
        self.domain = self.user_pool.add_domain(
            "Domain",
            cognito_domain=cognito.CognitoDomainOptions(domain_prefix=prefix),
            managed_login_version=cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
        )
        self.client = self.user_pool.add_client(
            "WebClient",
            generate_secret=False,
            auth_flows=cognito.AuthFlow(user=True, user_srp=True, user_password=True),
            o_auth=cognito.OAuthSettings(
                flows=cognito.OAuthFlows(authorization_code_grant=True),
                scopes=[cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL],
                callback_urls=cfg.callback_urls,
                logout_urls=cfg.callback_urls,
            ),
            access_token_validity=Duration.hours(1),
            id_token_validity=Duration.hours(1),
            refresh_token_validity=Duration.days(30),
            prevent_user_existence_errors=True,
            enable_token_revocation=True,
        )
        cognito.CfnManagedLoginBranding(
            self,
            "Branding",
            user_pool_id=self.user_pool.user_pool_id,
            client_id=self.client.user_pool_client_id,
            use_cognito_provided_values=True,
        )
        CfnOutput(self, "UserPoolId", value=self.user_pool.user_pool_id)
        CfnOutput(self, "UserPoolClientId", value=self.client.user_pool_client_id)
        CfnOutput(self, "LoginDomain", value=f"https://{login_host}")


class SolverStack(Stack):
    """SQS queue -> container Lambda with OR-Tools; failures go to a DLQ."""

    def __init__(
        self,
        scope: Construct,
        cid: str,
        cfg: StageConfig,
        table: dynamodb.ITableV2,
        **kw: object,
    ) -> None:
        super().__init__(scope, cid, **kw)  # type: ignore[arg-type]
        self.dlq = sqs.Queue(
            self,
            "JobsDlq",
            retention_period=Duration.days(14),
            encryption=sqs.QueueEncryption.SQS_MANAGED,
            enforce_ssl=True,
        )
        self.queue = sqs.Queue(
            self,
            "Jobs",
            visibility_timeout=Duration.seconds(SOLVER_TIMEOUT.to_seconds() * 6),
            dead_letter_queue=sqs.DeadLetterQueue(queue=self.dlq, max_receive_count=2),
            encryption=sqs.QueueEncryption.SQS_MANAGED,
            enforce_ssl=True,
        )
        self.function = lambda_.DockerImageFunction(
            self,
            "SolverFunction",
            code=lambda_.DockerImageCode.from_image_asset(
                str(REPO_ROOT),
                file="docker/solver.Dockerfile",
                platform=ecr_assets.Platform.LINUX_AMD64,
                exclude=_docker_excludes(),
            ),
            architecture=lambda_.Architecture.X86_64,
            memory_size=2048,  # more memory = more vCPUs for CP-SAT's parallel workers
            timeout=SOLVER_TIMEOUT,
            reserved_concurrent_executions=None,
            environment={
                "TABLE_NAME": table.table_name,
                "POWERTOOLS_SERVICE_NAME": "solver",
                "POWERTOOLS_METRICS_NAMESPACE": "GymScheduler",
                "LOG_LEVEL": "INFO",
            },
            log_group=logs.LogGroup(
                self,
                "SolverLogs",
                retention=logs.RetentionDays.ONE_MONTH,
                removal_policy=RemovalPolicy.DESTROY,
            ),
            tracing=lambda_.Tracing.ACTIVE,
        )
        table.grant_read_write_data(self.function)
        self.function.add_event_source(sources.SqsEventSource(self.queue, batch_size=1))


def _docker_excludes() -> list[str]:
    return [
        ".git",
        ".venv",
        "**/__pycache__",
        "**/.pytest_cache",
        "**/.mypy_cache",
        ".ruff_cache",
        "cdk.out",
        "infra",
        "frontend",
        "build",
        "**/tests",
        "solver/examples",
        "*.xlsx",
        "*.xls",
    ]


class ApiStack(Stack):
    """HTTP API with a Cognito JWT authorizer on every route -> one API Lambda."""

    def __init__(
        self,
        scope: Construct,
        cid: str,
        cfg: StageConfig,
        table: dynamodb.ITableV2,
        queue: sqs.IQueue,
        user_pool: cognito.IUserPool,
        client: cognito.IUserPoolClient,
        **kw: object,
    ) -> None:
        super().__init__(scope, cid, **kw)  # type: ignore[arg-type]
        self.function = lambda_.Function(
            self,
            "ApiFunction",
            runtime=lambda_.Runtime.PYTHON_3_12,
            architecture=lambda_.Architecture.X86_64,
            handler="scheduler_backend.api.handler",
            code=lambda_.Code.from_asset(str(REPO_ROOT / cfg.api_code_path)),
            memory_size=1024,
            timeout=Duration.seconds(15),
            environment={
                "TABLE_NAME": table.table_name,
                "QUEUE_URL": queue.queue_url,
                "POWERTOOLS_SERVICE_NAME": "api",
                "LOG_LEVEL": "INFO",
            },
            log_group=logs.LogGroup(
                self,
                "ApiLogs",
                retention=logs.RetentionDays.ONE_MONTH,
                removal_policy=RemovalPolicy.DESTROY,
            ),
            tracing=lambda_.Tracing.ACTIVE,
        )
        table.grant_read_write_data(self.function)
        queue.grant_send_messages(self.function)

        issuer = f"https://cognito-idp.{self.region}.amazonaws.com/{user_pool.user_pool_id}"
        authorizer = authorizers.HttpJwtAuthorizer(
            "CognitoAuthorizer",
            jwt_issuer=issuer,
            jwt_audience=[client.user_pool_client_id],
        )
        self.api = apigw.HttpApi(
            self,
            "HttpApi",
            default_authorizer=authorizer,
            cors_preflight=apigw.CorsPreflightOptions(
                allow_origins=[u.rstrip("/") for u in cfg.callback_urls],
                allow_methods=[apigw.CorsHttpMethod.ANY],
                allow_headers=["authorization", "content-type"],
                max_age=Duration.hours(1),
            ),
        )
        self.api.add_routes(
            path="/{proxy+}",
            methods=[
                apigw.HttpMethod.GET,
                apigw.HttpMethod.POST,
                apigw.HttpMethod.PUT,
                apigw.HttpMethod.DELETE,
            ],
            integration=integrations.HttpLambdaIntegration("ApiIntegration", self.function),
        )
        stage = self.api.default_stage
        assert stage is not None
        cfn_stage = stage.node.default_child
        assert isinstance(cfn_stage, apigw.CfnStage)
        cfn_stage.default_route_settings = apigw.CfnStage.RouteSettingsProperty(
            throttling_burst_limit=20, throttling_rate_limit=10
        )
        CfnOutput(self, "ApiUrl", value=self.api.api_endpoint)


class MonitoringStack(Stack):
    """Alarms on API/solver errors and on anything landing in the DLQ."""

    def __init__(
        self,
        scope: Construct,
        cid: str,
        cfg: StageConfig,
        functions: list[lambda_.IFunction],
        dlq: sqs.IQueue,
        **kw: object,
    ) -> None:
        super().__init__(scope, cid, **kw)  # type: ignore[arg-type]
        topic = sns.Topic(self, "Alarms", enforce_ssl=True)
        if cfg.alarm_email:
            topic.add_subscription(subs.EmailSubscription(cfg.alarm_email))
        action = cw_actions.SnsAction(topic)
        alarms = [
            cw.Alarm(
                self,
                "DlqMessages",
                metric=dlq.metric_approximate_number_of_messages_visible(
                    period=Duration.minutes(5)
                ),
                threshold=1,
                evaluation_periods=1,
                comparison_operator=cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
                treat_missing_data=cw.TreatMissingData.NOT_BREACHING,
                alarm_description="A generation job failed repeatedly and is in the DLQ.",
            )
        ]
        for i, fn in enumerate(functions):
            alarms.append(
                cw.Alarm(
                    self,
                    f"Errors{i}",
                    metric=fn.metric_errors(period=Duration.minutes(5)),
                    threshold=1,
                    evaluation_periods=1,
                    comparison_operator=cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
                    treat_missing_data=cw.TreatMissingData.NOT_BREACHING,
                )
            )
        for alarm in alarms:
            alarm.add_alarm_action(action)
        CfnOutput(self, "AlarmTopicArn", value=topic.topic_arn)
