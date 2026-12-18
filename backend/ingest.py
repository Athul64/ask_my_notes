# ingest.py - reads your PDFs, splits them cleanly,
# and stores them in the local ChromaDB vector store.
import os
import re
import chromadb
from pypdf import PdfReader

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_DIR = os.path.join(BASE_DIR, "notes_db")
DOCS_DIR = os.path.join(BASE_DIR, "docs")

os.makedirs(DOCS_DIR, exist_ok=True)

client = chromadb.PersistentClient(path=DB_DIR)
collection = client.get_or_create_collection("my_notes")


def cut_into_pieces(text: str, size: int = 800, overlap: int = 120) -> list[str]:
    """Split text into overlapping chunks along natural paragraph/sentence boundaries."""
    cleaned = re.sub(r"\r\n?", "\n", text)
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()

    if not cleaned:
        return []

    pieces: list[str] = []
    start = 0
    length = len(cleaned)
    min_chunk = max(120, size // 3)

    while start < length:
        end = min(start + size, length)

        if end < length:
            window = cleaned[start:end]
            split_at = -1
            for sep in ("\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " "):
                idx = window.rfind(sep)
                if idx >= min_chunk:
                    split_at = start + idx + len(sep)
                    break
            if split_at > start:
                end = split_at

        chunk = cleaned[start:end].strip()
        if chunk:
            pieces.append(chunk)

        if end >= length:
            break

        next_start = max(end - overlap, start + 1)
        if next_start < length:
            # Snap overlap start forward to a clean word boundary if possible
            space_idx = cleaned.find(" ", next_start, min(next_start + 40, end))
            if space_idx != -1:
                next_start = space_idx + 1
        start = next_start

    return pieces


def delete_document_chunks(source_name: str) -> None:
    """Remove all indexed chunks belonging to a given source filename."""
    existing = collection.get(where={"source": source_name}, include=[])
    ids = existing.get("ids") or []
    if ids:
        collection.delete(ids=ids)


def add_pdf(path: str) -> dict:
    """Extract text from a PDF, replace any previous chunks for it, and index into ChromaDB."""
    name = os.path.basename(path)
    reader = PdfReader(path)
    total_pages = len(reader.pages)

    # Clear stale chunks if this filename was previously indexed
    delete_document_chunks(name)

    ids: list[str] = []
    documents: list[str] = []
    metadatas: list[dict] = []

    for page_number, page in enumerate(reader.pages, start=1):
        text = page.extract_text() or ""
        for i, piece in enumerate(cut_into_pieces(text)):
            ids.append(f"{name}-page{page_number}-{i}")
            documents.append(piece)
            metadatas.append({"source": name, "page": page_number})

    if ids:
        # Upsert in batches to stay safe on large PDFs
        batch_size = 200
        for idx in range(0, len(ids), batch_size):
            collection.upsert(
                ids=ids[idx : idx + batch_size],
                documents=documents[idx : idx + batch_size],
                metadatas=metadatas[idx : idx + batch_size],
            )

    count = len(ids)
    print(f"Added {name}: {count} pieces across {total_pages} pages")
    return {"source": name, "pages": total_pages, "pieces": count}


def list_documents() -> list[dict]:
    """Return metadata summary for every indexed document."""
    data = collection.get(include=["metadatas"])
    metadatas = data.get("metadatas") or []

    docs: dict[str, dict] = {}
    for meta in metadatas:
        if not meta:
            continue
        source = meta.get("source", "Unknown")
        page = int(meta.get("page", 1) or 1)
        entry = docs.setdefault(
            source,
            {"source": source, "pieces": 0, "pages": set(), "size_bytes": None},
        )
        entry["pieces"] += 1
        entry["pages"].add(page)

    result = []
    for source, entry in sorted(docs.items(), key=lambda item: item[0].lower()):
        file_path = os.path.join(DOCS_DIR, source)
        size_bytes = os.path.getsize(file_path) if os.path.isfile(file_path) else None
        result.append(
            {
                "source": source,
                "pieces": entry["pieces"],
                "pages": len(entry["pages"]),
                "size_bytes": size_bytes,
            }
        )
    return result


def remove_document(source_name: str) -> dict:
    """Delete a document from ChromaDB and remove its PDF from docs/ if present."""
    safe_name = os.path.basename(source_name)
    existing = collection.get(where={"source": safe_name}, include=[])
    ids = existing.get("ids") or []
    if ids:
        collection.delete(ids=ids)

    file_path = os.path.join(DOCS_DIR, safe_name)
    file_removed = False
    if os.path.isfile(file_path):
        os.remove(file_path)
        file_removed = True

    return {
        "source": safe_name,
        "deleted_pieces": len(ids),
        "file_removed": file_removed,
    }


if __name__ == "__main__":
    for file in os.listdir(DOCS_DIR):
        if file.lower().endswith(".pdf"):
            add_pdf(os.path.join(DOCS_DIR, file))
    print("Total pieces in the notes box:", collection.count())
