"""Forecasts. Nothing is stored here; core-api sends figures with ids only.

Early warning (per student). An index from 0 to 100 built from indicators the school already
records, in the spirit of the "ABC" early-warning systems (Attendance, Behaviour, Course
performance) used to spot students likely to leave school, plus unpaid fees and missed work.
Each indicator is turned into a 0..1 "concern" by a fixed, stated rule, weighted, and summed;
an indicator the school does not have is left out and the weights are rescaled (the share of
weight that had data is reported as coverage). It is deliberately simple and explainable: it is
not trained on outcomes. core-api keeps a dated snapshot of every score, so that once enough real
outcomes exist (students who did or did not leave) a model can be trained and tested on them.

Teacher need (per institution, totals only). Students are projected from the last 12 months'
net change (admissions minus leavers), compounded yearly and capped at +/-50% a year; teachers
needed = projected students / target students-per-teacher, rounded up; shortage = needed - now.
When more than half of today's students arrived in the last 12 months (typically a school that has
just started using the system and entered everyone at once), there is too little history to see a
trend: enrolment is held flat and the institution is marked shortHistory.
"""
from __future__ import annotations

import math
from typing import Dict, List, Optional

# indicator: (weight, rule turning the value into a 0..1 concern, label)
EARLY_WARNING = {
    "attendance": (0.30, lambda v: (90 - v) / 40, "Attendance in the last 30 days"),
    "attendanceDrop": (0.10, lambda v: v / 30, "Fall in attendance (last 15 days against the 15 before)"),
    "absenceStreak": (0.10, lambda v: v / 5, "Days absent in a row, most recently"),
    "coursePercent": (0.20, lambda v: (60 - v) / 40, "Average mark in this session's exams"),
    "weakCourses": (0.10, lambda v: v / 3, "Courses with an average under 40%"),
    "missingWork": (0.10, lambda v: v / 4, "Assignments past due and not handed in"),
    "feeOverdueDays": (0.10, lambda v: v / 90, "Days the oldest unpaid fee is overdue"),
}
ACTIONS = {
    "attendance": "Talk with the student and guardian about attendance.",
    "attendanceDrop": "Attendance is falling: find out what has changed at home or school.",
    "absenceStreak": "Call the guardian now: the student has been absent several days running.",
    "coursePercent": "Arrange extra help in the weakest subjects.",
    "weakCourses": "Arrange extra help in the weakest subjects.",
    "missingWork": "Follow up on the overdue assignments with the subject teachers.",
    "feeOverdueDays": "Refer to the office for an instalment plan or a scholarship.",
}
HIGH, MEDIUM = 60, 35
MIN_COVERAGE = 0.4

# Red flags: one serious sign is enough, whatever the average says (a weighted score alone would let a
# student who is almost never in school look fine because the rest of their record is). A flag raises
# the level; it does not change the score. Chronic absence (missing more than a tenth of school) is
# the best-known single warning sign.
FLAGS = [
    ("attendance", lambda v: v < 60, "HIGH", "Attendance under 60%"),
    ("attendance", lambda v: v < 80, "MEDIUM", "Attendance under 80% (chronic absence)"),
    ("absenceStreak", lambda v: v >= 5, "MEDIUM", "Absent 5 or more days in a row"),
    ("coursePercent", lambda v: v < 33, "MEDIUM", "Exam average under 33%"),
    ("weakCourses", lambda v: v >= 2, "MEDIUM", "Two or more weak courses"),
    ("feeOverdueDays", lambda v: v >= 120, "MEDIUM", "A fee unpaid for 4 months or more"),
]
ORDER = {"LOW": 0, "NOT_ENOUGH_DATA": 0, "MEDIUM": 1, "HIGH": 2}


def _clip(x: float) -> float:
    return max(0.0, min(1.0, x))


def early_warning(student: dict) -> dict:
    values: Dict[str, Optional[float]] = student["indicators"]
    parts = {}
    used = 0.0
    for key, (weight, rule, _) in EARLY_WARNING.items():
        value = values.get(key)
        if value is None:
            continue
        used += weight
        parts[key] = weight * _clip(rule(float(value)))
    coverage = round(used / sum(w for w, _, _ in EARLY_WARNING.values()), 3)
    score = round(100 * sum(parts.values()) / used, 1) if used else 0.0
    if coverage < MIN_COVERAGE:
        level = "NOT_ENOUGH_DATA"
    else:
        level = "HIGH" if score >= HIGH else "MEDIUM" if score >= MEDIUM else "LOW"
    flags = []
    for key, test, flag_level, text in FLAGS:
        value = values.get(key)
        if value is None or not test(float(value)) or any(f["indicator"] == key for f in flags):
            continue
        flags.append({"indicator": key, "level": flag_level, "label": text})
        if ORDER[flag_level] > ORDER[level]:
            level = flag_level
    top = [k for k, v in sorted(parts.items(), key=lambda kv: -kv[1]) if v > 0][:3]
    actions: List[str] = []
    for k in top + [key for key, test, _, _ in FLAGS if values.get(key) is not None and test(float(values[key]))]:
        if ACTIONS[k] not in actions:
            actions.append(ACTIONS[k])
    return {
        "id": student["id"], "score": score, "level": level, "coverage": coverage,
        "reasons": [{"indicator": k, "label": EARLY_WARNING[k][2], "value": values[k], "contribution": round(100 * parts[k] / used, 1)} for k in top],
        "flags": flags,
        "actions": actions if level in ("HIGH", "MEDIUM") else [],
    }


def teacher_need(req: dict) -> dict:
    ratio = float(req["targetRatio"])
    years = int(req["years"])
    cap = float(req.get("maxGrowth", 0.5))
    out = []
    totals = [{"year": k, "students": 0, "needed": 0, "teachers": 0, "shortage": 0} for k in range(1, years + 1)]
    for inst in req["institutions"]:
        students, teachers = int(inst["students"]), int(inst["teachers"])
        admitted, left = int(inst.get("admitted12m", 0)), int(inst.get("left12m", 0))
        base = students - admitted + left
        # A school new to the system has entered all its students this year: that is not growth.
        # When more than half of today's students arrived in the last 12 months, hold enrolment flat.
        short_history = students > 0 and base < students / 2
        growth = 0.0 if short_history else max(-cap, min(cap, (admitted - left) / max(base, 1)))
        rows = []
        for k in range(1, years + 1):
            projected = round(students * (1 + growth) ** k)
            needed = math.ceil(projected / ratio) if projected else 0
            rows.append({"year": k, "students": projected, "needed": needed, "shortage": needed - teachers})
            t = totals[k - 1]
            t["students"] += projected
            t["needed"] += needed
            t["teachers"] += teachers
            t["shortage"] += max(needed - teachers, 0)
        out.append({"id": inst["id"], "growth": round(growth, 4), "shortHistory": short_history, "teachersNow": teachers, "neededNow": math.ceil(students / ratio) if students else 0, "years": rows})
    return {"targetRatio": ratio, "years": years, "maxGrowth": cap, "institutions": out, "totals": totals}
