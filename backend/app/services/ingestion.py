import logging

from langchain_core.messages import HumanMessage

from app.agents.docs_ingestion.agent import build_document_processor_agent
from app.db.documents import fail_pending_ingestion, set_unsupported

logger = logging.getLogger(__name__)

SUPPORTED_TYPES = {"pdf", "md", "txt", "pptx", "image"}


async def run_ingestion(document_id: str, user_id: str, file_type: str) -> None:
    if file_type not in SUPPORTED_TYPES:
        await set_unsupported(document_id, user_id)
        return

    try:
        agent = build_document_processor_agent()
        await agent.ainvoke(
            {"messages": [HumanMessage(content=f"Process document_id={document_id}")]},
            config={
                "configurable": {"user_id": user_id, "document_id": document_id},
                "recursion_limit": 100,
            },
        )
    except Exception as exc:
        logger.error("Ingestion failed for document %s (%s)", document_id, type(exc).__name__)
    finally:
        if await fail_pending_ingestion(document_id, user_id):
            logger.warning("Ingestion ended before document %s reached a terminal status", document_id)
