import logging

from langchain_core.messages import HumanMessage

from app.agents.conflict_resolver.agent import build_conflict_resolver_agent

logger = logging.getLogger(__name__)
_active_users: set[str] = set()
_requested_users: set[str] = set()


async def run_resolver(user_id: str) -> None:
    _requested_users.add(user_id)
    if user_id in _active_users:
        return

    _active_users.add(user_id)
    try:
        # While this scan is running, further requests for the same account
        # coalesce into a fresh scan so newly ready documents can be picked up.
        while user_id in _requested_users:
            _requested_users.remove(user_id)
            try:
                agent = build_conflict_resolver_agent()
                await agent.ainvoke(
                    {"messages": [HumanMessage(content="Scan all unscanned documents for conflicts.")]},
                    config={"configurable": {"user_id": user_id}, "recursion_limit": 150},
                )
            except Exception as exc:
                logger.error("Conflict scan failed (%s)", type(exc).__name__)
    finally:
        _requested_users.discard(user_id)
        _active_users.remove(user_id)
