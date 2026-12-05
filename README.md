# Gym Staff Scheduler

Plans a whole month of gym staff shifts automatically, respecting labour rules (11h rest, 5-day week), leave, and per-trainer limitations. The manager publishes it week by week and adjusts it during the week with "who can cover?" suggestions.

It's a real tool for one gym manager, and a portfolio project for serverless AWS: CDK, Lambda, SQS, DynamoDB, Cognito, CloudFront, and GitHub Actions with OIDC.

- **Requirements, architecture and phases:** [`PRD.md`](PRD.md)
- **Status:** Phase 2 (backend API, solver worker and AWS infrastructure as code). See [`solver/README.md`](solver/README.md) for the solver and [`infra/README.md`](infra/README.md) to deploy.

## Repository layout

| Path | What |
|---|---|
| `solver/` | `scheduler_solver`: a pure Python package (no AWS). It holds the OR-Tools CP-SAT model, the rule checker and "who can cover?". |
| `backend/` | `scheduler_backend`: the API Lambda (all routes in PRD §8.4), the SQS solver worker, the DynamoDB repository and the seed CLI. Tests run against moto. |
| `frontend/` | React + TypeScript + Vite. |
| `infra/` | The AWS CDK app in Python: data, auth, solver, api and monitoring stacks. |
| `docker/` | The solver Lambda container image (OR-Tools). |
| `scripts/` | Lambda bundling and `api_demo.py`, an end-to-end walk-through against a deployed stack. |
| `.github/workflows/` | `ci.yml` runs lint, type checks, tests and the build on every PR and on `main`. |

## Prerequisites

- [uv](https://docs.astral.sh/uv/) ≥ 0.5. It installs Python 3.12 for you.
- Node.js 22.22 or newer (or 24.15+) and [pnpm](https://pnpm.io/) 10 or newer
- To deploy: an AWS account, the AWS CLI and Docker (see [`infra/README.md`](infra/README.md))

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

### The web app without AWS

`pnpm --dir frontend dev` (or `make fe-dev`) opens the app at <http://localhost:5173> with a
**mock API** running in the browser: a seeded gym with the 15 fake trainers and a demo
manager already signed in. Nothing is saved; reloading starts over. To use a deployed
backend instead, copy `frontend/.env.example` to `frontend/.env.local` and set
`VITE_API_URL` (real sign-in arrives in Phase 3l).

The frontend's API types (`frontend/src/api/types.gen.ts`) and the mock's starting data
(`frontend/src/mocks/seed.json`) are generated from the backend's Pydantic models. After
changing a model, run:

```bash
make api-types
```

A test and the frontend lint fail while the generated files are out of date.

## Data and privacy

The repo, tests, fixtures and screenshots use **fake names only**. Spreadsheets (`*.xlsx` and similar) are git-ignored and also blocked by a pre-commit hook and a CI check, because the manager's real sheets contain staff names. Importer tests build synthetic spreadsheets at test time.
