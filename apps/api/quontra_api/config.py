from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    api_host: str = "0.0.0.0"
    api_port: int = 8000

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    hyperliquid_api_url: str = "https://api.hyperliquid.xyz"
    hyperliquid_ws_url: str = "wss://api.hyperliquid.xyz/ws"

    india_provider: str = ""
    india_api_key: str = ""
    india_api_secret: str = ""

    forex_provider: str = ""
    forex_api_key: str = ""

    ai_provider: str = "openai"
    ai_api_key: str = ""
    ai_model: str = "gpt-4o-mini"
    ai_base_url: str = "https://api.openai.com/v1"

    paper_starting_balance: float = 100_000.0
    paper_commission_bps: float = 10.0
    paper_slippage_bps: float = 5.0

    # Comma-separated list of allowed browser origins (add your Vercel domain)
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Comma-separated emails granted access to /api/admin/*.
    # Empty = any authenticated user (lock down before public launch).
    admin_emails: str = ""

    # Render sets RENDER_EXTERNAL_URL automatically — used to self-ping /health
    # so the free-tier service never spins down while monitors are active.
    render_external_url: str = ""

    # Data-freshness guard: refuse to signal on data older than this
    max_stale_ms: int = 60_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
