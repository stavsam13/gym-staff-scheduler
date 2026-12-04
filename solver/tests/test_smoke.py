from scheduler_solver import __version__
from scheduler_solver.__main__ import main


def test_version() -> None:
    assert __version__ == "0.1.0"


def test_cli_without_input_prints_help() -> None:
    assert main([]) == 0
