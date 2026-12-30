from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool
from psycopg.rows import dict_row

from app.agents.docs_ingestion.tools.scope import require_job_document
from app.db.db import get_conn
from app.schemas.enums import DocumentStatus

VALID_STATUSES = {s.value for s in DocumentStatus} - {"uploading", "uploaded", "unsupported", "failed"}


@tool(parse_docstring=True)
async def update_status(document_id: str, status: str, config: RunnableConfig) -> str:
    """Update the processing status of a document.

    Use this at the start of each pipeline stage and on failure. Call in order:
    extracting → chunking → embedding → generating_wiki → indexing → ready.
    Do NOT call with "ready" unless extract, chunk_and_embed, save_wiki, and
    save_index have all completed without error.

    Args:
        document_id: UUID of the document to update. Do not modify or shorten.
        status: New status value. Must be one of: extracting, chunking,
            embedding, generating_wiki, indexing, ready,
            failed_extraction, failed_embedding, failed_wiki, failed_indexing.
            Use failed_<stage> only when that specific stage raised
            an error.

    Returns:
        Confirmation string with document_id and new status.

    Raises:
        ValueError: If status is not a recognised value.
        RuntimeError: If document_id does not exist in the database.
    """
    user_id = require_job_document(document_id, config)
    if status not in VALID_STATUSES:
        raise ValueError(f"Invalid status '{status}'. Must be one of: {VALID_STATUSES}")

    async with get_conn() as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(
                """
                UPDATE documents d SET status = %s, updated_at = now()
                WHERE d.id = %s AND d.user_id = %s
                  AND d.status IN ('extracting', 'chunking', 'embedding', 'generating_wiki', 'indexing')
                  AND (%s <> 'ready' OR (
                      NULLIF(trim(d.wiki_page), '') IS NOT NULL
                      AND NULLIF(trim(d.summary), '') IS NOT NULL
                      AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id)
                  ))
                RETURNING id
                """,
                (status, document_id, user_id, status),
            )
            row = await cur.fetchone()

    if not row:
        raise RuntimeError("Document is missing, its job ended, or it lacks wiki, index or chunks")

    return f"Status updated to '{status}' for document {document_id}"
