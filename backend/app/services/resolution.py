import logging

from langchain_core.messages import HumanMessage

from app.agents.conflict_resolver.agent import build_conflict_resolver_agent

logger = logging.getLogger(__name__)
_active_users: set[str] = set()


async def run_resolver(user_id: str) -> None:
    if user_id in _active_users:
        return
    _active_users.add(user_id)
    try:
        agent = build_conflict_resolver_agent()
        await agent.ainvoke(
            {"messages": [HumanMessage(content="Scan all unscanned documents for conflicts.")]},
            config={"configurable": {"user_id": user_id}, "recursion_limit": 150},
        )
    except Exception as exc:
        logger.error("Conflict scan failed (%s)", type(exc).__name__)
    finally:
        _active_users.remove(user_id)
