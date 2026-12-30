from pathlib import Path

from deepagents import create_deep_agent
from langchain.agents.middleware import ModelRetryMiddleware

from app.agents.conflict_resolver.tools.flag import mark_scanned, save_conflict
from app.agents.conflict_resolver.tools.scan import (
    find_conflict_candidates,
    get_doc_evidence,
    get_doc_wiki,
    list_unscanned_docs,
)
from app.utils.model_fallback import is_transient_model_error
from app.utils.model_provider import get_llm

_PROMPT = Path(__file__).with_name("AGENTS.md").read_text(encoding="utf-8")


def build_conflict_resolver_agent():
    llm = get_llm(temperature=0.3)

    tools = [
        list_unscanned_docs,
        find_conflict_candidates,
        get_doc_wiki,
        get_doc_evidence,
        save_conflict,
        mark_scanned,
    ]

    middleware = [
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
        name="conflict-resolver",
    )
