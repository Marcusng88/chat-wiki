# Chat-Wiki

Ask questions about your documents, see cited passages, and open the original source in the same workspace.

![Chat-Wiki showing the source library and an answer with citations](docs/screenshots/local-cited-answer.webp)

## Run the local demo

You’ll need **Node.js 24** and **pnpm 10**. From the cloned repository:

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm demo
```

Open [Chat-Wiki](http://127.0.0.1:7337) and ask **“When does the Aurora garden open to visitors?”** Click a citation to open the source, or upload your own TXT or Markdown file up to 256 KiB.

The local demo searches SQLite and returns excerpts without a model key. Sources persist in `frontend/.local-demo/library.sqlite`.

![Chat-Wiki source view with the cited note open beside the answer](docs/screenshots/local-source-view.webp)

## Use an OpenAI key

For model-generated answers, copy [`backend/.env.example`](backend/.env.example) to **`backend/.env`** and paste your key into `OPENAI_API_KEY`. The AI-backed app also needs Supabase Auth, PostgreSQL with pgvector, and Storage. Follow the [setup guide](docs/hosted-release.md) for the remaining settings. Keep the key in `backend/.env`.

[Architecture](ARCHITECTURE.md) · [MIT License](LICENSE)
