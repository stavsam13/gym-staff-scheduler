.PHONY: setup lint typecheck test check fe-check api-types fe-dev build-lambda synth deploy destroy

setup:            ## Install all dependencies and git hooks
	uv sync
	pnpm --dir frontend install
	uv run pre-commit install

lint:             ## Lint and format-check Python
	uv run ruff check .
	uv run ruff format --check .

typecheck:        ## Type-check Python
	uv run mypy

test:             ## Run Python tests
	uv run pytest

fe-check:         ## Lint, type-check, test and build the frontend
	pnpm --dir frontend lint
	pnpm --dir frontend typecheck
	pnpm --dir frontend test
	pnpm --dir frontend build

api-types:        ## Regenerate the frontend's API types and mock seed from the backend models
	uv run python scripts/export_api_schema.py
	pnpm --dir frontend api-types

fe-dev:           ## Run the web app locally against the in-browser mock API (no AWS)
	pnpm --dir frontend dev

check: lint typecheck test fe-check  ## Everything CI runs

build-lambda:     ## Bundle the API Lambda into build/api and pin the solver image deps
	bash scripts/build_api_lambda.sh

synth: build-lambda  ## Synthesise the CDK app (no AWS credentials needed)
	cd infra && npx -y aws-cdk@2 synth -q

deploy: build-lambda ## Deploy all stacks to the signed-in AWS account
	cd infra && npx -y aws-cdk@2 deploy --all

destroy:          ## Remove all stacks of the stage
	cd infra && npx -y aws-cdk@2 destroy --all
