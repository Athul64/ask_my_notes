# Ask My Notes

Ask My Notes is a local PDF question-answering app. It extracts text from PDF
documents, stores it in a local ChromaDB vector database, and uses Groq's
`openai/gpt-oss-120b` model to answer questions from the matching notes.

The React interface supports PDF uploads, chat-style questions, suggested
prompts, and source references showing the PDF filename and page number.

## Features

- Upload PDF documents directly from the browser
- Ask natural-language questions about your notes
- Retrieve the four most relevant text sections with ChromaDB
- Generate answers that are restricted to the retrieved notes
- View the source PDF and page number for each answer
- Start a new chat without restarting the app

## Tech Stack

- **Frontend:** React 19, Vite, CSS
- **Backend:** Python, FastAPI, Uvicorn
- **Vector database:** ChromaDB
- **PDF processing:** PyPDF
- **AI model:** Groq API

## Project Structure

```text
ask-my-notes/
├── backend/
│   ├── docs/          # PDFs indexed by ingest.py
│   ├── notes_db/      # Persistent local ChromaDB database
│   ├── ingest.py      # PDF text extraction and indexing
│   ├── main.py        # FastAPI API server
│   ├── test_search.py # Quick command-line search test
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── App.jsx
    │   └── App.css
    └── package.json
```

## Prerequisites

- Python 3.10 or newer
- Node.js 18 or newer
- npm
- A Groq API key

## Setup

### 1. Configure the backend

Open a terminal in the project root and create a virtual environment:

```powershell
cd backend
py -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Create `backend/.env` and add:

```text
GROQ_API_KEY=your_groq_api_key
```

### 2. Add PDFs

You can upload PDFs through the app after it starts, or place PDFs in
`backend/docs/` and index them manually.

To index all PDFs in `backend/docs/`:

```powershell
cd backend
python ingest.py
```

The text is split into overlapping pieces of approximately 800 characters,
with 100 characters of overlap. ChromaDB stores the pieces and their source
metadata in `backend/notes_db/`.

### 3. Start the backend

Keep the terminal in `backend/`:

```powershell
python -m uvicorn main:app --reload
```

The API will be available at <http://localhost:8000>. FastAPI documentation is
available at <http://localhost:8000/docs>.

### 4. Start the frontend

Open a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the URL printed by Vite, usually <http://localhost:5173>.

## Usage

1. Start the backend and frontend.
2. Upload a PDF using the attachment button, or use PDFs already indexed in
   `backend/docs/`.
3. Enter a question in the chat box.
4. Review the answer and its source filename and page number.

You can test vector search without the frontend:

```powershell
cd backend
python test_search.py
```

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Reports server status and the number of indexed text pieces |
| `POST` | `/ask` | Answers a question using the most relevant notes |
| `POST` | `/upload` | Uploads and indexes a PDF |

Example `/ask` request:

```json
{
  "question": "Summarize the main concepts"
}
```

## How It Works

1. PDF pages are extracted into text.
2. Text is divided into overlapping pieces and stored in ChromaDB.
3. A question is converted into an embedding and matched against indexed pieces.
4. The four best matches are sent to Groq as context.
5. The model answers using only that context and identifies source metadata.
6. The React frontend displays the answer and source references.

If the answer is not present in the retrieved notes, the backend instructs the
model to return `Not found in your notes.`

## Build the Frontend

```powershell
cd frontend
npm run build
```

The production files will be written to `frontend/dist/`.

## Notes

- Run backend commands from `backend/` so relative paths for `docs/` and
  `notes_db/` resolve correctly.
- The Groq API key is required for generating answers.
- The application is intended for local development; CORS currently allows
  all origins.
