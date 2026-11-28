from urllib.error import URLError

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


class _AutheliaResponse:
    def __init__(self, status: int, headers: dict[str, str] | None = None) -> None:
        self.status = status
        self.headers = headers or {}

    def __enter__(self) -> "_AutheliaResponse":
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

    def fake_open(req, timeout=2):
        assert timeout == 2
        assert req.full_url == "http://authelia.test/api/authz/forward-auth"
        assert req.get_method() == "GET"
        assert req.get_header("Cookie") == "authelia_session=abc"
        assert req.get_header("X-forwarded-host") == "recipes.grantlonie.com"
        assert req.get_header("X-forwarded-proto") == "https"
        assert req.get_header("X-forwarded-method") == "GET"
        assert req.get_header("X-forwarded-uri") == "/api/auth/me"
        return _AutheliaResponse(200, {"Remote-User": "grant"})

    monkeypatch.setattr("app.auth._open_authelia", fake_open)

    with TestClient(app) as client:
        response = client.get(
            "/api/auth/me",
            headers={
                "Cookie": "authelia_session=abc",
                "X-Forwarded-Host": "recipes.grantlonie.com",
                "X-Forwarded-Proto": "https",
            },
        )

    assert response.status_code == 200
    assert response.json() == {"authenticated": True, "username": "grant"}


def test_auth_me_ignores_denied_authelia_session(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)
    monkeypatch.setattr(
        "app.auth._open_authelia",
        lambda *_args, **_kwargs: _AutheliaResponse(401),
    )

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers={"Cookie": "authelia_session=abc"})

    assert response.status_code == 200
    assert response.json()["authenticated"] is False


def test_auth_me_treats_authelia_errors_as_signed_out(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)

    def fake_open(*_args, **_kwargs):
        raise URLError("authelia down")

    monkeypatch.setattr("app.auth._open_authelia", fake_open)

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers={"Cookie": "authelia_session=abc"})

    assert response.status_code == 200
    assert response.json()["authenticated"] is False


def test_remote_user_skips_authelia(tmp_path, monkeypatch):
    app = _auth_client(tmp_path, monkeypatch)

    def fake_open(*_args, **_kwargs):
        raise AssertionError("Authelia should not be called when Remote-User is set")

    monkeypatch.setattr("app.auth._open_authelia", fake_open)

    with TestClient(app) as client:
        response = client.get("/api/auth/me", headers=AUTH)

    assert response.status_code == 200
    assert response.json() == {"authenticated": True, "username": "editor"}
