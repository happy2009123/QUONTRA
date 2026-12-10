"""Admin API: allowlist gating, overview shape, broadcast auth."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import main as app_module
from main import app
from quontra_api.config import Settings
from tests.conftest import FakeAdapter
from test_api import _es256_token, _FakeJWKS


@pytest.fixture
def client(monkeypatch):
    fake = FakeAdapter()
    monkeypatch.setitem(app_module.md_service.adapters, "crypto", fake)
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c


def _auth(client, monkeypatch, sub: str = "user-es256"):
    from quontra_api import auth as auth_mod

    token, public_key = _es256_token(sub)
    monkeypatch.setattr(auth_mod, "_get_jwks_client", lambda: _FakeJWKS(public_key))
    return {"Authorization": f"Bearer {token}"}


def _patch_settings(monkeypatch, admin_emails: str) -> None:
    monkeypatch.setattr(
        app_module, "settings", Settings(admin_emails=admin_emails)
    )


def test_admin_requires_auth(client):
    r = client.get("/api/admin/overview")
    assert r.status_code == 401


def test_admin_denied_when_email_not_allowlisted(client, monkeypatch):
    _patch_settings(monkeypatch, "boss@example.com")
    headers = _auth(client, monkeypatch, "user-es256")
    r = client.get("/api/admin/overview", headers=headers)
    assert r.status_code == 403
    assert "Admin access" in r.json()["detail"]


def test_admin_allowed_when_email_allowlisted(client, monkeypatch):
    _patch_settings(monkeypatch, "other@x.com, USER-ES256@example.com")
    headers = _auth(client, monkeypatch, "user-es256")
    r = client.get("/api/admin/overview", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert "counts" in body
    assert "profiles" in body["counts"]
    assert "services" in body
    assert body["access"]["open"] is False
    assert body["user"]["email"] == "user-es256@example.com"


def test_admin_open_when_allowlist_empty(client, monkeypatch):
    _patch_settings(monkeypatch, "")
    headers = _auth(client, monkeypatch, "user-es256")
    r = client.get("/api/admin/overview", headers=headers)
    assert r.status_code == 200
    assert r.json()["access"]["open"] is True


def test_admin_users_and_lists_require_admin(client, monkeypatch):
    _patch_settings(monkeypatch, "boss@example.com")
    headers = _auth(client, monkeypatch, "user-es256")
    for path in (
        "/api/admin/users",
        "/api/admin/notifications",
        "/api/admin/alerts",
        "/api/admin/activity",
    ):
        r = client.get(path, headers=headers)
        assert r.status_code == 403, path


def test_broadcast_requires_admin(client, monkeypatch):
    _patch_settings(monkeypatch, "boss@example.com")
    headers = _auth(client, monkeypatch, "user-es256")
    r = client.post(
        "/api/admin/broadcast",
        json={"title": "hello", "body": "world"},
        headers=headers,
    )
    assert r.status_code == 403


def test_broadcast_rejects_empty_title(client, monkeypatch):
    _patch_settings(monkeypatch, "")
    headers = _auth(client, monkeypatch, "user-es256")
    r = client.post("/api/admin/broadcast", json={"title": ""}, headers=headers)
    assert r.status_code == 422
