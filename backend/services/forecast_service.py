"""3-Day Water Quality Forecasting (WQF) service (30-day lookback -> 3-day horizon).

Loads the trained Ridge regression model and StandardScalers from:
    Software/Model Training/pipeline/forecast/wqf_ridge_model.joblib
    Software/Model Training/pipeline/forecast/wqf_scaler_X.joblib
    Software/Model Training/pipeline/forecast/wqf_scaler_y.joblib

Uses daily averages from SQLite when available, and gracefully pads with the
historical baseline CSV when fewer than 30 distinct days have been collected yet.
"""

import logging
from datetime import date, datetime, timedelta
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

logger = logging.getLogger("forecast_service")

BACKEND_DIR = Path(__file__).resolve().parents[1]
FORECAST_DIR = BACKEND_DIR / "models" / "forecast"
DEFAULT_BASELINE_CSV = FORECAST_DIR / "water_quality_5parameters_daily.csv"

LOOKBACK = 30
HORIZON = 3
TARGET_COLS = ["pH", "TEMP_C", "DO_mg_L", "TDS_mg_L", "Turbidity_NTU"]
FEATURE_COLS = TARGET_COLS + ["doy_sin", "doy_cos"]


class ForecastService:
    def __init__(
        self,
        model_dir: Path = FORECAST_DIR,
        baseline_csv: Path = DEFAULT_BASELINE_CSV,
    ) -> None:
        self.model_dir = Path(model_dir)
        self.baseline_csv = Path(baseline_csv)
        self.model = None
        self.scaler_x = None
        self.scaler_y = None
        self.baseline_tail = None
        self.load_error: str | None = None

    def load(self) -> bool:
        model_path = self.model_dir / "wqf_ridge_model.joblib"
        sx_path = self.model_dir / "wqf_scaler_X.joblib"
        sy_path = self.model_dir / "wqf_scaler_y.joblib"

        for p in (model_path, sx_path, sy_path):
            if not p.exists():
                self.load_error = f"Forecast artifact not found: {p}"
                logger.warning(self.load_error)
                return False

        try:
            self.model = joblib.load(model_path)
            self.scaler_x = joblib.load(sx_path)
            self.scaler_y = joblib.load(sy_path)
            self.load_error = None
            logger.info("Loaded WQF 30-to-3 Ridge forecasting model.")
        except Exception as exc:
            self.model = None
            self.load_error = f"Failed to load WQF model: {exc}"
            logger.exception("Failed to load WQF model")
            return False

        # Preload the last 30 rows of the historical dataset as fallback/padding baseline.
        if self.baseline_csv.exists():
            try:
                df = pd.read_csv(self.baseline_csv, usecols=["obs_date"] + TARGET_COLS)
                df["obs_date"] = pd.to_datetime(df["obs_date"])
                df = df.sort_values("obs_date").tail(LOOKBACK).reset_index(drop=True)
                self.baseline_tail = df
                logger.info("Loaded %d baseline days from %s", len(df), self.baseline_csv.name)
            except Exception as exc:
                logger.warning("Could not load baseline CSV (%s): %s", self.baseline_csv, exc)
                self.baseline_tail = None

        return True

    @property
    def is_ready(self) -> bool:
        return self.model is not None and self.scaler_x is not None and self.scaler_y is not None

    def _build_window(
        self,
        daily_rows: list[dict],
    ) -> tuple[pd.DataFrame, str, int]:
        """Assemble a 30-day chronological DataFrame ending on the latest date."""
        db_days = len(daily_rows)

        if db_days >= LOOKBACK:
            window_df = pd.DataFrame(daily_rows[-LOOKBACK:])
            window_df["obs_date"] = pd.to_datetime(window_df["obs_date"])
            return window_df[["obs_date"] + TARGET_COLS].reset_index(drop=True), "database", LOOKBACK

        if db_days > 0:
            db_df = pd.DataFrame(daily_rows)
            db_df["obs_date"] = pd.to_datetime(db_df["obs_date"])
            # Fill any missing DO values with scaler mean if DO model wasn't active on some rows
            for i, col in enumerate(TARGET_COLS):
                if db_df[col].isna().any():
                    db_df[col] = db_df[col].fillna(float(self.scaler_y.mean_[i]))

            needed = LOOKBACK - db_days
            earliest_date = db_df["obs_date"].iloc[0]
            pad_dates = [earliest_date - timedelta(days=needed - i) for i in range(needed)]

            if self.baseline_tail is not None and len(self.baseline_tail) >= needed:
                pad_df = self.baseline_tail.tail(needed)[TARGET_COLS].copy().reset_index(drop=True)
                pad_df.insert(0, "obs_date", pd.to_datetime(pad_dates))
                source = "hybrid_db_and_historical"
            else:
                first_row = db_df[TARGET_COLS].iloc[0].to_dict()
                pad_df = pd.DataFrame([first_row] * needed)
                pad_df.insert(0, "obs_date", pd.to_datetime(pad_dates))
                source = "hybrid_db_and_padded"

            window_df = pd.concat(
                [pad_df[["obs_date"] + TARGET_COLS], db_df[["obs_date"] + TARGET_COLS]],
                ignore_index=True,
            )
            return window_df, source, db_days

        # 0 days in DB -> use historical baseline shifted to end today
        today = pd.Timestamp(date.today())
        dates = [today - timedelta(days=LOOKBACK - 1 - i) for i in range(LOOKBACK)]
        if self.baseline_tail is not None and len(self.baseline_tail) == LOOKBACK:
            window_df = self.baseline_tail[TARGET_COLS].copy().reset_index(drop=True)
            window_df.insert(0, "obs_date", pd.to_datetime(dates))
        else:
            means = {col: float(self.scaler_y.mean_[i]) for i, col in enumerate(TARGET_COLS)}
            window_df = pd.DataFrame([means] * LOOKBACK)
            window_df.insert(0, "obs_date", pd.to_datetime(dates))

        return window_df, "historical_baseline", 0

    def forecast(self, daily_rows: list[dict]) -> dict:
        """Run the 30-to-3 Ridge forecast and return structured JSON."""
        if not self.is_ready:
            raise RuntimeError(self.load_error or "WQF forecasting model is not loaded.")

        window_df, source, db_days_used = self._build_window(daily_rows)

        # Match training preprocessing: 7-day rolling smoothing on pH + cyclical day-of-year
        feat_df = window_df.copy()
        feat_df["pH"] = feat_df["pH"].rolling(window=7, min_periods=1).mean()
        doy = feat_df["obs_date"].dt.dayofyear
        feat_df["doy_sin"] = np.sin(2.0 * np.pi * doy / 365.25)
        feat_df["doy_cos"] = np.cos(2.0 * np.pi * doy / 365.25)

        x_scaled = self.scaler_x.transform(feat_df[FEATURE_COLS])  # (30, 7)
        x_flat = x_scaled.reshape(1, -1)  # (1, 210)

        pred_scaled = self.model.predict(x_flat).reshape(HORIZON, len(TARGET_COLS))
        pred_real = self.scaler_y.inverse_transform(pred_scaled)  # (3, 5)

        base_date = window_df["obs_date"].iloc[-1]
        forecast_days = []
        for idx in range(HORIZON):
            target_date = (base_date + timedelta(days=idx + 1)).strftime("%Y-%m-%d")
            ph_val, temp_val, do_val, tds_val, turb_val = pred_real[idx]
            forecast_days.append(
                {
                    "day_ahead": idx + 1,
                    "date": target_date,
                    "pH": round(float(np.clip(ph_val, 0.0, 14.0)), 3),
                    "TEMP": round(float(temp_val), 3),
                    "DO": round(float(max(0.0, do_val)), 3),
                    "TDS": round(float(max(0.0, tds_val)), 2),
                    "TURB": round(float(max(0.0, turb_val)), 2),
                }
            )

        history_window = [
            {
                "date": row["obs_date"].strftime("%Y-%m-%d"),
                "pH": round(float(row["pH"]), 3),
                "TEMP": round(float(row["TEMP_C"]), 3),
                "DO": round(float(row["DO_mg_L"]), 3),
                "TDS": round(float(row["TDS_mg_L"]), 2),
                "TURB": round(float(row["Turbidity_NTU"]), 2),
            }
            for _, row in window_df.iterrows()
        ]

        return {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "base_date": base_date.strftime("%Y-%m-%d"),
            "source": source,
            "lookback_days": LOOKBACK,
            "horizon_days": HORIZON,
            "db_days_used": db_days_used,
            "padded_days": LOOKBACK - db_days_used,
            "forecast": forecast_days,
            "history_window": history_window,
        }
