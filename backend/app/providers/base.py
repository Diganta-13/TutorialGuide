from abc import ABC, abstractmethod
from typing import Any


class STTProvider(ABC):
    @abstractmethod
    async def transcribe(self, audio_path: str, language: str | None = None) -> list[dict[str, Any]]:
        """Transcribe an audio chunk into time-anchored segment dicts."""


class VisionProvider(ABC):
    @abstractmethod
    async def extract_frame_content(
        self, image_path: str, prompt: str | None = None
    ) -> dict[str, Any]:
        """Extract structured text, math, diagram, or code content from a video frame."""


class LLMProvider(ABC):
    @abstractmethod
    async def generate(
        self,
        messages: list[dict[str, str]],
        temperature: float = 0.2,
        max_tokens: int | None = None,
    ) -> str:
        """Generate a text response from chat-formatted messages."""


class EmbeddingProvider(ABC):
    @abstractmethod
    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        """Generate dense embedding vectors for a batch of texts."""
