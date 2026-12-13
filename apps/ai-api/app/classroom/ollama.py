"""The language and embedding models for the classroom, served by a local Ollama.

Settings (apps/ai-api/.env or the environment):
  OLLAMA_URL            default http://localhost:11434
  OLLAMA_MODEL          default qwen2.5:7b   (answers, questions, summaries)
  OLLAMA_EMBED_MODEL    default bge-m3       (meaning search)
  OLLAMA_NUM_GPU / OLLAMA_NUM_THREAD / OLLAMA_NUM_CTX / OLLAMA_TIMEOUT_SECONDS / OLLAMA_KEEP_ALIVE
"""
import json
import os
from typing import Any, Dict, List

import requests


class ModelUnavailable(Exception):
    """The model server is not running, or the model is not installed."""


def url() -> str:
    return os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")


def chat_model() -> str:
    return os.getenv("OLLAMA_MODEL", "qwen2.5:7b")


def embed_model() -> str:
    return os.getenv("OLLAMA_EMBED_MODEL", "bge-m3")


def context_size() -> int:
    return int(os.getenv("OLLAMA_NUM_CTX", "4096"))


def _timeout() -> float:
    return float(os.getenv("OLLAMA_TIMEOUT_SECONDS", "240"))


def _options(**extra) -> Dict[str, Any]:
    options: Dict[str, Any] = {}
    for key, name in (("num_gpu", "OLLAMA_NUM_GPU"), ("num_thread", "OLLAMA_NUM_THREAD")):
        if os.getenv(name):
            options[key] = int(os.getenv(name))
    options.update(extra)
    return options


def _post(path: str, body: Dict[str, Any]) -> Dict[str, Any]:
    try:
        response = requests.post(f"{url()}{path}", json=body, timeout=_timeout())
    except (requests.ConnectionError, requests.Timeout) as err:
        raise ModelUnavailable(f"The AI model server at {url()} did not answer: {err.__class__.__name__}.") from err
    if response.status_code == 404:
        raise ModelUnavailable(f"The model {body.get('model')} is not installed on the AI server.")
    if not response.ok:
        raise ModelUnavailable(f"The AI model server answered HTTP {response.status_code}.")
    return response.json()


def chat_json(system: str, user: str, schema: Dict[str, Any], max_tokens: int = 800) -> Dict[str, Any]:
    """One answer from the chat model, held to a JSON schema."""
    data = _post("/api/chat", {
        "model": chat_model(),
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "format": schema,
        "stream": False,
        "options": _options(temperature=0, num_predict=max_tokens, num_ctx=context_size()),
        "keep_alive": os.getenv("OLLAMA_KEEP_ALIVE", "30m"),
    })
    text = (data.get("message") or {}).get("content") or ""
    try:
        return json.loads(text)
    except json.JSONDecodeError as err:
        raise ModelUnavailable("The model did not return the expected answer format.") from err


def embed(texts: List[str]) -> List[List[float]]:
    """Meaning vectors, in batches so a long document does not time out at once."""
    vectors: List[List[float]] = []
    for start in range(0, len(texts), 16):
        data = _post("/api/embed", {"model": embed_model(), "input": texts[start:start + 16], "keep_alive": "30m", "options": _options()})
        vectors.extend(data.get("embeddings") or [])
    if len(vectors) != len(texts):
        raise ModelUnavailable("The embedding model returned the wrong number of vectors.")
    return vectors


def status() -> Dict[str, Any]:
    try:
        tags = requests.get(f"{url()}/api/tags", timeout=3).json().get("models", [])
        names = {item.get("name", "") for item in tags}
        installed = lambda name: name in names or f"{name}:latest" in names
        return {"running": True, "chatModel": chat_model(), "chatReady": installed(chat_model()), "embedModel": embed_model(), "embedReady": installed(embed_model())}
    except Exception:  # any failure means the server is not usable
        return {"running": False, "chatModel": chat_model(), "chatReady": False, "embedModel": embed_model(), "embedReady": False}
