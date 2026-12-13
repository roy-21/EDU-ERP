"""A question in plain words (Bangla or English) turned into a report's choices.

The local language model only picks from the catalogue core-api sends: one dataset, then its columns,
filters and calculations, each held to a list by a JSON schema. It never sees a record and never
writes SQL; core-api checks the choices again and runs the report itself."""
from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple

from app.classroom import ollama

OPS = ["eq", "ne", "contains", "gte", "lte", "last", "filled", "empty"]
NUMBERS = ("number", "money", "percent")
TEXT = {"type": "string"}


PICK = """You choose which data of a school answers a question. Give the key of one dataset, or "none" if none of them holds the answer.{more}

Datasets:
"""
# Only for a question that is not in English: asked to translate an English one, the small model garbles it.
TRANSLATE = """
The question is in Bangla, maybe in Latin letters. First write it in short, exact English, keeping every number, time and name of a place. Some words: koto = how many or how much, kon = which, gato = last, din = day, mash = month, bochor = year, chhatro = student, shikkhok = teacher, bibhag = department, upostihi = attendance, taka = money, joma or pawa = received, baki = not paid, beton = pay, boi = book, shobcheye beshi = most, shobcheye kom = least."""
BANGLA = re.compile(r"[\u0980-\u09ff]|\b(koto|kot[oa]jon|kon|gato|goto|din|mash|bochor|bosor|chh?atr[oai]|shikkh?ok|bibhag|upostihi|taka|baki|beton|boi|beshi|kom|ache|hoyeche|korse|koreche|er|ke|ki)\b", re.I)
DAYS = re.compile(r"\b(?:last|past) (\d{1,3}) (day|week|month)s?\b", re.I)
LEAST = re.compile(r"\b(lowest|least|fewest|worst|smallest|bottom|oldest|earliest|poorest|weakest)\b", re.I)


def _pick_dataset(question: str, datasets: List[dict]) -> Tuple[str, str]:
    listing = "\n".join(f"{d['key']}: {d['label']}. Has: {', '.join(c['label'] for c in d['columns'])}" for d in datasets)
    is_bangla = bool(BANGLA.search(question))
    fields = {**({"english": TEXT} if is_bangla else {}), "dataset": {"type": "string", "enum": [d["key"] for d in datasets] + ["none"]}}
    answer = ollama.chat_json(PICK.format(more=TRANSLATE if is_bangla else "") + listing, question, {"type": "object", "properties": fields, "required": list(fields)}, 120)
    return str(answer.get("dataset", "none")), str(answer.get("english") or question)


def _schema(columns: List[dict]) -> Dict:
    keys = [c["key"] for c in columns]
    groups = [k for c in columns for k in ([f"{c['key']}:month", f"{c['key']}:year"] if c["type"] == "date" else [c["key"]] if c["type"] in ("choice", "text") or c["key"] == "term" else [])]
    sums = [c["key"] for c in columns if c["type"] in NUMBERS]
    listed = lambda items, most: {"type": "array", "maxItems": most, "items": items}
    return {"type": "object", "properties": {
        "filters": listed({"type": "object", "properties": {"key": {"type": "string", "enum": keys}, "op": {"type": "string", "enum": OPS}, "value": TEXT}, "required": ["key", "op", "value"]}, 4),
        "kind": {"type": "string", "enum": ["list", "summary"]},
        "columns": listed({"type": "string", "enum": keys}, 8),
        "groupBy": listed({"type": "string", "enum": groups or keys}, 2),
        "measures": listed({"type": "object", "properties": {"fn": {"type": "string", "enum": ["count", "sum", "avg", "min", "max"]}, "key": {"type": "string", "enum": sums + [""]}}, "required": ["fn", "key"]}, 3),
                "sortBy": {"type": "string", "enum": keys + ["count", ""]}, "top": {"type": "integer", "minimum": 0, "maximum": 1000},
    }, "required": ["kind", "columns", "groupBy", "measures", "filters", "sortBy", "top"]}


RULES = """You turn a question about a school's data into the choices of a report. Today is {today}.
The dataset is "{label}". Its columns:
{columns}

Rules:
- kind "list" shows one line for each record: fill columns (always with the name and the number of the person or thing) and leave groupBy and measures empty.
- kind "summary" is for how many, total, average, by or per something: fill measures, and groupBy with what it is split by. Leave columns empty. If it is not split by anything, groupBy is empty.
- "Which X is highest, lowest, best or worst" is a summary: group by X, measure, sort.
- measure "count" has key "". Use avg for a percentage, never sum.
- filters: op "eq" needs a value exactly as listed for the column. "last" takes a number of days, only for a date. gte means at least, lte means at most; a date is YYYY-MM-DD, a number has no sign.
- Every word that narrows the question needs a filter: active students, female, the last 30 days, under 60%, one department. Add no other filter. A word such as PERSON1 stands for a person's name: filter the name column with "contains".
- "How many failed" adds up: sum, not avg.
- sortBy is a column you chose, or for a summary the column that is measured (or "count"). top is how many lines were asked for; 1 for a single "which"; 0 for all."""


def _tidy(item: dict, kind: str) -> Optional[dict]:
    """A filter core-api can run, or None. The model sometimes writes "log(10)" or "60%" for a number."""
    key, op, value = item["key"], item["op"], str(item["value"]).strip()
    if op in ("filled", "empty"):
        return {"key": key, "op": op, "value": ""}
    if kind == "date":
        found = re.search(r"\d+" if op == "last" else r"\d{4}-\d{2}-\d{2}", value)
        return {"key": key, "op": op if op != "contains" else "eq", "value": found[0]} if found else None
    if kind in NUMBERS:
        found = re.search(r"-?\d+(\.\d+)?", value.replace(",", ""))
        return {"key": key, "op": op if op in ("eq", "ne", "gte", "lte") else "eq", "value": found[0]} if found else None
    return {"key": key, "op": op if op in ("eq", "ne", "contains") else "eq", "value": value} if value else None


def to_report(question: str, today: str, datasets: List[dict]) -> dict:
    key, english = _pick_dataset(question, datasets)
    dataset = next((d for d in datasets if d["key"] == key), None)
    if not dataset:
        return {"understood": False}
    lines = "\n".join(f"- {c['key']} ({c['label']}, {c['type']})" + (f": one of {' | '.join(c['values'])}" if c.get("values") else "") for c in dataset["columns"])
    raw = ollama.chat_json(RULES.format(today=today, label=dataset["label"], columns=lines), english, _schema(dataset["columns"]), 500)
    types = {c["key"]: c["type"] for c in dataset["columns"]}
    measures = []
    for item in raw.get("measures", []):
        fn = item["fn"]
        if fn == "count" or not item["key"]:
            item = {"fn": "count"}
        elif fn == "sum" and types[item["key"]] == "percent":
            item = {"fn": "avg", "key": item["key"]}
        if item not in measures:
            measures.append(item)
    filters = [f for f in (_tidy(f, types[f["key"]]) for f in raw.get("filters", [])) if f]
    # The small model sometimes passes over the time in a question.
    days, when = DAYS.search(english), next((c["key"] for c in dataset["columns"] if c["type"] == "date"), None)
    if days and when and not any(types[f["key"]] == "date" for f in filters):
        filters.append({"key": when, "op": "last", "value": str(int(days[1]) * {"d": 1, "w": 7, "m": 30}[days[2].lower()[0]])})
    sort_by = raw.get("sortBy", "")
    spec = {"dataset": key, "filters": filters}
    if raw.get("kind") == "summary" or raw.get("groupBy"):
        spec.update(groupBy=list(dict.fromkeys(raw.get("groupBy", []))), measures=measures or [{"fn": "count"}], columns=[])
        chosen = next((m for m in spec["measures"] if m.get("key") == sort_by or (m["fn"] == "count" and sort_by == "count")), None)
        if chosen:
            sort_by = "count" if chosen["fn"] == "count" else f"{chosen['fn']}_{chosen['key']}"
    else:
        columns = list(dict.fromkeys(raw.get("columns", [])))
        # A list can be sorted and filtered only by something the reader can see.
        columns += [k for k in [sort_by, *(f["key"] for f in filters)] if k in types and k not in columns]
        spec.update(columns=columns, groupBy=[], measures=[])
    if sort_by:
        spec["sort"] = {"key": sort_by, "desc": not LEAST.search(english)}
    return {"understood": True, "read": english[:300], "spec": spec, "top": int(raw.get("top") or 0)}
