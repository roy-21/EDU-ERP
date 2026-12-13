"""Classroom AI in ai-api, with the model server replaced by fakes."""
import base64

import pytest
from fastapi.testclient import TestClient

from app.classroom import engine, ollama
from app.config import settings
from app.main import app

client = TestClient(app, headers={"X-Service-Token": settings.SERVICE_SECRET})
anyone = TestClient(app)


def tiny_pdf(text: str) -> bytes:
    """A one-page PDF with a line of text, built by hand so no PDF library is needed."""
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


@pytest.fixture
def fake_models(monkeypatch):
    calls = {"chat": [], "embed": []}

    def fake_embed(texts):
        calls["embed"].append(list(texts))
        return [[float(len(t)), 1.0, 0.5] for t in texts]

    def fake_chat(system, user, schema, max_tokens=800):
        calls["chat"].append({"system": system, "user": user})
        return calls["reply"]

    monkeypatch.setattr(ollama, "embed", fake_embed)
    monkeypatch.setattr(ollama, "chat_json", fake_chat)
    return calls


def test_every_ai_endpoint_needs_core_apis_token():
    assert anyone.post("/api/v1/ai/classroom/answer", json={"question": "x"}).status_code == 401
    assert anyone.post("/api/v1/ai/predict/gpa", json={}).status_code == 401
    assert TestClient(app, headers={"X-Service-Token": "wrong"}).get("/api/v1/ai/classroom/status").status_code == 401
    assert "access-control-allow-origin" not in anyone.options("/api/v1/ai/classroom/answer", headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "POST"}).headers


def test_a_pdf_is_read_cut_into_passages_and_embedded(fake_models):
    pdf = base64.b64encode(tiny_pdf("Photosynthesis turns light into chemical energy in the chloroplast.")).decode()
    res = client.post("/api/v1/ai/classroom/prepare", json={"contentBase64": pdf, "mimeType": "application/pdf"})
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["pages"] == 1 and data["scanned"] is False
    assert "chloroplast" in data["chunks"][0]["content"]
    assert data["chunks"][0]["embedding"] and data["embeddingModel"] == ollama.embed_model()
    assert client.post("/api/v1/ai/classroom/prepare", json={"contentBase64": base64.b64encode(b"\x89PNG....").decode(), "mimeType": "image/png"}).status_code == 400


def test_long_text_is_cut_at_sentence_ends_with_overlap():
    text = " ".join(f"Sentence number {i} explains one idea about cells." for i in range(120))
    chunks = engine.chunk_text(text, size=400, overlap=60)
    assert len(chunks) > 5
    assert all(len(c) <= 400 for c in chunks)
    assert all(c.rstrip().endswith(".") for c in chunks[:-1])
    bangla = engine.chunk_text("সালোকসংশ্লেষণ হলো আলোর শক্তিকে রাসায়নিক শক্তিতে রূপান্তর। " * 40, size=300, overlap=40)
    assert len(bangla) > 3 and all(len(c) <= 300 for c in bangla)


def test_an_answer_only_from_the_passages_or_not_found(fake_models):
    passages = [{"id": "c1", "title": "Lesson 1", "content": "Plants make food in leaves by photosynthesis."}, {"id": "c2", "title": "Lesson 2", "content": "Roots take water."}]
    fake_models["reply"] = {"found": True, "answer": "Plants make food in their leaves.", "used": [1, 9]}
    res = client.post("/api/v1/ai/classroom/answer", json={"question": "Where do plants make food?", "className": "Biology", "passages": passages})
    assert res.json() == {"status": "ANSWERED", "answer": "Plants make food in their leaves.", "used": ["c1"], "language": "en"}
    assert "ONLY" in fake_models["chat"][-1]["system"] and "English" in fake_models["chat"][-1]["system"]

    fake_models["reply"] = {"found": False, "answer": "Probably the sun.", "used": []}
    res = client.post("/api/v1/ai/classroom/answer", json={"question": "সূর্য কত বড়?", "passages": passages})
    assert res.json()["status"] == "NOT_FOUND" and res.json()["language"] == "bn"
    assert "Bangla" in fake_models["chat"][-1]["system"]
    # Claiming an answer without citing any passage counts as not found.
    fake_models["reply"] = {"found": True, "answer": "Guess.", "used": []}
    assert client.post("/api/v1/ai/classroom/answer", json={"question": "x?", "passages": passages}).json()["status"] == "NOT_FOUND"
    assert client.post("/api/v1/ai/classroom/answer", json={"question": "x?", "passages": []}).json()["status"] == "NOT_FOUND"


def test_practice_questions_keep_only_well_formed_ones(fake_models):
    text = "Photosynthesis happens in chloroplasts. " * 20
    fake_models["reply"] = {"questions": [
        {"question": "Where does photosynthesis happen?", "options": ["Chloroplast", "Nucleus", "Root", "Stem"], "answer": 0, "explanation": "It is in the chloroplast."},
        {"question": "Bad: three options", "options": ["A", "B", "C"], "answer": 0, "explanation": ""},
        {"question": "Bad: answer out of range", "options": ["A", "B", "C", "D"], "answer": 7, "explanation": ""},
        {"question": "Bad: same options", "options": ["A", "a", "B", "C"], "answer": 1, "explanation": ""},
    ]}
    res = client.post("/api/v1/ai/classroom/practice", json={"text": text, "count": 3})
    assert res.status_code == 200
    assert [q["question"] for q in res.json()["questions"]] == ["Where does photosynthesis happen?"]
    assert client.post("/api/v1/ai/classroom/practice", json={"text": "too short"}).status_code == 400
    fake_models["reply"] = {"questions": []}
    assert client.post("/api/v1/ai/classroom/practice", json={"text": text}).status_code == 503


def test_summary_and_a_model_that_is_not_running(fake_models, monkeypatch):
    fake_models["reply"] = {"summary": "Plants make their own food.", "points": ["Light", "Water", "  ", "CO2"]}
    res = client.post("/api/v1/ai/classroom/summary", json={"text": "Plants make food using light. " * 20})
    assert res.json() == {"summary": "Plants make their own food.", "points": ["Light", "Water", "CO2"], "language": "en"}

    def down(*args, **kwargs):
        raise ollama.ModelUnavailable("The AI model server at http://localhost:11434 did not answer: ConnectionError.")

    monkeypatch.setattr(ollama, "chat_json", down)
    res = client.post("/api/v1/ai/classroom/summary", json={"text": "Plants make food using light. " * 20})
    assert res.status_code == 503 and "did not answer" in res.json()["detail"]


def test_option_letters_the_model_adds_are_removed():
    cleaned = engine.clean_questions([{"question": "Where?", "options": ["A) Leaves", "(B) Roots", "C. Stem", "D: Flower"], "answer": 0, "explanation": ""},
                                      {"question": "কোথায়?", "options": ["ক) পাতা", "খ) মূল", "গ) কাণ্ড", "ঘ) ফুল"], "answer": 1, "explanation": ""}], 5)
    assert cleaned[0]["options"] == ["Leaves", "Roots", "Stem", "Flower"]
    assert cleaned[1]["options"] == ["পাতা", "মূল", "কাণ্ড", "ফুল"]

