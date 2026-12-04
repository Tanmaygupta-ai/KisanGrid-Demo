"""Recommendation and yield prediction endpoints."""

from flask import Blueprint, current_app, jsonify

from backend.services.auth_service import save_recommendation
from backend.services.recommendation_service import recommend
from backend.services.yield_service import predict_yield
from backend.utils.auth import current_user, require_csrf
from backend.utils.validators import finite_number, json_object, required_text


prediction_bp = Blueprint("prediction", __name__, url_prefix="/api")


@prediction_bp.post("/predict")
@prediction_bp.post("/recommend")
def prediction():
    require_csrf()
    body = json_object()
    result = recommend(
        current_app.extensions["kisanmitra"],
        required_text(body, "state"),
        required_text(body, "district"),
        required_text(body, "season"),
    )
    user = current_user()
    if user is not None:
        history_id = save_recommendation(
            current_app.config["DATABASE_PATH"],
            user["id"],
            {key: result["context"][key] for key in ("state", "district", "season")},
            result,
        )
        result["history_id"] = history_id
    return jsonify({"status": "success", "data": result})


@prediction_bp.post("/yield")
@prediction_bp.post("/yield-predict")
def yield_prediction():
    body = json_object()
    result = predict_yield(
        current_app.extensions["kisanmitra"],
        required_text(body, "state"),
        required_text(body, "district"),
        required_text(body, "season"),
        required_text(body, "crop"),
        finite_number(body, "area_hectares", 0.1, 1000),
        finite_number(body, "rainfall_mm", 50, 6000),
        body.get("rainfall_scenario", "Theek (normal)"),
        body.get("fertilizer_scenario", "Recommended jitna"),
    )
    return jsonify({"status": "success", "data": result})
