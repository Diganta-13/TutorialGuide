from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from fastapi.responses import FileResponse

from app.core.security import verify_client_token
from app.models.schemas import (
    AnalyzeSessionRequest,
    AnalyzeSessionResponse,
    SessionDetail,
    SessionFramesResponse,
    SessionListResponse,
    SessionTranscriptResponse,
)
from app.services import session_service
from app.services.ingestion_worker import run_ingestion_job

router = APIRouter(
    prefix="/sessions",
    tags=["sessions"],
    dependencies=[Depends(verify_client_token)],
)


@router.post("/analyze", response_model=AnalyzeSessionResponse)
def analyze_session(
    payload: AnalyzeSessionRequest,
    response: Response,
    background_tasks: BackgroundTasks,
) -> AnalyzeSessionResponse:
    try:
        session, job, cached = session_service.create_or_get_session(payload)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "error": {
                    "code": "INVALID_URL",
                    "message": str(exc),
                    "details": None,
                }
            },
        ) from exc

    if not cached and job is not None and payload.mode in ("auto", "offline"):
        background_tasks.add_task(
            run_ingestion_job,
            session["id"],
            job.job_id,
            session["url"],
            session["platform"] or "generic",
        )

    response.status_code = status.HTTP_200_OK if cached else status.HTTP_202_ACCEPTED
    return AnalyzeSessionResponse(
        session_id=session["id"],
        job_id=job.job_id if job is not None else None,
        canonical_key=session["canonical_key"],
        status=session["status"],
        cached=cached,
        ingestion_mode=session["ingestion_mode"],
    )


@router.get("", response_model=SessionListResponse)
def list_sessions(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> SessionListResponse:
    return session_service.list_sessions(limit=limit, offset=offset)


@router.get("/{session_id}", response_model=SessionDetail)
def get_session(session_id: str) -> SessionDetail:
    detail = session_service.get_session_detail(session_id)
    if detail is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "SESSION_NOT_FOUND",
                    "message": f"Session '{session_id}' not found.",
                    "details": None,
                }
            },
        )
    return detail


@router.get("/{session_id}/transcript", response_model=SessionTranscriptResponse)
def get_session_transcript(session_id: str) -> SessionTranscriptResponse:
    transcript = session_service.get_session_transcript(session_id)
    if transcript is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "SESSION_NOT_FOUND",
                    "message": f"Session '{session_id}' not found.",
                    "details": None,
                }
            },
        )
    return transcript


@router.get("/{session_id}/frames", response_model=SessionFramesResponse)
def get_session_frames(session_id: str) -> SessionFramesResponse:
    frames = session_service.get_session_frames(session_id)
    if frames is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "SESSION_NOT_FOUND",
                    "message": f"Session '{session_id}' not found.",
                    "details": None,
                }
            },
        )
    return frames


@router.get("/{session_id}/frames/{frame_id}/image")
def get_session_frame_image(session_id: str, frame_id: str) -> FileResponse:
    image_path = session_service.get_frame_image_path(session_id, frame_id)
    if image_path is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "FRAME_NOT_FOUND",
                    "message": f"Frame '{frame_id}' not found for session '{session_id}'.",
                    "details": None,
                }
            },
        )
    return FileResponse(path=image_path, media_type="image/jpeg")


@router.delete("/{session_id}")
def delete_session(session_id: str) -> dict[str, bool | str]:
    deleted = session_service.delete_session(session_id)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "SESSION_NOT_FOUND",
                    "message": f"Session '{session_id}' not found.",
                    "details": None,
                }
            },
        )
    return {"deleted": True, "session_id": session_id}
