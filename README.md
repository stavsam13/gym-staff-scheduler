# Gym Staff Scheduler

Plans a whole month of gym staff shifts automatically, respecting labour rules (11h rest, 5-day week), leave, and per-trainer limitations. The manager publishes it week by week and adjusts it during the week with "who can cover?" suggestions.

It's a real tool for one gym manager, and a portfolio project for serverless AWS: CDK, Lambda, SQS, DynamoDB, Cognito, CloudFront, and GitHub Actions with OIDC.

- **Requirements, architecture and phases:** [`PRD.md`](PRD.md)
- **Status:** Phase 1 (solver, rule checker and "who can cover?"; local only). See [`solver/README.md`](solver/README.md).

## Repository layout

| Path | What |
|---|---|
| `solver/` | `scheduler_solver`: a pure Python package (no AWS). It holds the OR-Tools CP-SAT model, the rule checker and "who can cover?". |
| `backend/` | `scheduler_backend`: the Lambda handlers (API and solver worker), models and repositories. |
| `frontend/` | React + TypeScript + Vite. |
| `infra/` | The AWS CDK app in Python (Phase 2). |
| `docker/` | The solver Lambda container image (Phase 2). |
| `.github/workflows/` | `ci.yml` runs lint, type checks, tests and the build on every PR and on `main`. |

## Prerequisites

- [uv](https://docs.astral.sh/uv/) ≥ 0.5. It installs Python 3.12 for you.
- Node.js 22 and [pnpm](https://pnpm.io/) 10

## Setup

```bash
make setup
```

This runs `uv sync`, `pnpm install` and `pre-commit install`.

## Everyday commands

```bash
make check
```

That's everything CI runs. The individual steps are:

```bash
uv run ruff check .
```

```bash
uv run ruff format .
```

```bash
uv run mypy
```

```bash
uv run pytest
```

```bash
uv run python -m scheduler_solver --help
```

```bash
pnpm --dir frontend dev
```

```bash
pnpm --dir frontend test
```

## Data and privacy

The repo, tests, fixtures and screenshots use **fake names only**. Spreadsheets (`*.xlsx` and similar) are git-ignored and also blocked by a pre-commit hook and a CI check, because the manager's real sheets contain staff names. Importer tests build synthetic spreadsheets at test time.
