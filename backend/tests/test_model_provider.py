import json
import socket
from importlib import import_module

import httpx
import pytest
from google.genai.errors import ClientError
from google.genai.types import GenerateContentResponse
from langchain_core.messages import AIMessageChunk
from langchain_core.outputs import ChatGenerationChunk
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_openai import ChatOpenAI
from openai import AuthenticationError, RateLimitError
from pydantic import BaseModel


@pytest.fixture
def provider(monkeypatch):
    def loopback_only(connect):
        def connect_mock(sock, address):
            # Windows uses a local socket pair for the asyncio event loop.
            if address[0] not in ("127.0.0.1", "::1"):
                raise AssertionError("Model tests use offline transport.")
            return connect(sock, address)
        return connect_mock

    monkeypatch.setattr(socket.socket, "connect", loopback_only(socket.socket.connect))
    monkeypatch.setattr(socket.socket, "connect_ex", loopback_only(socket.socket.connect_ex))
    for name in ("OPENAI_BASE_URL", "OPENAI_API_BASE", "OPENAI_PROXY"):
        monkeypatch.delenv(name, raising=False)
    for name, value in {
        "SUPABASE_URL": "https://synthetic.example",
        "SUPABASE_SERVICE_ROLE_KEY": "synthetic",
        "SUPABASE_JWT_SECRET": "synthetic",
        "DATABASE_URL": "postgresql://synthetic",
    }.items():
        monkeypatch.setenv(name, value)
    module = import_module("app.utils.model_provider")
    settings = type(module.settings)(
        _env_file=None,
        supabase_url="https://synthetic.example",
        supabase_service_role_key="synthetic",
        supabase_jwt_secret="synthetic",
        database_url="postgresql://synthetic",
        llm_model="openai:gpt-5.4-mini-2026-03-17",
        llm_fallback_models="",
        openai_api_key="synthetic-openai",
        google_api_key="synthetic-gemini",
        deepseek_api_key="synthetic-deepseek",
        openai_embeddings_api_key="",
    )
    monkeypatch.setattr(module, "settings", settings)
    return module


def test_provider_selection_and_embeddings(provider):
    default = provider.get_llm(temperature=0.7)
    assert default.specs == ("openai:gpt-5.4-mini-2026-03-17",)
    assert isinstance(default.models[0], ChatOpenAI)
    # The OpenAI SDK ignores custom temperature on this model.
    assert default.models[0].temperature is None

    provider.settings.llm_model = "gemini:gemini-2.5-flash"
    provider.settings.llm_fallback_models = " deepseek:deepseek-flash , openai:gpt-5.4-mini-2026-03-17 "
    model = provider.get_llm()
    assert model.specs == (
        "gemini:gemini-2.5-flash", "deepseek:deepseek-flash", "openai:gpt-5.4-mini-2026-03-17"
    )
    assert isinstance(model.models[0], ChatGoogleGenerativeAI)
    assert model.models[0].model == "gemini-2.5-flash"
    assert model.models[1].openai_api_base == "https://api.deepseek.com"
    assert model.models[1].openai_api_key.get_secret_value() == "synthetic-deepseek"

    provider.settings.openai_api_key = ""
    provider.settings.openai_embeddings_api_key = "synthetic-embedding"
    embeddings = provider.get_embeddings()
    assert (embeddings.model, embeddings.dimensions) == ("text-embedding-3-small", 1536)
    assert embeddings.openai_api_key.get_secret_value() == "synthetic-embedding"
    provider.settings.openai_embeddings_api_key = ""
    with pytest.raises(provider.ModelConfigurationError, match="OPENAI_EMBEDDINGS_API_KEY"):
        provider.get_embeddings()


def test_luna_sends_custom_tools_to_responses_api(provider):
    def inspect(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert request.url.path == "/v1/responses"
        assert body["model"] == "gpt-6-luna"
        assert body["reasoning"] == {"effort": "low"}
        assert body["tools"][0]["name"] == "lookup"
        assert body["tools"][0]["type"] == "function"
        assert "temperature" not in body
        return httpx.Response(200, json={
            "id": "resp_fixture", "object": "response", "created_at": 0,
            "model": "gpt-6-luna", "status": "completed",
            "output": [{
                "type": "function_call", "id": "fc_fixture", "call_id": "call_fixture",
                "name": "lookup", "arguments": json.dumps({"query": "demo note"}),
            }],
        })

    def lookup(query: str) -> str:
        """Look up source material."""
        return query

    provider.settings.llm_model = "openai:gpt-6-luna"
    model = provider.get_llm().models[0]
    with httpx.Client(transport=httpx.MockTransport(inspect)) as client:
        # Exercise serialization through the OpenAI SDK without sending a real request.
        model.root_client._client = client
        message = model.bind_tools([lookup]).invoke("Find the source")
    assert message.tool_calls == [
        {"name": "lookup", "args": {"query": "demo note"}, "id": "call_fixture", "type": "tool_call"}
    ]


@pytest.mark.parametrize(
    "primary,fallback,missing_key,error",
    [
        ("claude:invalid", "", "", "Supported providers"),
        ("openai:", "", "", "Supported providers"),
        ("openai:test", "deepseek:deepseek-flash,", "", "Supported providers"),
        ("openai:test", "openai:test", "", "unique"),
        ("gemini:gemini-2.5-flash", "", "google_api_key", "GOOGLE_API_KEY"),
        ("openai:test", "deepseek:deepseek-flash", "deepseek_api_key", "DEEPSEEK_API_KEY"),
    ],
)
def test_invalid_configuration_fails_before_calls(provider, primary, fallback, missing_key, error):
    provider.settings.llm_model = primary
    provider.settings.llm_fallback_models = fallback
    if missing_key:
        setattr(provider.settings, missing_key, "")
    with pytest.raises(provider.ModelConfigurationError, match=error):
        provider.get_llm()


def test_invoke_uses_real_request_format_for_deepseek_tool_fallback(provider):
    provider.settings.llm_fallback_models = "deepseek:deepseek-flash"
    model = provider.get_llm()
    requests = []

    class Answer(BaseModel):
        text: str

    def transport(request):
        requests.append((request.url.host, json.loads(request.content)))
        if request.url.host == "api.openai.com":
            return httpx.Response(503, json={"error": {"message": "Synthetic outage"}})
        return httpx.Response(200, json={
            "id": "test",
            "model": "deepseek-flash",
            "object": "chat.completion",
            "created": 1,
            "choices": [{
                "index": 0,
                "finish_reason": "tool_calls",
                "message": {"role": "assistant", "tool_calls": [{
                    "id": "call_1",
                    "type": "function",
                    "function": {"name": "Answer", "arguments": '{"text":"received"}'},
                }]},
            }],
        })

    with httpx.Client(transport=httpx.MockTransport(transport)) as client:
        for chat in model.models:
            chat.root_client._client = client
        answer = model.with_structured_output(Answer).invoke("Return receipt.")

    assert answer == Answer(text="received")
    assert [host for host, _ in requests] == ["api.openai.com", "api.deepseek.com"]
    deepseek_payload = requests[-1][1]
    assert deepseek_payload["thinking"] == {"type": "disabled"}
    assert deepseek_payload["tool_choice"] == "required"
    assert deepseek_payload["tools"][0]["function"]["name"] == "Answer"


def test_gemini_tool_binding_after_fallback(provider, monkeypatch):
    provider.settings.llm_fallback_models = "gemini:gemini-2.5-flash"
    model = provider.get_llm()

    def lookup(query: str) -> str:
        """Look up the query."""
        return query

    def unavailable(*args, **kwargs):
        raise httpx.ConnectError("Synthetic connection issue")

    def generate(*, model, contents, config):
        assert model == "gemini-2.5-flash"
        assert contents[-1].parts[0].text == "Look up synthetic"
        assert config.tools[0].function_declarations[0].name == "lookup"
        assert config.tool_config.function_calling_config.mode == "ANY"
        return GenerateContentResponse.model_validate({"candidates": [
            {"content": {"role": "model", "parts": [
                {"functionCall": {"name": "lookup", "args": {"query": "synthetic"}}},
            ]}, "finishReason": "STOP"},
        ]})

    monkeypatch.setattr(ChatOpenAI, "_generate", unavailable)
    gemini = model.models[1]
    monkeypatch.setattr(type(gemini.client.models), "generate_content", lambda self, **request: generate(**request))
    result = model.bind_tools([lookup], tool_choice="any").invoke("Look up synthetic")
    assert result.tool_calls[0]["name"] == "lookup"
    assert result.tool_calls[0]["args"] == {"query": "synthetic"}


@pytest.mark.asyncio
@pytest.mark.parametrize("partial", [False, True])
async def test_async_stream_fallback_stops_after_first_chunk(provider, monkeypatch, partial):
    from app.utils.model_fallback import ChatStreamInterruptedError, is_transient_model_error

    provider.settings.llm_model = "gemini:gemini-2.5-flash"
    provider.settings.llm_fallback_models = "openai:test"
    model = provider.get_llm()
    attempts = []

    async def gemini_stream(self, *args, **kwargs):
        attempts.append("gemini")
        if partial:
            yield ChatGenerationChunk(message=AIMessageChunk(content="partial"))
        failure = ClientError(429, {"error": {"message": "Synthetic rate limit"}})
        from langchain_google_genai.chat_models import ChatGoogleGenerativeAIError

        raise ChatGoogleGenerativeAIError("Synthetic Gemini error") from failure

    async def openai_stream(self, *args, **kwargs):
        attempts.append("openai")
        yield ChatGenerationChunk(message=AIMessageChunk(content="fallback"))

    monkeypatch.setattr(ChatGoogleGenerativeAI, "_astream", gemini_stream)
    monkeypatch.setattr(ChatOpenAI, "_astream", openai_stream)

    if partial:
        stream = model.astream("Synthetic query")
        assert (await anext(stream)).content == "partial"
        with pytest.raises(ChatStreamInterruptedError) as failure:
            await anext(stream)
        assert attempts == ["gemini"]
        assert not is_transient_model_error(failure.value)
    else:
        chunks = [chunk.content async for chunk in model.astream("Synthetic query")]
        assert "".join(chunks) == "fallback"
        assert attempts == ["gemini", "openai"]


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [401, 429])
async def test_ainvoke_does_not_fallback_for_credentials_or_openai_quota(provider, monkeypatch, status):
    provider.settings.llm_fallback_models = "gemini:gemini-2.5-flash"
    model = provider.get_llm()
    request = httpx.Request("POST", "https://api.openai.com")
    response = httpx.Response(status, request=request)
    error = (
        AuthenticationError("Synthetic credentials", response=response, body=None)
        if status == 401 else
        RateLimitError("Synthetic quota", response=response, body={"code": "insufficient_quota"})
    )

    async def reject(*args, **kwargs):
        raise error

    async def unexpected(*args, **kwargs):
        pytest.fail("Request must not reach the fallback provider.")

    monkeypatch.setattr(ChatOpenAI, "_agenerate", reject)
    monkeypatch.setattr(ChatGoogleGenerativeAI, "_agenerate", unexpected)
    with pytest.raises(type(error)):
        await model.ainvoke("Synthetic query")


@pytest.mark.asyncio
async def test_deepagents_tool_round_trip_and_structured_fallback(provider):
    from deepagents import create_deep_agent

    provider.settings.llm_fallback_models = "deepseek:deepseek-flash"
    model = provider.get_llm()
    attempts = []

    class Answer(BaseModel):
        text: str

    def receipt(query: str) -> str:
        """Read the requested receipt."""
        return f"found {query}"

    async def transport(request):
        attempts.append(request.url.host)
        payload = json.loads(request.content)
        assert "response_format" not in payload
        if request.url.host == "api.openai.com":
            return httpx.Response(503, json={"error": {"message": "Synthetic outage"}})
        functions = [tool["function"]["name"] for tool in payload["tools"]]
        assert {"receipt", "Answer"} <= set(functions)
        messages = payload["messages"]
        if messages[-1]["role"] == "tool":
            assert messages[-1]["content"] == "found synthetic"
            name, arguments = "Answer", '{"text":"found synthetic"}'
        else:
            name, arguments = "receipt", '{"query":"synthetic"}'
        return httpx.Response(200, json={
            "id": "test",
            "model": "deepseek-flash",
            "object": "chat.completion",
            "created": 1,
            "choices": [{
                "index": 0,
                "finish_reason": "tool_calls",
                "message": {"role": "assistant", "tool_calls": [{
                    "id": f"call_{name}",
                    "type": "function",
                    "function": {"name": name, "arguments": arguments},
                }]},
            }],
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(transport)) as client:
        for chat in model.models:
            chat.root_async_client._client = client
        graph = create_deep_agent(model=model, tools=[receipt], response_format=Answer)
        state = await graph.ainvoke({"messages": [{"role": "user", "content": "Find synthetic."}]})

    assert state["structured_response"] == Answer(text="found synthetic")
    assert attempts == ["api.openai.com", "api.deepseek.com"] * 2


def test_partial_stream_reports_one_public_error_without_retry(provider, monkeypatch):
    from fastapi.testclient import TestClient
    from app.api import chat
    from app.agents.chat.agent import build_chat_agent
    from main import app

    attempts = []

    async def interrupted(*args, **kwargs):
        attempts.append("started")
        yield ChatGenerationChunk(message=AIMessageChunk(content="partial"))
        raise TimeoutError("private provider response")

    monkeypatch.setattr(ChatOpenAI, "_astream", interrupted)
    monkeypatch.setattr(chat, "_chat_agent", build_chat_agent)
    app.dependency_overrides[chat.get_user_id] = lambda: "fixture"
    try:
        response = TestClient(app).post("/agent/chat", json={
            "threadId": "partial-thread",
            "runId": "partial-run",
            "messages": [{"id": "one", "role": "user", "content": "Question"}],
            "tools": [], "context": [], "state": {}, "forwardedProps": {},
        })
    finally:
        app.dependency_overrides.pop(chat.get_user_id)
    events = [json.loads(line[5:]) for line in response.text.splitlines() if line.startswith("data:")]
    assert response.status_code == 200
    assert attempts == ["started"]
    assert any(event.get("delta") == "partial" for event in events)
    assert [event["type"] for event in events if event["type"] in ("RUN_FINISHED", "RUN_ERROR")] == ["RUN_ERROR"]
    assert "private provider response" not in response.text
