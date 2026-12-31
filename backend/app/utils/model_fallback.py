import logging
from collections.abc import AsyncIterator, Iterator, Sequence
from contextlib import aclosing, closing
from typing import Any

from google.genai.errors import APIError as GeminiAPIError
from httpx import NetworkError, RemoteProtocolError, TimeoutException
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import BaseMessage
from langchain_core.outputs import ChatGenerationChunk, ChatResult
from langchain_google_genai.chat_models import ChatGoogleGenerativeAIError
from openai import APIConnectionError, APIStatusError
from pydantic import Field

logger = logging.getLogger(__name__)

_RETRYABLE_HTTP_STATUS = {408, 429, 500, 502, 503, 504, 529}


class ChatStreamInterruptedError(RuntimeError):
    """Replaying a stream after it emitted output can duplicate content."""


class ChatFallbackExhaustedError(RuntimeError):
    """The configured chat models have already been tried in order."""


def is_transient_model_error(error: BaseException | None) -> bool:
    if isinstance(error, ChatGoogleGenerativeAIError):
        error = error.__cause__
    if isinstance(error, APIStatusError):
        return error.status_code in _RETRYABLE_HTTP_STATUS and error.code != "insufficient_quota"
    if isinstance(error, GeminiAPIError):
        return error.code in _RETRYABLE_HTTP_STATUS
    return isinstance(
        error,
        (
            APIConnectionError,
            ConnectionError,
            TimeoutError,
            NetworkError,
            RemoteProtocolError,
            TimeoutException,
        ),
    )


class ConfiguredChatModel(BaseChatModel):
    """Run each provider under one LangChain chat run and one set of callbacks."""

    specs: tuple[str, ...]
    models: tuple[BaseChatModel, ...] = Field(exclude=True, repr=False)

    @property
    def model_name(self) -> str:
        # LangChain also infers native structured output from some model names.
        return "chat-wiki:routed" if len(self.models) > 1 else self.specs[0]

    @property
    def _llm_type(self) -> str:
        return "chat-wiki"

    def bind_tools(self, tools: Sequence[Any], **kwargs: Any):
        # Each SDK converts tools and tool choice to its own request format.
        trace_format = kwargs.pop("ls_structured_output_format", None)
        bound_kwargs = tuple(model.bind_tools(tools, **kwargs).kwargs for model in self.models)
        return self.bind(provider_kwargs=bound_kwargs, ls_structured_output_format=trace_format)

    def _attempts(
        self, kwargs: dict[str, Any]
    ) -> Iterator[tuple[int, BaseChatModel, dict[str, Any]]]:
        bindings = kwargs.pop("provider_kwargs", None)
        kwargs.pop("ls_structured_output_format", None)
        for index, model in enumerate(self.models):
            params = {**bindings[index], **kwargs} if bindings else kwargs
            yield index, model, params

    def _handle_attempt_error(self, index: int, error: Exception, emitted: bool = False) -> None:
        spec = self.specs[index]
        if emitted:
            raise ChatStreamInterruptedError(
                f"{spec} stopped after sending part of its response."
            ) from error
        if not is_transient_model_error(error) or len(self.models) == 1:
            raise error
        if index + 1 == len(self.models):
            raise ChatFallbackExhaustedError(
                f"All configured chat models failed. Last attempt: {spec}."
            ) from error
        logger.warning(
            "Chat model %s failed with %s. Trying %s.",
            spec,
            type(error).__name__,
            self.specs[index + 1],
        )

    def _generate(self, messages: list[BaseMessage], stop=None, **kwargs) -> ChatResult:
        for index, model, params in self._attempts(kwargs):
            try:
                return model._generate(messages, stop=stop, **params)
            except Exception as error:
                self._handle_attempt_error(index, error)

    async def _agenerate(self, messages: list[BaseMessage], stop=None, **kwargs) -> ChatResult:
        for index, model, params in self._attempts(kwargs):
            try:
                return await model._agenerate(messages, stop=stop, **params)
            except Exception as error:
                self._handle_attempt_error(index, error)

    def _stream(
        self, messages: list[BaseMessage], stop=None, **kwargs
    ) -> Iterator[ChatGenerationChunk]:
        for index, model, params in self._attempts(kwargs):
            emitted = False
            try:
                with closing(model._stream(messages, stop=stop, **params)) as stream:
                    for chunk in stream:
                        emitted = True
                        yield chunk
                return
            except Exception as error:
                self._handle_attempt_error(index, error, emitted)

    async def _astream(
        self, messages: list[BaseMessage], stop=None, **kwargs
    ) -> AsyncIterator[ChatGenerationChunk]:
        for index, model, params in self._attempts(kwargs):
            emitted = False
            try:
                async with aclosing(model._astream(messages, stop=stop, **params)) as stream:
                    async for chunk in stream:
                        emitted = True
                        yield chunk
                return
            except Exception as error:
                self._handle_attempt_error(index, error, emitted)
