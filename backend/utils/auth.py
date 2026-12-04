"""Authentication and CSRF helpers shared by API routes."""

import hmac
import secrets

from flask import current_app, request, session

from backend.services.auth_service import user_for_token
from backend.utils.errors import APIError


def request_auth_token() -> str | None:
    cookie_token = request.cookies.get(current_app.config["AUTH_COOKIE_NAME"])
    if cookie_token:
        return cookie_token
    authorization = request.headers.get("Authorization", "")
    scheme, _, token = authorization.partition(" ")
    return token.strip() if scheme.lower() == "bearer" and token.strip() else None


def current_user():
    return user_for_token(current_app.config["DATABASE_PATH"], request_auth_token())


def require_user() -> dict:
    user = current_user()
    if user is None:
        raise APIError("Please sign in to continue.", 401, "authentication_required")
    return user


def get_csrf_token() -> str:
    token = session.get("_csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["_csrf_token"] = token
    session.permanent = True
    return token


def rotate_csrf_token() -> str:
    session.clear()
    return get_csrf_token()


def require_csrf(always: bool = False):
    """Require a session-bound CSRF token for browser cookie-authenticated writes."""
    has_auth_cookie = bool(request.cookies.get(current_app.config["AUTH_COOKIE_NAME"]))
    if not always and not has_auth_cookie:
        return
    expected = session.get("_csrf_token")
    provided = request.headers.get("X-CSRF-Token", "")
    if not expected or not provided or not hmac.compare_digest(expected, provided):
        raise APIError("Your security token is missing or expired. Refresh the page and try again.", 403, "csrf_failed")
