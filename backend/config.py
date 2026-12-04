"""Environment-backed Flask configuration."""

import os
from datetime import timedelta

from dotenv import load_dotenv

load_dotenv()


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY")
    APP_ENV = os.environ.get("KISANMITRA_ENV", "development").lower()
    LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO")
    LEGACY_CORS_ORIGIN = os.environ.get("LEGACY_CORS_ORIGIN", "http://localhost:5173")
    AUTH_COOKIE_NAME = "kisanmitra_auth"
    AUTH_COOKIE_SECURE = os.environ.get("AUTH_COOKIE_SECURE", "false").lower() == "true"
    AUTH_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_NAME = "kisanmitra_csrf"
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = os.environ.get("SESSION_COOKIE_SECURE", "false").lower() == "true"
    PERMANENT_SESSION_LIFETIME = timedelta(days=7)
    JSON_SORT_KEYS = False
