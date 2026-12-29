import hmac

from fastapi import Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings


def verify_client_token(
    x_tg_client_token: str | None = Header(default=None, alias="X-TG-Client-Token"),
    settings: Settings = Depends(get_settings),
) -> str:
    expected = settings.tg_client_token
    if not x_tg_client_token or not hmac.compare_digest(x_tg_client_token, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "INVALID_TOKEN",
                    "message": "Missing or invalid X-TG-Client-Token header.",
                    "details": None,
                }
            },
        )
    return x_tg_client_token
