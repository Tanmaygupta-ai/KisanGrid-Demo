"""Page, health, options, weather, and dashboard routes."""

from contextlib import closing

from flask import Blueprint, current_app, jsonify, render_template, request

from backend.services.auth_service import connect
from backend.services.dashboard_service import dashboard
from backend.services.recommendation_service import weather_report
from backend.services.yield_service import FERTILIZER_FACTORS, RAIN_FACTORS
from backend.utils.errors import APIError


main_bp = Blueprint("main", __name__)


@main_bp.get("/")
def home():
    return render_template("index.html")


@main_bp.get("/health")
@main_bp.get("/api/health")
def health():
    resources = current_app.extensions["kisanmitra"]
    model_health = resources.health()
    try:
        with closing(connect(current_app.config["DATABASE_PATH"])) as connection:
            connection.execute("SELECT 1").fetchone()
        database_ok = True
    except Exception:
        current_app.logger.exception("Health check could not connect to SQLite")
        database_ok = False
    healthy = database_ok and model_health["recommendation_model_loaded"] and model_health["yield_model_loaded"]
    body = {
        "status": "ok" if healthy else "degraded",
        "message": "KisanGrid Flask backend is ready." if healthy else "One or more resources are unavailable.",
        "database_connected": database_ok,
        "models": model_health,
    }
    return jsonify(body), 200 if healthy else 503


@main_bp.get("/api/options")
def options():
    resources = current_app.extensions["kisanmitra"]
    workflow = request.args.get("workflow", "recommend").strip().lower()
    state_value = request.args.get("state")
    district_value = request.args.get("district")
    if workflow == "weather":
        frame = resources.weather
        states = sorted(frame["State"].dropna().unique().tolist())
        state = resources._case_match(state_value, states, "state") if state_value else None
        seasons = sorted(frame.loc[frame["State"] == state, "Season"].dropna().unique().tolist()) if state else []
        return jsonify({"status": "success", "data": {"workflow": workflow, "states": states, "seasons": seasons}})
    if workflow == "yield":
        frame = resources.historical_yield_data
        states = sorted(frame["State"].dropna().unique().tolist())
        state = resources._case_match(state_value, states, "state") if state_value else None
        districts = sorted(frame.loc[frame["State"] == state, "District"].dropna().unique().tolist()) if state else []
        district = resources._case_match(district_value, districts, "district") if district_value and districts else None
        scoped = frame.loc[(frame["State"] == state) & (frame["District"] == district)] if district else frame.iloc[0:0]
        seasons = sorted(scoped["Season"].dropna().unique().tolist())
        season_value = request.args.get("season")
        season = resources._case_match(season_value, seasons, "season") if season_value and seasons else None
        crops = sorted(scoped.loc[scoped["Season"] == season, "Crop"].dropna().unique().tolist()) if season else []
        return jsonify({
            "status": "success", "data": {"workflow": workflow, "states": states, "districts": districts,
                "seasons": seasons, "crops": crops, "rainfall_scenarios": list(RAIN_FACTORS),
                "fertilizer_scenarios": list(FERTILIZER_FACTORS),
                "normal_rainfall_mm": resources.rain_normal.get(state) if state else None}
        })

    if workflow != "recommend":
        raise APIError("'workflow' must be 'recommend' or 'yield'.", 422, "validation_error")
    frame = resources.yield_data
    states = sorted(frame["State"].dropna().unique().tolist())
    state = resources._case_match(state_value, states, "state") if state_value else None
    districts = sorted(frame.loc[frame["State"] == state, "District"].dropna().unique().tolist()) if state else []
    district = resources._case_match(district_value, districts, "district") if district_value and districts else None
    scoped = frame.loc[(frame["State"] == state) & (frame["District"] == district)] if district else frame.iloc[0:0]
    seasons = sorted(scoped["Season"].dropna().unique().tolist())
    return jsonify({"status": "success", "data": {
        "workflow": workflow, "states": states, "districts": districts, "seasons": seasons,
    }})


@main_bp.get("/api/weather")
def weather():
    resources = current_app.extensions["kisanmitra"]
    state = request.args.get("state", "")
    season = request.args.get("season", "")
    if not state or not season:
        raise APIError("Both 'state' and 'season' query parameters are required.", 422, "validation_error")
    return jsonify({"status": "success", "data": weather_report(resources, state, season)})


@main_bp.get("/api/crop-history")
def crop_history():
    resources = current_app.extensions["kisanmitra"]
    state, district, season, crop = (request.args.get(key, "") for key in ("state", "district", "season", "crop"))
    state, district, season = resources.recommendation_location(state, district, season)
    frame = resources.yield_data
    choices = sorted(frame.loc[
        (frame["State"] == state) & (frame["District"] == district) & (frame["Season"] == season), "Crop"
    ].unique())
    crop = resources._case_match(crop, choices, "crop")
    rows = frame.loc[
        (frame["State"] == state) & (frame["District"] == district)
        & (frame["Season"] == season) & (frame["Crop"] == crop)
    ].sort_values("Crop_Year")
    return jsonify({"status": "success", "data": {
        "crop": crop,
        "history": [{"year": int(row.Crop_Year), "yield_t_ha": round(float(row.Yield), 3)} for row in rows.itertuples()],
    }})


@main_bp.get("/api/dashboard")
def project_dashboard():
    resources = current_app.extensions["kisanmitra"]
    return jsonify({"status": "success", "data": dashboard(resources)})
