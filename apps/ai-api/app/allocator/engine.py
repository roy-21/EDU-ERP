"""Smart Resource Allocator: who needs a resource most, and how much each gets.

Input: for each institution, its enrolment and a set of need indicators (each "higher = more need";
a missing indicator is None). core-api builds these only from what each institution agreed to
share, and sends ids, never names. Nothing is stored here.

1. Normalise each criterion to 0..1 across the institutions in the run (min-max; all equal -> 0).
2. Score with MCDA:
   - SAW (simple additive weighting): sum of weight x normalised value, over the criteria the
     institution has a value for, with the weights rescaled to 1 over those criteria. Missing data
     neither helps nor hurts; the coverage is reported.
   - TOPSIS: closeness to the ideal (neediest) point and distance from the anti-ideal one, on
     vector-normalised weighted values. A missing value is replaced by the criterion's median.
3. Distribute the total in whole units by the largest-remainder (Hamilton) method, in proportion
   to need (or need x enrolment), with an optional cap per institution (excess is passed on) and
   an optional minimum score below which an institution gets nothing.
4. Explain each score (the criteria that raised it most), test how stable the ranking is when
   the weights move by up to +/-20% (seeded, so a run can be repeated exactly), and compare the
   result with an equal split and a per-student split.
"""
from __future__ import annotations

import math
import random

import numpy as np
from statistics import median
from typing import Dict, List, Optional

STABILITY_RUNS = 300
STABILITY_SPREAD = 0.2
SEED = 42


def _normalise(values: List[Optional[float]]) -> List[Optional[float]]:
    known = [v for v in values if v is not None]
    if not known:
        return [None] * len(values)
    low, high = min(known), max(known)
    return [None if v is None else (0.0 if high == low else (v - low) / (high - low)) for v in values]


def _weights(weights: Dict[str, float], criteria: List[str]) -> Dict[str, float]:
    clean = {c: max(0.0, float(weights.get(c, 0) or 0)) for c in criteria}
    total = sum(clean.values())
    if total <= 0:
        raise ValueError("Give at least one criterion a weight above zero.")
    return {c: w / total for c, w in clean.items()}


def saw(matrix: Dict[str, List[Optional[float]]], weights: Dict[str, float], n: int):
    norm = {c: _normalise(vals) for c, vals in matrix.items()}
    scores, coverage, parts = [], [], []
    for i in range(n):
        used = {c: w for c, w in weights.items() if w > 0 and norm[c][i] is not None}
        total_w = sum(used.values())
        if total_w == 0:
            scores.append(0.0)
            coverage.append(0.0)
            parts.append({})
            continue
        contrib = {c: (w / total_w) * norm[c][i] for c, w in used.items()}
        scores.append(sum(contrib.values()))
        coverage.append(sum(used.values()) / sum(w for w in weights.values() if w > 0))
        parts.append(contrib)
    return scores, coverage, parts, norm


def topsis(matrix: Dict[str, List[Optional[float]]], weights: Dict[str, float], n: int):
    active = [c for c, w in weights.items() if w > 0]
    filled = {}
    for c in active:
        known = [v for v in matrix[c] if v is not None]
        fill = median(known) if known else 0.0
        filled[c] = [fill if v is None else v for v in matrix[c]]
    weighted = {}
    for c in active:
        length = math.sqrt(sum(v * v for v in filled[c])) or 1.0
        weighted[c] = [weights[c] * v / length for v in filled[c]]
    best = {c: max(weighted[c]) for c in active}
    worst = {c: min(weighted[c]) for c in active}
    scores = []
    for i in range(n):
        d_best = math.sqrt(sum((weighted[c][i] - best[c]) ** 2 for c in active))
        d_worst = math.sqrt(sum((weighted[c][i] - worst[c]) ** 2 for c in active))
        scores.append(0.0 if d_best + d_worst == 0 else d_worst / (d_best + d_worst))
    coverage = []
    for i in range(n):
        given = sum(weights[c] for c in active if matrix[c][i] is not None)
        coverage.append(given / sum(weights[c] for c in active))
    return scores, coverage


def _ranks(scores: List[float]) -> List[int]:
    order = sorted(range(len(scores)), key=lambda i: (-scores[i], i))
    ranks = [0] * len(scores)
    for position, i in enumerate(order):
        ranks[i] = position + 1
    return ranks


def _fast_scorer(matrix: Dict[str, List[Optional[float]]], criteria: List[str], n: int, method: str):
    """The same scores as saw()/topsis(), on numpy arrays, for the many stability trials. The
    normalisation does not depend on the weights, so it is done once."""
    X = np.array([[np.nan if matrix[c][i] is None else float(matrix[c][i]) for c in criteria] for i in range(n)], dtype=float).reshape(n, len(criteria))
    known = ~np.isnan(X)
    if method == "TOPSIS":
        F = X.copy()
        for j in range(len(criteria)):
            k = known[:, j]
            F[~k, j] = float(np.median(X[k, j])) if k.any() else 0.0
        lengths = np.sqrt((F ** 2).sum(axis=0))
        lengths[lengths == 0] = 1.0
        unit = F / lengths

        def score(w):
            active = w > 0
            V = (unit * w)[:, active]
            d_best = np.sqrt(((V - V.max(axis=0)) ** 2).sum(axis=1))
            d_worst = np.sqrt(((V - V.min(axis=0)) ** 2).sum(axis=1))
            total = d_best + d_worst
            return np.divide(d_worst, total, out=np.zeros(n), where=total > 0)
        return score
    N = np.zeros_like(X)
    for j in range(len(criteria)):
        k = known[:, j]
        if k.any():
            low, high = X[k, j].min(), X[k, j].max()
            N[k, j] = 0.0 if high == low else (X[k, j] - low) / (high - low)

    def score(w):
        W = np.where(known & (w > 0), w, 0.0)
        total = W.sum(axis=1)
        return np.divide((N * W).sum(axis=1), total, out=np.zeros(n), where=total > 0)
    return score


def _fast_ranks(scores) -> np.ndarray:
    order = np.lexsort((np.arange(len(scores)), -scores))
    ranks = np.empty(len(scores), dtype=int)
    ranks[order] = np.arange(1, len(scores) + 1)
    return ranks


def distribute(total: int, basis: List[float], caps: Optional[List[Optional[int]]] = None) -> List[int]:
    """Whole units in proportion to basis (largest remainder), never above a cap; excess moves on."""
    n = len(basis)
    caps = caps or [None] * n
    given = [0] * n
    remaining = total
    open_ = [i for i in range(n) if basis[i] > 0 and (caps[i] is None or caps[i] > 0)]
    while remaining > 0 and open_:
        weight = sum(basis[i] for i in open_)
        exact = {i: remaining * basis[i] / weight for i in open_}
        share = {i: math.floor(exact[i]) for i in open_}
        left = remaining - sum(share.values())
        for i in sorted(open_, key=lambda i: (-(exact[i] - share[i]), -basis[i], i))[:left]:
            share[i] += 1
        capped = []
        for i in open_:
            room = None if caps[i] is None else caps[i] - given[i]
            take = share[i] if room is None else min(share[i], room)
            given[i] += take
            if room is not None and given[i] >= caps[i]:
                capped.append(i)
        remaining = total - sum(given)
        if not capped:
            break
        open_ = [i for i in open_ if i not in capped]
    return given


def _spearman(a: List[float], b: List[float]) -> Optional[float]:
    n = len(a)
    if n < 3:
        return None

    def rank(values):
        order = sorted(range(n), key=lambda i: values[i])
        r = [0.0] * n
        i = 0
        while i < n:
            j = i
            while j + 1 < n and values[order[j + 1]] == values[order[i]]:
                j += 1
            for k in range(i, j + 1):
                r[order[k]] = (i + j) / 2 + 1
            i = j + 1
        return r

    ra, rb = rank(a), rank(b)
    ma, mb = sum(ra) / n, sum(rb) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(ra, rb))
    va = math.sqrt(sum((x - ma) ** 2 for x in ra))
    vb = math.sqrt(sum((y - mb) ** 2 for y in rb))
    return None if va == 0 or vb == 0 else round(cov / (va * vb), 3)


def _judge(alloc: List[int], scores: List[float], students: List[int], total: int):
    """How well a split follows need: the share reaching the neediest quarter, and the rank
    correlation between need and the amount per student (None when every student gets the same,
    as in a per-student split: such a split does not follow need at all)."""
    n = len(alloc)
    top = sorted(range(n), key=lambda i: -scores[i])[: max(1, math.ceil(n / 4))]
    per_student = [alloc[i] / max(students[i], 1) for i in range(n)]
    return {
        "neediestQuarterShare": round(100 * sum(alloc[i] for i in top) / total, 1) if total else None,
        "needAlignment": _spearman(scores, per_student),
    }


def allocate(req: dict) -> dict:
    institutions = req["institutions"]
    n = len(institutions)
    if n == 0:
        raise ValueError("There are no institutions to allocate to.")
    criteria = list(req["criteria"])
    weights = _weights(req["weights"], criteria)
    matrix = {c: [inst["criteria"].get(c) for inst in institutions] for c in criteria}
    students = [max(int(inst.get("students") or 0), 0) for inst in institutions]
    method = req.get("method", "SAW")

    if method == "TOPSIS":
        scores, coverage = topsis(matrix, weights, n)
        _, _, parts, norm = saw(matrix, weights, n)  # contributions still explain a TOPSIS score
    else:
        scores, coverage, parts, norm = saw(matrix, weights, n)
    ranks = _ranks(scores)

    total = int(req["total"])
    min_score = float(req.get("minScore") or 0)
    cap = req.get("capPerInstitution")
    eligible = [scores[i] >= min_score and scores[i] > 0 for i in range(n)]
    by_size = req.get("distribute", "NEED_X_SIZE") == "NEED_X_SIZE"
    basis = [(scores[i] * (max(students[i], 1) if by_size else 1)) if eligible[i] else 0.0 for i in range(n)]
    caps = [int(cap) if cap else None for _ in range(n)]
    allocation = distribute(total, basis, caps) if total > 0 else [0] * n

    # Ranking stability under +/-20% weight changes (seeded; vectorised, the trials are the costly part).
    rng = random.Random(SEED)
    fast = _fast_scorer(matrix, criteria, n, method)
    base = np.array(ranks)
    low, high = base.copy(), base.copy()
    moved = 0
    for _ in range(STABILITY_RUNS):
        w = {c: v * (1 + rng.uniform(-STABILITY_SPREAD, STABILITY_SPREAD)) for c, v in weights.items()}
        s_ = sum(w.values())
        trial = _fast_ranks(fast(np.array([w[c] / s_ for c in criteria])))
        moved += int((trial != base).sum())
        low = np.minimum(low, trial)
        high = np.maximum(high, trial)
    low, high = low.tolist(), high.tolist()

    equal = distribute(total, [1.0] * n) if total > 0 else [0] * n
    per_student = distribute(total, [float(max(x, 1)) for x in students]) if total > 0 else [0] * n

    results = []
    for i, inst in enumerate(institutions):
        reasons = sorted(parts[i].items(), key=lambda kv: -kv[1])[:3]
        results.append({
            "id": inst["id"],
            "score": round(scores[i], 4),
            "rank": ranks[i],
            "rankRange": [low[i], high[i]],
            "coverage": round(coverage[i], 3),
            "allocation": allocation[i],
            "equalSplit": equal[i],
            "perStudentSplit": per_student[i],
            "reasons": [{"criterion": c, "contribution": round(v, 4), "normalised": round(norm[c][i], 3)} for c, v in reasons if v > 0],
            "excluded": not eligible[i],
        })
    return {
        "method": method,
        "weights": {c: round(w, 4) for c, w in weights.items()},
        "total": total,
        "given": sum(allocation),
        "results": results,
        "stability": {
            "runs": STABILITY_RUNS, "spread": STABILITY_SPREAD, "seed": SEED,
            "averageRankChange": round(moved / (STABILITY_RUNS * n), 3),
        },
        "comparison": {
            "mcda": _judge(allocation, scores, students, total),
            "equal": _judge(equal, scores, students, total),
            "perStudent": _judge(per_student, scores, students, total),
        },
    }
