from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_base_url: str = "http://localhost:8000"
    authelia_url: str = Field(default="http://authelia:9091", validation_alias="AUTHELIA_URL")
    data_root: Path = Path("/data")
    # Local-only bypass when not behind Authelia/Caddy. Never enable in production.
    dev_bypass_auth: bool = Field(default=False, validation_alias="DEV_BYPASS_AUTH")
    fireworks_api_key: str = ""
    fireworks_base_url: str = "https://api.fireworks.ai/inference/v1"
    frontend_dist: Path = Path("frontend/dist")
    import_max_output_tokens: int = 4096
    import_max_source_chars: int = 6000
    import_model_bulk: str = "accounts/fireworks/models/gpt-oss-120b"
    import_model_repair: str = "accounts/fireworks/models/gpt-oss-120b"
    import_model_text: str = "accounts/fireworks/models/gpt-oss-120b"
    import_model_vision: str = "accounts/fireworks/models/gpt-oss-120b"
    iframely_api_key: str = ""
    image_queue_concurrency: int = 6
    image_queue_host_daily_limit: int = 50
    image_queue_host_gap_seconds: int = 20
    image_queue_max_attempts: int = 8
    page_fetch_concurrency: int = 1
    page_fetch_fallback_enabled: bool = True
    page_fetch_max_retries: int = 2
    page_fetch_min_interval_seconds: float = 0.75

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @property
    def recipe_root(self) -> Path:
        return self.data_root / "recipes"

    @property
    def ingredients_path(self) -> Path:
        return self.data_root / "ingredients.json"

    @property
    def image_queue_path(self) -> Path:
        return self.data_root / "image_queue.json"

    @property
    def import_models_path(self) -> Path:
        return self.data_root / "import_models.json"


@lru_cache
def get_settings() -> Settings:
    return Settings()
