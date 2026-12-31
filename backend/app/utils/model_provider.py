from collections.abc import Callable

from deepagents import (
    GeneralPurposeSubagentProfile,
    HarnessProfile,
    register_harness_profile,
)
from langchain_core.language_models import BaseChatModel
from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_openai import ChatOpenAI, OpenAIEmbeddings

from app.utils.config import settings
from app.utils.model_fallback import ConfiguredChatModel

_TIMEOUT_SECONDS = 60
_HARNESS_PROFILE = HarnessProfile(
    excluded_tools=frozenset({"ls", "read_file", "write_file", "edit_file", "glob", "grep"}),
    general_purpose_subagent=GeneralPurposeSubagentProfile(enabled=False),
)


def _openai_model(model: str, api_key: str, temperature: float) -> BaseChatModel:
    if model == "gpt-6-luna":
        return ChatOpenAI(
            model=model,
            api_key=api_key,
            use_responses_api=True,
            reasoning={"effort": "low"},
            timeout=_TIMEOUT_SECONDS,
            max_retries=0,
        )
    return ChatOpenAI(
        model=model,
        api_key=api_key,
        temperature=temperature,
        timeout=_TIMEOUT_SECONDS,
        max_retries=0,
    )


def _gemini_model(model: str, api_key: str, temperature: float) -> BaseChatModel:
    return ChatGoogleGenerativeAI(
        model=model,
        api_key=api_key,
        temperature=temperature,
        vertexai=False,
        timeout=_TIMEOUT_SECONDS,
        # Gemini counts the initial attempt in this limit.
        max_retries=1,
    )


def _deepseek_model(model: str, api_key: str, temperature: float) -> BaseChatModel:
    return ChatOpenAI(
        model=model,
        api_key=api_key,
        base_url="https://api.deepseek.com",
        temperature=temperature,
        timeout=_TIMEOUT_SECONDS,
        max_retries=0,
        use_responses_api=False,
        # Stateless tool loops use the regular Chat Completions message format.
        extra_body={"thinking": {"type": "disabled"}},
    )


_PROVIDERS: dict[str, tuple[str, Callable[[str, str, float], BaseChatModel]]] = {
    "openai": ("openai_api_key", _openai_model),
    "gemini": ("google_api_key", _gemini_model),
    "deepseek": ("deepseek_api_key", _deepseek_model),
}


class ModelConfigurationError(ValueError):
    """An operator must fix the chat or embedding model configuration."""


def _chat_model_specs() -> tuple[str, ...]:
    primary = settings.llm_model
    fallbacks = settings.llm_fallback_models
    configured = (primary, *fallbacks.split(",")) if fallbacks.strip() else (primary,)
    specs = tuple(spec.strip() for spec in configured)
    for spec in specs:
        provider, _, model = spec.partition(":")
        if provider not in _PROVIDERS or not model or any(c.isspace() for c in model) or ":" in model:
            raise ModelConfigurationError(
                "Set LLM_MODEL and LLM_FALLBACK_MODELS to provider:model entries. "
                "Supported providers: openai, gemini, deepseek."
            )
    if len(set(specs)) != len(specs):
        raise ModelConfigurationError("Chat model entries must be unique.")
    return specs


def get_llm(temperature: float = 0.0) -> BaseChatModel:
    specs = _chat_model_specs()
    model_params = []
    for spec in specs:
        provider, model = spec.split(":", 1)
        key_attr, build_model = _PROVIDERS[provider]
        api_key = getattr(settings, key_attr).strip()
        if not api_key:
            raise ModelConfigurationError(f"Set {key_attr.upper()} to use chat model {spec}.")
        model_params.append((build_model, model, api_key))

    models = tuple(build(model, api_key, temperature) for build, model, api_key in model_params)
    profile = dict(models[0].profile or {})
    if len(models) > 1 or specs[0].startswith("deepseek:"):
        # LangChain agents select tool-based structured output for these routes.
        profile["structured_output"] = False
    if len(models) > 1:
        limits = [m.profile.get("max_input_tokens") if m.profile else None for m in models]
        if all(limit is not None for limit in limits):
            profile["max_input_tokens"] = min(limits)
        else:
            profile.pop("max_input_tokens", None)

    chat_model = ConfiguredChatModel(specs=specs, models=models, profile=profile)
    register_harness_profile(chat_model.model_name, _HARNESS_PROFILE)
    return chat_model


def get_embeddings() -> OpenAIEmbeddings:
    api_key = settings.openai_embeddings_api_key.strip() or settings.openai_api_key.strip()
    if not api_key:
        raise ModelConfigurationError(
            "Set OPENAI_EMBEDDINGS_API_KEY or OPENAI_API_KEY to use document embeddings."
        )
    return OpenAIEmbeddings(
        model="text-embedding-3-small",
        dimensions=1536,
        api_key=api_key,
        request_timeout=_TIMEOUT_SECONDS,
    )
