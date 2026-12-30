# Chat model providers

Set these variables on the FastAPI backend. The hosted UI uses the selected chat model for chat, document processing, and conflict resolution.

| Chat provider | Example `LLM_MODEL` | Backend credential |
| --- | --- | --- |
| OpenAI | `openai:gpt-5.4-mini-2026-03-17` (default) | `OPENAI_API_KEY` |
| Gemini Developer API | `gemini:gemini-3.8-flash` | `GOOGLE_API_KEY` |
| DeepSeek | `deepseek:deepseek-flash` | `DEEPSEEK_API_KEY` |

Use a model that supports tool calls. See the [Gemini function-calling guide](https://ai.google.dev/gemini-api/docs/get-started) for current Gemini model IDs. Image uploads and image-heavy PDF pages also require image input on the selected model. DeepSeek uses Chat Completions with thinking disabled for its tool loops. Use `deepseek-flash` for image handling. [DeepSeek thinking modes](https://api-docs.deepseek.com/guides/thinking_mode/) · [DeepSeek image input](https://api-docs.deepseek.com/guides/vision/)

## Fallback

Leave `LLM_FALLBACK_MODELS` empty for a single provider. To opt in, set an ordered, comma-separated list of distinct `provider:model` entries. Each entry needs its own provider's credential.

```dotenv
LLM_MODEL=gemini:gemini-3.8-flash
LLM_FALLBACK_MODELS=deepseek:deepseek-flash,openai:gpt-5.4-mini-2026-03-17
```

A retryable connection error, timeout, rate limit, or temporary upstream outage can advance to the next model. Authentication, invalid requests, and exhausted OpenAI account quota stop the call. Once a stream produces any chunk, interruption stops that request. The same request is never replayed after output has started. The agent uses the provider-specific tool binding and tool-based structured responses when routing across models. Each tool round begins with the configured primary.

Enabling fallback authorizes every listed provider to receive chat history, tool results, and source material included in a model request. A provider can bill for an attempt that timed out. Keep keys in the backend environment and choose only providers approved for that data.

## Embeddings

Chat provider selection and fallback leave the existing search index on OpenAI `text-embedding-3-small` with 1,536 dimensions. Both ingestion and query search use that same configuration. Set `OPENAI_EMBEDDINGS_API_KEY`, or reuse `OPENAI_API_KEY`. Gemini-only or DeepSeek-only chat still needs an OpenAI embedding credential for ingestion and vector search.

Switching embedding models requires re-embedding stored vectors and checking the database column and search functions. The chat routing settings do not change the embedding space.

## Offline verification

Run `uv run pytest -q tests/test_model_provider.py` from `backend`. The tests supply synthetic credentials and replace model transport. They do not call a provider or Supabase.
