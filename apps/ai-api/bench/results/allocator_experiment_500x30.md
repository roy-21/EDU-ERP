Allocator simulation: 500 schools, 30 trials, budget = 50% of total requirement, 15% of indicator values missing.
With half the requirement funded, no split can leave less than 50% unmet; the oracle shows that floor.

| Method | Unmet need % (lower better) | Waste % (lower better) | Budget to neediest quarter % | Alignment ρ | Time ms |
|---|---|---|---|---|---|
| MCDA-SAW | 53.6 ± 0.6 | 7.2 ± 1.2 | 47.1 ± 0.9 | 0.844 ± 0.022 | 30.1 ± 3.0 |
| MCDA-TOPSIS | 53.7 ± 0.5 | 7.3 ± 1.1 | 45.2 ± 0.7 | 0.860 ± 0.019 | 35.1 ± 3.0 |
| Oracle (knows true requirement) | 50.0 ± 0.0 | 0.0 ± 0.0 | 48.6 ± 2.0 | 0.987 ± 0.004 | 0.4 ± 0.0 |
| Equal | 58.6 ± 0.7 | 17.2 ± 1.4 | 25.6 ± 0.5 | 0.004 ± 0.045 | 0.3 ± 0.3 |
| Per student | 57.7 ± 0.9 | 15.5 ± 1.8 | 35.4 ± 0.7 | 0.535 ± 0.048 | 0.3 ± 0.1 |
| Random | 60.4 ± 0.8 | 20.8 ± 1.5 | 24.7 ± 1.0 | -0.006 ± 0.041 | 0.3 ± 0.0 |

Simulation: does the need-based allocator put scarce computers where they are needed, compared with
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

