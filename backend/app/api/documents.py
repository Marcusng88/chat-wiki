import logging
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from starlette.concurrency import run_in_threadpool

from app.db.documents import (
    claim_document,
    fetch_document,
    fetch_document_list,
    fetch_document_text,
    insert_document,
    remove_document,
)
from app.db.storage import (
    delete_file,
    file_exists,
    get_presigned_upload_url,
    is_document_path,
)
from app.schemas.documents import ConfirmRequest, DocumentResponse, PresignRequest, PresignResponse
from app.schemas.enums import DocumentStatus
from app.services.ingestion import run_ingestion
from app.utils.auth import get_user_id

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/documents", tags=["documents"])


def _require_storage_path(storage_path: str, user_id: str) -> str:
    if not is_document_path(storage_path, user_id):
        logger.error("Invalid storage path on an owned document")
        raise HTTPException(409, "Invalid document storage path")
    return storage_path


@router.post("/presign", response_model=PresignResponse)
async def presign(req: PresignRequest, user_id: str = Depends(get_user_id)):
    file_type = req.file_type.lower().lstrip(".")
    object_name = str(uuid.uuid4())
    # Image extraction uses the key suffix for its MIME type.
    extension = req.filename.rpartition(".")[2].lower()
    if file_type == "image" and extension in {"jpg", "jpeg", "png", "gif", "webp"}:
        object_name = f"{object_name}.{extension}"
    storage_path = f"users/{user_id}/documents/{object_name}"
    try:
        presigned_url = await run_in_threadpool(get_presigned_upload_url, storage_path)
    except Exception as exc:
        logger.warning("Upload URL signing failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Upload storage unavailable") from None
    document_id = await insert_document(user_id, req.title, file_type, storage_path)
    return PresignResponse(document_id=document_id, presigned_url=presigned_url)


@router.post("/confirm", status_code=status.HTTP_202_ACCEPTED)
async def confirm(
    req: ConfirmRequest,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(get_user_id),
):
    document_id = req.document_id
    row = await fetch_document(document_id, user_id)
    if row is None:
        raise HTTPException(404, "Document not found")
    if row["status"] != DocumentStatus.UPLOADED:
        raise HTTPException(409, f"Document already in state: {row['status']}")

    storage_path = _require_storage_path(row["storage_path"], user_id)
    try:
        uploaded = await run_in_threadpool(file_exists, storage_path)
    except Exception as exc:
        logger.warning("Upload verification failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Upload storage unavailable") from None
    if not uploaded:
        raise HTTPException(409, "Document has not been uploaded")
    if not await claim_document(document_id, user_id):
        raise HTTPException(409, "Document state changed")

    background_tasks.add_task(run_ingestion, str(document_id), user_id, row["file_type"])
    return {"ok": True}


@router.get("", response_model=list[DocumentResponse])
async def list_documents(user_id: str = Depends(get_user_id)):
    return await fetch_document_list(user_id)


@router.get("/{document_id}/raw")
async def get_document_raw(document_id: uuid.UUID, user_id: str = Depends(get_user_id)):
    raw = await fetch_document_text(document_id, user_id)
    if raw is None:
        raise HTTPException(404, "Document not found")
    return {"raw": raw}


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: uuid.UUID, user_id: str = Depends(get_user_id)):
    row = await fetch_document(document_id, user_id)
    if row is None:
        raise HTTPException(404, "Document not found")
    storage_path = _require_storage_path(row["storage_path"], user_id)
    try:
        await run_in_threadpool(delete_file, storage_path)
    except Exception as exc:
        logger.warning("Document storage deletion failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Document storage unavailable") from None
    await remove_document(document_id, user_id)
