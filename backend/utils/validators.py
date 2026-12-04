"""Small, explicit validators for the JSON API."""

import math
import re

from flask import request

from backend.utils.errors import APIError


def json_object() -> dict:
    if not request.is_json:
        raise APIError("Content-Type must be application/json.", 415, "unsupported_media_type")
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise APIError("Request body must be a valid JSON object.", 400, "invalid_json")
    return body


def required_text(data: dict, field: str) -> str:
    value = data.get(field)
    if not isinstance(value, str) or not value.strip():
        raise APIError(f"'{field}' is required and must be text.", 422, "validation_error", {field: "required"})
    return value.strip()


def required_secret(data: dict, field: str) -> str:
    value = data.get(field)
    if not isinstance(value, str) or not value:
        raise APIError(f"'{field}' is required and must be text.", 422, "validation_error", {field: "required"})
    return value


def finite_number(data: dict, field: str, minimum: float, maximum: float) -> float:
    value = data.get(field)
    if isinstance(value, bool):
        value = None
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = math.nan
    if not math.isfinite(number):
        raise APIError(f"'{field}' must be a finite number.", 422, "validation_error", {field: "must be numeric"})
    if not minimum <= number <= maximum:
        raise APIError(
            f"'{field}' must be between {minimum:g} and {maximum:g}.",
            422,
            "validation_error",
            {field: f"range: {minimum:g} to {maximum:g}"},
        )
    return number


def valid_email(value: str) -> bool:
    return bool(re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value.strip()))
