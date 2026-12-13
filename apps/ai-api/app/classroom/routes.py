"""Classroom AI endpoints. Only core-api calls these, with the service token."""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.classroom import engine, ollama

router = APIRouter(prefix="/api/v1/ai/classroom")


class PrepareRequest(BaseModel):
    text: Optional[str] = None
    contentBase64: Optional[str] = None
    mimeType: str = "text/plain"
    withEmbeddings: bool = True


class EmbedRequest(BaseModel):
    texts: List[str] = Field(min_length=1, max_length=64)


class Passage(BaseModel):
    id: str
    title: str = ""
    content: str


class AnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    className: str = ""
    passages: List[Passage] = Field(default_factory=list, max_length=20)


class MaterialRequest(BaseModel):
    text: str = Field(max_length=200_000)
    count: int = 5
    language: Optional[str] = None


def _run(work):
    try:
        return work()
    except engine.BadInput as err:
        raise HTTPException(status_code=400, detail=str(err))
    except ollama.ModelUnavailable as err:
        raise HTTPException(status_code=503, detail=str(err))


@router.get("/status")
def status() -> Dict[str, Any]:
    return ollama.status()


@router.post("/prepare")
def prepare(req: PrepareRequest) -> Dict[str, Any]:
    if not req.text and not req.contentBase64:
        raise HTTPException(status_code=400, detail="Send text or a file.")
    return _run(lambda: engine.prepare(req.text, req.contentBase64, req.mimeType, req.withEmbeddings))


@router.post("/embed")
def embed(req: EmbedRequest) -> Dict[str, Any]:
    return _run(lambda: {"model": ollama.embed_model(), "vectors": ollama.embed(req.texts)})


@router.post("/answer")
def answer(req: AnswerRequest) -> Dict[str, Any]:
    return _run(lambda: engine.answer(req.question, [p.model_dump() for p in req.passages], req.className))


@router.post("/practice")
def practice(req: MaterialRequest) -> Dict[str, Any]:
    return _run(lambda: engine.practice(req.text, req.count, req.language))


@router.post("/summary")
def summary(req: MaterialRequest) -> Dict[str, Any]:
    return _run(lambda: engine.summarize(req.text, req.language))
