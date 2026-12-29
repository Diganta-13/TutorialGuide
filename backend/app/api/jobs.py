from fastapi import APIRouter, Depends, HTTPException, status

from app.core.security import verify_client_token
from app.models.schemas import JobStatusResponse
from app.services import session_service

router = APIRouter(
    prefix="/jobs",
    tags=["jobs"],
    dependencies=[Depends(verify_client_token)],
)


@router.get("/{job_id}", response_model=JobStatusResponse)
def get_job(job_id: str) -> JobStatusResponse:
    job = session_service.get_job_status(job_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": {
                    "code": "JOB_NOT_FOUND",
                    "message": f"Job '{job_id}' not found.",
                    "details": None,
                }
            },
        )
    return job
