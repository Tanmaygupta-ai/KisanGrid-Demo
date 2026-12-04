"""Read-only, process-local data and model resources."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import joblib
import pandas as pd


ALIASES = {
    "andaman and nicobar island": "andaman and nicobar islands",
    "laddak": "ladakh",
    "laddakh": "ladakh",
    "the dadra and nagar haveli": "dadra and nagar haveli",
}

LOW_CONFIDENCE_CROPS = {
    "Cardamom", "Black Pepper", "Cashewnut", "Niger Seed", "Castor Seed",
    "Sesamum", "Tobacco", "Safflower", "Dry Chillies",
}

EXTRA_REFERENCE = {
    "Arecanut": (45000, 150000, "High"), "Cashewnut": (12000, 60000, "Medium"),
    "Black Pepper": (50000, 150000, "High"), "Cardamom": (120000, 250000, "High"),
    "Cowpea(Lobia)": (5500, 22000, "Low"), "Guar Seed": (5500, 20000, "Low"),
    "Horse-Gram": (5000, 18000, "Low"), "Khesari": (4000, 18000, "Low"),
    "Moth": (6000, 18000, "Low"), "Tobacco": (15000, 80000, "High"),
}

IDEAL_WEATHER = {
    "Rice": (20, 35, 600), "Wheat": (10, 25, 100), "Maize": (18, 32, 300), "Gram": (15, 30, 60),
    "Rapeseed &Mustard": (10, 25, 60), "Groundnut": (22, 32, 300), "Soyabean": (20, 32, 400),
    "Sugarcane": (20, 35, 800), "Potato": (10, 25, 100), "Onion": (13, 30, 100),
    "Bajra": (25, 35, 250), "Jowar": (25, 35, 300), "Ragi": (20, 32, 300), "Barley": (10, 25, 80),
    "Urad": (22, 35, 300), "Moong(Green Gram)": (22, 35, 300), "Masoor": (10, 25, 60),
    "Arhar/Tur": (20, 35, 400), "Sunflower": (20, 32, 250), "Sesamum": (22, 35, 250),
    "Safflower": (15, 30, 100), "Niger Seed": (18, 30, 300), "Castor Seed": (20, 35, 300),
    "Linseed": (10, 25, 80), "Garlic": (10, 25, 100), "Ginger": (20, 32, 600),
    "Turmeric": (20, 32, 600), "Dry Chillies": (20, 32, 400), "Coriander": (15, 28, 100),
    "Sweet Potato": (20, 32, 400), "Tapioca": (22, 35, 600), "Banana": (20, 35, 800),
    "Arecanut": (20, 32, 1000), "Cashewnut": (22, 35, 600), "Black Pepper": (20, 32, 1000),
    "Cardamom": (15, 28, 1000), "Cowpea(Lobia)": (22, 35, 300), "Guar Seed": (25, 35, 250),
    "Horse-Gram": (22, 35, 250), "Khesari": (12, 28, 100), "Moth": (25, 38, 150),
    "Tobacco": (18, 32, 300),
}


def normalize(value) -> str:
    text = str(value).strip().lower()
    return ALIASES.get(text, text)


@dataclass
class DataStore:
    yield_data: pd.DataFrame
    reference: pd.DataFrame
    weather: pd.DataFrame
    historical_yield_data: pd.DataFrame
    rain_normal: dict
    recommendation_model: object | None
    yield_model: object | None
    recommendation_error: str | None = None
    yield_error: str | None = None

    @classmethod
    def load(cls, project_root: Path) -> "DataStore":
        root = Path(project_root)
        data = pd.read_csv(root / "final_data.csv")
        reference = pd.read_csv(root / "crop_reference.csv").set_index("Crop")
        weather = pd.read_csv(root / "state_weather.csv")
        historical = pd.read_csv(root / "data" / "clean_yield_data.csv")
        rain_frame = pd.read_csv(root / "data" / "rain_normal.csv").set_index("State")
        rain_normal = {normalize(k): float(v) for k, v in rain_frame["Rain_normal"].items()}
        weather["_state_norm"] = weather["State"].map(normalize)

        try:
            recommendation_model = joblib.load(root / "final_model.pkl")
            recommendation_error = None
        except Exception as error:  # Keep the yield feature usable if LightGBM is unavailable.
            recommendation_model = None
            recommendation_error = str(error)
        try:
            yield_model = joblib.load(root / "models" / "yield_model.pkl")
            yield_error = None
        except Exception as error:
            yield_model = None
            yield_error = str(error)

        return cls(
            data, reference, weather, historical, rain_normal,
            recommendation_model, yield_model, recommendation_error, yield_error,
        )

    @property
    def recommendation_categories(self) -> dict:
        return {column: sorted(self.yield_data[column].dropna().unique())
                for column in ["State", "District", "Crop", "Season"]}

    @property
    def crop_yield_quantiles(self) -> pd.DataFrame:
        quantiles = self.yield_data.groupby("Crop")["Yield"].quantile([0.30, 0.60]).unstack()
        quantiles.columns = ["low", "high"]
        return quantiles

    @staticmethod
    def _case_match(value, choices, field: str):
        if not isinstance(value, str) or not value.strip():
            from backend.utils.errors import APIError
            raise APIError(f"'{field}' is required and must be text.", 422, "validation_error", {field: "required"})
        wanted = normalize(value)
        for choice in choices:
            if normalize(choice) == wanted:
                return choice
        from backend.utils.errors import APIError
        raise APIError(f"Unknown {field}: {value}.", 422, "validation_error", {field: "unknown value"})

    def recommendation_location(self, state, district, season):
        state = self._case_match(state, sorted(self.yield_data["State"].unique()), "state")
        districts = sorted(self.yield_data.loc[self.yield_data["State"] == state, "District"].unique())
        district = self._case_match(district, districts, "district")
        seasons = sorted(self.yield_data.loc[
            (self.yield_data["State"] == state) & (self.yield_data["District"] == district), "Season"
        ].unique())
        season = self._case_match(season, seasons, "season")
        return state, district, season

    def yield_context(self, state, district, season, crop):
        data = self.historical_yield_data
        state = self._case_match(state, sorted(data["State"].unique()), "state")
        districts = sorted(data.loc[data["State"] == state, "District"].unique())
        district = self._case_match(district, districts, "district")
        seasons = sorted(data.loc[(data["State"] == state) & (data["District"] == district), "Season"].unique())
        season = self._case_match(season, seasons, "season")
        crops = sorted(data.loc[
            (data["State"] == state) & (data["District"] == district) & (data["Season"] == season), "Crop"
        ].unique())
        crop = self._case_match(crop, crops, "crop")
        return state, district, season, crop

    def prices(self, crop: str):
        for name in self.reference.index:
            if name.casefold() == crop.casefold() and pd.notna(self.reference.loc[name, "Price"]):
                row = self.reference.loc[name]
                return float(row["Price"]), float(row["Cost"]), str(row["Effort"])
        for name, values in EXTRA_REFERENCE.items():
            if name.casefold() == crop.casefold():
                return values
        return None, None, "N/A"

    def weather_for(self, state: str, season: str):
        rows = self.weather.loc[
            (self.weather["_state_norm"] == normalize(state))
            & (self.weather["Season"].str.casefold() == season.casefold())
        ]
        if rows.empty:
            return None
        row = rows.iloc[0]
        return {"temperature_c": float(row["Temp"]), "rainfall_mm": float(row["Rain"]), "humidity_pct": float(row["Humidity"])}

    @staticmethod
    def weather_fit(crop: str, weather: dict | None):
        limits = next((limits for name, limits in IDEAL_WEATHER.items() if name.casefold() == crop.casefold()), None)
        if weather is None or limits is None:
            return None
        tmin, tmax, rain_min = limits
        temperature_ok = tmin <= weather["temperature_c"] <= tmax
        rain_ok = weather["rainfall_mm"] >= rain_min
        fit = ["Poor", "Moderate", "Good"][int(temperature_ok) + int(rain_ok)]
        return {
            "fit": fit,
            "ideal_temperature_c": [tmin, tmax],
            "minimum_rainfall_mm": rain_min,
            "temperature_ok": temperature_ok,
            "rainfall_ok": rain_ok,
        }

    def health(self):
        return {
            "recommendation_model_loaded": self.recommendation_model is not None,
            "yield_model_loaded": self.yield_model is not None,
            "recommendation_model_error": self.recommendation_error,
            "yield_model_error": self.yield_error,
            "dataset_records": int(len(self.yield_data)),
        }
