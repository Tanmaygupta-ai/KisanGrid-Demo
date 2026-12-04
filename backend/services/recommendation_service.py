"""Crop recommendation and weather explorer business logic."""

import pandas as pd

from backend.services.data_store import DataStore, IDEAL_WEATHER, LOW_CONFIDENCE_CROPS
from backend.utils.errors import APIError


def recommend(store: DataStore, state: str, district: str, season: str) -> dict:
    if store.recommendation_model is None:
        raise APIError("The LightGBM recommendation model could not be loaded.", 503, "model_unavailable")
    state, district, season = store.recommendation_location(state, district, season)
    subset = store.yield_data.loc[
        (store.yield_data["State"] == state)
        & (store.yield_data["District"] == district)
        & (store.yield_data["Season"] == season)
    ]
    if subset.empty:
        return {
            "context": {"state": state, "district": district, "season": season},
            "predicted_crop": None,
            "top_recommendations": [],
            "recommendations": [],
            "model": {
                "name": "LightGBM regressor", "probability_supported": False,
                "confidence_scores": None,
                "confidence_note": "The saved model is a regressor and has no predict_proba method.",
            },
        }

    categories = store.recommendation_categories
    thresholds = store.crop_yield_quantiles
    next_year = int(store.yield_data["Crop_Year"].max()) + 1
    weather = store.weather_for(state, season)
    results = []
    for crop, history in subset.groupby("Crop"):
        history = history.sort_values("Crop_Year")
        # Preserve the fitted LightGBM model's seven feature names and ordering.
        features = pd.DataFrame([{
            "State": state,
            "District": district,
            "Crop": crop,
            "Season": season,
            "Crop_Year": next_year,
            "Prev_Yield": float(history["Yield"].iloc[-1]),
            "Prev3_Avg": float(history["Yield"].tail(3).mean()),
        }])
        for column in ["State", "District", "Crop", "Season"]:
            features[column] = pd.Categorical(features[column], categories=categories[column])
        predicted_yield = float(store.recommendation_model.predict(features)[0])
        if predicted_yield <= thresholds.loc[crop, "low"]:
            performance = "Low"
        elif predicted_yield <= thresholds.loc[crop, "high"]:
            performance = "Medium"
        else:
            performance = "High"

        price, cost, effort = store.prices(crop)
        revenue = round(predicted_yield * 10 * price) if price is not None else None
        profit = round(revenue - cost) if revenue is not None else None
        weather_fit = store.weather_fit(crop, weather)
        results.append({
            "crop": str(crop),
            "performance": performance,
            "predicted_yield_t_ha": round(predicted_yield, 2),
            "effort": effort,
            "weather_fit": weather_fit["fit"] if weather_fit else "N/A",
            "profit_or_loss": "N/A" if profit is None else ("Profit" if profit > 0 else "Loss"),
            "estimated_profit_inr_ha": profit,
            "revenue_inr_ha": revenue,
            "price_inr_quintal": price,
            "cost_inr_ha": cost,
            # This is the legacy weaker-crop flag, not a probability or confidence score.
            "reliability_flag": "Low" if crop in LOW_CONFIDENCE_CROPS else "OK",
            "weather_assessment": weather_fit,
        })
    results.sort(key=lambda row: (row["estimated_profit_inr_ha"] is None, -(row["estimated_profit_inr_ha"] or 0)))
    return {
        "context": {"state": state, "district": district, "season": season, "prediction_year": next_year},
        "weather": weather,
        "predicted_crop": results[0]["crop"] if results else None,
        "top_recommendations": results[:5],
        "recommendations": results,
        "model": {
            "name": "LightGBM regressor",
            "probability_supported": False,
            "confidence_scores": None,
            "confidence_note": "The saved model is a regressor and has no predict_proba method. The reliability flag marks crops already identified as weaker in the existing app; it is not a probability.",
        },
    }


def weather_report(store: DataStore, state: str, season: str) -> dict:
    states = sorted(store.weather["State"].unique())
    state = store._case_match(state, states, "state")
    seasons = sorted(store.weather.loc[store.weather["State"] == state, "Season"].unique())
    season = store._case_match(season, seasons, "season")
    weather = store.weather_for(state, season)
    fits = []
    for crop in IDEAL_WEATHER:
        assessment = store.weather_fit(crop, weather)
        fits.append({"crop": crop, **assessment})
    fits.sort(key=lambda row: ({"Good": 0, "Moderate": 1, "Poor": 2}[row["fit"]], row["crop"]))
    season_comparison = store.weather.loc[store.weather["State"] == state, ["Season", "Temp", "Rain", "Humidity"]].rename(
        columns={"Temp": "temperature_c", "Rain": "rainfall_mm", "Humidity": "humidity_pct"}
    ).to_dict("records")
    state_comparison = store.weather.loc[store.weather["Season"] == season, ["State", "Temp", "Rain", "Humidity"]].rename(
        columns={"Temp": "temperature_c", "Rain": "rainfall_mm", "Humidity": "humidity_pct"}
    ).sort_values("rainfall_mm", ascending=False).to_dict("records")
    counts = {key: sum(row["fit"] == key for row in fits) for key in ["Good", "Moderate", "Poor"]}
    return {"state": state, "season": season, "weather": weather, "fit_counts": counts,
            "crop_fits": fits, "season_comparison": season_comparison, "state_comparison": state_comparison}
