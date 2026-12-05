"""Per-assignment rule predicates, shared by the model and the checker."""

from __future__ import annotations

import datetime as dt

from scheduler_solver.context import Shift
from scheduler_solver.schema import Family, Rule, RuleType, to_minutes

PER_ASSIGNMENT_RULES = frozenset(
    {
        RuleType.FAMILY_ONLY,
        RuleType.PREFER_FAMILY,
        RuleType.AVOID_FAMILY,
        RuleType.ALLOWED_SHIFTS,
        RuleType.EARLIEST_START,
        RuleType.LATEST_END,
        RuleType.NEVER_WEEKDAY,
        RuleType.FIXED_DAY_OFF,
        RuleType.UNAVAILABLE_DATE,
    }
)


def violates(rule: Rule, day: dt.date, shift: Shift) -> bool:
    """True when working ``shift`` on ``day`` breaks a per-assignment rule."""
    if rule.type not in PER_ASSIGNMENT_RULES or not rule.active_on(day):
        return False
    p = rule.params
    match rule.type:
        case RuleType.FAMILY_ONLY | RuleType.PREFER_FAMILY:
            return shift.family is not Family(p["family"])
        case RuleType.AVOID_FAMILY:
            return shift.family is Family(p["family"])
        case RuleType.ALLOWED_SHIFTS:
            return shift.label not in {s.replace(" ", "") for s in p["shifts"]}
        case RuleType.EARLIEST_START:
            return shift.start < to_minutes(p["time"])
        case RuleType.LATEST_END:
            return shift.end > to_minutes(p["time"])
        case RuleType.NEVER_WEEKDAY:
            return day.weekday() in list(p["weekdays"])
        case RuleType.FIXED_DAY_OFF:
            return bool(day.weekday() == p["weekday"])
        case RuleType.UNAVAILABLE_DATE:
            return True
    return False


WEEKDAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def describe(rule: Rule) -> str:
    text = _describe(rule)
    if days := rule.params.get("onWeekdays"):
        text += " on " + ", ".join(WEEKDAY_NAMES[d] for d in days)
    return text


def _describe(rule: Rule) -> str:
    p = rule.params
    match rule.type:
        case RuleType.FAMILY_ONLY:
            return f"{p['family']}s only"
        case RuleType.PREFER_FAMILY:
            return f"prefers {p['family']}s"
        case RuleType.AVOID_FAMILY:
            return f"avoids {p['family']}s"
        case RuleType.ALLOWED_SHIFTS:
            return "only " + ", ".join(p["shifts"])
        case RuleType.EARLIEST_START:
            return f"not before {p['time']}"
        case RuleType.LATEST_END:
            return f"not after {p['time']}"
        case RuleType.NEVER_WEEKDAY:
            return "never on weekday(s) " + ", ".join(str(d) for d in p["weekdays"])
        case RuleType.FIXED_DAY_OFF:
            return f"day off on weekday {p['weekday']}"
        case RuleType.UNAVAILABLE_DATE:
            return "away" if p.get("away") else "unavailable"
        case RuleType.MAX_SATURDAYS_MONTH:
            return f"max {p['max']} Saturdays"
        case RuleType.MAX_NIGHTS_WEEK:
            return f"max {p['max']} nights per week"
        case RuleType.NOT_WITH:
            return f"not with {p['otherEmployeeId']}"
        case RuleType.ALWAYS_WITH:
            return f"always with {p['otherEmployeeId']}"
        case RuleType.PINNED_ASSIGNMENT:
            return f"pinned {p['date']} {p['start']}-{p['end']}"
    return rule.type.value
