#!/usr/bin/env bash
# Build the API Lambda bundle in build/api (no OR-Tools: checker + cover are pure Python).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
rm -rf build/api
bash scripts/export_requirements.sh
uv pip install --quiet --target build/api --python-version 3.12 \
  --python-platform x86_64-manylinux2014 --only-binary :all: -r build/api-requirements.txt
cp -r solver/scheduler_solver backend/src/scheduler_backend build/api/
find build/api -name '__pycache__' -type d -prune -exec rm -rf {} +
if [ -d build/api/ortools ]; then echo "OR-Tools must not be in the API bundle" >&2; exit 1; fi
du -sh build/api
