.PHONY: setup lint typecheck test check fe-check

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

check: lint typecheck test fe-check  ## Everything CI runs
