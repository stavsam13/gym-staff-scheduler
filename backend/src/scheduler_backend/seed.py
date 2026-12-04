"""Seed a gym with the default settings, shift types and staffing curve.

    uv run python -m scheduler_backend.seed --table <TableName> [--gym main] [--demo-staff]

Safe to run twice: an already seeded gym is left untouched. ``--demo-staff`` adds the
15 fake trainers from the solver samples (never real names) for a demo or smoke test.
"""

from __future__ import annotations

import argparse

from scheduler_solver.samples import employees as sample_employees

from scheduler_backend.models import Employee
from scheduler_backend.repository import Repository


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--table", required=True, help="DynamoDB table name (stack output)")
    parser.add_argument("--gym", default="main")
    parser.add_argument("--demo-staff", action="store_true", help="add 15 fake trainers")
    args = parser.parse_args(argv)

    repo = Repository(args.table, args.gym)
    print("Seeded defaults." if repo.seed_defaults() else "Already seeded; left as is.")
    if args.demo_staff:
        existing = {e.name for e in repo.list_employees()}
        added = 0
        for e in sample_employees():
            if e.name not in existing:
                repo.put_employee(
                    Employee(id=e.id, name=e.name, contract_hours=e.contract_hours, tags=e.tags)
                )
                added += 1
        print(f"Added {added} fake trainers.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
