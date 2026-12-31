from typing import Literal

from pydantic import BaseModel, Field


class AnalyzeSessionRequest(BaseModel):
    url: str = Field(..., min_length=1)
    title: str | None = None
    duration_sec: float | None = Field(default=None, ge=0)
    mode: Literal["auto", "offline", "live"] = "auto"


class AnalyzeSessionResponse(BaseModel):
    session_id: str
    job_id: str | None = None
    canonical_key: str
    status: str
    cached: bool
    ingestion_mode: str


class JobStatusResponse(BaseModel):
    job_id: str
    session_id: str
    job_type: str
    status: str
    stage: str | None = None
    progress_pct: int
    chat_ready: bool
    error_message: str | None = None
    attempts: int
    created_at: str
    updated_at: str


class PdfSummary(BaseModel):
    pdf_id: str
    language: str
    include_practice: bool
    page_count: int | None = None
    status: str
    created_at: str


class SessionSummary(BaseModel):
    session_id: str
    canonical_key: str
    url: str
    title: str | None = None
    platform: str | None = None
    duration_sec: float | None = None
    ingestion_mode: str
    status: str
    language: str
    chat_ready: bool
    created_at: str
    updated_at: str


class SessionListResponse(BaseModel):
    items: list[SessionSummary]
    total: int
    limit: int
    offset: int


class SessionDetail(SessionSummary):
    transcript_segment_count: int
    visual_frame_count: int
    pdfs: list[PdfSummary] = Field(default_factory=list)
    latest_job: JobStatusResponse | None = None


class TranscriptSegmentResponse(BaseModel):
    segment_id: str
    start_sec: float
    end_sec: float
    text: str
    source: str
    confidence: float | None = None


class SessionTranscriptResponse(BaseModel):
    session_id: str
    count: int
    segments: list[TranscriptSegmentResponse]


class VisualFrameResponse(BaseModel):
    id: str
    timestamp_sec: float
    frame_type: str
    extractor: str
    content_text: str | None = None
    confidence: float | None = None
    low_confidence: bool
    image_url: str


class SessionFramesResponse(BaseModel):
    session_id: str
    count: int
    frames: list[VisualFrameResponse]
