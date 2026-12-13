"""Module 7 in ai-api: Word documents are read, and a feedback draft keeps to the rubric and full marks."""
import base64
import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from app.classroom import engine, ollama
from app.config import settings
from app.main import app

client = TestClient(app, headers={"X-Service-Token": settings.SERVICE_SECRET})


def docx(paragraphs):
    xml = ('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
           + "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs) + "</w:body></w:document>")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", xml)
    return out.getvalue()


def test_a_word_document_is_read():
    data = base64.b64encode(docx(["Photosynthesis happens in chloroplasts.", "Roots take in water."])).decode()
    res = client.post("/api/v1/ai/classroom/prepare", json={"contentBase64": data, "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "withEmbeddings": False})
    assert res.status_code == 200, res.text
    assert "chloroplasts" in res.json()["chunks"][0]["content"] and "Roots" in res.json()["chunks"][0]["content"]


RUBRIC = [
    {"id": "c1", "title": "Understanding", "levels": [{"label": "Poor", "points": 0}, {"label": "Good", "points": 5}, {"label": "Excellent", "points": 10}]},
    {"id": "c2", "title": "Writing", "levels": [{"label": "Poor", "points": 0}, {"label": "Good", "points": 5}]},
]


@pytest.fixture
def model(monkeypatch):
    state = {}
    monkeypatch.setattr(ollama, "chat_json", lambda system, user, schema, max_tokens=800: (state.update(system=system, user=user), state["reply"])[1])
    return state


def test_feedback_follows_the_rubric(model):
    model["reply"] = {
        "criteria": [{"id": "c1", "level": 2, "reason": "Clear"}, {"id": "c2", "level": 1, "reason": "Tidy"}, {"id": "c9", "level": 0, "reason": "not in rubric"}, {"id": "c1", "level": 0, "reason": "again"}],
        "marks": 99, "strengths": ["Accurate", " "], "improvements": ["Add an example"], "comment": "Well done.",
    }
    res = client.post("/api/v1/ai/lms/feedback", json={"title": "Plants", "maxMarks": 20, "text": "Plants make food in chloroplasts.", "rubric": RUBRIC})
    data = res.json()
    assert [c["id"] for c in data["criteria"]] == ["c1", "c2"], "unknown and repeated criteria are dropped"
    assert data["marks"] == 20.0, "marks come from the levels, not the model's number"
    assert data["strengths"] == ["Accurate"]
    assert "Understanding" in model["user"] and "English" in model["system"]


def test_feedback_without_a_rubric_keeps_marks_in_range(model):
    model["reply"] = {"criteria": [], "marks": 150, "strengths": [], "improvements": [], "comment": "ভালো হয়েছে।"}
    data = client.post("/api/v1/ai/lms/feedback", json={"title": "রচনা", "maxMarks": 10, "text": "আমার প্রিয় ঋতু বর্ষা।"}).json()
    assert data["marks"] == 10.0 and data["language"] == "bn"
    assert "Bangla" in model["system"]


def test_feedback_needs_the_service_token():
    assert TestClient(app).post("/api/v1/ai/lms/feedback", json={"title": "x", "maxMarks": 1, "text": "y"}).status_code == 401
