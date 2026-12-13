"""/api/v1/ai/forecast: early-warning scores and teacher need (engine.py), attendance and course results
(learning.py), questions in plain words (question.py). Called only by core-api."""
from datetime import date
from typing import Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.forecast.engine import EARLY_WARNING, FLAGS, HIGH, MEDIUM, MIN_COVERAGE, early_warning, teacher_need
from app.classroom.ollama import ModelUnavailable
from app.forecast.learning import attendance_forecast, grade_forecast
from app.forecast.question import to_report

router = APIRouter(prefix="/api/v1/ai/forecast")


class Student(BaseModel):
    id: str = Field(max_length=64)
    indicators: Dict[str, Optional[float]]


class EarlyWarningRequest(BaseModel):
    students: List[Student] = Field(max_length=50_000)


@router.post("/early-warning")
def score(req: EarlyWarningRequest):
    return {
        "method": {
            "indicators": {k: {"weight": w, "label": label} for k, (w, _, label) in EARLY_WARNING.items()},
            "high": HIGH, "medium": MEDIUM, "minCoverage": MIN_COVERAGE,
            "flags": [{"indicator": k, "level": level, "label": label} for k, _, level, label in FLAGS],
        },
        "students": [early_warning(s.model_dump()) for s in req.students],
    }


class Institution(BaseModel):
    id: str = Field(max_length=64)
    students: int = Field(ge=0, le=10_000_000)
    teachers: int = Field(ge=0, le=1_000_000)
    admitted12m: int = Field(default=0, ge=0)
    left12m: int = Field(default=0, ge=0)


class TeacherNeedRequest(BaseModel):
    targetRatio: float = Field(ge=5, le=100)
    years: int = Field(default=3, ge=1, le=5)
    maxGrowth: float = Field(default=0.5, gt=0, le=1)
    institutions: List[Institution] = Field(max_length=20_000)


@router.post("/teacher-need")
def teachers(req: TeacherNeedRequest):
    return teacher_need(req.model_dump())


class Day(BaseModel):
    on: date
    present: int = Field(ge=0)
    counted: int = Field(ge=0)


class Series(BaseModel):
    id: str = Field(max_length=64)
    days: List[Day] = Field(max_length=400)


class AttendanceRequest(BaseModel):
    start: date
    series: List[Series] = Field(max_length=5_000)


@router.post("/attendance")
def attendance(req: AttendanceRequest):
    return {"series": [attendance_forecast(s.model_dump(), req.start) for s in req.series]}


Percent = Optional[float]


class Figures(BaseModel):
    share: float = Field(ge=0, le=1)
    soFar: Percent = None
    before: Percent = None
    attendance: Percent = None
    course: Percent = None


class Finished(Figures):
    student: str = Field(max_length=64)
    rest: float = Field(ge=0, le=100)


class Running(Figures):
    id: str = Field(max_length=140)


class GradesRequest(BaseModel):
    train: List[Finished] = Field(max_length=200_000)
    rows: List[Running] = Field(max_length=100_000)


@router.post("/grades")
def grades(req: GradesRequest):
    return grade_forecast([r.model_dump() for r in req.train], [r.model_dump() for r in req.rows])


class Column(BaseModel):
    key: str = Field(max_length=60)
    label: str = Field(max_length=120)
    type: str = Field(max_length=10)
    values: List[str] = Field(default=[], max_length=40)


class Dataset(BaseModel):
    key: str = Field(max_length=60)
    label: str = Field(max_length=120)
    columns: List[Column] = Field(min_length=1, max_length=40)


class QuestionRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    today: date
    datasets: List[Dataset] = Field(min_length=1, max_length=20)


@router.post("/question")
def question(req: QuestionRequest):
    try:
        return to_report(req.question, req.today.isoformat(), [d.model_dump() for d in req.datasets])
    except ModelUnavailable as err:
        raise HTTPException(status_code=503, detail=str(err)) from err
