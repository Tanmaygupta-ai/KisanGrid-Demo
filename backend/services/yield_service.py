"""Yield prediction using the repository's saved preprocessing pipeline."""

import numpy as np
import pandas as pd

from backend.services.data_store import DataStore
from backend.utils.errors import APIError


RAIN_FACTORS = {"Kam (below normal)": 0.85, "Theek (normal)": 1.0, "Zyada (above normal)": 1.0}
FERTILIZER_FACTORS = {
    "Kam (less than recommended)": 0.85,
    "Recommended jitna": 1.0,
    "Zyada (more than recommended)": 1.0,
}


def predict_yield(store: DataStore, state: str, district: str, season: str, crop: str,
                  area_ha: float, rainfall_mm: float, rainfall_scenario: str,
                  fertilizer_scenario: str) -> dict:
    if store.yield_model is None:
        raise APIError("The saved yield prediction pipeline could not be loaded.", 503, "model_unavailable")
    state, district, season, crop = store.yield_context(state, district, season, crop)
    if rainfall_scenario not in RAIN_FACTORS:
        raise APIError("Unknown rainfall scenario.", 422, "validation_error", {"rainfall_scenario": list(RAIN_FACTORS)})
    if fertilizer_scenario not in FERTILIZER_FACTORS:
        raise APIError("Unknown fertilizer scenario.", 422, "validation_error", {"fertilizer_scenario": list(FERTILIZER_FACTORS)})

    features = pd.DataFrame([{
        "State": state,
        "District": district,
        "Season": season,
        "Crop": crop,
        "Rainfall": rainfall_mm,
    }], columns=["State", "District", "Season", "Crop", "Rainfall"])
    base_yield = float(np.expm1(store.yield_model.predict(features)[0]))
    adjusted_yield = base_yield * RAIN_FACTORS[rainfall_scenario] * FERTILIZER_FACTORS[fertilizer_scenario]

    history = store.historical_yield_data.loc[
        (store.historical_yield_data["State"] == state)
        & (store.historical_yield_data["District"] == district)
        & (store.historical_yield_data["Crop"] == crop)
    ]
    historical_average = float(history["Yield_q_ha"].mean()) if not history.empty else None
    delta_pct = ((adjusted_yield - historical_average) / historical_average * 100
                 if historical_average not in (None, 0) else None)

    normal_rain = float(store.rain_normal.get(state, 800))
    sensitivity = []
    for rainfall in np.linspace(max(50, normal_rain * 0.5), normal_rain * 1.6, 12):
        scenario_features = features.assign(Rainfall=float(rainfall))
        predicted = float(np.expm1(store.yield_model.predict(scenario_features)[0]))
        sensitivity.append({"rainfall_mm": round(float(rainfall)), "yield_quintals_ha": round(predicted, 3)})

    history_by_year = history.groupby("Crop_Year", as_index=False)["Yield_q_ha"].mean()
    weather = store.weather_for(state, season)
    weather_fit = store.weather_fit(crop, weather)
    price, cost, effort = store.prices(crop)
    revenue = adjusted_yield * price * area_ha if price is not None else None
    total_cost = cost * area_ha if cost is not None else None
    return {
        "context": {"state": state, "district": district, "season": season, "crop": crop},
        "area_hectares": area_ha,
        "rainfall_mm": rainfall_mm,
        "rainfall_scenario": rainfall_scenario,
        "fertilizer_scenario": fertilizer_scenario,
        "base_yield_quintals_ha": round(base_yield, 3),
        "predicted_yield_quintals_ha": round(adjusted_yield, 3),
        "production_quintals": round(adjusted_yield * area_ha, 3),
        "historical_average_quintals_ha": round(historical_average, 3) if historical_average is not None else None,
        "difference_from_historical_pct": round(delta_pct, 2) if delta_pct is not None else None,
        "economics": {
            "price_inr_quintal": price,
            "effort": effort,
            "revenue_inr": round(revenue, 2) if revenue is not None else None,
            "estimated_cost_inr": round(total_cost, 2) if total_cost is not None else None,
            "estimated_profit_or_loss_inr": round(revenue - total_cost, 2) if revenue is not None and total_cost is not None else None,
        },
        "weather": weather,
        "weather_assessment": weather_fit,
        "rainfall_sensitivity": sensitivity,
        "historical_yield_by_year": [
            {"year": int(row.Crop_Year), "yield_quintals_ha": round(float(row.Yield_q_ha), 3)}
            for row in history_by_year.itertuples(index=False)
        ],
        "model": {"name": "RandomForestRegressor pipeline", "probability_supported": False, "confidence_scores": None},
    }
