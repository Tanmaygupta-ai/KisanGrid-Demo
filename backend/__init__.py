"""Flask application package for KisanGrid."""

from __future__ import annotations

import logging
import os
from pathlib import Path
import secrets

def create_app(test_config: dict | None = None):
    """Create the Flask application and load reusable model/data resources once."""
    from flask import Flask, request

    from backend.config import Config
    from backend.routes.auth import auth_bp
    from backend.routes.main import main_bp
    from backend.routes.prediction import prediction_bp
    from backend.services.auth_service import initialize_database
    from backend.services.data_store import DataStore
    from backend.utils.error_handlers import register_error_handlers

    project_root = Path(__file__).resolve().parent.parent
    app = Flask(
        __name__,
        template_folder=str(project_root / "templates"),
        static_folder=str(project_root / "static"),
    )
    app.config.from_object(Config)
    app.config["PROJECT_ROOT"] = project_root
    app.config["DATABASE_PATH"] = os.environ.get(
        "KISANMITRA_DB", str(project_root / "kisanmitra.db")
    )
    if test_config:
        app.config.update(test_config)

    secret_key = app.config.get("SECRET_KEY")
    if not secret_key or secret_key == "replace-with-a-random-secret":
        if app.config.get("APP_ENV") == "production":
            raise RuntimeError("Set SECRET_KEY before starting KisanGrid in production.")
        app.config["SECRET_KEY"] = secrets.token_hex(32)
        app.logger.warning("SECRET_KEY is unset; using a temporary development key.")

    logging.basicConfig(
        level=getattr(logging, str(app.config.get("LOG_LEVEL", "INFO")).upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    app.logger.setLevel(app.config.get("LOG_LEVEL", "INFO"))

    app.extensions["kisanmitra"] = DataStore.load(project_root)
    app.register_blueprint(main_bp)
    app.register_blueprint(prediction_bp)
    app.register_blueprint(auth_bp)
    register_error_handlers(app)

    @app.after_request
    def preserve_legacy_frontend_cors(response):
        # Keep the prior FastAPI development frontend integration while the new UI is same-origin.
        if request.headers.get("Origin") == app.config["LEGACY_CORS_ORIGIN"]:
            response.headers["Access-Control-Allow-Origin"] = app.config["LEGACY_CORS_ORIGIN"]
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
            response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-CSRF-Token"
            response.headers.add("Vary", "Origin")
        return response

    initialize_database(app.config["DATABASE_PATH"])
    return app
