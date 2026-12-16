"""Minimal Supabase REST client (PostgREST) used by backend services.

Uses the service-role key on the server only. Every query is constrained to a
user id supplied by verified JWT auth — matching the RLS policies.
"""

from __future__ import annotations

from typing import Any

import httpx

from .config import get_settings


class SupabaseClient:
    def __init__(self) -> None:
        s = get_settings()
        self.url = s.supabase_url.rstrip("/")
        self.key = s.supabase_service_role_key or s.supabase_jwt_secret
        self._client = httpx.AsyncClient(timeout=15.0)

    @property
    def configured(self) -> bool:
        return bool(self.url and self.key)

    def _headers(self) -> dict[str, str]:
        return {
            "apikey": self.key,
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
        }

    async def insert(self, table: str, row: dict[str, Any]) -> dict[str, Any] | None:
        if not self.configured:
            return None
        resp = await self._client.post(
            f"{self.url}/rest/v1/{table}",
            json=row,
            # Supabase PostgREST returns an empty 201 by default; ask for the row.
            headers={**self._headers(), "Prefer": "return=representation"},
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase insert {table}: {resp.text[:300]}")
        text = (resp.text or "").strip()
        data = resp.json() if text else None
        return data[0] if isinstance(data, list) and data else data

    async def upsert(self, table: str, row: dict[str, Any], on_conflict: str) -> dict[str, Any] | None:
        if not self.configured:
            return None
        resp = await self._client.post(
            f"{self.url}/rest/v1/{table}",
            json=row,
            headers={
                **self._headers(),
                "Prefer": "resolution=merge-duplicates,return=representation",
            },
            params={"on_conflict": on_conflict},
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase upsert {table}: {resp.text[:300]}")
        text = (resp.text or "").strip()
        data = resp.json() if text else None
        return data[0] if isinstance(data, list) and data else data

    async def select(
        self,
        table: str,
        params: dict[str, str],
        order: str | None = None,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        if not self.configured:
            return []
        if order:
            params = {**params, "order": order}
        if limit:
            params = {**params, "limit": str(limit)}
        resp = await self._client.get(
            f"{self.url}/rest/v1/{table}",
            params=params,
            headers=self._headers(),
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase select {table}: {resp.text[:300]}")
        data = resp.json()
        return data if isinstance(data, list) else []

    async def count(
        self, table: str, params: dict[str, str] | None = None
    ) -> int:
        """Exact row count via PostgREST content-range (HEAD + count=exact)."""
        if not self.configured:
            return 0
        resp = await self._client.head(
            f"{self.url}/rest/v1/{table}",
            params=params or {},
            headers={**self._headers(), "Prefer": "count=exact"},
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase count {table}: {resp.text[:300]}")
        content_range = resp.headers.get("content-range", "")
        try:
            return int(content_range.rsplit("/", 1)[1])
        except (IndexError, ValueError):
            return 0

    async def update(self, table: str, params: dict[str, str], patch: dict[str, Any]) -> Any:
        if not self.configured:
            return None
        resp = await self._client.patch(
            f"{self.url}/rest/v1/{table}",
            params=params,
            json=patch,
            headers=self._headers(),
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase update {table}: {resp.text[:300]}")
        # Supabase returns an empty body when the filter matched 0 rows.
        text = (resp.text or "").strip()
        return resp.json() if text else None

    async def delete(self, table: str, params: dict[str, str]) -> Any:
        if not self.configured:
            return None
        resp = await self._client.delete(
            f"{self.url}/rest/v1/{table}",
            params=params,
            headers=self._headers(),
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"supabase delete {table}: {resp.text[:300]}")
        text = (resp.text or "").strip()
        return resp.json() if text else None

    async def close(self) -> None:
        await self._client.aclose()
