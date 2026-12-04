"""Dataset and project statistics based on the existing project data."""

from backend.services.data_store import DataStore


def dashboard(store: DataStore) -> dict:
    data = store.yield_data
    state_counts = data.groupby("State")["District"].nunique().sort_values(ascending=False).head(12)
    crop_average = data.groupby("Crop")["Yield"].mean().sort_values(ascending=False)
    crop_records = data["Crop"].value_counts()
    year_yield = data.groupby("Crop_Year")["Yield"].mean()
    year_records = data.groupby("Crop_Year").size()
    reference = store.reference.reset_index().dropna(subset=["Price", "Cost"])
    return {
        "reported_model_metrics": {
            "r_squared": 0.95,
            "mean_absolute_error_t_ha": 0.97,
            "performance_label_accuracy_pct": 70.9,
            "random_baseline_pct": 33,
            "source": "Existing README project summary",
        },
        "dataset": {
            "records": int(len(data)),
            "states": int(data["State"].nunique()),
            "districts": int(data["District"].nunique()),
            "crops": int(data["Crop"].nunique()),
            "year_min": int(data["Crop_Year"].min()),
            "year_max": int(data["Crop_Year"].max()),
        },
        "average_yield_by_crop": [{"crop": str(k), "yield_t_ha": round(float(v), 3)} for k, v in crop_average.items()],
        "records_by_crop": [{"crop": str(k), "records": int(v)} for k, v in crop_records.items()],
        "average_yield_by_year": [{"year": int(k), "yield_t_ha": round(float(v), 3)} for k, v in year_yield.items()],
        "records_by_year": [{"year": int(k), "records": int(v)} for k, v in year_records.items()],
        "records_by_season": [{"season": str(k), "records": int(v)} for k, v in data["Season"].value_counts().items()],
        "districts_by_state": [{"state": str(k), "districts": int(v)} for k, v in state_counts.items()],
        "price_cost_reference": [
            {"crop": str(row.Crop), "price_inr_quintal": float(row.Price), "cost_inr_ha": float(row.Cost), "effort": str(row.Effort)}
            for row in reference.itertuples(index=False)
        ],
    }
