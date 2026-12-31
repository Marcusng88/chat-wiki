# Hosted release

Chat-Wiki needs one Next.js deployment, one persistent FastAPI service and a **dedicated Supabase project**. A static client or a successful Next.js build alone cannot process files or stream answers. The public entry point is intended to remain [chatwiki.vercel.app](https://chatwiki.vercel.app). Verify which revision it serves before announcing a release.

## 1. Provision an isolated library

1. Use a fresh Supabase project with PostgreSQL, Auth and Storage. Do not use the database of an unrelated app. Its tables and identity mapping can differ.
2. Run [bootstrap.sql](../supabase/bootstrap.sql) as the project database owner in the SQL editor. It creates four tables, a private `documents` bucket, pgvector indexes, and ownership constraints. It rejects unrelated tables with the same names or a public bucket. It is not a migration for existing customer databases. Back up and reconcile existing schemas separately.
3. Browser roles have no direct access to the tables. The authenticated API issues scoped signed uploads and applies ownership checks through its own PostgreSQL connection. Use a server-only database owner connection. A role with plain grants remains subject to the default-deny policies. Never pass this connection to the browser. Use TLS and include the pgvector schema on the connection search path.
4. Configure email/password in Supabase Auth. Set Site URL to the final frontend origin. Allow the exact URLs `https://chatwiki.vercel.app/auth/callback` and `https://chatwiki.vercel.app/auth/callback?next=/update-password`. Repeat for your test origin. Use an explicit preview domain for testing. Configure delivery for users outside the project team and set up Google OAuth if offering Google sign-in.

## 2. Run the API

Use `backend/` as the build context. The Dockerfile installs the locked Python dependencies and starts one Uvicorn process on the host's PORT. Alternatively run `uv sync --frozen --no-dev` and `uv run --no-sync uvicorn main:app --host 0.0.0.0 --port 8000` there. Use a host that supports streaming responses and background work. Disable buffering for event streams.

| Server setting | Value |
|---|---|
| SUPABASE_URL | HTTPS origin of this project's Supabase API |
| SUPABASE_SERVICE_ROLE_KEY | Server-only credential for signing uploads and reading private objects |
| DATABASE_URL | Server-only PostgreSQL connection URI for the same project |
| CORS_ALLOWED_ORIGINS | Exact frontend origins separated by commas, including the preview during testing |
| SUPABASE_JWT_SECRET | Only for legacy symmetric signing. Leave empty for JWKS signing. |
| LLM_MODEL | One configured chat provider and model, such as `openai:gpt-5.4-mini-2026-03-17` |
| LLM_FALLBACK_MODELS | Optional ordered comma-separated alternatives. Empty disables failover. |
| OPENAI_API_KEY, GOOGLE_API_KEY, DEEPSEEK_API_KEY | Set only the keys for your selected providers |
| OPENAI_EMBEDDINGS_API_KEY | OpenAI embedding credential when different from the chat key. Ingestion and semantic retrieval require 1536-dimensional embeddings. |

Never check credentials into Git. Keep tracing disabled unless you have permission to share document content. A fallback can send the same prompt and passages to another provider and incur charges. Do not enable one implicitly.

Chat checkpoints live in process memory. Restarting the API can interrupt ingestion and lose active conversations. Use one worker for this MVP. Persistent documents, chunks, conflict records and uploaded objects are separate from those checkpoints. Investigate interrupted jobs before retrying. No automatic import of any earlier guest workspace is performed.

## 3. Stage the web app

In Vercel select **Next.js** with root directory `frontend`, pnpm 10 and Node 22 or 24. Install with `pnpm install --frozen-lockfile` and build with `pnpm build`. Set only the public variables in [the frontend example](../frontend/.env.example). The backend origin must be reachable over HTTPS and must not end in a slash. Rebuild after changing public values.

Create a separate preview, not a production alias change. Ensure the existing project does not still have a static output override, and ensure the preview has no old database secrets. Keep the old public deployment available until the paired services pass.

## 4. Verify before switching the link

With the frontend variables and `CHAT_WIKI_ORIGIN` set, run `node scripts/check-hosted.mjs` from the repository root. This probes signed-out routes and health without signing up, invoking models or submitting data. A passing probe still needs a signed-in test.

- In a fresh browser, confirm an unauthenticated visit reaches sign-in. Use two disposable confirmed accounts and synthetic documents.
- Upload two short text files that give different values for the same named event. Verify the signed upload, ingestion, Raw and Wiki views, reload and account separation. The other account must not see or fetch those files.
- With model usage approved, ask a new question. Verify answer streaming, review a conflict, check a citation against Raw, and start another chat. Simulate a lost connection and verify controls recover.
- Test the production link after switching. If any check fails, restore the prior deployment and backend configuration. Do not drop database tables or delete user uploads as part of rollback.
