"""A draft of marks and feedback for a student's written work, for the teacher to check.

ai-api never decides a mark: core-api stores this as a draft beside the submission, and the
teacher accepts, changes or ignores it. With a rubric, each criterion gets a level and a reason.
"""
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.classroom import engine, ollama

router = APIRouter(prefix="/api/v1/ai/lms")


class Level(BaseModel):
    label: str
    points: float


class Criterion(BaseModel):
    id: str
    title: str
    levels: List[Level] = Field(min_length=2, max_length=6)


class FeedbackRequest(BaseModel):
    title: str = Field(max_length=200)
    instructions: str = Field(default="", max_length=20_000)
    maxMarks: float = Field(gt=0, le=1000)
    text: str = Field(min_length=1, max_length=200_000)
    rubric: List[Criterion] = Field(default_factory=list, max_length=12)


SCHEMA = {
    "type": "object",
    "properties": {
        "criteria": {"type": "array", "items": {"type": "object", "properties": {"id": {"type": "string"}, "level": {"type": "integer"}, "reason": {"type": "string"}}, "required": ["id", "level", "reason"]}},
        "marks": {"type": "number"},
        "strengths": {"type": "array", "items": {"type": "string"}},
        "improvements": {"type": "array", "items": {"type": "string"}},
        "comment": {"type": "string"},
    },
    "required": ["criteria", "marks", "strengths", "improvements", "comment"],
}


def draft(req: FeedbackRequest) -> Dict[str, Any]:
    language = engine.language_of(req.text)
    work = engine._fit([{"content": req.text}], language)[0]["content"]
    rubric = "\n".join(
        f"- {c.id}: {c.title}. Levels (index: label = points): " + ", ".join(f"{i}: {l.label} = {l.points:g}" for i, l in enumerate(c.levels))
        for c in req.rubric
    )
    system = (
        "You help a teacher mark a student's written work. Be fair, specific and kind, and judge only what is written. "
        + (f"Score each rubric criterion by choosing a level index and giving a one-sentence reason. " if req.rubric else "")
        + f"Suggest marks out of {req.maxMarks:g}. Give 2-3 strengths and 2-3 concrete improvements, and a short comment addressed to the student. "
        + f"Write the reasons, strengths, improvements and comment in {'Bangla (বাংলা)' if language == 'bn' else 'English'}."
    )
    user = f"Assignment: {req.title}\nInstructions: {req.instructions or '-'}\n" + (f"Rubric:\n{rubric}\n" if req.rubric else "") + f"\nStudent's work:\n{work}"
    raw = ollama.chat_json(system, user, SCHEMA, max_tokens=900)
    # Keep only what fits the rubric and the full marks.
    levels = {c.id: len(c.levels) for c in req.rubric}
    criteria = []
    for item in raw.get("criteria") or []:
        if isinstance(item, dict) and item.get("id") in levels and isinstance(item.get("level"), int) and 0 <= item["level"] < levels[item["id"]]:
            criteria.append({"id": item["id"], "level": item["level"], "reason": str(item.get("reason") or "")[:400]})
    seen = {c["id"] for c in criteria}
    criteria = [c for i, c in enumerate(criteria) if c["id"] not in {x["id"] for x in criteria[:i]}]
    if req.rubric:
        points = {c.id: [l.points for l in c.levels] for c in req.rubric}
        total = sum(max(p) for p in points.values()) or 1
        marks = round(sum(points[c["id"]][c["level"]] for c in criteria) / total * req.maxMarks, 2) if len(seen) == len(req.rubric) else None
    else:
        try:
            marks = round(min(max(float(raw.get("marks", 0)), 0), req.maxMarks), 2)
        except (TypeError, ValueError):
            marks = None
    clean = lambda items: [str(x).strip()[:300] for x in (items or []) if str(x).strip()][:4]
    return {
        "criteria": criteria, "marks": marks, "strengths": clean(raw.get("strengths")), "improvements": clean(raw.get("improvements")),
        "comment": str(raw.get("comment") or "").strip()[:2000], "language": language, "model": ollama.chat_model(),
    }


@router.post("/feedback")
def feedback(req: FeedbackRequest) -> Dict[str, Any]:
    try:
        return draft(req)
    except engine.BadInput as err:
        raise HTTPException(status_code=400, detail=str(err))
    except ollama.ModelUnavailable as err:
        raise HTTPException(status_code=503, detail=str(err))
