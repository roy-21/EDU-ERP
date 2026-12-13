# Benchmarks for the national features

Two kinds of evidence, both repeatable:

1. **Load test** (`seed.js`, `run.js`, `cleanup.js`, here): how fast the authority dashboard, the
   allocator, the teacher forecast and the institution search answer as the number of linked
   institutions grows.
2. **Allocator simulation** (`apps/ai-api/bench/allocator_experiment.py`): whether the need-based
   allocator puts a scarce resource where it is needed, compared with equal, per-student and random
   splits, and with an oracle that knows every school's true requirement.

Both use made-up data. Nothing here describes real schools.

## Load test

Needs PostgreSQL and ai-api running (core-api's `.env` gives `AI_API_URL` and `SERVICE_SECRET_AI`).
Build core-api first (`npm run build`).

```
node bench/seed.js 1000 n1000      # 1000 schools over all 64 districts, linked with one ministry
node bench/run.js n1000 60 10      # 60 requests, 10 at a time; writes bench/results/n1000.json
node bench/cleanup.js n1000        # removes every row the run made (ids start with bench-n1000-)
```

Each school gets 40 to 120 students, teachers at its area's usual ratio, 20 days of attendance and a
published final exam. Remote and rural schools have lower attendance and marks and fewer computers.
The generator is seeded (`BENCH_SEED`, default 7), so the same size makes the same schools.

What is measured (milliseconds, p50 / p95 / p99, and requests per second under load):

| Measure | What it does |
|---|---|
| Dashboard, counted afresh | `?fresh=1`: counts every institution's records now |
| Dashboard, kept totals | reads the kept totals (`inst_stats`), as normal use does |
| Directory search | finds institutions in the ministry's area |
| Allocator preview | core-api builds indicators, ai-api scores and splits (1,000 computers) |
| Teacher forecast | core-api reads kept totals, ai-api projects 3 years |
| Totals for one institution | the work the background job does per institution |
| ai-api allocator alone | 1,000 / 5,000 / 10,000 synthetic institutions, scoring + 300 stability trials |

The server runs in the benchmark's own process (no browser, no Next.js). A running dev server keeps
refreshing kept totals in the background, which adds a little load; stop it for the cleanest numbers.

## Allocator simulation

```
cd apps/ai-api
python -X utf8 bench/allocator_experiment.py 500 30
```

Writes `apps/ai-api/bench/results/allocator_experiment_500x30.md` (and `.json`). The script's own
docstring states the data model, the methods and the measures.
