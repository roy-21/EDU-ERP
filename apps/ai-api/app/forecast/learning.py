"""Attendance forecasts and expected course results. Figures and ids only; nothing is stored.

Attendance (per section). Each class day's rate is smoothed with weights that halve every ten class
days. A second version adds how each weekday usually differs from the rest, pulled towards zero when
only a few such days are known. Both are tried on the section's own past days, forecasting five class
days ahead, and the better one is used. The range around the forecast is the error that covered 80%
of those trials, so a section with restless attendance gets an honestly wide range.

Course results (per student and course). The marks already given are certain; only the part of the
course still to come is forecast, and the two are added by weight. The part to come is first taken
from a stated rule (marks so far in this course, pulled towards the student's average in earlier
courses). When the institution has enough finished results, a ridge regression on the same figures
plus attendance and the course's usual result is trained on them and tested on students it has not
seen; it is used only if its error is smaller than the rule's.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import List, Optional

import numpy as np

HALF_LIFE = 10
MIN_DAYS = 10
AHEAD = 5
MIN_TRAINING = 60
FEATURES = ("soFar", "share", "before", "attendance", "course")


def _clip(value: float) -> float:
    return float(max(0.0, min(100.0, value)))


# ---- Attendance --------------------------------------------------------------------------------

def _level(days: List[dict]) -> float:
    weights = np.array([d["counted"] * 0.5 ** ((len(days) - 1 - i) / HALF_LIFE) for i, d in enumerate(days)])
    return float(np.dot(weights, [d["rate"] for d in days]) / weights.sum())


def _weekday(days: List[dict], weekday: int) -> float:
    level = _level(days)
    gaps = [d["rate"] - level for d in days if d["on"].weekday() == weekday]
    return sum(gaps) / (len(gaps) + 3)


def _predict(days: List[dict], weekday: int, by_weekday: bool) -> float:
    return _clip(_level(days) + (_weekday(days, weekday) if by_weekday else 0.0))


def attendance_forecast(series: dict, start: date, count: int = 10) -> dict:
    days = sorted(({"on": d["on"], "counted": d["counted"], "rate": 100.0 * d["present"] / d["counted"]} for d in series["days"] if d["counted"] > 0), key=lambda d: d["on"])
    out = {"id": series["id"], "classDays": len(days), "enough": len(days) >= MIN_DAYS + AHEAD}
    if not out["enough"]:
        return out
    trials = {False: [], True: []}
    for i in range(max(MIN_DAYS + AHEAD - 1, len(days) - 20), len(days)):
        known = days[: i - AHEAD + 1]
        for kind in trials:
            trials[kind].append(abs(_predict(known, days[i]["on"].weekday(), kind) - days[i]["rate"]))
    by_weekday = float(np.mean(trials[True])) < float(np.mean(trials[False]))
    errors = trials[by_weekday]
    margin = float(np.quantile(errors, 0.8))
    recent = days[-1]["on"] - timedelta(days=28)
    open_days = {d["on"].weekday() for d in days if d["on"] > recent}
    ahead, at = [], start
    while len(ahead) < count and (at - start).days < 60:
        if at.weekday() in open_days:
            value = _predict(days, at.weekday(), by_weekday)
            ahead.append({"on": at.isoformat(), "expected": round(value, 1), "low": round(_clip(value - margin), 1), "high": round(_clip(value + margin), 1)})
        at += timedelta(days=1)
    last, earlier = days[-10:], days[-20:-10]
    rate = lambda part: sum(d["rate"] * d["counted"] for d in part) / sum(d["counted"] for d in part)
    return {
        **out, "now": round(rate(last), 1), "before": round(rate(earlier), 1) if len(earlier) >= 5 else None,
        "expected": round(sum(d["expected"] for d in ahead) / len(ahead), 1), "margin": round(margin, 1),
        "error": round(float(np.mean(errors)), 1), "trials": len(errors), "usesWeekday": bool(by_weekday), "days": ahead,
    }


# ---- Course results ----------------------------------------------------------------------------

def rule(row: dict) -> Optional[float]:
    """The part still to come: this course's marks so far, with the earlier average worth half a course."""
    share, so_far, before = row["share"], row.get("soFar"), row.get("before")
    parts = [(share, so_far)] if so_far is not None and share > 0 else []
    if before is not None:
        parts.append((0.5, before))
    return sum(w * v for w, v in parts) / sum(w for w, _ in parts) if parts else None


def _matrix(rows: List[dict], means: np.ndarray) -> np.ndarray:
    raw = np.array([[np.nan if r.get(k) is None else float(r[k]) * (100 if k == "share" else 1) for k in FEATURES] for r in rows])
    missing = np.isnan(raw)
    filled = np.where(missing, means, raw)
    # How much to trust the marks so far depends on how much of the course they cover.
    trust = (filled[:, 0] - means[0]) * filled[:, 1] / 100
    return np.column_stack([filled - means, trust, missing[:, [0, 2, 3]].astype(float)])


class Ridge:
    def __init__(self, rows: List[dict], strength: float = 20.0):
        raw = np.array([[np.nan if r.get(k) is None else float(r[k]) * (100 if k == "share" else 1) for k in FEATURES] for r in rows])
        with np.errstate(all="ignore"):
            self.means = np.array([np.nanmean(c) if (~np.isnan(c)).any() else 60.0 for c in raw.T])
        x, y = _matrix(rows, self.means), np.array([r["rest"] for r in rows], dtype=float)
        self.scale = np.where(x.std(axis=0) > 0, x.std(axis=0), 1.0)
        x = x / self.scale
        self.shift, self.middle = float(y.mean()), x.mean(axis=0)
        x = x - self.middle
        self.weights = np.linalg.solve(x.T @ x + strength * np.eye(x.shape[1]), x.T @ (y - self.shift))

    def predict(self, rows: List[dict]) -> np.ndarray:
        return np.clip((_matrix(rows, self.means) / self.scale - self.middle) @ self.weights + self.shift, 0, 100)


def grade_forecast(train: List[dict], rows: List[dict]) -> dict:
    """Tested by leaving out a fifth of the students at a time, so nobody is tested on their own results."""
    fallback = float(np.mean([r["rest"] for r in train])) if train else None
    say = lambda r: rule(r) if rule(r) is not None else fallback
    method, model, rule_error, model_error, margin = "RULE", None, None, None, 25.0
    people = sorted({r["student"] for r in train})
    if len(train) >= 20:
        gaps = np.abs([say(r) - r["rest"] for r in train])
        rule_error, margin = float(gaps.mean()), float(np.quantile(gaps, 0.8))
    if len(train) >= MIN_TRAINING and len(people) >= 15:
        fold = {p: i % 5 for i, p in enumerate(np.random.default_rng(7).permutation(people))}
        gaps = []
        for k in range(5):
            test = [r for r in train if fold[r["student"]] == k]
            gaps.extend(np.abs(Ridge([r for r in train if fold[r["student"]] != k]).predict(test) - [r["rest"] for r in test]))
        model_error = float(np.mean(gaps))
        if model_error < rule_error:
            method, model, margin = "TRAINED", Ridge(train), float(np.quantile(gaps, 0.8))
    rests = model.predict(rows) if model and rows else [say(r) for r in rows]
    out = []
    for row, rest in zip(rows, rests):
        # Nothing at all is known about this student here: no guess.
        if rest is None or (row.get("soFar") is None and row.get("before") is None):
            out.append({"id": row["id"], "expected": None})
            continue
        share = row["share"]
        total = share * (row.get("soFar") or 0.0) + (1 - share) * float(rest)
        spread = (1 - share) * margin
        out.append({"id": row["id"], "expected": round(_clip(total), 1), "low": round(max(share * (row.get("soFar") or 0.0), total - spread), 1), "high": round(min(share * (row.get("soFar") or 0.0) + 100 * (1 - share), total + spread), 1)})
    return {
        "method": method, "trainedOn": len(train), "students": len(people), "needed": MIN_TRAINING, "margin": round(margin, 1), "tested": rule_error is not None,
        "ruleError": None if rule_error is None else round(rule_error, 1), "modelError": None if model_error is None else round(model_error, 1), "rows": out,
    }
