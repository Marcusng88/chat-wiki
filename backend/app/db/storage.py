from functools import cache
from urllib.parse import unquote

from storage3.exceptions import StorageApiError
from supabase import Client, create_client

from app.utils.config import settings

BUCKET = "documents"


@cache
def get_storage_client() -> Client:
    return create_client(settings.supabase_url, settings.supabase_service_role_key)


def is_document_path(storage_path: str, user_id: str) -> bool:
    prefix = f"users/{user_id}/documents/"
    if not storage_path.startswith(prefix):
        return False
    object_name = unquote(storage_path[len(prefix):])
    return (
        object_name not in {"", ".", ".."}
        and not any(char in object_name for char in "/\\?#")
        and object_name.isprintable()
    )


def get_presigned_upload_url(storage_path: str) -> str:
    client = get_storage_client()
    res = client.storage.from_(BUCKET).create_signed_upload_url(storage_path)
    return res["signed_url"]


def file_exists(storage_path: str) -> bool:
    try:
        get_storage_client().storage.from_(BUCKET).info(storage_path)
    except StorageApiError as exc:
        if str(exc.status) == "404" or exc.code in {"NoSuchKey", "not_found", "Object not found"}:
            return False
        raise
    return True


def delete_file(storage_path: str) -> None:
    client = get_storage_client()
    client.storage.from_(BUCKET).remove([storage_path])
