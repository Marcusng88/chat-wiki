from pathlib import Path

from deepagents import create_deep_agent
from langchain.agents.middleware import ModelRetryMiddleware, ToolRetryMiddleware

from app.agents.docs_ingestion.tools.chunking import chunk_and_embed
from app.agents.docs_ingestion.tools.extract import extract_text
from app.agents.docs_ingestion.tools.index import save_index
from app.agents.docs_ingestion.tools.status import update_status
from app.agents.docs_ingestion.tools.wiki import read_chunks_batch, save_wiki
from app.utils.model_fallback import is_transient_model_error
from app.utils.model_provider import get_llm

_PROMPT = Path(__file__).with_name("AGENTS.md").read_text(encoding="utf-8")


def build_document_processor_agent():
    llm = get_llm()

    tools = [
        extract_text,
        chunk_and_embed,
        read_chunks_batch,
        save_wiki,
        save_index,
        update_status,
    ]

    middleware = [
        ToolRetryMiddleware(
            tools=[extract_text, chunk_and_embed],
            retry_on=(TimeoutError, ConnectionError),
            max_retries=2,
        ),
        ModelRetryMiddleware(
            max_retries=3,
            backoff_factor=2.0,
            retry_on=is_transient_model_error,
            on_failure="error",
        ),
    ]

    return create_deep_agent(
        model=llm,
        tools=tools,
        system_prompt=_PROMPT,
        middleware=middleware,
        checkpointer=None,
        name="document-processor",
    )
