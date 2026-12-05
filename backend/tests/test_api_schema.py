"""The frontend's generated API types and mock seed must match the backend models."""

import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "export_api_schema.py"


def test_frontend_schema_and_seed_are_up_to_date() -> None:
    spec = importlib.util.spec_from_file_location("export_api_schema", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.main(["--check"]) == 0, "run `make api-types` and commit the result"
