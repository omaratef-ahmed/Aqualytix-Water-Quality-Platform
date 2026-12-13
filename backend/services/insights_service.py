"""AI Insights service powered by Groq (wraps Software/groq_insights.py).

Automatically builds the 5 Aqualytix inputs from SQLite + WQF Forecast,
caches the latest Groq response in memory, and only regenerates when:
  - a new sensor cycle arrives, OR
  - a new photo analysis arrives, OR
  - the caller passes refresh=True.
"""

import logging
import os
import sys
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv

logger = logging.getLogger("insights_service")

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

ENV_PATH = BACKEND_DIR / ".env"


def build_active_alerts(latest_cycle: dict | None) -> list[dict]:
    """Generate simple rule-based alerts from the latest cycle readings and battery."""
    if not latest_cycle:
        return []

    avg = latest_cycle.get("average") or {}
    battery = latest_cycle.get("battery") or {}
    alerts = []

    ph = avg.get("pH")
    if ph is not None and (ph < 6.5 or ph > 8.5):
        alerts.append(
            {
                "parameter": "pH",
                "status": "WARNING",
                "message": f"pH is {ph} (outside normal 6.5 - 8.5 range)",
            }
        )

    turb = avg.get("TURB")
    if turb is not None and turb > 5.0:
        alerts.append(
            {
                "parameter": "Turbidity",
                "status": "WARNING",
                "message": f"Turbidity is {turb} NTU (elevated above 5 NTU)",
            }
        )

    tds = avg.get("TDS")
    if tds is not None and tds > 500.0:
        alerts.append(
            {
                "parameter": "TDS",
                "status": "WARNING",
                "message": f"TDS is {tds} ppm (elevated above 500 ppm)",
            }
        )

    do_val = avg.get("DO")
    if do_val is not None and do_val < 5.0:
        alerts.append(
            {
                "parameter": "DO",
                "status": "CRITICAL" if do_val < 3.0 else "WARNING",
                "message": f"Dissolved Oxygen is low at {do_val} mg/L (below 5 mg/L)",
            }
        )

    temp = avg.get("TEMP")
    if temp is not None and (temp > 32.0 or temp < 5.0):
        alerts.append(
            {
                "parameter": "TEMP",
                "status": "WARNING",
                "message": f"Water temperature is {temp} C (outside normal 5 - 32 C range)",
            }
        )

    batt_pct = battery.get("percent")
    if batt_pct is not None and batt_pct < 20:
        alerts.append(
            {
                "parameter": "Battery",
                "status": "WARNING",
                "message": f"Device battery is low at {batt_pct}% ({battery.get('voltage')} V)",
            }
        )

    return alerts


def build_historical_summary(recent_cycles: list[dict]) -> dict:
    """Build a compact trend summary from recent cycles (newest-first list)."""
    if not recent_cycles:
        return {"period": "No sensor cycles recorded yet", "cycles_count": 0}

    ordered = list(reversed(recent_cycles))  # oldest -> newest
    first = ordered[0]
    last = ordered[-1]

    summary = {
        "cycles_count": len(ordered),
        "from": first["recorded_at"],
        "to": last["recorded_at"],
    }

    for key in ("TEMP", "pH", "TURB", "TDS", "DO"):
        vals = [c["average"][key] for c in ordered if c["average"].get(key) is not None]
        if vals:
            summary[key] = {
                "start": vals[0],
                "latest": vals[-1],
                "min": round(min(vals), 3),
                "max": round(max(vals), 3),
            }

    return summary


class InsightsService:
    def __init__(self) -> None:
        self.api_key: str = ""
        self.load_error: str | None = None
        self._cached_insights: dict | None = None
        self._cached_at: str | None = None
        self._cache_key: tuple[int | None, int | None] | None = None

    def load(self) -> bool:
        load_dotenv(ENV_PATH, override=True)
        self.api_key = os.getenv("GROQ_API_KEY", "").strip()

        if not self.api_key or self.api_key == "PUT_YOUR_GROQ_API_KEY_HERE":
            self.load_error = f"Set GROQ_API_KEY in {ENV_PATH} to enable AI insights."
            logger.warning(self.load_error)
            return False

        self.load_error = None
        logger.info("Groq AI Insights service is configured and ready.")
        return True

    @property
    def is_ready(self) -> bool:
        return bool(self.api_key and self.api_key != "PUT_YOUR_GROQ_API_KEY_HERE")

    def invalidate_cache(self) -> None:
        """Clear cached insights so the next request regenerates fresh results."""
        self._cached_insights = None
        self._cached_at = None
        self._cache_key = None

    def get_insights(
        self,
        latest_cycle: dict | None,
        recent_cycles: list[dict],
        forecast_3days: list[dict] | None,
        latest_analysis: dict | None,
        refresh: bool = False,
    ) -> dict:
        """Return cached insights if data hasn't changed, otherwise call Groq."""
        if not self.is_ready:
            raise RuntimeError(self.load_error or "GROQ_API_KEY is not configured.")

        cycle_id = latest_cycle["id"] if latest_cycle else None
        analysis_id = latest_analysis["id"] if latest_analysis else None
        current_key = (cycle_id, analysis_id)

        if (
            not refresh
            and self._cached_insights is not None
            and self._cache_key == current_key
        ):
            return {
                "generated_at": self._cached_at,
                "cached": True,
                "based_on": {
                    "cycle_id": cycle_id,
                    "analysis_id": analysis_id,
                },
                "insights": self._cached_insights,
            }

        # Prepare the 5 structured inputs for groq_insights.get_aqualytix_insights
        current_readings = (
            latest_cycle["average"]
            if latest_cycle
            else {"note": "No live sensor cycle received yet"}
        )
        active_alerts = build_active_alerts(latest_cycle)
        historical_summary = build_historical_summary(recent_cycles)

        visual_detections = None
        if latest_analysis:
            visual_detections = {
                "analysis_id": latest_analysis["id"],
                "captured_at": latest_analysis["captured_at"],
                "total_count": latest_analysis["total_detections"],
                "detected_objects": [
                    f"{d['class_name']} (x{d['count']})"
                    for d in latest_analysis.get("detected_classes", [])
                ],
            }

        import groq_insights

        # Ensure groq_insights uses the latest key loaded from Software/.env
        groq_insights.GROQ_API_KEY = self.api_key
        groq_insights.GROQ_MODEL = os.getenv("GROQ_MODEL", groq_insights.GROQ_MODEL)

        result = groq_insights.get_aqualytix_insights(
            current_readings=current_readings,
            active_alerts=active_alerts,
            historical_summary=historical_summary,
            forecast_3days=forecast_3days or [],
            visual_detections=visual_detections,
        )

        generated_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        self._cached_insights = result
        self._cached_at = generated_at
        self._cache_key = current_key

        logger.info(
            "[INSIGHTS] Generated fresh Groq insights (cycle_id=%s, analysis_id=%s)",
            cycle_id,
            analysis_id,
        )

        return {
            "generated_at": generated_at,
            "cached": False,
            "based_on": {
                "cycle_id": cycle_id,
                "analysis_id": analysis_id,
            },
            "insights": result,
        }
