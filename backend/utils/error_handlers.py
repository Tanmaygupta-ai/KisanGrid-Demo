"""Application-wide error handling."""

from flask import jsonify, request
from werkzeug.exceptions import HTTPException

from backend.utils.errors import APIError


def _api_request() -> bool:
    return request.path.startswith("/api/") or request.path == "/health"


def register_error_handlers(app):
    @app.errorhandler(APIError)
    def handle_api_error(error: APIError):
        payload = {
            "status": "error",
            "error": {"code": error.code, "message": error.message},
            "detail": error.message,
        }
        if error.details is not None:
            payload["error"]["details"] = error.details
        return jsonify(payload), error.status_code

    @app.errorhandler(HTTPException)
    def handle_http_error(error: HTTPException):
        if _api_request():
            message = error.description or "The request could not be completed."
            return jsonify({
                "status": "error",
                "error": {"code": error.name.lower().replace(" ", "_"), "message": message},
                "detail": message,
            }), error.code
        return error

    @app.errorhandler(Exception)
    def handle_unexpected_error(error: Exception):
        app.logger.exception("Unhandled request error", exc_info=error)
        if _api_request():
            message = "An unexpected server error occurred."
            return jsonify({"status": "error", "error": {"code": "internal_error", "message": message}, "detail": message}), 500
        return "An unexpected server error occurred.", 500
