import logging
from functools import cache
from typing import Literal
from uuid import UUID

from ag_ui.core import RawEvent, RunAgentInput, RunErrorEvent, RunFinishedEvent, RunStartedEvent
from ag_ui.encoder import EventEncoder
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ValidationError

from app.agents.chat.agent import build_chat_agent
from app.utils.auth import get_user_id

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/agent", tags=["agent"])
_active_threads: set[str] = set()


class _ReviewDecision(BaseModel):
    action: Literal["approve", "modify", "reject"]
    conflict_id: UUID
    review_id: UUID
    preferred_document_id: UUID | None = None
    notes: str | None = None


@cache
def _chat_agent():
    return build_chat_agent()


@router.post("/chat")
async def chat_endpoint(
    input_data: RunAgentInput,
    request: Request,
    user_id: str = Depends(get_user_id),
):
    client_thread_id = input_data.thread_id
    if len(client_thread_id) > 128:
        raise HTTPException(422, "Thread ID is too long")
    thread_id = f"{user_id}:{client_thread_id}"

    # Only the hosted review decision may flow into the LangGraph adapter.
    props = input_data.forwarded_props or {}
    forwarded_props = {}
    decision = None
    if not isinstance(props, dict):
        raise HTTPException(422, "Invalid chat properties")
    if "command" in props:
        command = props["command"]
        if not isinstance(command, dict):
            raise HTTPException(422, "Invalid review command")
        try:
            decision = _ReviewDecision.model_validate(command.get("resume"))
        except ValidationError:
            raise HTTPException(422, "Invalid review decision") from None
        if decision.action == "approve" and decision.preferred_document_id is None:
            raise HTTPException(422, "Approval requires a preferred document")
        forwarded_props = {"command": {"resume": decision.model_dump(mode="json")}}

    input_data = input_data.model_copy(update={
        "thread_id": thread_id,
        "forwarded_props": forwarded_props,
        "state": {},
        "tools": [],
    })
    if thread_id in _active_threads:
        raise HTTPException(409, "A run is already active on this thread")
    try:
        request_agent = _chat_agent().clone()
    except Exception as exc:
        logger.error("Chat model initialization failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Chat unavailable") from None
    request_agent.config = {"configurable": {"user_id": user_id}, "recursion_limit": 100}
    encoder = EventEncoder(accept=request.headers.get("accept"))

    async def event_generator():
        # Check again when iteration starts. Another request may have queued a
        # response before either generator began.
        if thread_id in _active_threads:
            yield encoder.encode(RunErrorEvent(message="A run is already active on this thread"))
            return
        _active_threads.add(thread_id)
        try:
            if decision is not None:
                checkpoint_config = {"configurable": {"thread_id": thread_id, "user_id": user_id}}
                snapshot = await request_agent.graph.aget_state(checkpoint_config)
                pending = [interrupt.value for task in snapshot.tasks for interrupt in task.interrupts]
                if not pending:
                    yield encoder.encode(RunErrorEvent(
                        message="No review is pending on this thread",
                        code="review_not_pending",
                    ))
                    return
                # The adapter resumes with one scalar decision, so it must
                # have exactly one pending card with the same conflict and review IDs.
                if (
                    len(pending) != 1
                    or not isinstance(pending[0], dict)
                    or pending[0].get("conflict_id") != str(decision.conflict_id)
                    or pending[0].get("review_id") != str(decision.review_id)
                ):
                    yield encoder.encode(RunErrorEvent(
                        message="This review decision no longer matches the pending card",
                        code="review_conflict_mismatch",
                    ))
                    return
            async for event in request_agent.run(input_data):
                # Adapter diagnostics contain graph state and provider metadata.
                if isinstance(event, RawEvent):
                    continue
                if isinstance(event, RunErrorEvent):
                    logger.warning("Chat adapter reported a run failure")
                    yield encoder.encode(RunErrorEvent(message="Chat request failed"))
                    continue
                public = {"raw_event": None}
                if isinstance(event, (RunStartedEvent, RunFinishedEvent)):
                    public["thread_id"] = client_thread_id
                yield encoder.encode(event.model_copy(update=public))
        except Exception as exc:
            logger.error("Chat run failed (%s)", type(exc).__name__)
            yield encoder.encode(RunErrorEvent(message="Chat request failed"))
        finally:
            _active_threads.remove(thread_id)

    return StreamingResponse(event_generator(), media_type=encoder.get_content_type())
