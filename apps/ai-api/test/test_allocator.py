"""The Smart Resource Allocator: needier institutions score higher, units add up exactly, caps hold,
missing data neither helps nor hurts, runs repeat exactly, and the need-based split beats equal ones."""
from fastapi.testclient import TestClient

from app.allocator.engine import allocate, distribute
from app.config import settings
from app.main import app

client = TestClient(app, headers={"X-Service-Token": settings.SERVICE_SECRET})

CRITERIA = ["computerLoad", "remoteness", "failRate"]
WEIGHTS = {"computerLoad": 0.5, "remoteness": 0.3, "failRate": 0.2}


def school(id_, students, computer_load, remoteness, fail_rate):
    return {"id": id_, "students": students, "criteria": {"computerLoad": computer_load, "remoteness": remoteness, "failRate": fail_rate}}


SCHOOLS = [
    school("remote", 400, 200.0, 1.0, 45.0),   # 400 students, 1 computer, remote, many fail
    school("rural", 300, 60.0, 0.67, 30.0),
    school("town", 500, 25.0, 0.33, 20.0),
    school("city", 800, 8.0, 0.0, 10.0),       # well equipped
]


def run(**change):
    return allocate({"criteria": CRITERIA, "weights": WEIGHTS, "method": "SAW", "distribute": "NEED_X_SIZE", "total": 100, "institutions": SCHOOLS, **change})


def test_whole_units_add_up_and_caps_pass_the_rest_on():
    assert sum(distribute(10, [1, 1, 1])) == 10
    assert distribute(10, [1, 1, 1]) in ([4, 3, 3], [3, 4, 3], [3, 3, 4])
    assert distribute(10, [8, 1, 1], [5, None, None]) == [5, 3, 2], "the capped one stops at 5; the rest is shared out"
    assert distribute(7, [0, 1, 0]) == [0, 7, 0]


def test_the_neediest_rank_first_and_get_most():
    out = run()
    by = {r["id"]: r for r in out["results"]}
    assert [by[i]["rank"] for i in ["remote", "rural", "town", "city"]] == [1, 2, 3, 4]
    assert out["given"] == 100
    assert by["remote"]["allocation"] > by["city"]["allocation"]
    assert by["city"]["score"] == 0 and by["city"]["allocation"] == 0, "the least needy, on every criterion, gets nothing"
    assert by["remote"]["reasons"][0]["criterion"] == "computerLoad", "the strongest reason comes first"


def test_need_only_ignores_size_and_a_cap_spreads_the_units():
    by = {r["id"]: r for r in run(distribute="NEED_ONLY", capPerInstitution=40)["results"]}
    assert by["remote"]["allocation"] == 40
    assert sum(r["allocation"] for r in by.values()) == 100


def test_missing_data_neither_helps_nor_hurts():
    schools = [dict(s, criteria=dict(s["criteria"])) for s in SCHOOLS]
    schools[1]["criteria"]["failRate"] = None
    out = allocate({"criteria": CRITERIA, "weights": WEIGHTS, "total": 10, "institutions": schools})
    rural = next(r for r in out["results"] if r["id"] == "rural")
    assert rural["coverage"] == 0.8, "failRate (weight 0.2) is missing"
    assert rural["rank"] == 2


def test_topsis_agrees_on_a_clear_case_and_runs_repeat_exactly():
    topsis = run(method="TOPSIS")
    assert [r["id"] for r in sorted(topsis["results"], key=lambda r: r["rank"])] == ["remote", "rural", "town", "city"]
    assert run() == run(), "seeded: the same input gives the same answer"
    stable = run()["stability"]
    assert stable["runs"] == 300 and 0 <= stable["averageRankChange"] < 0.5


def test_the_need_based_split_reaches_the_neediest_more_than_equal_or_per_student():
    c = run()["comparison"]
    assert c["mcda"]["neediestQuarterShare"] > c["equal"]["neediestQuarterShare"]
    assert c["mcda"]["neediestQuarterShare"] > c["perStudent"]["neediestQuarterShare"]
    assert c["mcda"]["needAlignment"] > c["equal"]["needAlignment"]
    assert c["perStudent"]["needAlignment"] is None, "every student gets the same, so it cannot follow need at all"


def test_the_endpoint_needs_the_token_and_a_weight():
    body = {"criteria": CRITERIA, "weights": WEIGHTS, "total": 10, "institutions": SCHOOLS}
    assert TestClient(app).post("/api/v1/ai/allocator/run", json=body).status_code == 401
    assert client.post("/api/v1/ai/allocator/run", json=body).status_code == 200
    bad = client.post("/api/v1/ai/allocator/run", json={**body, "weights": {c: 0 for c in CRITERIA}})
    assert bad.status_code == 400


def test_the_fast_stability_scorer_gives_the_same_scores_as_the_plain_one():
    import numpy as np
    from app.allocator.engine import _fast_scorer, saw, topsis
    schools = [dict(s, criteria=dict(s["criteria"])) for s in SCHOOLS]
    schools[1]["criteria"]["failRate"] = None
    matrix = {c: [s["criteria"][c] for s in schools] for c in CRITERIA}
    w = {"computerLoad": 0.5, "remoteness": 0.3, "failRate": 0.2}
    vec = np.array([w[c] for c in CRITERIA])
    assert np.allclose(_fast_scorer(matrix, CRITERIA, 4, "SAW")(vec), saw(matrix, w, 4)[0])
    assert np.allclose(_fast_scorer(matrix, CRITERIA, 4, "TOPSIS")(vec), topsis(matrix, w, 4)[0])
