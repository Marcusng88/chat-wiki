import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import UUID, uuid4

import jwt
import pytest
from fastapi.testclient import TestClient
from jwt.exceptions import PyJWKClientConnectionError

from app.api import chat, documents, resolve
from app.utils import auth
from main import app


ISSUER = "https://fixtures.supabase.invalid/auth/v1"
USER_A = str(UUID("0277ad43-f6ad-40ce-96cd-0cae1cbd8a01"))
USER_B = str(UUID("1ce0d144-b469-4bef-bc33-ea8e09ff5750"))
DOCUMENT = UUID("77dc29e0-90ed-434a-85f4-6d2533ee1239")
SECRET = "fixture-only-not-configured-in-any-live-project"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(auth.settings, "supabase_url", ISSUER.removesuffix("/auth/v1"))
    monkeypatch.setattr(auth.settings, "supabase_jwt_secret", SECRET)
    return TestClient(app)


def claims(user=USER_A):
    return {
        "sub": user,
        "aud": "authenticated",
        "iss": ISSUER,
        "exp": datetime.now(UTC) + timedelta(minutes=5),
    }


def bearer(user=USER_A, **overrides):
    token = jwt.encode(claims(user) | overrides, SECRET, algorithm="HS256")
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("patch", [
    {"iss": "https://other.supabase.invalid/auth/v1"},
    {"aud": "anon"},
    {"sub": "invalid-subject"},
    {"exp": 1},
])
def test_auth_denies_invalid_claims(client, monkeypatch, patch):
    listing = AsyncMock()
    monkeypatch.setattr(documents, "fetch_document_list", listing)
    assert client.get("/documents", headers=bearer(**patch)).status_code == 401
    listing.assert_not_called()


def test_anonymous_requests_cannot_read_or_start_jobs(client):
    assert client.get("/documents").status_code == 401
    assert client.post("/agent/resolve").status_code == 401


@pytest.mark.parametrize("missing", ["exp", "sub"])
def test_auth_requires_expiry_and_identity(client, missing):
    payload = claims()
    del payload[missing]
    token = jwt.encode(payload, SECRET, algorithm="HS256")
    assert client.get("/documents", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_asymmetric_jwks_scheme_and_unavailable_keys(client, monkeypatch):
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    token = jwt.encode(claims(), key, "ES256", {"kid": "fixture"})
    jwks = Mock()
    jwks.get_signing_key_from_jwt.return_value = SimpleNamespace(key=key.public_key(), algorithm_name="ES256")
    keys = Mock(return_value=jwks)
    listing = AsyncMock(return_value=[])
    monkeypatch.setattr(auth, "_jwks_client", keys)
    monkeypatch.setattr(documents, "fetch_document_list", listing)
    monkeypatch.setattr(auth.settings, "supabase_jwt_secret", "")
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/documents", headers=headers).status_code == 200
    keys.assert_called_once_with(ISSUER)
    listing.assert_awaited_once_with(USER_A)

    jwks.get_signing_key_from_jwt.return_value.algorithm_name = "RS256"
    assert client.get("/documents", headers=headers).status_code == 401

    jwks.get_signing_key_from_jwt.side_effect = PyJWKClientConnectionError("fixture unavailable")
    assert client.get("/documents", headers=headers).status_code == 503


def test_cors_uses_exact_origins(client):
    for origin in ("https://chatwiki.vercel.app", "http://localhost:3000"):
        response = client.options("/agent/chat", headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization, content-type",
        })
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
    denied = client.options("/agent/chat", headers={
        "Origin": "https://chatwiki.vercel.app.example.invalid",
        "Access-Control-Request-Method": "POST",
    })
    assert denied.status_code == 400
    assert "access-control-allow-origin" not in denied.headers


def test_presign_uses_owned_safe_key_and_does_not_insert_after_signing_error(client, monkeypatch):
    insert = AsyncMock(return_value=str(DOCUMENT))
    signing = Mock(return_value="https://fixtures.supabase.invalid/storage/signed")
    monkeypatch.setattr(documents, "insert_document", insert)
    monkeypatch.setattr(documents, "get_presigned_upload_url", signing)
    payload = {"filename": "日本語 draft.png", "file_type": "image", "title": "Draft"}
    response = client.post("/documents/presign", headers=bearer(), json=payload)
    assert response.status_code == 200
    assert response.json() == {"document_id": str(DOCUMENT), "presigned_url": signing.return_value}
    path = signing.call_args.args[0]
    assert path.startswith(f"users/{USER_A}/documents/")
    UUID(path.rsplit("/", 1)[1].removesuffix(".png"))
    assert path.endswith(".png")
    insert.assert_awaited_once_with(USER_A, "Draft", "image", path)

    insert.reset_mock()
    signing.side_effect = RuntimeError("fixture unavailable")
    assert client.post("/documents/presign", headers=bearer(), json=payload).status_code == 502
    insert.assert_not_awaited()


def owned_row():
    return {
        "file_type": "txt", "status": "uploaded",
        "storage_path": f"users/{USER_A}/documents/{DOCUMENT}",
    }


def test_confirm_requires_object_ownership_and_successful_claim(client, monkeypatch):
    async def find_document(doc_id, user):
        assert doc_id == DOCUMENT
        return owned_row() if user == USER_A else None

    exists = Mock(side_effect=[False, True, True])
    claim = AsyncMock(side_effect=[True, False])
    job = AsyncMock()
    monkeypatch.setattr(documents, "fetch_document", find_document)
    monkeypatch.setattr(documents, "file_exists", exists)
    monkeypatch.setattr(documents, "claim_document", claim)
    monkeypatch.setattr(documents, "run_ingestion", job)

    payload = {"document_id": str(DOCUMENT), "user_id": USER_A}
    assert client.post("/documents/confirm", headers=bearer(USER_B), json=payload).status_code == 404
    exists.assert_not_called()
    assert client.post("/documents/confirm", headers=bearer(), json=payload).status_code == 409
    claim.assert_not_awaited()
    assert client.post("/documents/confirm", headers=bearer(), json=payload).status_code == 202
    assert client.post("/documents/confirm", headers=bearer(), json=payload).status_code == 409
    job.assert_awaited_once_with(str(DOCUMENT), USER_A, "txt")


def test_raw_and_delete_resolve_ids_for_verified_owner(client, monkeypatch):
    async def read(doc_id, user):
        assert doc_id == DOCUMENT
        return "fact A\n\nfact B" if user == USER_A else None

    legacy_path = f"users/{USER_A}/documents/{DOCUMENT}_Quarterly review – résumé.pdf"

    async def find_document(doc_id, user):
        assert doc_id == DOCUMENT
        return {**owned_row(), "storage_path": legacy_path} if user == USER_A else None

    delete = Mock(side_effect=[RuntimeError("fixture unavailable"), None])
    remove = AsyncMock()
    monkeypatch.setattr(documents, "fetch_document_text", read)
    monkeypatch.setattr(documents, "fetch_document", find_document)
    monkeypatch.setattr(documents, "delete_file", delete)
    monkeypatch.setattr(documents, "remove_document", remove)
    path = f"/documents/{DOCUMENT}"
    assert client.get(f"{path}/raw", headers=bearer(USER_B)).status_code == 404
    assert client.get(f"{path}/raw", headers=bearer()).json() == {"raw": "fact A\n\nfact B"}
    assert client.get("/documents/malformed/raw", headers=bearer()).status_code == 422
    assert client.delete(path, headers=bearer(USER_B)).status_code == 404
    delete.assert_not_called()
    assert client.delete(path, headers=bearer()).status_code == 502
    remove.assert_not_awaited()
    assert client.delete(path, headers=bearer()).status_code == 204
    assert [call.args for call in delete.call_args_list] == [(legacy_path,), (legacy_path,)]
    remove.assert_awaited_once_with(DOCUMENT, USER_A)


def test_resolver_job_uses_verified_identity(client, monkeypatch):
    job = AsyncMock()
    monkeypatch.setattr(resolve, "run_resolver", job)
    assert client.post("/agent/resolve", headers=bearer(USER_B), json={"user_id": USER_A}).status_code == 202
    job.assert_awaited_once_with(USER_B)


def chat_input(thread_id, text=None, **props):
    return {
        "threadId": thread_id,
        "runId": str(uuid4()),
        "state": {},
        "messages": [{"id": str(uuid4()), "role": "user", "content": text}] if text else [],
        "tools": [],
        "context": [],
        "forwardedProps": props,
    }


def test_real_adapter_scopes_checkpoints_and_validates_review(client, monkeypatch):
    from ag_ui_langgraph import LangGraphAgent
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.memory import MemorySaver
    from langgraph.graph import END, START, MessagesState, StateGraph
    from langgraph.types import interrupt

    scopes = {
        "account A source": str(uuid4()),
        "new thread source": str(uuid4()),
        "account B source": str(uuid4()),
        "second review on same thread": str(uuid4()),
    }
    review_ids = {question: str(uuid4()) for question in scopes}
    decisions = []

    async def review(state, config):
        question = state["messages"][-1].content
        identity = config["configurable"]["user_id"]
        conflict_id = scopes[question]
        decision = interrupt({
            "fixture": question,
            "owner": identity,
            "conflict_id": conflict_id,
            "review_id": review_ids[question],
        })
        decisions.append((identity, conflict_id, decision["action"]))
        return {"messages": [AIMessage(content=f"reviewed {question} using {decision['action']}")]}

    builder = StateGraph(MessagesState)
    builder.add_node("review", review)
    builder.add_edge(START, "review")
    builder.add_edge("review", END)
    agent = LangGraphAgent(name="fixture", graph=builder.compile(checkpointer=MemorySaver()))
    monkeypatch.setattr(chat, "_chat_agent", lambda: agent)

    shared = f"{USER_B}-shared"
    a = client.post("/agent/chat", headers=bearer(), json=chat_input(shared, "account A source"))
    assert a.status_code == 200
    assert "on_interrupt" in a.text and "account A source" in a.text

    new = client.post("/agent/chat", headers=bearer(), json=chat_input("new", "new thread source"))
    assert "new thread source" in new.text and "account A source" not in new.text

    b = client.post("/agent/chat", headers=bearer(USER_B), json=chat_input(shared, "account B source"))
    assert "account B source" in b.text and "account A source" not in b.text

    invalid = client.post("/agent/chat", headers=bearer(), json=chat_input(shared, command={"resume": {}}))
    assert invalid.status_code == 422
    for action in ("approve", "modify", "reject"):
        no_conflict = {"resume": {"action": action, "preferred_document_id": str(DOCUMENT)}}
        missing_id = client.post("/agent/chat", headers=bearer(), json=chat_input(shared, command=no_conflict))
        assert missing_id.status_code == 422
    first_reject = {"resume": {
        "action": "reject",
        "conflict_id": scopes["account A source"],
        "review_id": review_ids["account A source"],
    }}
    stale = chat_input("unopened", command=first_reject)
    assert "No review is pending on this thread" in client.post(
        "/agent/chat", headers=bearer(), json=stale,
    ).text

    resume = chat_input(shared, command=first_reject, nodeName="ignored")
    reviewed = client.post("/agent/chat", headers=bearer(), json=resume)
    assert reviewed.status_code == 200
    assert "RUN_FINISHED" in reviewed.text and "RUN_ERROR" not in reviewed.text
    assert f'"threadId":"{shared}"' in reviewed.text
    assert f"{USER_A}:{shared}" not in reviewed.text
    assert decisions == [(USER_A, scopes["account A source"], "reject")]

    next_review = client.post(
        "/agent/chat", headers=bearer(), json=chat_input(shared, "second review on same thread"),
    )
    assert "on_interrupt" in next_review.text and scopes["second review on same thread"] in next_review.text

    replay = client.post("/agent/chat", headers=bearer(), json=chat_input(shared, command=first_reject))
    assert '"code":"review_conflict_mismatch"' in replay.text
    assert decisions == [(USER_A, scopes["account A source"], "reject")]

    second_approval = {"resume": {
        "action": "approve",
        "conflict_id": scopes["second review on same thread"],
        "review_id": review_ids["second review on same thread"],
        "preferred_document_id": str(DOCUMENT),
    }}
    approved = client.post("/agent/chat", headers=bearer(), json=chat_input(shared, command=second_approval))
    assert "RUN_FINISHED" in approved.text and "RUN_ERROR" not in approved.text
    assert decisions[-1] == (USER_A, scopes["second review on same thread"], "approve")

    untouched = client.post("/agent/chat", headers=bearer(USER_B), json=chat_input(shared, "still pending"))
    assert "account B source" in untouched.text and "account A source" not in untouched.text


def test_real_adapter_rejects_stale_card_when_same_conflict_resurfaces(client, monkeypatch):
    from ag_ui_langgraph import LangGraphAgent
    from langgraph.checkpoint.memory import MemorySaver
    from langgraph.graph import END, START, MessagesState, StateGraph
    from langgraph.types import interrupt

    conflict_id = str(uuid4())
    completed = []

    async def review(state):
        first = interrupt({"conflict_id": conflict_id, "review_id": str(uuid4())})
        assert first["action"] == "modify"
        second = interrupt({"conflict_id": conflict_id, "review_id": str(uuid4())})
        completed.append(second["action"])
        return {}

    builder = StateGraph(MessagesState)
    builder.add_node("review", review)
    builder.add_edge(START, "review")
    builder.add_edge("review", END)
    agent = LangGraphAgent(name="fixture", graph=builder.compile(checkpointer=MemorySaver()))
    monkeypatch.setattr(chat, "_chat_agent", lambda: agent)

    def send(text=None, **props):
        return client.post("/agent/chat", headers=bearer(), json=chat_input("same-conflict", text, **props))

    def review_card(response):
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        event = next(event for event in events if event.get("name") == "on_interrupt")
        return json.loads(event["value"])

    first = review_card(send("Review the sources"))
    second = review_card(send(command={"resume": {"action": "modify", **first, "notes": "reconsider"}}))
    assert first["conflict_id"] == second["conflict_id"] == conflict_id
    assert first["review_id"] != second["review_id"]

    no_review_id = send(command={"resume": {"action": "reject", "conflict_id": conflict_id}})
    assert no_review_id.status_code == 422
    stale = send(command={"resume": {"action": "reject", **first}})
    assert '"code":"review_conflict_mismatch"' in stale.text
    assert completed == []

    accepted = send(command={"resume": {"action": "reject", **second}})
    assert "RUN_FINISHED" in accepted.text and "RUN_ERROR" not in accepted.text
    assert completed == ["reject"]


def test_chat_unavailable_and_streaming_error(client, monkeypatch):
    build = Mock(side_effect=RuntimeError("provider credentials unavailable"))
    monkeypatch.setattr(chat, "_chat_agent", build)
    payload = chat_input("fixture-thread", "fixture question")
    response = client.post("/agent/chat", headers=bearer(), json=payload)
    assert response.status_code == 503
    assert "credentials" not in response.text

    from ag_ui.core import RunStartedEvent

    class FailingStream:
        async def run(self, request):
            yield RunStartedEvent(thread_id=request.thread_id, run_id=request.run_id)
            raise RuntimeError("provider private details")

    monkeypatch.setattr(chat, "_chat_agent", lambda: SimpleNamespace(clone=FailingStream))
    failed = client.post("/agent/chat", headers=bearer(), json=payload)
    assert failed.status_code == 200
    assert "RUN_STARTED" in failed.text and "RUN_ERROR" in failed.text
    assert "private details" not in failed.text
    assert "RUN_ERROR" in client.post("/agent/chat", headers=bearer(), json=payload).text
