"""Runtime configuration from the Lambda environment."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Config:
    table_name: str
    queue_url: str | None
    gym_id: str = "main"
    """v1 has one gym; keys carry it so multi-tenancy is possible later (PRD §8.3)."""

    @classmethod
    def from_env(cls) -> Config:
        return cls(
            table_name=os.environ["TABLE_NAME"],
            queue_url=os.environ.get("QUEUE_URL"),
            gym_id=os.environ.get("GYM_ID", "main"),
        )
