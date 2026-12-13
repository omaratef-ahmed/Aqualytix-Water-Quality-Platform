"""Dissolved Oxygen (DO) soft-sensor prediction service.

Loads the trained model and site configuration from:
    Software/Model Training/DO_prediction/best_model_with_site.joblib
    Software/Model Training/DO_prediction/do_site_config.json
"""

import json
import logging
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

logger = logging.getLogger("do_service")

BACKEND_DIR = Path(__file__).resolve().parents[1]
DO_DIR = BACKEND_DIR / "models" / "do"
DEFAULT_MODEL_PATH = DO_DIR / "best_model_with_site.joblib"
DEFAULT_CONFIG_PATH = DO_DIR / "do_site_config.json"


class DOService:
    def __init__(
        self,
        model_path: Path = DEFAULT_MODEL_PATH,
        config_path: Path = DEFAULT_CONFIG_PATH,
    ) -> None:
        self.model_path = Path(model_path)
        self.config_path = Path(config_path)
        self.model = None
        self.config = {}
        self.load_error: str | None = None

    def load(self) -> bool:
        if not self.model_path.exists():
            self.load_error = f"DO model not found at: {self.model_path}"
            logger.warning(self.load_error)
            return False
        if not self.config_path.exists():
            self.load_error = f"DO config not found at: {self.config_path}"
            logger.warning(self.load_error)
            return False

        try:
            self.model = joblib.load(self.model_path)
            with self.config_path.open("r", encoding="utf-8") as f:
                self.config = json.load(f)
            self.load_error = None
            logger.info("Loaded DO soft-sensor model from %s", self.model_path.name)
            return True
        except Exception as exc:
            self.model = None
            self.load_error = f"Failed to load DO model: {exc}"
            logger.exception("Failed to load DO model")
            return False

    @property
    def is_ready(self) -> bool:
        return self.model is not None

    def predict(
        self,
        pH: float,
        temperature: float,
        obs_date: str,
        obs_time: str = "12:00:00",
    ) -> float | None:
        """Predict DO (mg/L) from pH, temperature (C), and RTC date/time."""
        if not self.is_ready:
            return None

        dt = pd.to_datetime(obs_date, errors="coerce")
        if pd.isna(dt):
            dt = pd.Timestamp.now()

        month = int(dt.month)
        doy = int(dt.dayofyear)

        parsed_time = pd.to_datetime(obs_time, format="%H:%M:%S", errors="coerce")
        hour = 12 if pd.isna(parsed_time) else int(parsed_time.hour)

        doy_sin = float(np.sin(2.0 * np.pi * doy / 365.25))
        doy_cos = float(np.cos(2.0 * np.pi * doy / 365.25))
        hour_sin = float(np.sin(2.0 * np.pi * hour / 24.0))
        hour_cos = float(np.cos(2.0 * np.pi * hour / 24.0))

        t = float(temperature)
        do_sat = 14.652 - 0.41022 * t + 0.007991 * (t**2) - 0.000077774 * (t**3)

        row = pd.DataFrame(
            [
                {
                    "pH": float(pH),
                    "temperature": t,
                    "DO_sat": do_sat,
                    "month": month,
                    "doy_sin": doy_sin,
                    "doy_cos": doy_cos,
                    "hour_sin": hour_sin,
                    "hour_cos": hour_cos,
                    "site_mean_DO": float(self.config.get("site_mean_DO", 8.0)),
                }
            ]
        )

        pred = float(self.model.predict(row)[0])
        return round(max(0.0, pred), 3)
