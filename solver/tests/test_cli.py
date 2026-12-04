from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from scheduler_solver.__main__ import main
from solver_testkit import EXAMPLES


def test_help(capsys: pytest.CaptureFixture[str]) -> None:
    assert main([]) == 0
    assert "solve" in capsys.readouterr().out


def test_check_flags_hand_made_week(capsys: pytest.CaptureFixture[str]) -> None:
    code = main(["check", str(EXAMPLES / "week_hand_made_broken.json")])
    out = capsys.readouterr().out
    assert code == 1  # hard violations present
    assert "Fotis rests only 8h between Tue 08/12 (15:00-23:00) and Wed 09/12 (07:00-15:00)" in out
    assert "Rena works 6 days in the week of 07/12" in out


def test_solve_then_cover_then_replan(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "result.json"
    example = str(EXAMPLES / "week_limitations.json")
    assert main([example, "--time-limit", "10", "-o", str(out), "--quiet"]) == 0
    assert "0 missing person-hours" in capsys.readouterr().out
    result = json.loads(out.read_text())
    assert result["status"] in ("optimal", "feasible")
    wed = next(a for a in result["assignments"] if a["date"] == "2027-02-03")

    assert (
        main(
            [
                "cover",
                example,
                str(out),
                "--date",
                "2027-02-03",
                "--shift",
                f"{wed['start']}-{wed['end']}",
                "--employee",
                wed["employeeId"],
                "--unavailable",
            ]
        )
        == 0
    )
    assert capsys.readouterr().out.strip()

    assert (
        main([example, "--previous", str(out), "--replan-from", "2027-02-03", "--time-limit", "10"])
        == 0
    )
    assert "0 changed vs previous" in capsys.readouterr().out


def test_checker_and_cover_do_not_import_ortools() -> None:
    code = (
        "import sys, scheduler_solver.checker, scheduler_solver.cover, scheduler_solver.report;"
        "assert 'ortools' not in sys.modules, 'ortools imported'"
    )
    subprocess.run([sys.executable, "-c", code], check=True)
