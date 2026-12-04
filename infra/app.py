"""CDK entry point: ``cdk synth`` / ``cdk deploy --all`` from the ``infra/`` folder."""

from __future__ import annotations

import os

import aws_cdk as cdk
from scheduler_infra.app import build

app = cdk.App()
build(
    app,
    cdk.Environment(
        account=os.environ.get("CDK_DEFAULT_ACCOUNT"),
        region=os.environ.get("CDK_DEFAULT_REGION", "eu-central-1"),
    ),
)
app.synth()
