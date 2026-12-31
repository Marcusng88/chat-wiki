from uuid import uuid4

from langchain_core.tools import tool
from langchain_core.runnables import RunnableConfig
from langgraph.types import interrupt

from app.db.conflicts import fetch_conflict_with_docs, resolve_conflict_db


@tool(parse_docstring=True)
async def resolve_conflict(
    conflict_id: str,
    recommendation: str,
    stances: list[dict],
    recommended_document_id: str = None,
    config: RunnableConfig = None,
) -> str:
    """Surface a conflict to the user for resolution via an interactive card.

    Pauses agent execution until the user approves, rejects, or modifies the
    conflict. Call check_conflicts first to read the conflict's `detail`, and
    drill the relevant chunks (search_chunks) of each document so your guidance
    is grounded in the actual evidence. Surface only one conflict at a time.
    Normally call this once per run, but you MAY call it multiple times for the
    SAME conflict when the user's previous modify note named a clear choice — re-
    surface with that document as recommended_document_id so they confirm.

    Args:
        conflict_id: UUID of the conflict to resolve.
        recommendation: Your genuine guidance on which document to trust and why (recency, authority, specificity), one or two sentences — not a restatement that a conflict exists.
        stances: List of items, one per document, each with keys document_id and stance, where stance is a short line on what that document claims about the conflicting point. Include every document in the conflict.
        recommended_document_id: UUID of the document you recommend trusting, used to highlight it on the card. Display hint only; the user still decides. Omit if you cannot recommend one.

    Returns:
        Resolution outcome string describing the user's decision.
    """
    user_id = config["configurable"]["user_id"]

    conflict = await fetch_conflict_with_docs(conflict_id, user_id)
    if not conflict:
        return f"Conflict {conflict_id} not found or already resolved."
    conflict_id = conflict["id"]

    stance_by_id = {
        s.get("document_id"): s.get("stance", "")
        for s in (stances or [])
        if isinstance(s, dict)
    }
    documents = [
        {**doc, "stance": stance_by_id.get(doc["id"], "")}
        for doc in conflict["documents"]
    ]

    # Every document must carry a stance, or the user can't tell what a choice
    # means. Reject incomplete calls and make the agent retry rather than
    # surfacing a half-filled card.
    missing = [doc["title"] for doc in documents if not (doc.get("stance") or "").strip()]
    if missing:
        return (
            "Did not surface the conflict: a `stances` entry (document_id + a "
            "one-line claim) is required for EVERY document. Missing stance for: "
            + ", ".join(missing)
            + ". Drill each document's chunks if needed, then call resolve_conflict "
            "again with a stance for all documents."
        )

    decision = interrupt({
        "conflict_id": conflict_id,
        "review_id": str(uuid4()),
        "conflict_type": conflict["conflict_type"],
        "detail": conflict.get("detail") or "",
        "recommendation": recommendation,
        "recommended_document_id": recommended_document_id,
        "documents": documents,
    })

    action = decision["action"]
    preferred_doc_id = decision.get("preferred_document_id")
    notes = decision.get("notes")

    if action == "modify":
        # A freeform instruction only the agent can interpret. Do NOT resolve
        # the conflict here — hand the note back so the agent reasons over it.
        # The conflict stays flagged until the user later approves or rejects.
        note_txt = notes or "(no note provided)"
        doc_lines = "\n".join(
            f'  - {doc["title"]} (document_id={doc["id"]})' for doc in documents
        )
        return (
            f'The user did not approve or reject conflict {conflict_id} yet. '
            f'They said: "{note_txt}". The conflict is still unresolved.\n'
            f"Documents in this conflict:\n{doc_lines}\n\n"
            f"Interpret their note:\n"
            f"- If it names a clear choice (e.g. \"use doc 1\", \"trust the "
            f"handbook\", \"go with the newer one\"), call resolve_conflict AGAIN "
            f"for this same conflict_id with recommended_document_id set to the "
            f"document they chose and a recommendation that reflects their pick. "
            f"That re-surfaces a fresh card so they confirm the final decision.\n"
            f"- If it is a question or asks for clarification/explanation, answer "
            f"it directly in chat and do NOT re-surface the card."
        )

    if not await resolve_conflict_db(conflict_id, action, preferred_doc_id, notes, user_id):
        return f"Conflict {conflict_id} could not be updated. It may already be closed or the selected document is outside this conflict."

    outcome = f"Conflict {conflict_id} {action}d."
    if preferred_doc_id:
        outcome += f" Preferred document: {preferred_doc_id}."
    return outcome
