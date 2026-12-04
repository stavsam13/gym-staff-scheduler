#!/usr/bin/env bash
# Pin Lambda dependencies from uv.lock (boto3 is provided by the Lambda runtime).
set -euo pipefail
cd "$(dirname "$0")/.."
export_reqs() {  # $1 = extra args
  uv export --frozen --no-dev --no-hashes --no-emit-workspace --no-header --no-annotate \
    --package scheduler-backend $1 \
    | grep -Ev '^(boto3|botocore|s3transfer|jmespath|python-dateutil|six|urllib3)=='
}
export_reqs "" > build/api-requirements.txt
# The solver image also needs OR-Tools: take its pins from the solver package's extra.
{ export_reqs ""; uv export --frozen --no-dev --no-hashes --no-emit-workspace --no-header \
    --no-annotate --package scheduler-solver --extra cpsat; } | sort -u > docker/solver-requirements.txt
