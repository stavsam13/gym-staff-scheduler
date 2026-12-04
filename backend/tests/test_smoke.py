import scheduler_backend
import scheduler_solver


def test_backend_imports_solver() -> None:
    assert scheduler_backend.__version__ == "0.1.0"
    assert scheduler_solver.__version__ == "0.1.0"
