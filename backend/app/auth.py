import json
from urllib.error import HTTPError, URLError
from urllib.request import Request as UrlRequest
from urllib.request import urlopen

from fastapi import Depends, HTTPException, Request, Response, status

from app.config import Settings, get_settings
from app.models import AuthState, LoginRequest


def current_auth_state(request: Request, settings: Settings = Depends(get_settings)) -> AuthState:
    remote_user = (request.headers.get("remote-user") or "").strip()
    if remote_user:
        return AuthState(authenticated=True, username=remote_user)

    if settings.dev_bypass_auth:
        return AuthState(authenticated=True, username="dev")

    # Public GET routes do not run Caddy forward_auth, so Remote-User is absent.
    # /api/verify only authorizes a target URL and omits the user on bypass rules.
    username = _authelia_username(request.headers.get("cookie"), settings)
    if username:
        return AuthState(authenticated=True, username=username)

    return AuthState(authenticated=False)


def require_editor(auth_state: AuthState = Depends(current_auth_state)) -> AuthState:
    if not auth_state.authenticated:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Editor login required"
        )
    return auth_state


def login(response: Response, payload: LoginRequest, settings: Settings) -> AuthState:
    # Owned by Authelia; keep the route so old clients get a clear error.
    del response, payload, settings
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail="Use Authelia at https://auth.grantlonie.com to sign in",
    )


def logout(response: Response) -> AuthState:
    del response
    return AuthState(authenticated=False)


def _authelia_username(cookie: str | None, settings: Settings) -> str | None:
    if not cookie:
        return None
    url = f"{settings.authelia_url.rstrip('/')}/api/state"
    req = UrlRequest(
        url,
        headers={"Accept": "application/json", "Cookie": cookie},
        method="GET",
    )
    try:
        with urlopen(req, timeout=2) as resp:
            if resp.status != 200:
                return None
            payload = json.loads(resp.read().decode())
    except (HTTPError, URLError, TimeoutError, ValueError, OSError):
        return None
    return _username_from_state(payload)


def _username_from_state(payload: object) -> str | None:
    if not isinstance(payload, dict):
        return None
    data = payload.get("data")
    if not isinstance(data, dict):
        data = payload
    username = str(data.get("username") or "").strip()
    if not username:
        return None
    level = data.get("authentication_level")
    if isinstance(level, int) and level < 1:
        return None
    return username
