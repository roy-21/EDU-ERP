"""/api/v1/ai/allocator: the Smart Resource Allocator (see engine.py). Called only by core-api."""
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.allocator.engine import allocate

router = APIRouter(prefix="/api/v1/ai/allocator")


class Institution(BaseModel):
    id: str = Field(max_length=64)
    students: int = Field(default=0, ge=0, le=10_000_000)
    criteria: Dict[str, Optional[float]]


class AllocateRequest(BaseModel):
    criteria: List[str] = Field(min_length=1, max_length=20)
    weights: Dict[str, float]
    method: Literal["SAW", "TOPSIS"] = "SAW"
    distribute: Literal["NEED_X_SIZE", "NEED_ONLY"] = "NEED_X_SIZE"
    total: int = Field(ge=0, le=10_000_000_000)
    capPerInstitution: Optional[int] = Field(default=None, ge=1)
    minScore: float = Field(default=0, ge=0, le=1)
    institutions: List[Institution] = Field(min_length=1, max_length=20_000)


@router.post("/run")
def run(req: AllocateRequest):
    try:
        return allocate(req.model_dump())
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
