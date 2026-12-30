import base64
import io
import logging
from collections.abc import Callable
from langchain_core.messages import HumanMessage
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool
from starlette.concurrency import run_in_threadpool

from app.agents.docs_ingestion.tools.scope import require_job_document
from app.db.documents import fetch_document
from app.db.storage import BUCKET, get_storage_client, is_document_path
from app.utils.model_provider import get_llm

logger = logging.getLogger(__name__)


def _extract_pdf(data: bytes) -> str:
    import fitz  # PyMuPDF

    doc = fitz.open(stream=data, filetype="pdf")
    parts: list[str] = []
    llm = None

    for page in doc:
        text = page.get_text().strip()
        if text:
            parts.append(text)

        # Pages with little text but images → describe images via LLM
        image_list = page.get_images(full=True)
        if image_list and len(text) < 100:
            if llm is None:
                llm = get_llm()
            for img_info in image_list:
                xref = img_info[0]
                base_image = doc.extract_image(xref)
                img_bytes = base_image["image"]
                b64 = base64.b64encode(img_bytes).decode()
                ext = base_image["ext"]
                msg = HumanMessage(
                    content=[
                        {"type": "text", "text": "Describe this image concisely for document indexing."},
                        {"type": "image_url", "image_url": {"url": f"data:image/{ext};base64,{b64}"}},
                    ]
                )
                description = llm.invoke([msg]).content
                parts.append(description)

    return "\n\n".join(parts)


def _extract_pptx(data: bytes) -> str:
    from pptx import Presentation

    prs = Presentation(io.BytesIO(data))
    parts: list[str] = []

    for slide in prs.slides:
        texts = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    line = " ".join(run.text for run in para.runs).strip()
                    if line:
                        texts.append(line)
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame.text.strip()
            if notes:
                texts.append(f"[Notes] {notes}")
        if texts:
            parts.append("\n".join(texts))

    return "\n\n".join(parts)


def _extract_plain(data: bytes, _path: str) -> str:
    return data.decode("utf-8", errors="replace")


def _extract_pdf_dispatch(data: bytes, _path: str) -> str:
    return _extract_pdf(data)


def _extract_pptx_dispatch(data: bytes, _path: str) -> str:
    return _extract_pptx(data)


def _extract_image_dispatch(data: bytes, path: str) -> str:
    ext = path.rsplit(".", 1)[-1].lower() if "." in path else "jpeg"
    mime = {"jpg": "jpeg", "jpeg": "jpeg", "png": "png", "gif": "gif", "webp": "webp"}.get(ext, "jpeg")
    return _extract_image(data, mime=mime)


_EXTRACTORS: dict[str, Callable[[bytes, str], str]] = {
    "pdf": _extract_pdf_dispatch,
    "pptx": _extract_pptx_dispatch,
    "md": _extract_plain,
    "txt": _extract_plain,
    "image": _extract_image_dispatch,
}


def _extract_image(data: bytes, mime: str = "jpeg") -> str:
    llm = get_llm()
    b64 = base64.b64encode(data).decode()
    msg = HumanMessage(
        content=[
            {"type": "text", "text": "Describe this image in detail for document indexing and retrieval."},
            {"type": "image_url", "image_url": {"url": f"data:image/{mime};base64,{b64}"}},
        ]
    )
    return llm.invoke([msg]).content


@tool(parse_docstring=True)
async def extract_text(document_id: str, config: RunnableConfig) -> str:
    """Download a document from storage and extract its full text content.

    Use this as the FIRST tool call after update_status("processing"). Call
    exactly once per document. The returned text must be passed directly to
    chunk_and_embed — do not modify or truncate it.

    Supports: pdf, pptx, md, txt, image. Image-heavy pages are described via
    LLM. For standalone image files the entire content is an LLM description.

    Args:
        document_id: UUID of the document to extract. Use exactly as provided.

    Returns:
        Full extracted text of the document, ready for chunking.

    Raises:
        RuntimeError: If document_id not found in database.
        ValueError: If file_type is not supported.
    """
    user_id = require_job_document(document_id, config)
    row = await fetch_document(document_id, user_id)
    if not row:
        raise RuntimeError(f"Document {document_id} not found")

    file_type = row["file_type"].lower()
    storage_path = row["storage_path"]

    if not is_document_path(storage_path, user_id):
        raise ValueError("Document storage path is outside this account")
    extractor = _EXTRACTORS.get(file_type)
    if extractor is None:
        raise ValueError(f"Unsupported file type: {file_type}")
    def download():
        client = get_storage_client()
        return client.storage.from_(BUCKET).download(storage_path)

    data = await run_in_threadpool(download)
    return await run_in_threadpool(extractor, data, storage_path)
