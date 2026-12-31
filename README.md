# Chat-Wiki

Chat-Wiki turns a private document library into a searchable wiki. Ask questions about uploaded material, inspect the original passages and resolve competing claims from the chat.

## Run the local demo

With Node.js 24 and pnpm 10, run these commands from the cloned repository:

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm demo
```

Open [Chat-Wiki on this computer](http://127.0.0.1:7337). Ask “When does the Aurora garden open to visitors?” and click a cited passage to open its source. To try your own material, upload a UTF-8 `.txt` or `.md` file up to 256 KiB and ask a question using words from the file.

The demo uses SQLite full-text search and returns excerpts. Each question searches the library independently. It uses the same workspace, upload controls, source views and citation cards. The local mode supports one library on this computer. Its feature set covers text uploads, keyword search and extractive summaries. Auth, model-generated answers, PDF/PPTX/image extraction and conflict review are available in the hosted setup below.

Files and their SQLite search index persist in `frontend/.local-demo/library.sqlite`. Chat messages last for the current page session. Stop the server before moving that directory for a backup or a fresh demo. The installed demo runs offline and listens on loopback. You need internet access to install the dependencies on a fresh machine.

## Run the hosted app

1. Set up Supabase Auth, Postgres with pgvector and a private Storage bucket. The frontend and API must use the same project. Use a separate database for development.
2. In `backend/`, copy `.env.example` to `.env`. Supply the server-only database and storage credentials, signing configuration and model credentials. Use Python 3.13 and run `uv sync --frozen`, then `uv run fastapi dev main.py`.
3. In `frontend/`, set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NEXT_PUBLIC_BACKEND_URL=http://localhost:8000` in `.env.local`. Use Node 22 or 24 and pnpm 10. Run `pnpm install --frozen-lockfile` and `pnpm dev`.
4. Open [the local workspace](http://localhost:3000), sign in and upload a document. Wait for ingestion before asking a question. AI generation and embedding requests can incur provider charges.

## How the pieces fit

| Directory | Responsibility |
|---|---|
| [frontend/app](frontend/app) | Next.js routes and Supabase sign-in |
| [frontend/components](frontend/components) | Source library, document views, chat and inline review |
| [frontend/lib](frontend/lib) | Uploads, API requests and streaming events |
| [backend/app/api](backend/app/api) | FastAPI endpoints for documents, chat and review |
| [backend/app/agents](backend/app/agents) | Extraction, indexing, retrieval and conflict detection |
| [backend/app/db](backend/app/db) | Postgres queries and private file storage |

## Verification

Use `pnpm test`, `pnpm exec tsc --noEmit`, `pnpm lint` and `pnpm build` from the frontend. Run `pnpm test:demo` with Node.js 24 to check local upload, indexing and persistence. Run `uv run pytest` from the backend. Test with synthetic documents and isolated accounts before making a deployment public.

See [architecture](ARCHITECTURE.md) for the agent workflows and [LICENSE](LICENSE) for the project license.
