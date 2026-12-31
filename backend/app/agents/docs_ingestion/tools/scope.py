from langchain_core.runnables import RunnableConfig


def require_job_document(document_id: str, config: RunnableConfig) -> str:
    """Check the document against the job scope and return the verified owner."""
    scope = (config or {}).get("configurable", {})
    user_id = scope.get("user_id")
    if not user_id or document_id != scope.get("document_id"):
        raise ValueError("Document is outside this ingestion job")
    return user_id
