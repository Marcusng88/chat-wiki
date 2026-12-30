from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    supabase_url: str
    supabase_service_role_key: str
    database_url: str
    supabase_jwt_secret: str = ""
    cors_allowed_origins: str = "https://chatwiki.vercel.app,http://localhost:3000"

    llm_model: str = "openai:gpt-5.4-mini-2026-03-17"
    llm_fallback_models: str = ""
    openai_api_key: str = ""
    google_api_key: str = ""
    deepseek_api_key: str = ""
    openai_embeddings_api_key: str = ""

    langsmith_tracing: bool = False
    langsmith_api_key: str = ""
    langsmith_project: str = "chat-wiki"


settings = Settings()
