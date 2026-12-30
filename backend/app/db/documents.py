from uuid import UUID

from psycopg.rows import dict_row

from app.db.db import get_conn


async def insert_document(user_id: str, title: str, file_type: str, storage_path: str) -> str:
    async with get_conn() as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(
                """
                INSERT INTO documents (user_id, title, file_type, storage_path, status)
                VALUES (%s, %s, %s, %s, 'uploaded')
                RETURNING id
                """,
                (user_id, title, file_type, storage_path),
            )
            row = await cur.fetchone()
    return str(row["id"])


async def fetch_document(document_id: UUID | str, user_id: str) -> dict | None:
    async with get_conn() as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(
                "SELECT file_type, status, storage_path FROM documents WHERE id = %s AND user_id = %s",
                (document_id, user_id),
            )
            return await cur.fetchone()


async def claim_document(document_id: UUID, user_id: str) -> bool:
    async with get_conn() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                UPDATE documents SET status = 'extracting', updated_at = now()
                WHERE id = %s AND user_id = %s AND status = 'uploaded'
                """,
                (document_id, user_id),
            )
            return cur.rowcount == 1


async def set_unsupported(document_id: str, user_id: str) -> None:
    async with get_conn() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                UPDATE documents SET status = 'unsupported', updated_at = now()
                WHERE id = %s AND user_id = %s AND status = 'extracting'
                """,
                (document_id, user_id),
            )


async def fail_pending_ingestion(document_id: str, user_id: str) -> bool:
    async with get_conn() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                UPDATE documents
                SET status = CASE
                    WHEN status = 'extracting' THEN 'failed_extraction'
                    WHEN status IN ('chunking', 'embedding') THEN 'failed_embedding'
                    WHEN status = 'generating_wiki' THEN 'failed_wiki'
                    WHEN status = 'indexing' THEN 'failed_indexing'
                END,
                updated_at = now()
                WHERE id = %s AND user_id = %s
                    AND status IN ('extracting', 'chunking', 'embedding', 'generating_wiki', 'indexing')
                """,
                (document_id, user_id),
            )
            return cur.rowcount == 1


async def fetch_document_list(user_id: str) -> list[dict]:
    async with get_conn() as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(
                """
                SELECT
                    d.id::text,
                    d.title,
                    d.file_type,
                    d.status,
                    d.wiki_page,
                    d.summary,
                    COALESCE(d.topics, '{}') AS topics,
                    d.created_at,
                    d.scanned_at IS NOT NULL AS scanned,
                    EXISTS(
                        SELECT 1 FROM conflict_documents cd
                        JOIN conflicts c ON c.id = cd.conflict_id
                        WHERE cd.document_id = d.id AND c.user_id = d.user_id
                          AND c.status NOT IN ('resolved', 'dismissed')
                    ) AS has_conflict
                FROM documents d
                WHERE d.user_id = %s
                ORDER BY d.created_at DESC
                """,
                (user_id,),
            )
            return await cur.fetchall()


async def fetch_document_text(document_id: UUID, user_id: str) -> str | None:
    async with get_conn() as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(
                """
                SELECT COALESCE(string_agg(c.content, chr(10) || chr(10) ORDER BY c.chunk_index), '') AS raw
                FROM documents d
                LEFT JOIN chunks c ON c.document_id = d.id
                WHERE d.id = %s AND d.user_id = %s
                GROUP BY d.id
                """,
                (document_id, user_id),
            )
            row = await cur.fetchone()
            return row["raw"] if row else None


async def remove_document(document_id: UUID, user_id: str) -> None:
    async with get_conn() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id FROM documents WHERE id = %s AND user_id = %s FOR UPDATE",
                (document_id, user_id),
            )
            if await cur.fetchone() is None:
                return
            # Delete any conflicts this document participates in. conflict_documents
            # rows cascade from both the conflict and the document FKs.
            await cur.execute(
                """
                DELETE FROM conflicts
                WHERE user_id = %s
                  AND (
                    id IN (
                        SELECT conflict_id FROM conflict_documents
                        WHERE document_id = %s
                    )
                    OR preferred_document_id = %s
                  )
                """,
                (user_id, document_id, document_id),
            )
            await cur.execute(
                "DELETE FROM documents WHERE id = %s AND user_id = %s",
                (document_id, user_id),
            )
