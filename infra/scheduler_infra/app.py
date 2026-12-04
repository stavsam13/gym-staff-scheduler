from __future__ import annotations

import aws_cdk as cdk

from scheduler_infra.config import StageConfig
from scheduler_infra.stacks import ApiStack, AuthStack, DataStack, MonitoringStack, SolverStack


def build(app: cdk.App, env: cdk.Environment | None = None) -> dict[str, cdk.Stack]:
    cfg = StageConfig.from_context(app.node)
    p = cfg.prefix
    data = DataStack(app, f"{p}-Data", cfg, env=env)
    auth = AuthStack(app, f"{p}-Auth", cfg, env=env)
    solver = SolverStack(app, f"{p}-Solver", cfg, table=data.table, env=env)
    api = ApiStack(
        app,
        f"{p}-Api",
        cfg,
        table=data.table,
        queue=solver.queue,
        user_pool=auth.user_pool,
        client=auth.client,
        env=env,
    )
    monitoring = MonitoringStack(
        app,
        f"{p}-Monitoring",
        cfg,
        functions=[api.function, solver.function],
        dlq=solver.dlq,
        env=env,
    )
    stacks: dict[str, cdk.Stack] = {
        "data": data,
        "auth": auth,
        "solver": solver,
        "api": api,
        "monitoring": monitoring,
    }
    for stack in stacks.values():
        cdk.Tags.of(stack).add("project", "gym-staff-scheduler")
        cdk.Tags.of(stack).add("stage", cfg.stage)
    return stacks
