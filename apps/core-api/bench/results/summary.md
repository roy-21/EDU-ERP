# Benchmark summary (2026-12-03)

Synthetic data only (see `../README.md`). One laptop: Intel Core i5-1135G7 (4 cores, 8 threads),
21 GB RAM, Windows 11; PostgreSQL 16.15 in Docker; Node.js 24.11; ai-api on Python 3.14.
core-api ran in the benchmark's own process; a development server was also running.

## Load test, 1,000 schools (78,369 students, 1,529,400 attendance marks, 76,470 exam marks)

| Request | p50 ms | p95 ms | p99 ms | req/s (10 at once) |
|---|---|---|---|---|
| Authority dashboard, kept totals | 527 | 913 | 942 | 17 |
| Authority dashboard, counted afresh (all 1,000) | 6,623 | 7,789 | 7,789 | — |
| Institution search in the authority's area | 35 | 44 | 51 | 273 |
| Allocator preview (core-api + ai-api, 1,000 computers) | 407 | 704 | 704 | 4.1 |
| Teacher forecast, 3 years (core-api + ai-api) | 177 | 272 | 272 | 9.7 |
| Totals for one institution (background job) | 23 | 26 | 27 | — |

### Scaling: 100, 500, 1,000 schools (after the fixes below)

| Schools | Students | Dashboard, kept p50 | Dashboard, afresh p50 | Search p50 | Allocator p50 | One institution p50 |
|---|---|---|---|---|---|---|
| 100 | 7,878 | 101 | 2,016* | 42 | 78 | 21 |
| 500 | 39,171 | 276 | 11,589* | 33 | 241 | 21 |
| 1,000 | 78,369 | 463 | 6,623 | 35 | 387 | 19 |

\* measured before the afresh count worked on 8 institutions at a time; 1,000 is after.

The time to total one institution stays near 20 ms however large the system grows, so counting
afresh grows in a straight line with the number of institutions, and in normal use the background
job does it ahead of time.

### What the load test found and fixed

| Problem | Before | After |
|---|---|---|
| A class's result list read every student of every institution (an `OR` query; now three indexed lookups joined by `UNION`, same students) | one institution 275 ms, growing with the whole database | 19–23 ms, flat |
| Afresh totals worked one institution at a time | 1,000 schools 279 s | 6.6 s (8 at a time) |
| Allocator stability trials (300 per run) in plain Python loops | 10,000 institutions 15.5 s | 1.5–2.0 s (numpy, same results) |

### ai-api allocator alone (scoring, split and 300 stability trials)

| Institutions | ms |
|---|---|
| 1,000 | 180–190 |
| 5,000 | 740–940 |
| 10,000 | 1,550–2,030 |

## Allocator simulation (500 schools, 30 trials; `apps/ai-api/bench/results/allocator_experiment_500x30.md`)

Budget covers half of the computers the schools lack (to reach 20 students per computer); 15% of
indicator values are missing. With half funded, no split can leave less than 50% unmet.

| Method | Unmet need % | Waste % | Budget to neediest quarter % | Alignment ρ |
|---|---|---|---|---|
| MCDA-SAW (this allocator) | 53.6 ± 0.6 | 7.2 ± 1.2 | 47.1 ± 0.9 | 0.844 ± 0.022 |
| MCDA-TOPSIS | 53.7 ± 0.5 | 7.3 ± 1.1 | 45.2 ± 0.7 | 0.860 ± 0.019 |
| Oracle (knows true requirement) | 50.0 ± 0.0 | 0.0 ± 0.0 | 48.6 ± 2.0 | 0.987 ± 0.004 |
| Per student | 57.7 ± 0.9 | 15.5 ± 1.8 | 35.4 ± 0.7 | 0.535 ± 0.048 |
| Equal | 58.6 ± 0.7 | 17.2 ± 1.4 | 25.6 ± 0.5 | 0.004 ± 0.045 |
| Random | 60.4 ± 0.8 | 20.8 ± 1.5 | 24.7 ± 1.0 | −0.006 ± 0.041 |

Above the 50% floor, the allocator leaves 3.6 points of avoidable unmet need against 7.7 for a
per-student split and 8.6 for an equal one (about half), wastes less than half as much (7.2% against
15.5% and 17.2%), and sends nearly twice the equal split's share to the neediest quarter.
