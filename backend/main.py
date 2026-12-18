# main.py - FastAPI backend with streaming RAG, multi-turn chat, and document management
import json
import os
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from groq import Groq
from pydantic import BaseModel, Field

from ingest import (
    BASE_DIR,
    DOCS_DIR,
    add_pdf,
    collection,
    list_documents,
    remove_document,
)

load_dotenv(os.path.join(BASE_DIR, ".env"))

MODEL_NAME = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB

SYSTEM_PROMPT = """You are Ask My Notes, an interactive study and research assistant.
Answer the user's question using ONLY the provided Note Excerpts below.

Rules:
1. Ground every factual claim in the Note Excerpts. Cite sources inline like [filename.pdf p.X] when helpful.
2. If the excerpts do not contain enough information to answer, say: "Not found in your notes." and briefly mention what topics the retrieved excerpts cover instead (if any).
3. Use clear Markdown formatting (headings, bullet points, bold key terms, tables, or code blocks) when it improves readability.
4. Respect conversation context for follow-ups, simplifications, quizzes, or comparisons, while still relying strictly on the Note Excerpts for facts."""


def get_ai_client() -> Groq:
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        raise HTTPException(
            status_code=500,
            detail="GROQ_API_KEY is not configured in backend/.env.",
        )
    return Groq(api_key=api_key)


app = FastAPI(title="Ask My Notes API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    history: list[ChatMessage] = Field(default_factory=list)
    sources: list[str] | None = None
    top_k: int = Field(default=5, ge=1, le=12)


def rewrite_search_query(ai: Groq, question: str, history: list[ChatMessage]) -> str:
    """Turn a follow-up question into a standalone search query using recent chat history."""
    if not history:
        return question

    recent = history[-6:]
    transcript = "\n".join(
        f"{'User' if m.role == 'user' else 'Assistant'}: {m.content[:400]}"
        for m in recent
    )

    try:
        resp = ai.chat.completions.create(
            model=MODEL_NAME,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Rewrite the user's latest question into a standalone search query "
                        "for searching study notes. Resolve pronouns (it, they, that, the second one) "
                        "using the conversation history. Return ONLY the rewritten query text, nothing else."
                    ),
                },
                {
                    "role": "user",
                    "content": f"Conversation:\n{transcript}\n\nLatest question: {question}",
                },
            ],
            temperature=0,
            max_tokens=120,
        )
        rewritten = (resp.choices[0].message.content or "").strip()
        return rewritten if rewritten else question
    except Exception:
        return question


def retrieve_context(
    query: str,
    selected_sources: list[str] | None = None,
    top_k: int = 5,
) -> tuple[str, list[dict]]:
    """Query ChromaDB and return formatted context text plus rich source metadata."""
    total_count = collection.count()
    if total_count == 0:
        return "", []

    where_filter = None
    if selected_sources:
        clean_sources = [os.path.basename(s) for s in selected_sources if s.strip()]
        if len(clean_sources) == 1:
            where_filter = {"source": clean_sources[0]}
        elif len(clean_sources) > 1:
            where_filter = {"source": {"$in": clean_sources}}

    # Determine available count inside filter so n_results never exceeds matches
    if where_filter is not None:
        matched_ids = (collection.get(where=where_filter, include=[]).get("ids")) or []
        available = len(matched_ids)
    else:
        available = total_count

    if available == 0:
        return "", []

    n_results = min(top_k, available)
    query_kwargs = {
        "query_texts": [query],
        "n_results": n_results,
        "include": ["documents", "metadatas", "distances"],
    }
    if where_filter is not None:
        query_kwargs["where"] = where_filter

    results = collection.query(**query_kwargs)
    documents = (results.get("documents") or [[]])[0]
    metadatas = (results.get("metadatas") or [[]])[0]
    distances = (results.get("distances") or [[]])[0]

    context_blocks: list[str] = []
    sources_payload: list[dict] = []

    for idx, (doc, meta) in enumerate(zip(documents, metadatas), start=1):
        source = (meta or {}).get("source", "Unknown")
        page = (meta or {}).get("page", 1)
        dist = distances[idx - 1] if idx - 1 < len(distances) else None
        relevance = round(max(0.0, 1.0 - float(dist) / 2.0), 3) if dist is not None else None

        context_blocks.append(f"[{idx}] (Source: {source}, Page {page})\n{doc}")
        sources_payload.append(
            {
                "id": idx,
                "source": source,
                "page": page,
                "excerpt": doc,
                "relevance": relevance,
            }
        )

    return "\n\n---\n\n".join(context_blocks), sources_payload


def build_messages(
    question: str,
    notes_context: str,
    history: list[ChatMessage],
) -> list[dict]:
    """Assemble multi-turn Groq chat messages with grounded context."""
    messages: list[dict] = [{"role": "system", "content": SYSTEM_PROMPT}]

    for msg in history[-8:]:
        content = msg.content.strip()
        if content:
            messages.append({"role": msg.role, "content": content})

    user_prompt = (
        f"Note Excerpts:\n{notes_context}\n\n"
        f"User Question: {question}"
    )
    messages.append({"role": "user", "content": user_prompt})
    return messages


def generate_followups(ai: Groq, question: str, answer: str) -> list[str]:
    """Generate 3 concise follow-up question suggestions grounded in the reply."""
    if not answer or "not found in your notes" in answer.lower():
        return []

    try:
        resp = ai.chat.completions.create(
            model=MODEL_NAME,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Suggest 3 short, natural follow-up questions (each under 10 words) "
                        "a student might ask next based on the Q&A below. "
                        "Return ONLY a JSON array of 3 strings, no markdown fences."
                    ),
                },
                {
                    "role": "user",
                    "content": f"Question: {question}\n\nAnswer: {answer[:1200]}",
                },
            ],
            temperature=0.4,
            max_tokens=140,
        )
        raw = (resp.choices[0].message.content or "").strip()
        # Strip optional code fences if model returns them
        if raw.startswith("```"):
            raw = raw.strip("`")
            if raw.startswith("json"):
                raw = raw[4:].strip()
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(item).strip() for item in parsed[:3] if str(item).strip()]
    except Exception:
        pass
    return []


def sse_event(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.get("/")
def home():
    docs = list_documents()
    return {
        "status": "running",
        "pieces": collection.count(),
        "documents": len(docs),
    }


@app.get("/documents")
def get_documents():
    return {
        "documents": list_documents(),
        "total_pieces": collection.count(),
    }


@app.delete("/documents/{filename}")
def delete_document(filename: str):
    result = remove_document(filename)
    if result["deleted_pieces"] == 0 and not result["file_removed"]:
        raise HTTPException(status_code=404, detail=f"Document '{filename}' not found.")
    return {
        **result,
        "total_pieces": collection.count(),
        "documents": list_documents(),
    }


@app.post("/ask")
def ask(q: AskRequest):
    question = q.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    if collection.count() == 0:
        return {
            "answer": "Your notes library is empty. Upload a PDF using the Notes panel or attachment button to start chatting.",
            "sources": [],
            "followups": [],
        }

    ai = get_ai_client()
    search_query = rewrite_search_query(ai, question, q.history)
    notes_context, sources = retrieve_context(
        search_query,
        selected_sources=q.sources,
        top_k=q.top_k,
    )

    if not notes_context:
        return {
            "answer": "No matching passages were found in the selected notes. Try selecting more documents or uploading additional PDFs.",
            "sources": [],
            "followups": [],
        }

    messages = build_messages(question, notes_context, q.history)
    try:
        reply = ai.chat.completions.create(
            model=MODEL_NAME,
            messages=messages,
            temperature=0.2,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Groq API error: {exc}") from exc

    answer = reply.choices[0].message.content or ""
    followups = generate_followups(ai, question, answer)
    return {
        "answer": answer,
        "sources": sources,
        "followups": followups,
        "search_query": search_query,
    }


@app.post("/ask/stream")
def ask_stream(q: AskRequest):
    question = q.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    def event_generator():
        if collection.count() == 0:
            yield sse_event("meta", {"sources": [], "search_query": question})
            yield sse_event(
                "token",
                {
                    "text": (
                        "Your notes library is empty. Upload a PDF using the **Notes** panel "
                        "or the paperclip button below to start asking questions."
                    )
                },
            )
            yield sse_event("done", {})
            return

        try:
            ai = get_ai_client()
            search_query = rewrite_search_query(ai, question, q.history)
            notes_context, sources = retrieve_context(
                search_query,
                selected_sources=q.sources,
                top_k=q.top_k,
            )

            yield sse_event(
                "meta",
                {"sources": sources, "search_query": search_query},
            )

            if not notes_context:
                yield sse_event(
                    "token",
                    {
                        "text": (
                            "No matching passages were found in the currently selected documents. "
                            "Try enabling more documents in the **Notes** sidebar."
                        )
                    },
                )
                yield sse_event("done", {})
                return

            messages = build_messages(question, notes_context, q.history)
            stream = ai.chat.completions.create(
                model=MODEL_NAME,
                messages=messages,
                temperature=0.2,
                stream=True,
            )

            full_answer_parts: list[str] = []
            for chunk in stream:
                choices = getattr(chunk, "choices", None) or []
                if not choices:
                    continue
                delta = getattr(choices[0], "delta", None)
                token = getattr(delta, "content", None) if delta else None
                if token:
                    full_answer_parts.append(token)
                    yield sse_event("token", {"text": token})

            full_answer = "".join(full_answer_parts)
            followups = generate_followups(ai, question, full_answer)
            if followups:
                yield sse_event("followups", {"questions": followups})

            yield sse_event("done", {})
        except HTTPException as exc:
            yield sse_event("error", {"error": exc.detail})
        except Exception as exc:
            yield sse_event("error", {"error": f"Failed to generate answer: {exc}"})

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/upload")
def upload(file: UploadFile):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided.")

    name = os.path.basename(file.filename)
    if not name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    content = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds 25 MB upload limit.")

    os.makedirs(DOCS_DIR, exist_ok=True)
    path = os.path.join(DOCS_DIR, name)
    with open(path, "wb") as f:
        f.write(content)

    try:
        stats = add_pdf(path)
    except Exception as exc:
        if os.path.isfile(path):
            os.remove(path)
        raise HTTPException(status_code=400, detail=f"Could not parse PDF: {exc}") from exc

    warning = None
    if stats["pieces"] == 0:
        warning = "No selectable text was found in this PDF (it may contain scanned images)."

    return {
        **stats,
        "message": (
            f"Indexed {name} ({stats['pieces']} pieces across {stats['pages']} pages)."
            if stats["pieces"] > 0
            else f"Uploaded {name}, but no text could be extracted."
        ),
        "warning": warning,
        "total_pieces": collection.count(),
        "documents": list_documents(),
    }
