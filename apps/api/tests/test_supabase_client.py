"""Regression: Supabase PostgREST returns empty 201 bodies on writes unless
Prefer: return=representation is sent — the client must not crash parsing them."""

import httpx
import pytest

from quontra_api.supabase_client import SupabaseClient


def make_client(handler) -> SupabaseClient:
    client = SupabaseClient.__new__(SupabaseClient)
    client.url = "https://example.supabase.co"
    client.key = "service-role-key"
    client._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return client


async def test_insert_requests_representation_and_parses_row():
    seen: dict[str, str | None] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["prefer"] = request.headers.get("prefer")
        return httpx.Response(201, json=[{"id": "1"}])

    row = await make_client(handler).insert("t", {"id": "1"})
    assert seen["prefer"] == "return=representation"
    assert row == {"id": "1"}


async def test_insert_tolerates_empty_201_body():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(201)

    assert await make_client(handler).insert("t", {"id": "1"}) is None


async def test_upsert_sends_combined_prefer_and_parses_row():
    seen: dict[str, str | None] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["prefer"] = request.headers.get("prefer")
        return httpx.Response(201, json=[{"id": "1"}])

    row = await make_client(handler).upsert("t", {"id": "1"}, on_conflict="id")
    assert seen["prefer"] == "resolution=merge-duplicates,return=representation"
    assert row == {"id": "1"}


async def test_upsert_tolerates_empty_201_body():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(201)

    assert await make_client(handler).upsert("t", {"id": "1"}, on_conflict="id") is None


async def test_insert_raises_on_400_with_body_excerpt():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"message": "column missing"})

    with pytest.raises(RuntimeError, match="insert"):
        await make_client(handler).insert("t", {"id": "1"})
