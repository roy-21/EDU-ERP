"""Forecasts: the early-warning index follows its stated rules and explains itself; teacher need
projects enrolment from the last year's net change."""
import random
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.config import settings
from app.forecast.engine import early_warning, teacher_need
from app.forecast.learning import attendance_forecast, grade_forecast
from app.forecast.question import _tidy
from app.main import app

client = TestClient(app, headers={"X-Service-Token": settings.SERVICE_SECRET})

FULL = {"attendance": 95, "attendanceDrop": 0, "absenceStreak": 0, "coursePercent": 75, "weakCourses": 0, "missingWork": 0, "feeOverdueDays": 0}


def test_a_student_doing_well_is_low_and_one_slipping_is_high():
    assert early_warning({"id": "a", "indicators": FULL}) == {"id": "a", "score": 0.0, "level": "LOW", "coverage": 1.0, "reasons": [], "flags": [], "actions": []}
    slipping = early_warning({"id": "b", "indicators": {**FULL, "attendance": 50, "absenceStreak": 5, "coursePercent": 30, "weakCourses": 2}})
    assert slipping["level"] == "HIGH" and slipping["score"] >= 60
    assert slipping["reasons"][0]["indicator"] == "attendance", "the biggest concern first"
    assert any("guardian" in a for a in slipping["actions"])


def test_missing_indicators_are_left_out_not_counted_as_good_or_bad():
    only_attendance = early_warning({"id": "c", "indicators": {"attendance": 85}})
    assert only_attendance["coverage"] == 0.3 and only_attendance["level"] == "NOT_ENOUGH_DATA"
    some = early_warning({"id": "d", "indicators": {"attendance": 60, "coursePercent": 70}})
    assert some["coverage"] == 0.5 and some["score"] == 45.0 and some["level"] == "MEDIUM", "(90-60)/40 x 0.30 over 0.50 of the weight"


def test_teacher_need_projects_from_last_years_change():
    out = teacher_need({"targetRatio": 30, "years": 2, "institutions": [
        {"id": "grow", "students": 300, "teachers": 8, "admitted12m": 100, "left12m": 40},
        {"id": "shrink", "students": 100, "teachers": 6, "admitted12m": 0, "left12m": 50},
    ]})
    grow, shrink = out["institutions"]
    assert grow["growth"] == 0.25 and grow["years"][0]["students"] == 375 and grow["years"][0]["needed"] == 13 and grow["years"][0]["shortage"] == 5
    assert shrink["growth"] == -0.3333, "shrinking: fewer teachers are needed"
    assert shrink["years"][0]["shortage"] < 0
    assert out["totals"][0]["shortage"] == 5, "only shortages add up; a surplus elsewhere does not cancel them"


def test_endpoints_need_the_token():
    body = {"students": [{"id": "x", "indicators": FULL}]}
    assert TestClient(app).post("/api/v1/ai/forecast/early-warning", json=body).status_code == 401
    res = client.post("/api/v1/ai/forecast/early-warning", json=body).json()
    assert res["students"][0]["level"] == "LOW" and res["method"]["indicators"]["attendance"]["weight"] == 0.3
    assert client.post("/api/v1/ai/forecast/teacher-need", json={"targetRatio": 30, "institutions": []}).status_code == 200


def test_a_school_new_to_the_system_is_held_flat_not_counted_as_growth():
    out = teacher_need({"targetRatio": 30, "years": 1, "institutions": [{"id": "new", "students": 300, "teachers": 10, "admitted12m": 300, "left12m": 0}]})
    new = out["institutions"][0]
    assert new["shortHistory"] is True and new["growth"] == 0.0 and new["years"][0]["students"] == 300


def test_one_serious_sign_raises_the_level_whatever_the_average():
    rarely_there = early_warning({"id": "e", "indicators": {**FULL, "attendance": 12.5, "coursePercent": 59}})
    assert rarely_there["score"] < 35, "the average alone would call this low"
    assert rarely_there["level"] == "HIGH" and rarely_there["flags"][0]["label"] == "Attendance under 60%"
    absent_week = early_warning({"id": "f", "indicators": {**FULL, "absenceStreak": 6}})
    assert absent_week["level"] == "MEDIUM" and any("guardian" in a for a in absent_week["actions"])
    known_only = early_warning({"id": "g", "indicators": {"attendance": 40}})
    assert known_only["level"] == "HIGH", "a red flag counts even when little else is known"


def school_days(count, rate, start=date(2026, 8, 2)):
    """Sunday to Thursday, 40 students."""
    days, at = [], start
    while len(days) < count:
        if at.weekday() not in (4, 5):
            days.append({"on": at, "present": round(40 * rate(at, len(days)) / 100), "counted": 40})
        at += timedelta(days=1)
    return days


def test_attendance_learns_a_weekly_pattern_and_says_when_it_knows_too_little():
    days = school_days(60, lambda at, i: 60 if at.weekday() == 3 else 90)
    out = attendance_forecast({"id": "s", "days": days}, days[-1]["on"] + timedelta(days=1))
    assert out["enough"] and out["usesWeekday"] and len(out["days"]) == 10 and out["error"] < 5
    by_day = {date.fromisoformat(d["on"]).weekday(): d["expected"] for d in out["days"]}
    assert set(by_day) == {6, 0, 1, 2, 3}, "no forecast for Friday and Saturday"
    assert by_day[3] < 68 and by_day[0] > 85
    falling = attendance_forecast({"id": "f", "days": school_days(40, lambda at, i: 95 - i)}, date(2026, 11, 1))
    assert falling["now"] < falling["before"] and falling["margin"] > 2
    assert attendance_forecast({"id": "n", "days": days[:8]}, date(2026, 11, 1)) == {"id": "n", "classDays": 8, "enough": False}


def test_results_keep_the_marks_already_given_and_forecast_only_the_rest():
    out = grade_forecast([], [
        {"id": "a", "share": 0.4, "soFar": 80, "before": 60}, {"id": "b", "share": 1, "soFar": 72}, {"id": "c", "share": 0, "attendance": 90},
    ])
    a, b, c = out["rows"]
    assert out["method"] == "RULE" and not out["tested"]
    assert a["expected"] == round(0.4 * 80 + 0.6 * (0.4 * 80 + 0.5 * 60) / 0.9, 1) and a["low"] >= 32 and a["high"] <= 92
    assert b == {"id": "b", "expected": 72.0, "low": 72.0, "high": 72.0}, "everything is marked: nothing to guess"
    assert c["expected"] is None, "attendance alone is not a result"


def test_results_are_trained_only_when_that_is_better_on_unseen_students():
    rng = random.Random(3)
    rows = []
    for n in range(80):
        attendance, so_far = rng.uniform(40, 100), rng.uniform(30, 90)
        rows.append({"student": f"s{n}", "share": 0.4, "soFar": so_far, "before": None, "attendance": attendance, "course": 60, "rest": min(100, 0.5 * so_far + 0.5 * attendance + rng.gauss(0, 3))})
    out = grade_forecast(rows, [{"id": "x", "share": 0.4, "soFar": 60, "attendance": 95}, {"id": "y", "share": 0.4, "soFar": 60, "attendance": 45}])
    assert out["method"] == "TRAINED" and out["modelError"] < out["ruleError"] and out["modelError"] < 6
    assert out["rows"][0]["expected"] > out["rows"][1]["expected"] + 8, "attendance mattered at this school, so it counts"
    assert grade_forecast(rows[:30], [])["method"] == "RULE", "thirty results are too few to train on"


def test_filters_are_tidied_before_they_are_used():
    tidy = lambda kind, op, value: (_tidy({"key": "k", "op": op, "value": value}, kind) or {}).get("value")
    assert [tidy("number", "gte", "log(10)"), tidy("percent", "lte", "60%"), tidy("money", "gte", "1,500"), tidy("number", "gte", "many")] == ["10", "60", "1500", None]
    assert [tidy("date", "last", "30 days"), tidy("date", "gte", "2026-01-01"), tidy("date", "gte", "yesterday"), tidy("choice", "eq", " ")] == ["30", "2026-01-01", None, None]
    assert _tidy({"key": "k", "op": "last", "value": "3"}, "choice")["op"] == "eq"


def test_a_question_becomes_a_report_from_the_catalogue_only(monkeypatch):
    answers = iter([{"dataset": "students"}, {
        "kind": "summary", "columns": [], "groupBy": ["department"], "measures": [{"fn": "sum", "key": "attendance"}], "filters": [{"key": "status", "op": "eq", "value": "Active"}, {"key": "name", "op": "eq", "value": ""}],
        "sortBy": "attendance", "top": 3}])
    seen = []
    monkeypatch.setattr("app.classroom.ollama.chat_json", lambda system, user, schema, limit: seen.append((system, schema)) or next(answers))
    body = {"question": "Which 3 departments have the lowest attendance?", "today": "2026-12-13", "datasets": [{"key": "students", "label": "Students", "columns": [
        {"key": "name", "label": "Name", "type": "text"}, {"key": "department", "label": "Department", "type": "choice", "values": ["Physics"]}, {"key": "status", "label": "Status", "type": "choice"}, {"key": "attendance", "label": "Attendance", "type": "percent"}]}]}
    out = client.post("/api/v1/ai/forecast/question", json=body).json()
    assert out == {"understood": True, "read": "Which 3 departments have the lowest attendance?", "top": 3, "spec": {"dataset": "students", "columns": [], "groupBy": ["department"], "measures": [{"fn": "avg", "key": "attendance"}], "filters": [{"key": "status", "op": "eq", "value": "Active"}], "sort": {"key": "avg_attendance", "desc": False}}}
    assert "Physics" in seen[1][0] and seen[1][1]["properties"]["columns"]["items"]["enum"] == ["name", "department", "status", "attendance"]
    assert "english" not in str(seen[0][1])
    answers = iter([{"english": "Which department has the most students?", "dataset": "none"}])
    assert client.post("/api/v1/ai/forecast/question", json={**body, "question": "Kon bibhag e shobcheye beshi chhatro?"}).json() == {"understood": False}
    assert "english" in seen[2][1]["properties"], "Bangla is put into English first"
    monkeypatch.setattr("app.classroom.ollama.chat_json", lambda *a: {"dataset": "none"})
    assert client.post("/api/v1/ai/forecast/question", json=body).json() == {"understood": False}
    assert TestClient(app).post("/api/v1/ai/forecast/question", json=body).status_code == 401
