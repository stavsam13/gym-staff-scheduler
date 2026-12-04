"""CLI entry point: ``python -m scheduler_solver <input.json>``.

Phase 0 placeholder; the real commands arrive in Phase 1 (PRD §12).
"""

import argparse
import sys
from collections.abc import Sequence

from scheduler_solver import __version__


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scheduler_solver", description=__doc__)
    parser.add_argument("--version", action="version", version=__version__)
    parser.add_argument("input", nargs="?", help="Solver input JSON (Phase 1)")
    args = parser.parse_args(argv)
    if args.input is None:
        parser.print_help()
        return 0
    print("Solving is not implemented yet (Phase 1).", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
