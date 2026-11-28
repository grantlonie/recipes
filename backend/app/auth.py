from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPErrorProcessor, build_opener
from urllib.request import Request as UrlRequest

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
    # Authelia 4.38 ForwardAuth needs the original host to read the session cookie.
    username = _authelia_username(request, settings)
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


class _PassThroughStatus(HTTPErrorProcessor):
    def http_response(self, request, response):
        return response

    https_response = http_response


def _authelia_username(request: Request, settings: Settings) -> str | None:
    cookie = request.headers.get("cookie")
    if not cookie:
        return None
    url = f"{settings.authelia_url.rstrip('/')}/api/authz/forward-auth"
    req = UrlRequest(url, headers=_forward_headers(request, cookie, settings), method="GET")
    try:
        with _open_authelia(req, timeout=2) as resp:
            if resp.status < 200 or resp.status >= 300:
                return None
            username = (resp.headers.get("Remote-User") or "").strip()
    except (HTTPError, URLError, TimeoutError, ValueError, OSError):
        return None
    return username or None


def _open_authelia(req: UrlRequest, timeout: float):
    return build_opener(_PassThroughStatus()).open(req, timeout=timeout)


def _forward_headers(request: Request, cookie: str, settings: Settings) -> dict[str, str]:
    forwarded_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
    host = forwarded_host or (request.headers.get("host") or "").strip()
    if not host:
        host = urlsplit(settings.app_base_url).netloc or "recipes.grantlonie.com"
    proto = (
        (request.headers.get("x-forwarded-proto") or request.url.scheme or "https")
        .split(",")[0]
        .strip()
    )
    uri = request.headers.get("x-forwarded-uri")
    if not uri:
        uri = request.url.path
        if request.url.query:
            uri = f"{uri}?{request.url.query}"
    return {
        "Cookie": cookie,
        "X-Forwarded-Host": host,
        "X-Forwarded-Method": request.method,
        "X-Forwarded-Proto": proto or "https",
        "X-Forwarded-URI": uri or "/",
    }
