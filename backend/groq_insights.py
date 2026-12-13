import json
import os
from pathlib import Path

import requests
from dotenv import load_dotenv

# Load GROQ_API_KEY from backend/.env automatically
load_dotenv(Path(__file__).resolve().parent / ".env")

GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "PUT_YOUR_GROQ_API_KEY_HERE")
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")


def get_aqualytix_insights(
    current_readings,
    active_alerts,
    historical_summary,
    forecast_3days,
    visual_detections=None,
):
    system_prompt = (
        "You are an expert water quality AI assistant for the 'Aqualytix' monitoring platform. "
        "Your job is to interpret sensor readings, alerts, historical trends, ML forecasts, and underwater visual detections. "
        "NEVER invent or change numeric readings. Always respond ONLY with a valid JSON object matching the exact requested keys."
    )

    user_prompt = f"""
Analyze the following Aqualytix data and return a JSON object with this EXACT structure:
{{
  "home_status_insight": "1-2 clear sentences summarizing overall water quality right now.",
  "alert_recommendations": [
    {{
      "parameter": "Parameter name from active_alerts",
      "reason": "Short likely physical/environmental cause",
      "action": "Short practical action to fix or monitor it"
    }}
  ],
  "historical_trend_insight": "1-2 sentences explaining the recent trend in historical_summary.",
  "forecast_insight": "1-2 sentences interpreting the 3-day ML forecast (especially DO and temperature).",
  "preventive_tips": [
    "Actionable tip 1",
    "Actionable tip 2"
  ],
  "visual_analysis_insight": {{
    "risk_level": "Low, Moderate, or High",
    "environmental_impact": "1 sentence explaining the impact of the detected underwater debris (or clean status if 0 objects).",
    "recommended_action": "1 short practical action based on the visual detections."
  }}
}}

Rules:
- If active_alerts is empty, return "alert_recommendations": [].
- If visual_detections shows 0 objects or is null, set risk_level to "Low" and state the underwater feed appears clear.
- Keep every text concise and clear for a dashboard UI card.

Input Data:
- Current Readings (4 Physical Sensors + XGBoost Predicted DO): {json.dumps(current_readings)}
- Active Alerts: {json.dumps(active_alerts)}
- Historical Summary: {json.dumps(historical_summary)}
- 3-Day Ridge ML Forecast: {json.dumps(forecast_3days)}
- Underwater Visual Detections (ROV Camera): {json.dumps(visual_detections)}
"""

    headers = {
        "Authorization": f"Bearer {GROQ_API_KEY}",
        "Content-Type": "application/json",
    }

    payload = {
        "model": GROQ_MODEL,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
    }

    response = requests.post(GROQ_API_URL, headers=headers, json=payload, timeout=30)
    response.raise_for_status()

    content = response.json()["choices"][0]["message"]["content"]
    return json.loads(content)


if __name__ == "__main__":
    sample_current = {
        "pH": 7.45,
        "Turbidity_NTU": 4.6,
        "TDS_ppm": 265.0,
        "TEMP_C": 23.8,
        "DO_mg_L_AI": 8.12,
    }
    sample_alerts = [
        {"parameter": "Turbidity", "status": "WARNING", "message": "Elevated above normal range (4 NTU)"}
    ]
    sample_historical = {
        "period": "Last 7 Days",
        "TEMP_C": "rose from 21.5 C to 23.8 C",
        "DO_mg_L": "dropped slightly from 8.6 to 8.12 mg/L",
        "pH": "stable around 7.4 - 7.5",
    }
    sample_forecast = [
        {"day": "Day+1", "pH": 7.46, "TEMP_C": 24.3, "DO_mg_L": 7.95, "TDS_mg_L": 270.0, "Turbidity_NTU": 4.2},
        {"day": "Day+2", "pH": 7.47, "TEMP_C": 24.9, "DO_mg_L": 7.78, "TDS_mg_L": 274.5, "Turbidity_NTU": 3.8},
        {"day": "Day+3", "pH": 7.45, "TEMP_C": 25.1, "DO_mg_L": 7.70, "TDS_mg_L": 278.0, "Turbidity_NTU": 3.5},
    ]
    sample_visual = {
        "camera_id": "ROV-CAM-01",
        "depth_m": 3.4,
        "detected_objects": ["Bottle", "Plastic", "Other Debris"],
        "total_count": 3,
    }

    if not GROQ_API_KEY or GROQ_API_KEY == "PUT_YOUR_GROQ_API_KEY_HERE":
        print("Set your GROQ_API_KEY inside backend/.env first!")
        print("Example inside backend/.env:")
        print("GROQ_API_KEY=gsk_your_real_key_here")
    else:
        insights = get_aqualytix_insights(
            sample_current,
            sample_alerts,
            sample_historical,
            sample_forecast,
            sample_visual,
        )
        print(json.dumps(insights, indent=2, ensure_ascii=False))
