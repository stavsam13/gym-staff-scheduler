# PRD: Gym Staff Scheduler — v2

> Product Requirements Document. This is the source of truth for scope, architecture and phases.
> **For Claude Code:** work one phase at a time (see §12). Don't start a phase before the previous one's acceptance criteria pass. Ask before changing the stack or architecture decisions in §8.

**v2 changes (2026-12-04):** rewritten after a requirements session with the manager's real data (two weekly schedules, 30/11–05/12 and 07/12–12/12). Main changes: no roles; continuous shifts of contract length plus an hourly staffing curve, instead of fixed shift templates with per-role headcount; month planning with weekly publishing; an explicit shortage policy; "who can cover?" suggestions; a leave balance; passkey login. The decision log is in §15.

---

## 1. Overview

A web app that lets a gym manager **plan a whole month of staff shifts in advance**, generated automatically. The plan respects:

- availability and leave
- labour rules (11h rest, 5-day week)
- per-trainer limitations that the manager configures

The manager publishes **one week at a time** to the team. During the week he adjusts the plan when ad hoc requests come in, with help from the app: it suggests who can cover a slot, and it can re-plan from a date onwards while changing as little as possible.

It's a real tool for one real user (a gym manager). It's also a portfolio project to gain hands-on **AWS** experience (serverless, IaC, CI/CD, security).

## 2. Problem

Today the manager plans the month in an Excel grid (hours × names per day) and rebuilds it every week. This is slow and error-prone:

- **Capacity is tight.** 15 staff × 5 days = 75 person-days a week, against about 70 needed. If one person is on leave, there's zero slack. If two are out, the week can't be covered with 5-day weeks, so someone gets a 6th day or some hours run thin.
- **The 11h rest rule is easy to break by hand.** You can't go from 15–23 straight into 07–15. The manager works around it with "bridge" shifts (13–21) or a day off in between. In the sample week 07–12/12, one person worked 6 days and had only about 8h rest between shifts.
- **Ad hoc requests keep coming** ("I can't do Friday", leave, sick days), and each one can force him to rework the week.
- Sharing happens by photo, message, PDF or Excel.

## 3. Users

| User | Description | Access |
|---|---|---|
| **Manager** (only user in v1) | Also an employee who appears in the schedule. Configures staff, limitations and leave. Generates, edits and publishes schedules. | Full |
| Staff (future, out of scope for v1) | View own shifts | Read-only |

v1 has **exactly one user account**. Self sign-up is disabled. The manager is an ordinary `Employee` in the data and is scheduled like everyone else.

## 4. Goals and non-goals

### Goals (v1)
1. Manage employees, shift types, the staffing curve, and per-trainer limitations in a simple UI.
2. Generate a valid **month** plan in seconds with one click.
3. When the month can't be fully covered, still return the **best possible** plan and **explain clearly**: which hours are understaffed, who got a 6th day, and why.
4. Handle mid-month changes:
   - **"Who can cover?"** gives instant, ranked suggestions for one slot
   - **re-plan from a date** with minimal changes, and a diff of what moved
5. Track leave: a calendar plus a yearly balance per person.
6. **One-time setup in about 15 minutes:** a wizard with pre-seeded defaults, quick-add, and optional import from his existing Excel sheet.
7. **Publish week by week.** Share a roster image or PDF (WhatsApp-friendly). CSV export.
8. Run on AWS within the free tier, or a few €/month at most.
9. Use production-style engineering: IaC, CI/CD, tests, least-privilege IAM, monitoring.

### Non-goals (v1)
- Staff-facing accounts or a mobile app
- Payroll, clock-in/out, attendance tracking
- Multiple gyms or locations. Lending a trainer to another branch is recorded as an "away" day. Don't design in a way that makes multi-gym impossible later.
- Split shifts (for example 4h morning + 4h night). The manager edits these by hand in the rare cases they happen.
- Messaging integrations (WhatsApp API, Telegram, n8n). Sharing means a downloadable image or PDF.
- LLM features (Phase 5)
- Shift swapping between staff

## 5. Glossary

- **Employee / trainer:** a staff member who can be scheduled. The manager is one of them.
- **Contract hours:** hours per working day (8, 7 or 6). Each employee works **5 days per week**.
- **Shift type:** a named continuous time block that can be assigned on specific weekdays, for example `07–15`, `13–21`, `16–22`, or `Sat 10–18`. Its length must equal the contract hours of whoever works it.
- **Shift family:** `morning` (starts before 12:00) or `night` (starts at 12:00 or later). Used by limitations and fairness.
- **Staffing curve:** the **minimum** headcount for each opening hour, for each weekday, with a priority for each hour.
- **Assignment:** one employee working one shift on one date. It stores the actual start and end times (a snapshot), not just a reference to a shift type.
- **ΡΕΠΟ (day off):** a weekday on which an employee doesn't work. It's derived from the plan and assigned by the solver.
- **ΑΔΕΙΑ (leave):** a date range entered by the manager, with a type: annual, sick, or other.
- **Away / unavailable day:** a one-off day when someone can't be scheduled, for example lent to another branch or a personal request. It doesn't count against leave.
- **6th day:** a 6th working day in one week, which means overtime. The solver uses it only to cover a shortage.
- **Limitation / rule:** a per-trainer or global condition. **Hard** rules must hold. **Preferences** (soft rules) have a weight.
- **Plan:** the set of assignments for one planning month, versioned.
- **Planning month:** all Mon–Sat weeks whose **Monday** falls in that calendar month. Weeks are never split across plans.
- **Publication:** a frozen snapshot of one week of a plan, shared with staff.
- **Generation job:** an asynchronous solver run that produces a new plan version.

## 6. Functional requirements

### 6.1 Employees
- FR-1: Create, read, update and delete employees. Each employee has:
  - name
  - contract hours/day (8/7/6)
  - days/week (default 5)
  - yearly annual-leave allowance (days)
  - active flag
  - an internal note
- FR-2: Store only data needed for scheduling (GDPR data minimisation). Store the resulting limitation, not the reason behind it. For example, store "mornings only", never "has children".
- FR-3: Deleting an employee removes their personal data. Past published rosters keep an anonymised placeholder name.

### 6.2 Opening hours, shift types and staffing curve
- FR-4: **Opening hours** per weekday. Defaults: Mon–Fri 07:00–23:00, Sat 10:00–18:00, Sun closed.
- FR-5: **Shift types:** create, read, update and delete. Each has a name, start, end, and the weekdays it's allowed on. The length is derived. Seed the defaults observed in the manager's data:

  | Length | Shift types |
  |---|---|
  | 8h | 07–15, 08–16, 13–21, 15–23, Sat 10–18 |
  | 7h | 08–15, 14–21, 16–23 |
  | 6h | 16–22, 17–23 |

- FR-6: **Staffing curve:** a minimum headcount per hour slot per weekday, plus an hour **priority** (`low` / `normal` / `peak`). Seed from the manager's normal week:

  | Weekday hours | Minimum |
  |---|---|
  | 07:00–08:00 | 3 |
  | 08:00–13:00 | 6 |
  | 13:00–15:00 | 6 |
  | 15:00–21:00 | 7 |
  | 21:00–22:00 | 6 |
  | 22:00–23:00 | 5 |

  Saturday is 10:00–18:00 with a minimum of 5. Exact values are confirmed with the manager (§13).
- FR-7: **Date overrides:** holiday closures, shorter hours, or a different minimum on a given date. The app lists the coming **Greek public holidays** (fixed dates plus Clean Monday, Good Friday, Easter Sunday and Monday, and Whit Monday, from Orthodox Easter) so the manager can mark each one closed or set its hours in one click. A holiday stays a normal working day until he does: the app never closes the gym by itself.
- FR-8: An assignment stores its own start and end times. Editing a shift type or the curve never changes existing plans or publications.

### 6.3 Limitations (rules)
Each rule has a type, parameters, an optional date range, and a **Hard / Preference** toggle. Any rule can be narrowed to some weekdays with the `onWeekdays` parameter (for example "no mornings on Tuesdays"). Rules made from change requests carry `request: true` (FR-22b). Preferences also have a weight. Rules are **data, not code**: adding a rule instance needs no deployment. Adding a new rule **type** is a code change in the solver plus a schema change.

**Per trainer** (none pre-filled; the manager adds them as needed):

| Rule type | Example | Default |
|---|---|---|
| `FAMILY_ONLY` | mornings only / nights only | hard |
| `ALLOWED_SHIFTS` | only 16–22 or 17–23 | hard |
| `EARLIEST_START` / `LATEST_END` | not before 08:00 / not after 21:00 | hard |
| `NEVER_WEEKDAY` | never Saturday | hard |
| `FIXED_DAY_OFF` | ΡΕΠΟ always Wednesday | preference |
| `UNAVAILABLE_DATE` | can't work on 17/12 (also used for "away", for example lent to another branch) | hard |
| `MAX_SATURDAYS_MONTH` | max 2 | hard |
| `MAX_NIGHTS_WEEK` | max 3 night shifts | hard |
| `PREFER_FAMILY` / `AVOID_FAMILY` | prefers nights | preference |
| `NOT_WITH` / `ALWAYS_WITH` | not on the same shift family on the same day as X | preference |
| `PINNED_ASSIGNMENT` | locked: Employee A, 22/12, 08–16 | hard |

**Global** (pre-set, editable in Settings):

| Rule | Default | Solver behaviour |
|---|---|---|
| `MIN_REST_HOURS` | 11h | **Always hard.** The solver never breaks it. Manual edits that break it show a warning. |
| `DAYS_PER_WEEK` | 5 | Exactly 5, plus an optional 6th day (see §6.5 shortage policy) |
| `SHIFT_LENGTH_MATCHES_CONTRACT` | on | Hard for the solver. A manual edit can override it, with a warning. |
| `MAX_CONSECUTIVE_DAYS` | 6 | hard |
| `FAIR_SATURDAYS` | on | Spread Saturdays evenly over the month (preference) |
| `BALANCE_FAMILIES` | on | Balance mornings and nights per person over the month, unless the person has `FAMILY_ONLY` (preference) |

- FR-9: Rules are validated on save (for example, end date ≥ start date, and the referenced employee exists).
- FR-10: The UI shows a "Limitations" tab on each trainer's page.

### 6.4 Leave (ΑΔΕΙΑ)
- FR-11: The manager records leave: employee, date range, type (`annual`, `sick`, `other`), and an optional internal note. In v1 he enters it himself when staff ask.
- FR-12: Leave is a hard block for generation.
- FR-13: **Leave balance:** used, allowance and remaining per year, per employee. Only `annual` counts against the allowance. Only working days count, using the **counting basis** setting (default 5-day, so Saturday is not counted; the 6-day option counts Mon–Sat). Public holidays inside a leave period are not counted as leave days. There's no automatic carry-over between years: the manager can set a starting balance.
- FR-14: Saving leave that would go over the allowance, or that overlaps the same person's other leave, shows a warning but is not blocked. The form shows the working days the leave costs and what will be left before saving.
- FR-15: **Leave view:** a year or month calendar of who is off, plus a balance table. The month planner shows a small balance badge next to each name.

### 6.5 Plan generation
- FR-16: The manager selects a planning month and clicks **Generate**. This creates a generation job and returns immediately. The UI polls the job status (`queued → running → succeeded | failed`) and shows the draft when it's done. Target: under 30 s for 15–20 employees, 4–5 weeks (typically a few seconds).
- FR-17: **Context:** the final week of the previous planning month is passed to the solver as fixed history, so rest, consecutive-day and fairness rules carry across the boundary.
- FR-18: **Shortage policy:** when the minimum can't be met, the solver is allowed to:
  1. **understaff hours**, cheapest first: `low`-priority hours (for example 07:00 and 22:00), then `normal`. `peak` hours are protected by a configurable floor (default: ≥ 5 people from 08:00 to 21:00 on weekdays).
  2. **give a 6th day.** It is penalised, spread fairly over the month, and preferred over going below the floor.

  The solver **never** breaks the 11h rest, leave, or other hard limitations.
- FR-19: **Spare capacity:** when there are more people than the minimum needs, the solver places the extras on `peak` hours by default.
- FR-20: **Explanations:** the result always contains:
  - understaffed hours, for example "Fri 21:00–22:00: 5/6"
  - 6th days with the reason, for example "Employee B: 6 days (+8h). 2 people on leave this week; weekly capacity 65 vs. 70 needed."
  - preference violations
  - a per-employee summary: hours vs. contract, days, Saturdays, mornings/nights, 6th days

### 6.6 Mid-month changes
- FR-21: **Who can cover?** The manager selects an assignment or an empty slot (date + shift). Optionally he first marks the assignee unavailable. The app then lists candidates **without a solver run**, ranked by cost:
  - ✓ valid as-is (they have ΡΕΠΟ that day and it doesn't create a 6th day, or …)
  - ⚠ valid with a cost (it would be their 6th day, or it breaks a preference)
  - ↔ swap suggestions (exchange shifts with someone on the same day)

  Candidates that would break a hard rule are hidden by default, with a "show all" toggle. Picking one changes only those assignments. Target: under 500 ms.

  **Drag to swap or cover.** Most cover is a swap, so the panel starts on "wants to swap". The manager can also drag a shift onto another cell of the week. While it is held, every cell is checked (`POST /plans/{month}/drops`, the same rule checker): green means it works, light green means it works with a catch, grey means not possible, and the reason is given. Dropping on someone who is off that day gives them the shift. Dropping on someone's shift the same day swaps the two shifts. Dropping on their shift on another day swaps days: they work the dragged day, and the dragged person works theirs. A cross-day swap needs each of them free on the other's day. On a phone, "Swap or cover" picks the shift up and a tap on a green cell drops it. Every drop is an unsaved edit with Undo. Swaps stay within one Mon–Sat week. Target: under 1 s for a week.
- FR-22: **Re-plan from date X.** Everything before X and every published day stays frozen, as do pinned assignments. Everything from X onwards is re-solved with a **stability penalty** (prefer the previous assignments). The result shows a **diff**: which assignments changed, per person.
- FR-22a: **Week by week, or the whole month.** Managers often plan one week at a time, using the week before as the reference. The manager can plan:
  - **one week** (the rest of the month stays as it is), or
  - **every week not planned yet** (the whole month the first time).

  Either way he can **start from last week**: the solver prefers the same shift on the same weekday as the week before (a soft preference, `templateChange`, below every hard rule and the coverage targets), and the result says how many days differ. **Copy last week** does the same with no solver: last week's shifts become unsaved edits, minus days that no longer fit (leave, away, closed days, a changed contract), and are checked live like any edit. A week with no shifts shows as "not planned yet": it raises no warnings and no shortfalls.
- FR-22b: **Change requests.** After a week is planned, trainers ask for changes ("Kostas can't do Tuesday morning", "Maria needs Friday off"). The manager adds each one from the Week page, or from a cell of the grid, by picking **who**, **which day** and **what**:
  - needs the day off
  - no morning shift / no night shift
  - works a set shift (always a "must", one day only)

  Each one is **Must** (a hard rule) or **If possible** (a preference with weight 100, so it outweighs keeping about ten shifts as they were but never an hour below the minimum). It applies to **this day only**, or to **that weekday every week**. A request is stored as a limitation with `request: true`: one date is `from`/`to` (or a pinned shift), every week is the `onWeekdays` parameter (or `NEVER_WEEKDAY` for a day off). So the planner, the checker and "who can cover?" all respect it. The page shows each request as met or not met in the current plan. **Re-plan this week** re-solves only that week with the stability penalty (as few changes as possible), even if it was already published, and the result says how many shifts changed and which requests could not be met. If "must" requests make the week impossible, the error says to make some of them "if possible".
- FR-23: Any manual edit is validated live against hard rules. Violations are shown as warnings, not blocked: the manager has the final say.
- FR-24: Lock and unlock individual assignments (pins).

### 6.7 Views, publishing and sharing
- FR-25: **Month view** (main screen, laptop-first):
  - roster grid: employees × all working days of the planning month, with week separators and each week's status (draft/published)
  - cells show the shift (`07–15`), `ΡΕΠΟ`, `ΑΔΕΙΑ` or `AWAY`, plus lock and warning icons
  - per-person totals column
  - a per-day **coverage row** that turns red when any hour is below minimum. Selecting it opens that day's hourly breakdown.
- FR-26: **Week view:** the same grid for 6 days. This is the unit that gets published and shared. On a phone it's the default view, and the user swipes between weeks.

  **Where work happens (3j3):** the Week view is the workspace: plan, edit, swap, cover, fix and publish all happen there. The Month view is a read-only overview of the planning month. Clicking a shift or a week's status opens it on its week, ready to change, and the month can still be planned or re-planned in one go from there. Next to the week's dates, a status label says where the week stands (not planned yet / draft, not shared yet / changed since published / published), with one yellow Publish button at the top. Screens show what needs attention and keep what's fine quiet: mornings and evenings are tinted apart, days off are faint, a total stands out only when it is off the contract, the legend lists only what is on screen, and an empty week says "Nothing planned yet" rather than "No rule is broken".
- FR-27: **Publish week:** freezes that week as an immutable `Publication` (version n). Editing a published week creates a new draft of that week. Publishing again creates version n+1 and highlights **what changed since the last share**, so the manager can tell the affected people.
- FR-28: **Share:**
  - roster image (PNG): name × day → hours / ΡΕΠΟ / ΑΔΕΙΑ / AWAY, sized to read on a phone, with the cells changed since the previous version outlined. On a phone, **Share…** opens the share sheet (WhatsApp and so on).
  - print/PDF through the browser (a plain black-on-white table)
  - CSV export

  A publication lists the whole team (in the order of the team list), even people with a whole week of ΡΕΠΟ, plus their leave and away days. An empty week can't be published. The Week page shows whether the team has the latest plan, lists the changes not shared yet, and after publishing again lists who to tell. Earlier versions stay downloadable.
- FR-29: **History:** all plan versions and publications are kept.

### 6.8 Phone workflow (must work well on an iPhone)
The Overview opens with today and a short **to-do list**: this week and next week, each with where it stands, the days below the minimum still to come (with **Fix**), and one button for the next step (Plan it / Publish / Publish changes). Near the end of a month it adds the next month to plan.

On the phone the manager can:

- see today and this week
- mark someone unavailable and use "who can cover?"
- add leave
- publish the week and share the PNG

Full month planning is designed for the laptop. On the phone it works, but it's a secondary layout.

How it's built (3j): the Overview opens with three cards. **Today** lists who works in the morning and the evening, who is on leave or away, and whether every hour has its minimum. **This week** says whether the week is planned, shared, or changed since it was shared. **This month** shows how many weeks are planned. On a phone the Week grid fits the screen without scrolling sideways: the hours column is hidden and the icons shrink. The cell editor opens as a sheet above the bottom bar. A swipe left or right on the grid moves to the next or previous week; a swipe that starts on a form control or on the edit sheet is ignored.

As built (3j4): a gap comes before sharing. Gaps are written as people and hours ("1 trainer short 10–18"), not trainer-hours, and the coverage row shows the most trainers missing at once. When a week still to come has a gap, its to-do row's one button is **Fix Sat 12/12**, and the Week page's Publish buttons turn grey and say **Publish anyway** (publishing still works). Text actions are underlined so they read as buttons. Rows that say nothing are left out: the Employees list shows limitations only for trainers who have any, and leave balances list only who took leave until an allowance is set.

### 6.9 First-run setup and Excel import
The manager describes his **staff**, never the schedule: the app produces the schedule. Setup happens **once**, takes about 10–15 minutes, and is guided by a wizard shown while there are no employees.

| Step | What the manager does | Defaults |
|---|---|---|
| 1. Gym setup | Reviews opening hours, shift types, the staffing curve and global rules | All pre-seeded (FR-4 to FR-6, §6.3) |
| 2. Add trainers | **Either** a quick-add table (name + hours/day per row; pasting a list of names fills the rows) **or** Excel import (FR-31) | 5 days/week, no limitations, allowance blank |
| 3. Limitations | Only for trainers who have any | none |
| 4. Leave | Only for current or known upcoming leave | none |
| 5. Generate | Generates the first planning month | — |

Every step can be skipped and revisited later. The wizard ends on the month view.

**As built (3k):** the wizard lives at `/setup` (the Overview links to it while there are no trainers). A row of numbered steps at the top shows where the manager is; any step can be opened directly, and each one says what is already done (e.g. "4 trainers: …").

**As built (3j5):** a new manager lands on the setup the first time (an empty Overview sends them there once). The setup shows "N of 5 done" with a five-part meter, and opens on the first step not done. Until the first plan exists (in last month, this month or next week's month), the Overview shows a **Finish setting up** card instead of the to-do list, and every other page a thin bar, "Setup 2 of 5 done · Continue: Limitations →". Steps with nothing to count (checking the gym, no limitations, no leave) count as done once the manager moves past them, remembered on the device. Empty Week, Month and Leave pages point to the setup, the empty Employees page offers the same two choices as the setup, and the first plan ends on the Month page with "Your first plan is ready" and a link to the next week. Past weeks can be browsed with the week arrows; a past week that was never planned says so instead of offering to plan it.
- Step 1 sums up the pre-filled gym in three lines (open hours, shifts by length, rules), each with **Change**.
- Step 2 offers two clear choices: **Import my Excel sheet** or **Type them in** (the quick-add table).
- The import preview has numbered sections (trainers, the week itself, leave, limitations we noticed, good to know). Its own Save is the only yellow button until it's saved.

The same import is on the Employees page (**Import from Excel**). In demo mode, any file gives the preview of a made-up week with fake names.

- FR-30: **Bulk quick-add:** the trainers table accepts many rows at once. Only name and contract hours are required.
- FR-31: **Import from Excel** (optional, setup and Employees page). The manager uploads one of his existing weekly sheets in the current layout:
  - one block per weekday, with the date in the header
  - hourly rows from 07:00 to 23:00
  - names in the cells
  - ΑΔΕΙΑ and ΡΕΠΟ notes in the side column

  The importer then shows a **preview** before anything is saved:
  1. **Trainers detected:** names, plus hours/day inferred from their usual shift length. The manager can fix a name or hours before confirming. Names already in the system are matched, not duplicated.
  2. **The week as history:** imported as a read-only past week, so the first generated month respects the 11h rest and consecutive days after it.
  3. **Leave found:** ΑΔΕΙΑ entries become proposed leave records.
  4. **Suggested limitations:** patterns the importer notices, for example "Employee X only worked 17–23 this week: add 'nights only'?" Each one is off by default and the manager ticks the ones he wants. One week is weak evidence, so the UI says so.
  5. **Warnings:** problems the checker found in the imported week (6-day weeks, under-11h rest). They are information only.
- FR-32: Excel import is **best effort**. Cells the importer can't read are listed in the preview as "skipped", never silently dropped. Other layouts are out of scope.
- FR-33: **Privacy:** the uploaded file is parsed in memory by the API Lambda and **never stored**: not in S3, not in DynamoDB, not in logs. Only the records the manager confirms are saved. Test fixtures for the importer are **synthetic** spreadsheets with fake names, built in the same layout.

## 7. Non-functional requirements

- **Security:**
  - Only the manager's account can access the UI **and** the API.
  - Strong authentication: a **passkey** as the primary login (Face ID / Touch ID, synced through iCloud Keychain), and an **authenticator-app TOTP** as fallback. **No SMS.**
  - Refresh token lasts 30 days. Access token lasts 1h.
  - Least-privilege IAM per Lambda. No secrets in the repo.
- **Privacy / GDPR:**
  - Data is stored in an EU region (`eu-central-1` Frankfurt or `eu-south-1` Milan).
  - Minimal personal data. The ability to delete an employee and their data.
  - **Real staff names never go into the repo, tests, fixtures or screenshots.**
- **Cost:** under €5/month at expected usage. AWS Budget alert configured.
- **Reliability:** DynamoDB point-in-time recovery enabled. Infrastructure is reproducible from code (`deploy`/`destroy`).
- **Performance:**
  - API p95 under 500 ms, excluding generation.
  - "Who can cover?" under 500 ms.
  - Month generation under 30 s.
- **Usability:**
  - Laptop-first for planning. Fully usable on an iPhone for the §6.8 workflow.
  - UI language is English first, i18n-ready for Greek. The ΡΕΠΟ/ΑΔΕΙΑ labels are translatable strings.
- **Observability:** structured JSON logs, CloudWatch alarms on Lambda errors and solver failures.

## 8. Architecture

### 8.1 Tech stack (decisions)
| Area | Choice | Notes |
|---|---|---|
| Language (backend + solver + IaC) | **Python 3.12** | One language everywhere |
| Solver | **Google OR-Tools CP-SAT** | Constraint programming |
| Rule checker | **Pure Python module inside the solver package, with no OR-Tools import** | Shared by the solver's tests, the API's live validation and "who can cover?". It keeps OR-Tools out of the API Lambda. |
| API | **API Gateway (HTTP API) + AWS Lambda** | Lambda Powertools for logging, tracing and validation |
| Solver runtime | **Lambda container image** (ECR) | OR-Tools is too big for a zip package |
| Async jobs | **SQS** queue → solver Lambda | Dead-letter queue for failures. A month solve takes seconds, so a synchronous call would fit within API Gateway's limits. Async is kept on purpose, for robustness and as AWS learning. |
| Database | **DynamoDB** (on-demand) | Cheap at this scale. PITR on. |
| Auth | **Cognito User Pool** (managed login, Essentials tier) | Self sign-up disabled. Passkeys + TOTP MFA. JWT authorizer on API Gateway. Verify the passkey relying-party/domain setup in Phase 2. |
| Frontend | **React + TypeScript + Vite** | Hosted on S3 + CloudFront (OAC, private bucket). PNG export happens client-side, drawn on a canvas (no library), so it looks the same on every phone. |
| IaC | **AWS CDK (Python)** | |
| CI/CD | **GitHub Actions** with an **OIDC** role to AWS | No long-lived AWS keys |
| Tests | pytest, moto (AWS mocks), Vitest (frontend) | |

### 8.2 High-level flow
```
Browser (React) ──HTTPS──> CloudFront ──> S3 (static site)
       │
       │  JWT (Cognito, passkey login)
       ▼
API Gateway (HTTP API, JWT authorizer)
       │
       ▼
API Lambda(s) ── rule checker (pure Python) ──> DynamoDB
       │  POST /plans/{month}/generate | /replan
       ▼
     SQS ──> Solver Lambda (container, OR-Tools) ──> DynamoDB (job + new plan version)
                       │
                       └─ failures ──> DLQ + CloudWatch alarm
```

### 8.3 Data model (DynamoDB)
There's a single table `Scheduler` with a generic PK/SK and a `gymId` prefix, so multi-tenancy is possible later. v1 uses one fixed `gymId`.

| Entity | PK | SK | Key attributes |
|---|---|---|---|
| Settings | `GYM#<gymId>` | `SETTINGS` | openingHours{weekday}, global rules, shortage policy (floor, weights), leaveCountingBasis |
| Employee | `GYM#<gymId>` | `EMP#<empId>` | name, contractHours, daysPerWeek, leaveAllowance{year}, tags[], active |
| ShiftType | `GYM#<gymId>` | `STYPE#<id>` | name, start, end, weekdays[], family (derived) |
| StaffingCurve | `GYM#<gymId>` | `CURVE#<weekday>` | slots[{hour, min, priority}] |
| DateOverride | `GYM#<gymId>` | `OVR#<date>#<id>` | closed?, hours?, slots? |
| Rule | `GYM#<gymId>` | `RULE#<ruleId>` | type, employeeId?, params{}, from?, to?, hard, weight |
| Leave | `GYM#<gymId>` | `LEAVE#<empId>#<startDate>#<id>` | startDate, endDate, type, note |
| Plan | `GYM#<gymId>` | `PLAN#<yyyy-mm>#v<n>` | status (draft), basedOn, assignments[{date, empId, start, end, locked, source}], result{shortfalls, sixthDays, explanations, summary} |
| PlanHead | `GYM#<gymId>` | `PLAN#<yyyy-mm>#HEAD` | currentVersion |
| Publication | `GYM#<gymId>` | `PUB#<weekStart>#v<n>` | planRef, assignments (week snapshot), publishedAt, diffFromPrev |
| Job | `JOB#<jobId>` | `META` | status, kind (generate/replan), month, fromDate?, error?, createdAt, resultRef |

A plan for 15 employees × about 26 days is a few hundred small assignments, well under DynamoDB's 400 KB item limit. Claude Code may refine this design (for example, by adding GSIs) but must document changes here.

**As implemented (Phase 2):**
- Each item stores its record in one `doc` attribute: the same camelCase JSON the API returns, validated by the shared Pydantic models. This avoids float↔Decimal conversions and keeps one schema for API, storage and solver. Only keys and a few control attributes (`version` on PlanHead, `info` on plan versions, `expiresAt`) are separate attributes.
- Version numbers in sort keys are zero-padded (`PLAN#2027-02#v0003`, `PUB#2027-02-01#v0002`) so they sort correctly.
- A new plan version and the PlanHead update are written in one transaction, conditional on the expected head version (optimistic locking). A stale manual edit gets `409`.
- Job items expire after 90 days (TTL on `expiresAt`).
- No GSIs are needed: every access is by the gym's partition key and a sort-key prefix.

### 8.4 API (all routes require a JWT)
```
GET/PUT            /settings
POST               /setup/import/excel      body: .xlsx (≤ 1 MB)  → preview { employees, historyWeek, leave, suggestedRules, warnings, skipped }  (nothing saved)
POST               /setup/import/commit     body: confirmed subset of the preview → created records
GET                /history                 DELETE /history/{weekStart}   (imported past weeks)
POST               /employees/bulk          body: [{ name, contractHours }]
GET/POST           /employees               GET/PUT/DELETE /employees/{id}
GET                /employees/{id}/leave-balance?year=YYYY
GET                /holidays?year=YYYY      → Greek public holidays of that year
GET/POST           /shift-types             GET/PUT/DELETE /shift-types/{id}
GET/PUT            /staffing-curve          (all weekdays)
GET/POST           /overrides               DELETE         /overrides/{id}
GET/POST           /rules                   GET/PUT/DELETE /rules/{id}
GET/POST           /leave                   PUT/DELETE     /leave/{id}
GET                /leave/balances?year=YYYY   (every employee's balance, for the Leave page)
POST               /plans/{month}/generate         body: { baseVersion?, weeks?, followLastWeek? } → { jobId }
POST               /plans/{month}/replan           body: { baseVersion, fromDate } → { jobId }
GET                /jobs/{jobId}                   → { status, planRef?, error? }
GET                /plans/{month}                  (versions + head)
GET/PUT            /plans/{month}/v/{n}            (read / save manual edits as new version; PUT …/v/0 starts a month with no plan)
POST               /plans/{month}/v/{n}/validate   → hard-rule violations + warnings
POST               /plans/{month}/check            → the same for unsaved edits (body: assignments), so the grid warns while editing
POST               /plans/{month}/v/{n}/cover      body: { date, shift | employeeId, markUnavailable?, showAll? } → ranked candidates
POST               /plans/{month}/cover            the same on unsaved edits: body adds { assignments }
GET                /plans/{month}/v/{n}/diff?from={m}
POST               /plans/{month}/v/{n}/weeks/{weekStart}/publish → publication
GET                /publications?weekStart=YYYY-MM-DD
GET                /publications/{weekStart}/v/{n}/export.csv
```
Request and response schemas are defined with Pydantic and validated at the edge. All routes are served by one API Lambda (Powertools router); bad input returns `422` with field details, unknown ids `404`, stale versions `409`. The `/setup/import/*` routes ship with the Excel importer in Phase 3 (D24).

### 8.5 Solver spec
- **Input:** a pure JSON document containing:
  - employees, shift types, the staffing curve and overrides, rules, and leave
  - the dates to solve
  - frozen and pinned assignments
  - the previous week as history
  - the previous version (for stability)

  The solver is a **pure Python package with no AWS dependencies**, runnable from a CLI and unit-testable.
- **Variables:**
  - `x[e, d, t] ∈ {0,1}`: employee *e* works shift type *t* on date *d*. It's only created if *t* is allowed that weekday, `len(t) == contractHours(e)`, and *e* isn't hard-blocked (leave, unavailable, or a limitation).
  - `short[d, h] ≥ 0`: understaffing for hour slot *h* on date *d*.
  - `sixth[e, w] ∈ {0,1}`: employee *e* works a 6th day in week *w*.
- **Hard constraints:**
  - at most one shift per person per day
  - `Σ_d,t x[e,d,t] = daysPerWeek(e) + sixth[e,w]` for each week
  - 11h rest: forbid pairs (t on d, t' on d+1) where the gap is under 11h, including against the history week
  - max consecutive days, leave and unavailability, hard limitations, pins and frozen days
  - `Σ_e,t covering h x[e,d,t] + short[d,h] ≥ min[d,h]`
  - the peak floor: `min[d,h] − short[d,h] ≥ floor` on protected hours, itself with slack and a very high penalty, so the model is never infeasible
- **Objective (minimise),** heaviest first:
  1. floor breaches
  2. `short` weighted by hour priority
  3. `sixth`, plus the unevenness of 6th days across people
  4. preference violations
  5. fairness deviations (Saturdays, family balance)
  6. stability changes versus the previous version
  7. days that differ from last week, when the manager starts from last week (FR-22a)
  8. spare-capacity placement off-peak

  All weights are configurable. Implemented defaults (Phase 1, see `solver/README.md`):
  - A missing person-hour costs 1,000 / 3,000 / 6,000 for low / normal / peak hours.
  - Each further missing person in the same hour costs 4× more, so gaps are spread thin.
  - A 6th day costs 8,000.
  - A floor breach costs 100,000 per person-hour.

  Coverage always outweighs fairness. A 6th day is preferred over several thin normal hours, but not over one or two thin low-priority hours.
- **Output:**
  - assignments (with start and end times)
  - shortfalls per date and hour
  - 6th days with reasons
  - a per-employee summary
  - solver status and solve time
  - human-readable explanations

  Explanations are computed from capacity, for example "Week 07/12: 13 available × 5 days = 65 person-days < 70 needed."
- **Time limit:** configurable (default 20 s). The solver returns the best solution found.
- **Rule checker** (no OR-Tools): given a plan plus its context, it returns violations per rule. Used for validation, "who can cover?", and as a test oracle for the solver's output.

## 9. Security and privacy checklist
- [ ] Cognito: self sign-up off, passkey + TOTP MFA, no SMS, strong password policy, admin-created user only
- [ ] Documented break-glass procedure (admin password/MFA reset via CLI)
- [ ] API Gateway JWT authorizer on **every** route
- [ ] S3 bucket private, served only through CloudFront OAC, HTTPS only
- [ ] One IAM role per Lambda, least privilege (scoped to the table and queue ARNs)
- [ ] GitHub Actions deploys via an OIDC role. No AWS keys in GitHub secrets.
- [ ] No real personal data in the repo, tests, fixtures or screenshots. The manager's sample schedules are anonymised to fake names before use.
- [ ] `.env*`, `cdk.out/`, `cdk.context.json` with account details, and the original `.xlsx` samples are git-ignored
- [ ] CORS restricted to the CloudFront domain
- [ ] AWS Budget alert (for example €5) and CloudTrail enabled on the account

## 10. Cost estimate (expected usage: 1 user, a few generations per week)
Lambda, API Gateway, SQS, DynamoDB on-demand, Cognito (1 MAU, Essentials tier), S3 and CloudFront are effectively within free tier or cents. ECR storage for the solver image is about €0.10/month. A custom domain (optional) costs about €10–15/year, plus €0.50/month for a Route 53 hosted zone. **Avoid:** NAT Gateways, RDS, always-on EC2.

## 11. Repository structure
```
/
├── PRD.md
├── README.md                # what, why, architecture diagram, how to run & deploy, cost
├── solver/                  # pure Python package, no AWS imports
│   ├── scheduler_solver/
│   │   ├── model.py         # CP-SAT model
│   │   ├── checker.py       # rule checker (no OR-Tools import)
│   │   ├── cover.py         # "who can cover?" ranking (uses checker)
│   │   └── explain.py
│   ├── tests/
│   └── examples/            # sample JSON inputs with fake staff
├── backend/                 # Lambda handlers (API + solver worker), models, repositories
│   ├── src/
│   └── tests/
├── frontend/                # React + TS + Vite
├── infra/                   # AWS CDK app (stacks: data, auth, api, solver, frontend, monitoring)
├── docker/solver.Dockerfile
└── .github/workflows/       # ci.yml (lint+test on PR), deploy.yml (main → AWS via OIDC)
```
Tooling: `uv` for Python dependencies, `ruff` + `mypy`, `pre-commit`, and `pnpm` for the frontend. The API Lambda packages `scheduler_solver.checker` / `cover` without OR-Tools (an optional dependency extra).

## 12. Delivery phases

### Phase 0: Repo and local foundation
- Repo skeleton per §11, linting, pre-commit, and a CI workflow that runs tests on PRs.
- **Done when:** `ci.yml` passes on an empty test suite, and the README has setup instructions.

### Phase 1: Solver, checker and "who can cover?" (local only, no AWS)
- Implement the solver package and CLI: `python -m scheduler_solver examples/month_normal.json`, plus `--replan-from YYYY-MM-DD` and `cover` subcommands.
- Implement all rule types in §6.3, the hourly coverage with slack, the shortage policy, explanations, stability, pins and frozen days, and month-boundary history.
- Example inputs use **15 fake employees**: 11 × 8h, 2 × 7h, 2 × 6h, one of them flagged as manager. They include:
  - `month_normal.json`: one person (a 6h trainer) on leave in one week, everything else normal. Expect no shortfall and no 6th days.
  - `week_one_8h_out.json`: one 8h trainer on leave. Capacity equals demand exactly (530 = 530 person-hours), so only single-person gaps in low-priority hours are acceptable.
  - `week_two_out.json`: two people out in the same week. Expect 6th days and/or low-priority understaffing, with a correct capacity explanation.
  - `week_hand_made_broken.json`: an anonymised copy of the manager's 07–12/12 week. The checker must flag the 6-day weeks and the under-11h rest.
  - `week_limitations.json`: mornings only, never Saturday, not-with, and more.
- **Done when:**
  - unit tests cover every rule type
  - the examples above produce the expected results
  - no solver output ever fails the checker's hard rules
  - a month with 20 employees solves in under 30 s
  - "who can cover?" returns in under 500 ms

### Phase 2: Backend and infrastructure (API without UI)
- CDK stacks: DynamoDB, Cognito (passkey + TOTP), HTTP API + Lambdas, SQS + the solver container Lambda + DLQ.
- All endpoints in §8.4: CRUD, generate/replan/jobs, validate, cover, diff, publish, CSV, leave balance.
- Seed script: default shift types, staffing curve and settings.
- The Excel import routes (`/setup/import/*`) are built with the importer in Phase 3 (D24).
- Create the manager user manually, with a documented CLI command and the break-glass reset.
- **Done when:**
  - `cdk deploy` works from scratch
  - a script or `curl` collection can authenticate, create data, generate a month, run "cover", publish a week, and fetch the CSV
  - `cdk destroy` cleans up
  - tests use moto

### Phase 3: Frontend
- Passkey login (Cognito managed login).
- Pages:
  - Employees (with a Limitations tab)
  - Shift types and staffing curve
  - Leave (calendar + balances)
  - Settings
  - **Month view** and **Week view** (§6.7)
- Generate and re-plan with job polling and a diff display. "Who can cover?" panel. Live validation warnings, lock/unlock, publish week with a "changed since last share" view. Roster PNG, print and CSV.
- Phone layout for the §6.8 workflow.
- **First-run setup wizard** (§6.9) with bulk quick-add and **Import from Excel**: upload, preview, confirm. The importer is a pure-Python module in `backend/` (openpyxl), unit-tested against synthetic sheets, including one that mirrors the "broken" week.
- **Done when:** starting from an empty account, the manager can set up the gym with the wizard (manually or from his Excel) in about 15 minutes, and can do a full monthly cycle in the browser without the API docs: plan the month, publish week 1, handle a sick call via "who can cover?", and republish.

### Phase 4: Production hardening
- GitHub Actions deploy on `main` via OIDC. Separate `dev` and `prod` stages (CDK context).
- CloudWatch alarms (Lambda errors, DLQ messages, solver timeouts) sent to email. Structured logs. X-Ray tracing.
- PITR, budget alert, and a README with an architecture diagram, cost notes and screenshots (fake data).
- **Done when:** a merge to `main` deploys automatically, alarms fire in a test, and the README is portfolio-ready.

### Phase 5 (optional, later)
- **Quick add from text (LLM):** the manager pastes or types a request in Greek or English, for example "Η Μαρία δεν μπορεί Παρασκευή βράδυ τον Ιανουάριο" ("Maria can't do Friday nights in January"). The app proposes a structured rule or leave entry, and the manager confirms it. It uses Amazon Bedrock in an EU region. The LLM **never writes assignments** and only fills in the forms that already exist. Optionally it also rephrases the solver explanations in Greek.
- Staff read-only accounts (Cognito group), custom domain, Greek UI, emailing the published week via SES, time-off requests submitted by staff.
- Multi-location support (lending staff to another branch).
- Split shifts.

## 13. Open questions (none block Phases 0–1)
1. Confirm the **hourly minimum** per weekday and the hour priorities (the seeds in FR-6 come from the 30/11 week).
2. **Leave counting basis:** 5-day or 6-day? Ask the accountant. The default is 5-day.
3. The **yearly annual-leave allowance** per employee.
4. The default **peak floor** (≥ 5 people from 08:00 to 21:00?) and whether some people should never get a 6th day.
5. When to publish: which weekday, and how far ahead.
6. **Capacity is tight by design.** With all 15 trainers a week has 570 person-hours for 530 needed (the seed curve). One 8h trainer on leave leaves **zero slack**, and two out are 40h short. Does that match his experience? Is he OK with the solver's default trade-off (thin 07:00/22:00 hours first, then 6th days spread across people)?
7. In the 07–12/12 sheet, a **7h trainer worked 07–15 (8h)** on Thursday. Was that a longer day by agreement, or does the first row mean a later start for that person?

## 14. Success metrics
- The manager's planning time drops from hours to under 15 minutes per week (including handling ad hoc changes).
- He uses it for real for at least 4 consecutive weeks, ideally a full planning month.
- Zero hard-rule violations in published weeks that he didn't knowingly override.

## 15. Decision log (requirements session, 2026-12-04)
| # | Decision |
|---|---|
| D1 | Coverage is an hourly minimum per weekday. Each person works at most one **continuous** shift per day, of contract length. No split shifts in v1. |
| D2 | No roles. A single pool of staff. |
| D3 | The manager is the only app user and is also scheduled as an employee. |
| D4 | No fixed per-person constraints by default. The manager configures hard and soft limitations per trainer. |
| D5 | The planning horizon is a month, adjusted weekly. |
| D6 | The other branch (lending staff) is out of scope. It's recorded as an "away" day. |
| D7 | Saturday is 10:00–18:00 with 5 people. Sunday is closed. |
| D8 | Shortage policy: understaff low-priority hours and/or give a fair 6th day. Never break the 11h rest (only manual overrides can, with a warning). |
| D9 | Plan per month, publish per week. Republishing shows what changed since the last share. |
| D10 | Leave has its own view (calendar + balance per person and type). |
| D11 | The leave counting basis is a setting. The default is 5-day. |
| D12 | Limitations are per trainer, each hard or a weighted preference. Global labour rules are pre-set. |
| D13 | The constraint set in §6.3 is approved, including fairness (Saturdays, family balance) and pair rules. (The senior tag was dropped later, see D26.) |
| D14 | The LLM "quick add from text" is Phase 5. It runs on Bedrock in the EU and never writes assignments. |
| D15 | The staffing curve is a minimum. Spare people go to peak hours by default. |
| D16 | Shifts start at 07:00. Weekdays are 07:00–23:00. |
| D17 | Staff get the roster view (PNG/PDF). CSV stays as a raw export. No hourly-grid or Excel export in v1. |
| D18 | The manager's main screen is the month view with totals and a coverage row. The week view is for publishing and sharing. |
| D19 | Login uses a passkey (iPhone Face ID, synced through iCloud Keychain to the Mac) with TOTP as fallback. No SMS. 30-day session. |
| D20 | Laptop-first for planning. The iPhone covers quick actions (cover, leave, publish, share). |
| D21 | A planning month means the Mon–Sat weeks whose Monday falls in that month, so weeks are never split. (Chosen by Claude as a default; can be revisited.) |
| D22 | A shared pure-Python rule checker (no OR-Tools) powers validation and "who can cover?". The SQS async solve is kept on purpose. |
| D23 | Setup is a one-time wizard (§6.9). The manager describes staff, never the schedule. All gym-level settings come pre-seeded. |
| D24 | Excel import of one existing weekly sheet is in v1 (Phase 3): it creates trainers, imports the week as history, proposes leave and suggested limitations, and goes through a preview before anything is saved. The file is never stored. |
| D25 | Greek public holidays are computed in the backend (Orthodox Easter for the moveable ones). They are suggestions for date overrides, never automatic closures, and they don't count as annual-leave days. When May 1 falls in Easter week the app flags it, because the government moves it by decision. |
| D26 | No senior tag and no "a senior every hour" setting: the manager doesn't need it. Trainers have no tags. |
| D27 | Week-by-week planning (FR-22a) is a first-class way to plan, next to the whole month. The month stays the unit for versions; a week job plans only its week and keeps the rest of the version. |
| D28 | Change requests (FR-22b) are limitations with a `request` flag, not a separate entity: one mechanism for the planner, the checker and "who can cover?". A week job re-plans a week asked for by name even if it was published; publishing it again lists the changes. |
