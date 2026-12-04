"""Registration, cookie-backed login/logout, profile, and recommendation history API."""

from flask import Blueprint, current_app, jsonify, request, session

from backend.services.auth_service import (
    change_password,
    delete_recommendation,
    list_recommendation_history,
    login_user,
    register_user,
    revoke_token,
    update_account,
)
from backend.utils.auth import (
    current_user,
    get_csrf_token,
    request_auth_token,
    require_csrf,
    require_user,
    rotate_csrf_token,
)
from backend.utils.errors import APIError
from backend.utils.validators import json_object, required_secret, required_text, valid_email


auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")
AUTH_TOKEN_MAX_AGE = 7 * 24 * 60 * 60


def _email(body):
    email = required_text(body, "email").lower()
    if not valid_email(email):
        raise APIError("A valid email address is required.", 422, "validation_error", {"email": "invalid email"})
    return email


def _set_auth_cookie(response, token: str):
    response.set_cookie(
        current_app.config["AUTH_COOKIE_NAME"],
        token,
        max_age=AUTH_TOKEN_MAX_AGE,
        httponly=True,
        secure=current_app.config["AUTH_COOKIE_SECURE"],
        samesite=current_app.config["AUTH_COOKIE_SAMESITE"],
        path="/",
    )


def _clear_auth_cookie(response):
    response.delete_cookie(
        current_app.config["AUTH_COOKIE_NAME"],
        path="/",
        httponly=True,
        secure=current_app.config["AUTH_COOKIE_SECURE"],
        samesite=current_app.config["AUTH_COOKIE_SAMESITE"],
    )


def _authenticated_response(result: dict, status: int = 200):
    result["csrf_token"] = rotate_csrf_token()
    response = jsonify(result)
    response.status_code = status
    _set_auth_cookie(response, result["access_token"])
    return response


@auth_bp.get("/csrf")
def csrf():
    return jsonify({"csrf_token": get_csrf_token()})


@auth_bp.post("/register")
def register():
    require_csrf(always=True)
    body = json_object()
    for field in ("state", "district"):
        if field in body and not isinstance(body[field], str):
            raise APIError(f"'{field}' must be text.", 422, "validation_error", {field: "must be text"})
    result = register_user(
        current_app.config["DATABASE_PATH"],
        required_text(body, "name"),
        _email(body),
        required_secret(body, "password"),
        body.get("state", ""),
        body.get("district", ""),
    )
    return _authenticated_response(result, 201)


@auth_bp.post("/login")
def login():
    require_csrf(always=True)
    body = json_object()
    result = login_user(current_app.config["DATABASE_PATH"], _email(body), required_secret(body, "password"))
    return _authenticated_response(result)


@auth_bp.post("/logout")
def logout():
    require_csrf()
    revoke_token(current_app.config["DATABASE_PATH"], request_auth_token())
    session.clear()
    response = jsonify({"status": "success", "message": "You have been signed out."})
    _clear_auth_cookie(response)
    return response


@auth_bp.get("/me")
@auth_bp.get("/account")
def account():
    user = current_user()
    return jsonify({"authenticated": user is not None, "user": user})


@auth_bp.patch("/account")
def update_profile():
    require_csrf()
    user = require_user()
    body = json_object()
    extra = set(body) - {"name", "state", "district"}
    if extra:
        raise APIError("Only name, state, and district can be changed here.", 422, "validation_error",
                       {"fields": sorted(extra)})
    updated = update_account(current_app.config["DATABASE_PATH"], user["id"], body)
    return jsonify({"status": "success", "user": updated})


@auth_bp.post("/password")
def update_password():
    require_csrf()
    user = require_user()
    body = json_object()
    result = change_password(
        current_app.config["DATABASE_PATH"],
        user["id"],
        required_secret(body, "current_password"),
        required_secret(body, "new_password"),
    )
    return _authenticated_response(result)


@auth_bp.get("/history")
def recommendation_history():
    user = require_user()
    try:
        limit = int(request.args.get("limit", "20"))
        offset = int(request.args.get("offset", "0"))
    except ValueError as error:
        raise APIError("History limit and offset must be integers.", 422, "validation_error") from error
    if not 1 <= limit <= 100 or offset < 0:
        raise APIError("Limit must be 1–100 and offset cannot be negative.", 422, "validation_error")
    rows = list_recommendation_history(current_app.config["DATABASE_PATH"], user["id"], limit, offset)
    return jsonify({"history": rows, "limit": limit, "offset": offset})


@auth_bp.delete("/history/<int:history_id>")
def remove_history_item(history_id: int):
    require_csrf()
    user = require_user()
    deleted = delete_recommendation(current_app.config["DATABASE_PATH"], user["id"], history_id)
    if not deleted:
        raise APIError("Recommendation history item was not found.", 404, "history_not_found")
    return jsonify({"status": "success", "deleted_id": history_id})
