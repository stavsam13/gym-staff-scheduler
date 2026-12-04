import subprocess
import sys


def test_api_lambda_does_not_import_ortools() -> None:
    """The API Lambda ships without OR-Tools (PRD §8.1); only the worker may import it."""
    code = (
        "import sys, scheduler_backend.api, scheduler_backend.worker;"
        "assert 'ortools' not in sys.modules, 'ortools imported'"
    )
    subprocess.run(
        [sys.executable, "-c", code],
        check=True,
        env={"TABLE_NAME": "t", "AWS_DEFAULT_REGION": "eu-central-1"},
    )
