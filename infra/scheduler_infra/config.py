"""Deployment settings, read from CDK context (``cdk.json`` or ``-c key=value``)."""

from __future__ import annotations

from dataclasses import dataclass, field

from constructs import Node


@dataclass(frozen=True)
class StageConfig:
    stage: str = "dev"
    domain_prefix: str | None = None
    """Cognito managed-login domain prefix; must be globally unique per region."""
    callback_urls: list[str] = field(default_factory=lambda: ["http://localhost:5173/"])
    alarm_email: str | None = None
    retain_data: bool = False
    """Keep the table and user pool on ``cdk destroy`` (use for prod)."""
    api_code_path: str = "build/api"

    @property
    def prefix(self) -> str:
        return f"GymScheduler-{self.stage}"

    @classmethod
    def from_context(cls, node: Node) -> StageConfig:
        def get(key: str) -> object:
            return node.try_get_context(key)

        urls = get("callbackUrls")
        return cls(
            stage=str(get("stage") or "dev"),
            domain_prefix=str(get("domainPrefix")) if get("domainPrefix") else None,
            callback_urls=(
                [u for u in str(urls).split(",") if u] if urls else ["http://localhost:5173/"]
            ),
            alarm_email=str(get("alarmEmail")) if get("alarmEmail") else None,
            retain_data=str(get("retainData")).lower() == "true",
            api_code_path=str(get("apiCodePath") or "build/api"),
        )
