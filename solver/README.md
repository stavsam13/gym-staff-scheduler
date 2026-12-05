# scheduler_solver

A pure Python package with no AWS code. It plans a month of gym shifts with Google OR-Tools CP-SAT, checks plans against the rules, and suggests who can cover a slot. Spec: `PRD.md` §6.3–6.6 and §8.5.

| Module | What | Needs OR-Tools |
|---|---|---|
| `schema.py` | JSON input/output documents (Pydantic, camelCase) | no |
| `context.py` | Derived facts: opening hours, weeks, leave, contract days | no |
| `rules.py` | Per-assignment rule predicates shared by model and checker | no |
| `checker.py` | Lists every hard, policy and soft violation of a plan | no |
| `cover.py` | "Who can cover?": ranked fill / swap / move candidates | no |
| `explain.py` | Capacity and shortfall explanations | no |
| `model.py` | The CP-SAT model and `solve()` | **yes** (`cpsat` extra) |
| `defaults.py` | Seed shift types and staffing curve from the manager's sheets | no |
| `samples.py` | Synthetic example inputs with fake staff | no |

The API Lambda installs the package without the `cpsat` extra and uses the checker and "who can cover?". A test makes sure they never import OR-Tools.

## CLI

Run these from the `solver/` folder.

Solve a month. `solve` is the default command:

```bash
uv run python -m scheduler_solver examples/month_normal.json -o /tmp/feb.json
```

Re-plan from a date, keeping earlier days and locked shifts, and changing as little as possible:

```bash
uv run python -m scheduler_solver solve examples/month_normal.json --previous /tmp/feb.json --replan-from 2027-02-10
```

Who can cover employee e04's 07–15 shift on 17/02 (sick call)?

```bash
uv run python -m scheduler_solver cover examples/month_normal.json /tmp/feb.json --date 2027-02-17 --shift 07:00-15:00 --employee e04 --unavailable
```

Check a hand-made plan:

```bash
uv run python -m scheduler_solver check examples/week_hand_made_broken.json
```

Regenerate the example files:

```bash
uv run python -m scheduler_solver.samples
```

## Examples (fake names only)

| File | Scenario | Expected |
|---|---|---|
| `month_normal.json` | February 2027, 15 trainers, a 6h trainer on leave in week 2 | No gaps and no 6th days |
| `week_one_8h_out.json` | One 8h trainer on leave: exactly 530 person-hours for 530 needed | Only single-person gaps in low-priority hours (07:00 / 22:00) |
| `week_two_out.json` | Two 8h trainers out: 490 vs 530 | A mix of 6th days (spread across people) and thin hours, plus a capacity explanation |
| `week_limitations.json` | Mornings only, never Saturday, not-with, allowed shifts, unavailable day, pin, preference, max nights | All respected, no gaps |
| `week_hand_made_broken.json` | Anonymised copy of a real hand-made week | Checker flags: under-11h rest, three 6-day weeks, a 4-day week, a 7h contract doing 8h |

## How the model decides (weights in `Settings.weights`)

Each rule falls into one of three groups:

- **Never broken by the solver:** 11h rest, leave, hard limitations, one shift per day, shift length equal to the contract, and max consecutive days. Pins and frozen days are kept even if the manager placed them against a rule. The checker flags those.
- **Allowed when short (shortage policy):**
  - Understaffing an hour costs 1,000, 3,000 or 6,000 per missing person, for low, normal and peak priority hours.
  - Each further missing person in the same hour costs 4× more, so gaps are spread thin.
  - A 6th day costs 8,000.
  - Going below the peak floor costs 100,000.

  The result: a 6th day is used before several normal hours go thin, but not just to fill one or two low-priority hours.
- **Preferences and fairness:** soft rules (10 × the rule's weight), Saturday spread, morning/night balance, stability against the previous version, repeating a template week (last week's shifts, 60 per day that differs), and spreading 6th days across people.

The default time limit is 20 s. A gap-free February month is usually found in about 6 s on 2 CPU cores.
