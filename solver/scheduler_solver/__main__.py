"""Command line interface.

    python -m scheduler_solver examples/month_normal.json             # solve (default command)
    python -m scheduler_solver solve INPUT -o result.json
    python -m scheduler_solver solve INPUT --previous result.json --replan-from 2027-02-10
    python -m scheduler_solver check examples/week_hand_made_broken.json
    python -m scheduler_solver cover INPUT result.json --date 2027-02-17 --shift 07:00-15:00 \\
        --employee e04 --unavailable
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from scheduler_solver import __version__
from scheduler_solver.schema import Assignment, SolverInput

COMMANDS = ("solve", "check", "cover")


def _load(path: str) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_input(path: str) -> SolverInput:
    data = _load(path)
    return SolverInput.model_validate(data.get("input", data))


def load_plan(path: str) -> list[Assignment]:
    """A plan file: a list of assignments, a solve result, or an {input, plan} document."""
    data = _load(path)
    if isinstance(data, dict):
        data = data.get("plan", data.get("assignments"))
    if not isinstance(data, list):
        raise SystemExit(f"{path}: no plan found (expected 'plan' or 'assignments')")
    return [Assignment.model_validate(a) for a in data]


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="scheduler_solver", description="Gym staff scheduler.")
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(dest="command")

    solve = sub.add_parser("solve", help="generate or re-plan a schedule")
    solve.add_argument("input")
    solve.add_argument("-o", "--output", help="write the result JSON here")
    solve.add_argument("--previous", help="previous plan/result: stability and locks")
    solve.add_argument("--replan-from", type=dt.date.fromisoformat, help="keep days before this")
    solve.add_argument("--time-limit", type=float, help="seconds (default from settings)")
    solve.add_argument("--quiet", action="store_true", help="print only the status line")

    check = sub.add_parser("check", help="list rule violations of a plan")
    check.add_argument("input")
    check.add_argument("plan", nargs="?", help="defaults to the input file's 'plan'")

    cover = sub.add_parser("cover", help='"who can cover?" for one slot')
    cover.add_argument("input")
    cover.add_argument("plan")
    cover.add_argument("--date", type=dt.date.fromisoformat, required=True)
    cover.add_argument("--shift", required=True, help="HH:MM-HH:MM")
    cover.add_argument("--employee", help="current assignee")
    cover.add_argument("--unavailable", action="store_true", help="assignee can't work (sick call)")
    cover.add_argument("--all", action="store_true", help="also list invalid candidates")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args_list = list(sys.argv[1:] if argv is None else argv)
    if args_list and not args_list[0].startswith("-") and args_list[0] not in COMMANDS:
        args_list.insert(0, "solve")
    parser = _parser()
    args = parser.parse_args(args_list)
    if args.command is None:
        parser.print_help()
        return 0
    if args.command == "solve":
        return _solve(args)
    if args.command == "check":
        return _check(args)
    return _cover(args)


def _solve(args: argparse.Namespace) -> int:
    from scheduler_solver.model import solve
    from scheduler_solver.report import result_text

    inp = load_input(args.input)
    update: dict[str, Any] = {}
    if args.previous:
        update["previous"] = load_plan(args.previous)
    if args.replan_from:
        update["freeze_before"] = args.replan_from
    if args.time_limit:
        update["settings"] = inp.settings.model_copy(update={"time_limit_seconds": args.time_limit})
    if update:
        inp = SolverInput.model_validate(inp.model_copy(update=update).model_dump())
    result = solve(inp)
    if args.output:
        Path(args.output).write_text(
            result.model_dump_json(by_alias=True, indent=2) + "\n", encoding="utf-8"
        )
    if args.quiet:
        missing = sum(s.missing for s in result.shortfalls)
        print(
            f"{result.status} {result.solve_seconds:.1f}s, {missing} missing person-hours,"
            f" {len(result.extra_days)} extra days"
        )
    else:
        print(result_text(inp, result))
    return 0 if result.status != "no_solution" else 1


def _check(args: argparse.Namespace) -> int:
    from scheduler_solver.checker import check
    from scheduler_solver.report import summary_text, violations_text

    inp = load_input(args.input)
    plan = load_plan(args.plan or args.input)
    report = check(inp, plan)
    print(violations_text(report))
    print()
    print(summary_text(report))
    return 1 if report.by_severity("hard") else 0


def _cover(args: argparse.Namespace) -> int:
    from scheduler_solver.cover import who_can_cover
    from scheduler_solver.report import candidates_text

    start, _, end = args.shift.partition("-")
    candidates = who_can_cover(
        load_input(args.input),
        load_plan(args.plan),
        args.date,
        start,
        end,
        assignee_id=args.employee,
        mark_unavailable=args.unavailable,
        show_all=args.all,
    )
    print(candidates_text(candidates))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
