"""Simulation: does the need-based allocator put scarce computers where they are needed, compared with
the ways resources are usually shared out (equally, or by number of students)?

Each synthetic school has a hidden need z in [0, 1]. What a planner can see is derived from z with
noise (and 15% of values missing): students per computer, remoteness, failure rate, attendance gap,
missing facilities. Its true requirement is the computers it lacks to reach 20 students per computer.
The budget covers half of all requirements. Methods compared:

  MCDA-SAW, MCDA-TOPSIS   this project's allocator (default COMPUTERS weights), split by need x students
  Equal                   every school the same
  Per student             in proportion to enrolment
  Random                  in proportion to a random weight (a need-blind lower bound)
  Oracle                  knows each school's true requirement: the best any split can do

Measures (mean and standard deviation over the trials):
  unmet need     share of total requirement still uncovered after allocation (lower is better)
  waste          share of the budget given beyond a school's requirement (lower is better)
  top-quarter    share of the budget reaching the quarter of schools with the largest requirement
  alignment      Spearman rank correlation between requirement and computers received
  time           milliseconds to work out the split

This is a simulation with made-up schools, run to compare methods under stated assumptions; it is not
a measurement of real schools. Run:  python -X utf8 bench/allocator_experiment.py [schools=500] [trials=30]
"""
import json
import math
import random
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.allocator.engine import _spearman, allocate, distribute  # noqa: E402

TARGET = 20  # students per computer
WEIGHTS = {"computerLoad": 0.35, "enrolment": 0.15, "remoteness": 0.15, "facilitiesGap": 0.1, "failRate": 0.1, "attendanceGap": 0.05}
MISSING = 0.15


def schools(n, rng):
    out = []
    for k in range(n):
        z = rng.random()
        students = int(50 + rng.random() * 250)
        per_computer = max(5.0, 10 + 80 * z + rng.gauss(0, 10))
        computers = max(0, round(students / per_computer))
        clip = lambda v, lo=0.0, hi=100.0: max(lo, min(hi, v))
        indicators = {
            "computerLoad": round(students / max(computers, 0.5), 2),
            "enrolment": students,
            "remoteness": round(min(3, max(0, round(3 * clip(z + rng.gauss(0, 0.25), 0, 1)))) / 3, 3),
            "facilitiesGap": 25 * round(clip(100 * z + rng.gauss(0, 25)) / 25),
            "failRate": round(clip(20 + 50 * z + rng.gauss(0, 10)), 1),
            "attendanceGap": round(clip(5 + 25 * z + rng.gauss(0, 6)), 1),
        }
        for key in list(indicators):
            if key != "enrolment" and rng.random() < MISSING:
                indicators[key] = None
        need = max(0, math.ceil(students / TARGET) - computers)
        out.append({"id": f"s{k}", "students": students, "criteria": indicators, "need": need})
    return out


def judge(alloc, data, total):
    need = [d["need"] for d in data]
    required = sum(need) or 1
    unmet = sum(max(r - a, 0) for r, a in zip(need, alloc)) / required
    waste = sum(max(a - r, 0) for r, a in zip(need, alloc)) / (total or 1)
    top = sorted(range(len(data)), key=lambda i: -need[i])[: max(1, len(data) // 4)]
    return {
        "unmet": 100 * unmet, "waste": 100 * waste, "topQuarter": 100 * sum(alloc[i] for i in top) / (total or 1),
        "alignment": _spearman([float(r) for r in need], [float(a) for a in alloc]) or 0.0,
    }


def run(n, trials):
    results = {}
    for t in range(trials):
        rng = random.Random(1000 + t)
        data = schools(n, rng)
        total = round(0.5 * sum(d["need"] for d in data))
        request = {"criteria": list(WEIGHTS), "weights": WEIGHTS, "distribute": "NEED_X_SIZE", "total": total,
                   "institutions": [{"id": d["id"], "students": d["students"], "criteria": d["criteria"]} for d in data]}
        splits = {}
        for method in ("SAW", "TOPSIS"):
            started = time.perf_counter()
            out = allocate({**request, "method": method})
            took = 1000 * (time.perf_counter() - started)
            splits[f"MCDA-{method}"] = ([r["allocation"] for r in out["results"]], took)
        # The best possible split: it knows each school's true requirement (no planner does).
        started = time.perf_counter()
        need = [float(d["need"]) for d in data]
        splits["Oracle (knows true requirement)"] = (distribute(total, need, [int(x) for x in need]), 1000 * (time.perf_counter() - started))
        for name, basis in (("Equal", [1.0] * n), ("Per student", [float(d["students"]) for d in data]), ("Random", [rng.random() for _ in range(n)])):
            started = time.perf_counter()
            alloc = distribute(total, basis)
            splits[name] = (alloc, 1000 * (time.perf_counter() - started))
        for name, (alloc, took) in splits.items():
            assert sum(alloc) == total, name
            row = judge(alloc, data, total)
            row["time"] = took
            for key, value in row.items():
                results.setdefault(name, {}).setdefault(key, []).append(value)
    return results


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 500
    trials = int(sys.argv[2]) if len(sys.argv) > 2 else 30
    results = run(n, trials)
    fmt = lambda xs, d=1: f"{statistics.mean(xs):.{d}f} ± {statistics.stdev(xs):.{d}f}" if len(xs) > 1 else f"{xs[0]:.{d}f}"
    lines = [
        f"Allocator simulation: {n} schools, {trials} trials, budget = 50% of total requirement, {int(MISSING * 100)}% of indicator values missing.",
        "With half the requirement funded, no split can leave less than 50% unmet; the oracle shows that floor.",
        "",
        "| Method | Unmet need % (lower better) | Waste % (lower better) | Budget to neediest quarter % | Alignment ρ | Time ms |",
        "|---|---|---|---|---|---|",
    ]
    for name, m in results.items():
        lines.append(f"| {name} | {fmt(m['unmet'])} | {fmt(m['waste'])} | {fmt(m['topQuarter'])} | {fmt(m['alignment'], 3)} | {fmt(m['time'])} |")
    text = "\n".join(lines)
    print(text)
    out = Path(__file__).parent / "results"
    out.mkdir(exist_ok=True)
    (out / f"allocator_experiment_{n}x{trials}.md").write_text(text + "\n\n" + (__doc__ or "") + "\n", encoding="utf-8")
    (out / f"allocator_experiment_{n}x{trials}.json").write_text(json.dumps({k: {m: v for m, v in d.items()} for k, d in results.items()}), encoding="utf-8")


if __name__ == "__main__":
    main()
