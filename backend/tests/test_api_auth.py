import json
from urllib.error import HTTPError

from fastapi.testclient import TestClient

AUTH = {"Remote-User": "editor"}


def test_public_reads_and_protected_writes(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_BASE_URL", "http://testserver")
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("DEV_BYPASS_AUTH", "false")

    from app.config import get_settings
    from app.main import app

    get_settings.cache_clear()

    with TestClient(app) as client:
        assert client.get("/api/recipes").status_code == 200

        denied = client.post(
            "/api/recipes",
            json={"content": "---\ntitle: Chili\n---\n\nAdd @beans{2}.", "slug": "chili"},
        )
        assert denied.status_code == 401

        created = client.post(
            "/api/recipes",
            headers=AUTH,
            json={"content": "---\ntitle: Chili\n---\n\nAdd @beans{2}.", "slug": "chili"},
        )
        assert created.status_code == 200

        public_recipe = client.get("/api/recipes/chili")
        assert public_recipe.status_code == 200
        assert public_recipe.json()["title"] == "Chili"

        renamed = client.put(
            "/api/recipes/chili",
            headers=AUTH,
            json={
                "content": "---\ntitle: Chicken Soup\n---\n\nAdd @beans{2}.",
                "slug": "chicken-soup",
            },
        )
        assert renamed.status_code == 200
        assert renamed.json()["slug"] == "chicken-soup"
        assert client.get("/api/recipes/chili").status_code == 404
        assert client.get("/api/recipes/chicken-soup").status_code == 200


class _BodyResponse:
    def __init__(self, body: bytes, status: int = 200) -> None:
        self.status = status
        self._body = body

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "_BodyResponse":
        return self

    def __exit__(self, *_args: object) -> bool:
        return False


def _auth_client(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_BASE_URL", "http://testserver")
    monkeypatch.setenv("AUTHELIA_URL", "http://authelia.test")
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    monkeypatch.setenv("DEV_BYPASS_AUTH", "false")

    from app.config import get_settings
    from app.main import app

    get_settings.cache_clear()
    return app


def test_auth_me_reads_authelia_session(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)
    body = json.dumps(
        {
            "data": {
                "authentication_level": 1,
                "factor_knowledge": True,
                "username": "grant",
            },
            "status": "OK",
        }
    ).encode()

    def fake_urlopen(req, timeout=2):
        assert timeout == 2
        assert req.full_url == "http://authelia.test/api/state"
        assert req.get_header("Cookie") == "authelia_session=abc"
        return _BodyResponse(body)

    monkeypatch.setattr("app.auth.urlopen", fake_urlopen)

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers={"Cookie": "authelia_session=abc"})

    assert response.status_code == 200
    assert response.json() == {"authenticated": True, "username": "grant"}


def test_auth_me_ignores_anonymous_authelia_session(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)
    body = json.dumps(
        {"data": {"authentication_level": 0, "username": ""}, "status": "OK"}
    ).encode()
    monkeypatch.setattr("app.auth.urlopen", lambda *_args, **_kwargs: _BodyResponse(body))

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers={"Cookie": "authelia_session=abc"})

    assert response.status_code == 200
    assert response.json()["authenticated"] is False


def test_auth_me_treats_authelia_errors_as_signed_out(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)

    def fake_urlopen(*_args, **_kwargs):
        raise HTTPError("http://authelia.test/api/state", 403, "Forbidden", None, None)

    monkeypatch.setattr("app.auth.urlopen", fake_urlopen)

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers={"Cookie": "authelia_session=abc"})

    assert response.status_code == 200
    assert response.json()["authenticated"] is False


def test_remote_user_skips_authelia(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)

    def fake_urlopen(*_args, **_kwargs):
        raise AssertionError("Authelia should not be called when Remote-User is set")

    monkeypatch.setattr("app.auth.urlopen", fake_urlopen)

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {"authenticated": True, "username": "editor"}
