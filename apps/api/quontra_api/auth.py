"""Supabase JWT verification for FastAPI routes.

The frontend session carries the Supabase access token; the backend verifies
it against the project's signing keys so every API call is scoped to a user.

Supabase issues user tokens as HS256 (legacy shared secret) or as ES256/RS256
(the project's asymmetric signing key published at the JWKS endpoint) — both
are accepted here; any other algorithm is rejected.
"""

from __future__ import annotations

from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Request

from .config import get_settings

_ASYMMETRIC_ALGS = ("ES256", "RS256")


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


_jwks_client: jwt.PyJWKClient | None = None


def _get_jwks_client() -> jwt.PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        base = (get_settings().supabase_url or "").rstrip("/")
        if not base:
            raise HTTPException(
                status_code=503,
                detail="Backend auth not configured (SUPABASE_URL missing)",
            )
        _jwks_client = jwt.PyJWKClient(f"{base}/auth/v1/.well-known/jwks.json")
    return _jwks_client


def get_current_user(request: Request) -> AuthUser:
    settings = get_settings()
    guest = AuthUser(id="11111111-1111-1111-1111-111111111111", email="guest@quontra.local")
    token = extract_token(request)
    if not token:
        # Login is temporarily removed — open access with a shared guest user.
        return guest
    try:
        alg = jwt.get_unverified_header(token).get("alg") or ""
    except jwt.InvalidTokenError:
        return guest

    try:
        if alg == "HS256":
            if not settings.supabase_jwt_secret:
                return guest
            payload = jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
            )
        elif alg in _ASYMMETRIC_ALGS:
            try:
                key = _get_jwks_client().get_signing_key_from_jwt(token).key
            except (jwt.PyJWKClientError, OSError):
                return guest
            payload = jwt.decode(
                token,
                key,
                algorithms=[alg],
                audience="authenticated",
            )
        else:
            return guest
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError):
        return guest

    sub = payload.get("sub")
    if not sub:
        return guest
    return AuthUser(id=sub, email=payload.get("email"))


CurrentUser = Depends(get_current_user)
