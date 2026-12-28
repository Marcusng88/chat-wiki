# Chat-Wiki

**[Open Chat-Wiki](https://chatwiki.vercel.app/)** · No signup, API key or setup. Files stay on your device. Encrypted cloud saves are optional.

Ask questions across documents, review conflicting claims and open the passages behind each answer. The public build uses the original Next.js workspace, upload panel, wiki tabs, OpenUI cards and inline review controls. AI runs on the visitor's CPU.

[![Chat Wiki compares two launch dates from the field guide and flight bulletin and asks the reader which source to use.](docs/screenshots/source-review.png)](https://chatwiki.vercel.app/)

<details>
<summary>View the document library and chat workspace</summary>

![The document workspace shows the sample library, file upload area and suggested questions.](docs/screenshots/document-workspace.png)

</details>

## Optional cloud storage

Choose **Cloud** and **Enable cloud saves** to create a private copy on Neon Postgres. Save extracted text, decisions and chat history. Original uploads stay on your device. With cloud saves enabled, searches across the built-in examples send a MiniLM query vector to PostgreSQL. The pgvector extension ranks six sample passages. If you add a document or the service fails, ranking runs in the browser.

The browser encrypts the copy before upload and keeps the key in this browser profile. **Restore** replaces local work. **Delete cloud copy** stops syncing and removes the server copy. Local reset and disconnect are separate actions. Clearing site data loses the key. Each copy is limited to 260 KB and expires seven days after the last save. If the connection fails, the app still works locally. See [setup and tests](neon/README.md).

<details>
<summary>View the cloud save and restore controls</summary>

![Cloud storage dialog after saving to Neon](docs/neon-workspace.png)

</details>

## Try it

1. Pick **When is the Aurora launch?** The two sample sources give different dates.
2. Select **Flight bulletin.txt** and **Use this one**. Compare the generated answer with the quoted evidence. Click a citation to highlight the original text in **Raw**.
3. Drop two new files into **Sources**. Put `The Skylark access code is BERYL-726.` in one and `The Skylark access code is MICA-415.` in the other.
4. Let ingestion finish. Choose **Check for conflicts**, then ask “What is the Skylark access code?” The earlier decision cannot suppress this review. **Skip** keeps both sources. **Change something** sends a note for this turn.
5. Open a document to inspect **Wiki**, **Raw** and **Metadata**. Use the **AI answer** switch to search by keyword without generating an answer. Reload to check persistence. **New chat** keeps the library. **Reset** restores the sample pair.

## What runs locally

| Feature | Browser implementation |
|---|---|
| Ingestion | PDF.js for PDF text, slide XML for PPTX, UTF-8 for text and Markdown, English Tesseract OCR for images and textless pages. |
| Retrieval | Keyword ranking over original passages. AI mode combines this with [all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) cosine similarity. Click a citation to verify its exact text and position. |
| Answers and wiki | [FLAN-T5 small](https://huggingface.co/Xenova/flan-t5-small) generates answers and summaries. Both quantized models use Apache-2.0 weights and single-threaded WebAssembly through Transformers.js. The app formats results with OpenUI. |
| Review | Rules compare values in similarly worded statements. Each decision belongs to the exact source set and passages. Compatible claims may trigger a review. Paraphrases may escape detection. |
| Persistence | SQLite via sql.js in IndexedDB, scoped to this browser profile and origin. Tabs in the same profile share data. Clearing site data removes the library. |

Use a recent desktop browser with WebAssembly SIMD and IndexedDB. The first full AI operation downloads about 143 MB before compression. Model files come from the same site and can stay cached after reset. No external database, server-side inference, API charges or paid plan is required.

Use short English documents. Each file can contain up to 5 MiB, 30,000 characters and 250 passages. The library holds 16 files and 400 passages total. PDF extraction supports up to 20 pages. Image inputs support PNG, JPEG or WebP up to 12 megapixels. OCR can misread text and cannot describe a diagram. Keep your original files.

The small model uses at most 1,200 characters from three passages for answers or the opening text for summaries. Generation stops at 48 tokens. A conservative text check can reject valid paraphrases. If the wording does not occur in the source context, the app shows retrieved evidence for answers and MiniLM-selected excerpts for wiki summaries. Matching words alone cannot prove a claim. Check the cited text.

Search is lexical and independent of generation. Application code selects OpenUI card types. Open-ended tool use, model-designed charts and semantic conflict classification belong to the hosted agent.

## Run offline

See [browser build and tests](frontend/browser/README.md) for the one-time online build, offline loopback server and clean-browser test commands. The browser target uses build-time adapters for the existing components. The authenticated app keeps its Supabase proxy and API client.

## Original hosted configuration

The videos, architecture and setup below cover the full Next.js and FastAPI configuration. It uses Supabase Auth, Storage, Postgres with pgvector and hosted OpenAI models. Running that configuration needs separate credentials and may incur provider charges.

## Full-stack walkthroughs

Three short clips walk through the product end to end.

### 1. Document ingestion → wiki + index
Drop a file → live status (`extract → chunk → embed → wiki → index`) → it becomes `ready` and queryable.

https://github.com/user-attachments/assets/ed530d1f-a548-4f9f-a3ab-6f760de0fb0b

### 2. Generative UI
The assistant answers by emitting rich UI cards (charts, tables, comparisons) instead of plain text.

https://github.com/user-attachments/assets/f5291860-9d06-4337-be93-18262ce2248e

### 3. Conflict governance (human-in-the-loop)
Two sources disagree → the assistant pauses mid-answer, surfaces a decision card, and resumes on your call.

https://github.com/user-attachments/assets/6a595193-4a80-46fd-b3bd-110f81959f6b

---

## Why this exists

Most "chat with your docs" tools treat every source as equally true and silently blend them. That's fine until two files disagree on a number, a date, or a policy — then the assistant confidently gives you an answer with no idea it just averaged two contradicting facts.

chat-wiki treats **source evidence as sacred** and layers everything else on top of it:

1. **Source evidence** — your raw files, stored immutably.
2. **Retrieval structures** — chunks + vector embeddings derived *only* from raw text.
3. **Synthesized knowledge** — AI-generated wiki pages and a topic index.
4. **Governance** — detected conflicts and the human decisions that resolve them.

The assistant can read and synthesize, but it can never overwrite your files or hide a conflict from you.

---

## Key features

### 1. Automatic ingestion → wiki + index
Drop in a file and an AI agent pipeline takes over: extract text → chunk → embed → generate a wiki page → build a topic index → scan for conflicts. You watch the status update live; the document becomes queryable only once it's fully `ready`.

### 2. Conflict-aware Q&A with human-in-the-loop (HITL)
When the assistant retrieves evidence to answer you and finds a flagged conflict between sources, it **interrupts** mid-answer and renders a decision card inline in the chat: here are the two sources, here's what they disagree on, here's my recommendation. You approve, skip, or send a note back — and the assistant resumes with your call.

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | **Next.js (App Router) + React 19** | Server components + streaming UI for SSE chat. |
| State | **Zustand** | Minimal, no-boilerplate store for chat + document state. |
| Agent transport | **AG-UI (`@ag-ui/client`)** | SSE streaming of agent events (tokens, tool calls, interrupts) over one protocol. |
| Generative cards | **OpenUI** | Agent emits UI as data; frontend renders it generically. |
| Backend | **FastAPI + uv** | Async-native, first-class SSE, fast dependency management. |
| Agents | **DeepAgents + LangGraph** | `create_deep_agent` for tool-using agents; LangGraph `interrupt()` powers HITL. |
| LLM / embeddings | **OpenAI** (switchable to Gemini) | Abstracted behind one provider module. |
| Database | **Supabase Postgres + pgvector** | Relational data + vector search in one place. |
| Storage / Auth / Realtime | **Supabase** | Direct file upload, JWT auth, live status updates. |

A short rationale for the bigger architectural decisions lives in **[docs/ARCHITECTURE.md](ARCHITECTURE.md)**.

---

## Repository layout

```
.
├── frontend/              # Next.js app (App Router)
│   ├── app/               # routes, auth callback
│   ├── components/        # ChatPanel, LeftPanel, HITLCard, MaterialRow, ...
│   ├── lib/               # api client, agent client, hooks, contracts
│   └── store/             # Zustand stores (chat, documents)
├── backend/               # FastAPI service
│   ├── main.py            # app entry, routers, CORS, DB pool lifespan
│   └── app/
│       ├── api/           # /agent/chat, /agent/resolve, /documents/*
│       ├── agents/        # chat, docs_ingestion, conflict_resolver agents + tools
│       ├── db/            # connection pool + query modules
│       └── utils/         # model_provider (LLM/embeddings/checkpointer)
└── docs/                  # architecture + design notes
```

---

## Full-stack setup

### Prerequisites
- **Node 20+** and **pnpm**
- **Python 3.13+** and **uv**
- A **Supabase** project (Postgres with the `pgvector` extension enabled, plus Storage + Auth)
- An **OpenAI API key**

### 1. Supabase setup
Create a project and enable the `vector` extension. The app uses these tables:

- `documents` — one row per uploaded file (status, summary, topics, wiki page)
- `chunks` — raw text chunks + embeddings (pgvector)
- `conflicts` + `conflict_documents` — detected conflicts and their member documents

Create a Storage bucket for raw files, and grab your project URL, anon key, service-role key, JWT secret, and database connection string.

### 2. Backend
```bash
cd backend
cp .env.example .env        # fill in the values below
uv sync
uv run fastapi dev main.py  # serves on http://localhost:8000
```

`.env`:
```
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=postgresql://postgres:[pwd]@db.xxx.supabase.co:5432/postgres
SUPABASE_JWT_SECRET=
OPENAI_API_KEY=

# optional — LangSmith tracing for debugging agent runs
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=
LANGSMITH_PROJECT=chat-wiki
```

### 3. Frontend
```bash
cd frontend
# Create .env.local with the three public values below
pnpm install
pnpm dev                    # serves on http://localhost:3000
```

`.env.local`:
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
NEXT_PUBLIC_BACKEND_URL=http://localhost:8000
```

Open http://localhost:3000, sign in, and upload a document.

---

## How to use it

1. **Upload** a file from the left panel. Watch its status badge move from `uploading` → `processing` → `ready`.
2. **Ask a question** in the chat. The assistant searches your library, reads the relevant evidence, and answers.
3. **Resolve conflicts.** If the assistant hits a conflict, it pauses and shows a decision card. Pick a source, skip, or send a note. The flag on the left panel clears once you've decided.

---

## API surface

All backend routes; the frontend talks to these (auth via Supabase JWT in the `Authorization` header).

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/agent/chat` | Streaming chat (SSE). Carries HITL resume commands. |
| `POST` | `/agent/resolve` | Run the conflict-resolver agent (flags conflicts). |
| `POST` | `/documents/presign` | Get a presigned URL for direct-to-storage upload. |
| `POST` | `/documents/confirm` | Register the upload; triggers background ingestion. |
| `GET`  | `/documents` | List the user's documents (with conflict flags). |
| `GET`  | `/documents/{id}/raw` | Fetch the raw stored file. |
| `DELETE` | `/documents/{id}` | Hard-delete a document and everything derived from it. |
| `GET`  | `/health` | Liveness check. |

---

## Tests

```bash
# backend
cd backend && uv run pytest

# frontend
cd frontend && pnpm test
```

---

## Design notes & trade-offs

- **Embeddings come from raw chunks only**, never from AI-generated wiki text — so retrieval always traces back to real source evidence, not a paraphrase.
- **Wiki pages are agent-generated and read-only.** Users edit sources, not synthesized knowledge; this keeps the evidence chain intact.
- **The resolver only flags; it never mutates.** Deleting or preferring a source is always a human decision, surfaced through HITL.
- **One conflict at a time.** HITL deliberately handles a single decision per interrupt to keep the choice unambiguous.

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the full picture, including flowcharts.

---

## License

See [LICENSE](LICENSE).
