"""Supabase JWT verification for FastAPI routes.

The frontend session cookie carries the Supabase access token; the backend
verifies it against SUPABASE_JWT_SECRET so every API call is scoped to a user.
"""

from __future__ import annotations

from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Request

from .config import get_settings


@dataclass
class AuthUser:
    id: str
    email: str | None = None


def extract_token(request: Request) -> str | None:
    auth = request.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    token = request.cookies.get("sb-access-token")
    if token:
        return token
    return None


def get_current_user(request: Request) -> AuthUser:
    settings = get_settings()
    token = extract_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Missing authentication token")
    if not settings.supabase_jwt_secret:
        raise HTTPException(
            status_code=503,
            detail="Backend auth not configured (SUPABASE_JWT_SECRET missing)",
        )
    try:
        payload = jwt.decode(
            token,
            settings.supabase_jwt_secret,
            algorithms=["HS256"],
            audience="authenticated",
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail=f"Invalid token: {exc}")
    sub = payload.get("sub")
    if not sub:
        raise HTTPException(status_code=401, detail="Token missing subject")
    return AuthUser(id=sub, email=payload.get("email"))


CurrentUser = Depends(get_current_user)
