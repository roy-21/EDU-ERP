"""Classroom AI: reading class materials, and answering, quizzing and summarising from them.

ai-api keeps no data. core-api sends the material or the passages it found, and stores what
comes back. Every answer comes only from the class's own materials; when they do not hold the
answer, the reply is NOT_FOUND so core-api can pass the question to the teacher.
"""
import base64
import io
import re
from typing import Any, Dict, List, Optional

from pypdf import PdfReader

from app.classroom import ollama

BANGLA = re.compile(r"[ঀ-৿]")
MAX_FILE_BYTES = 15 * 1024 * 1024


class BadInput(Exception):
    pass


def language_of(text: str) -> str:
    return "bn" if BANGLA.search(text or "") else "en"


def _language_name(code: str) -> str:
    return "Bangla (বাংলা)" if code == "bn" else "English"


# ---- Reading -----------------------------------------------------------------------------------

def extract_text(content_base64: str, mime_type: str) -> Dict[str, Any]:
    try:
        data = base64.b64decode(content_base64, validate=True)
    except Exception as err:
        raise BadInput("The file is not valid base64.") from err
    if not data:
        raise BadInput("The file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise BadInput("The file is too large to read.")
    if mime_type == "application/pdf" or data[:5] == b"%PDF-":
        try:
            reader = PdfReader(io.BytesIO(data))
            pages = [(page.extract_text() or "").strip() for page in reader.pages]
        except Exception as err:
            raise BadInput("The PDF could not be read.") from err
        text = "\n\n".join(page for page in pages if page)
        return {"text": text, "pages": len(pages), "scanned": bool(pages) and not text}
    if data[:2] == b"PK" and "wordprocessingml" in mime_type:
        return {"text": _docx_text(data), "pages": 1, "scanned": False}
    if mime_type.startswith("text/"):
        return {"text": data.decode("utf-8", errors="replace"), "pages": 1, "scanned": False}
    raise BadInput("Only PDF and text files can be read. Images and videos have no text to read.")


def _docx_text(data: bytes) -> str:
    """The paragraphs of a Word document (word/document.xml inside the zip)."""
    import zipfile
    from xml.etree import ElementTree

    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            root = ElementTree.fromstring(archive.read("word/document.xml"))
    except Exception as err:
        raise BadInput("The Word document could not be read.") from err
    ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    paragraphs = ["".join(node.text or "" for node in p.iter(f"{ns}t")) for p in root.iter(f"{ns}p")]
    return "\n\n".join(p.strip() for p in paragraphs if p.strip())


def chunk_text(text: str, size: int = 900, overlap: int = 150) -> List[str]:
    """Passages of about `size` characters, cut at paragraph or sentence ends where possible."""
    text = re.sub(r"[ \t]+", " ", (text or "").replace("\r", "")).strip()
    if not text:
        return []
    pieces: List[str] = []
    for paragraph in re.split(r"\n\s*\n", text):
        paragraph = paragraph.strip()
        while len(paragraph) > size:
            cut = max(paragraph.rfind(mark, 0, size) for mark in (". ", "। ", "? ", "! ", "\n"))
            cut = cut + 1 if cut > size // 2 else size
            pieces.append(paragraph[:cut].strip())
            paragraph = paragraph[max(cut - overlap, 1):].strip()
        if paragraph:
            pieces.append(paragraph)
    chunks: List[str] = []
    for piece in pieces:
        if chunks and len(chunks[-1]) + len(piece) + 2 <= size:
            chunks[-1] = f"{chunks[-1]}\n\n{piece}"
        else:
            chunks.append(piece)
    return chunks


def prepare(text: Optional[str], content_base64: Optional[str], mime_type: str, with_embeddings: bool) -> Dict[str, Any]:
    source = {"text": text or "", "pages": 1, "scanned": False}
    if content_base64:
        source = extract_text(content_base64, mime_type)
    chunks = chunk_text(source["text"])
    vectors = ollama.embed(chunks) if with_embeddings and chunks else [None] * len(chunks)
    return {
        "characters": len(source["text"]),
        "pages": source["pages"],
        "scanned": source["scanned"],
        "embeddingModel": ollama.embed_model() if with_embeddings and chunks else "",
        "chunks": [{"position": index, "content": chunk, "embedding": vectors[index]} for index, chunk in enumerate(chunks)],
    }


# ---- Answering -----------------------------------------------------------------------------------

def _fit(passages: List[Dict[str, Any]], language: str) -> List[Dict[str, Any]]:
    """As many passages as fit the model's context. Bangla costs about one token per character."""
    budget = int(ollama.context_size() * (0.55 if language == "bn" or any(BANGLA.search(p.get("content", "")) for p in passages) else 2.4))
    kept, used = [], 0
    for passage in passages:
        length = len(passage.get("content", ""))
        if kept and used + length > budget:
            break
        if not kept and length > budget:
            # One long material: keep its beginning rather than nothing.
            return [{**passage, "content": passage.get("content", "")[:budget]}]
        kept.append(passage)
        used += length
    return kept


ANSWER_SCHEMA = {
    "type": "object",
    "properties": {"found": {"type": "boolean"}, "answer": {"type": "string"}, "used": {"type": "array", "items": {"type": "integer"}}},
    "required": ["found", "answer", "used"],
}


def answer(question: str, passages: List[Dict[str, Any]], class_name: str) -> Dict[str, Any]:
    question = (question or "").strip()
    if not question:
        raise BadInput("Ask a question.")
    language = language_of(question)
    kept = _fit(passages, language)
    if not kept:
        return {"status": "NOT_FOUND", "answer": "", "used": [], "language": language}
    numbered = "\n\n".join(f"[{index + 1}] ({p.get('title', '')})\n{p.get('content', '')}" for index, p in enumerate(kept))
    system = (
        f"You are a patient teaching assistant for the class \"{class_name}\". Answer the student's question using ONLY the numbered "
        "passages from the class materials. If the passages do not contain the answer, set found to false and leave answer empty; "
        "never use outside knowledge and never guess. Explain simply, step by step when useful, in at most 8 sentences. "
        f"Write the answer in {_language_name(language)}. List in `used` the numbers of the passages you relied on."
    )
    result = ollama.chat_json(system, f"Passages:\n{numbered}\n\nQuestion: {question}", ANSWER_SCHEMA, max_tokens=700)
    used = sorted({n for n in result.get("used") or [] if isinstance(n, int) and 1 <= n <= len(kept)})
    text = (result.get("answer") or "").strip()
    if not result.get("found") or not text or not used:
        return {"status": "NOT_FOUND", "answer": "", "used": [], "language": language}
    return {"status": "ANSWERED", "answer": text, "used": [kept[n - 1].get("id") for n in used], "language": language}


# ---- Practice questions ------------------------------------------------------------------------------

PRACTICE_SCHEMA = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "answer": {"type": "integer"},
                    "explanation": {"type": "string"},
                },
                "required": ["question", "options", "answer", "explanation"],
            },
        }
    },
    "required": ["questions"],
}


OPTION_LETTER = re.compile(r"^\(?[A-Da-dক-ঘ]\s*[\).:\-]\s+")


def clean_questions(raw: Any, count: int) -> List[Dict[str, Any]]:
    """Keep only well-formed questions: four distinct options and a valid answer."""
    kept = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        question = str(item.get("question") or "").strip()
        # Models often write "A) Leaves"; the app shows its own letters, so the prefix is dropped.
        options = [OPTION_LETTER.sub("", str(o).strip()) for o in item.get("options") or [] if str(o).strip()]
        answer_index = item.get("answer")
        if not question or len(options) != 4 or len(set(o.lower() for o in options)) != 4:
            continue
        if not isinstance(answer_index, int) or not 0 <= answer_index <= 3:
            continue
        kept.append({"question": question[:500], "options": [o[:200] for o in options], "answer": answer_index, "explanation": str(item.get("explanation") or "").strip()[:600]})
        if len(kept) >= count:
            break
    return kept


def practice(text: str, count: int, language: Optional[str]) -> Dict[str, Any]:
    text = (text or "").strip()
    if len(text) < 200:
        raise BadInput("There is too little text in this material to make questions from.")
    count = max(1, min(int(count or 5), 10))
    language = language or language_of(text)
    material = _fit([{"content": text}], language)[0]["content"][: 12000]
    system = (
        f"You write multiple-choice practice questions for school and university students, in {_language_name(language)}. "
        f"Write {count} questions that test understanding of the material, not trivia. Each question has exactly 4 different options "
        "and exactly one correct option; `answer` is the 0-based index of the correct option. Give a one or two sentence explanation. "
        "Use only facts stated in the material."
    )
    result = ollama.chat_json(system, f"Material:\n{material}", PRACTICE_SCHEMA, max_tokens=300 * count)
    questions = clean_questions(result.get("questions"), count)
    if not questions:
        raise ollama.ModelUnavailable("The model did not produce usable questions. Try again, or with a longer text.")
    return {"questions": questions, "language": language}


# ---- Summary ----------------------------------------------------------------------------------------

SUMMARY_SCHEMA = {
    "type": "object",
    "properties": {"summary": {"type": "string"}, "points": {"type": "array", "items": {"type": "string"}}},
    "required": ["summary", "points"],
}


def summarize(text: str, language: Optional[str]) -> Dict[str, Any]:
    text = (text or "").strip()
    if len(text) < 200:
        raise BadInput("There is too little text in this material to summarise.")
    language = language or language_of(text)
    material = _fit([{"content": text}], language)[0]["content"][: 12000]
    system = (
        f"Summarise class material for students in {_language_name(language)}: a short paragraph, then the 3 to 7 key points a "
        "student must remember. Use only what the material says."
    )
    result = ollama.chat_json(system, f"Material:\n{material}", SUMMARY_SCHEMA, max_tokens=700)
    points = [str(p).strip() for p in result.get("points") or [] if str(p).strip()][:7]
    summary = str(result.get("summary") or "").strip()
    if not summary:
        raise ollama.ModelUnavailable("The model did not produce a summary. Try again.")
    return {"summary": summary, "points": points, "language": language}
