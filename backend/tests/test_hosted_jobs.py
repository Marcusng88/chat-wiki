from unittest.mock import AsyncMock, Mock

import pytest

from app.agents.docs_ingestion.tools import chunking, extract, index, status, wiki
from app.services import ingestion, resolution


@pytest.mark.asyncio
async def test_every_ingestion_tool_rejects_other_document_before_side_effects(monkeypatch):
    db = Mock(side_effect=AssertionError("unexpected DB access"))
    monkeypatch.setattr(extract, "fetch_document", db)
    monkeypatch.setattr(chunking, "get_embeddings", db)
    for module in (status, index, wiki, chunking):
        monkeypatch.setattr(module, "get_conn", db)

    config = {"configurable": {"user_id": "verified-owner", "document_id": "owned-doc"}}
    for tool, args in [
        (extract.extract_text, {}),
        (chunking.chunk_and_embed, {"text": "fixture text"}),
        (status.update_status, {"status": "ready"}),
        (index.save_index, {"summary": "fixture", "topics": []}),
        (wiki.read_chunks_batch, {"offset": 0, "limit": 10}),
        (wiki.save_wiki, {"wiki_content": "fixture"}),
    ]:
        with pytest.raises(ValueError, match="outside this ingestion job"):
            await tool.ainvoke({"document_id": "different-doc", **args}, config=config)
    db.assert_not_called()


@pytest.mark.asyncio
async def test_ingestion_failure_records_terminal_status_for_job_owner(monkeypatch):
    cleanup = AsyncMock(return_value=True)
    build = Mock(side_effect=RuntimeError("model unavailable"))
    monkeypatch.setattr(ingestion, "build_document_processor_agent", build)
    monkeypatch.setattr(ingestion, "fail_pending_ingestion", cleanup)
    await ingestion.run_ingestion("owned-doc", "verified-owner", "txt")
    build.assert_called_once()
    cleanup.assert_awaited_once_with("owned-doc", "verified-owner")


@pytest.mark.asyncio
async def test_unsupported_ingestion_bypasses_model(monkeypatch):
    unsupported = AsyncMock()
    build = Mock()
    monkeypatch.setattr(ingestion, "build_document_processor_agent", build)
    monkeypatch.setattr(ingestion, "set_unsupported", unsupported)
    await ingestion.run_ingestion("owned-doc", "verified-owner", "file")
    unsupported.assert_awaited_once_with("owned-doc", "verified-owner")
    build.assert_not_called()


@pytest.mark.asyncio
async def test_resolver_scopes_scan_and_releases_after_model_failure(monkeypatch):
    build = Mock(side_effect=RuntimeError("model unavailable"))
    monkeypatch.setattr(resolution, "build_conflict_resolver_agent", build)
    await resolution.run_resolver("verified-owner")

    agent = Mock()
    agent.ainvoke = AsyncMock()
    build.side_effect = None
    build.return_value = agent
    await resolution.run_resolver("verified-owner")
    assert agent.ainvoke.call_args.kwargs["config"]["configurable"] == {"user_id": "verified-owner"}
