from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Tutorial Guide API"
    version: str = "0.1.0"

    groq_api_key: str = ""
    groq_stt_model: str = "whisper-large-v3-turbo"
    gemini_api_key: str = ""
    gemini_vision_model: str = "gemini-3.5-flash-lite"
    openrouter_api_key: str = ""
    openrouter_vision_model: str = "qwen/qwen2.5-vl-72b-instruct:free"
    tg_client_token: str = "dev-local-token-change-me"

    db_path: str = "./data/tutorial_guide.db"
    chroma_path: str = "./data/chroma"
    temp_media_dir: str = "./data/temp_media"
    frames_dir: str = "./data/frames"
    temp_ttl_minutes: int = 30
    max_visual_frames: int = 40

    def resolved_db_path(self) -> Path:
        path = Path(self.db_path)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()

    def resolved_temp_media_dir(self) -> Path:
        path = Path(self.temp_media_dir)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()

    def resolved_frames_dir(self) -> Path:
        path = Path(self.frames_dir)
        return path if path.is_absolute() else (BACKEND_DIR / path).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
