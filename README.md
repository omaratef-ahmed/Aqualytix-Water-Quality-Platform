# Aqualytix — Water Quality Platform

End-to-end IoT & AI water quality monitoring platform combining physical water sensors, power-managed microcontroller hardware, underwater visual inspection, machine learning predictions, and a real-time web dashboard.

## Features
- **Real-Time Sensor Monitoring:** Measures **pH**, **Turbidity (NTU)**, **TDS (ppm)**, and **Temperature (°C)** with 2-point calibration, thermal compensation, and relay isolation (`D7`) to prevent TDS/pH ground loops.
- **AI Dissolved Oxygen (DO) Soft-Sensor:** Estimates Dissolved Oxygen (`mg/L`) automatically from `pH`, `Temperature`, and RTC timestamps.
- **3-Day Water Quality Forecasting:** Predicts the next 3 days across all 5 water quality parameters using a 30-day lookback Ridge regression model.
- **Underwater Live Stream & Debris Detection:** Power-managed ESP32-CAM live MJPEG feed (`D8` relay) with on-demand high-resolution flash capture and 13-class YOLO-World v2 marine debris detection.
- **Automated AI Insights:** Summarizes water quality status, alert recommendations, historical trends, forecasts, and visual risk assessments via Groq API (with smart in-memory caching).
- **Local Persistence & Export:** SQLite (`WAL` mode) storage for timestamped sensor cycles, individual readings, photo analyses, and one-click CSV export.

---

## Project Structure

```text
Aqualytix-Water-Quality-Platform/
├── docker-compose.yml                          # Runs Backend (:8000) + Frontend (:5500) via Docker
├── hardware/
│   ├── PROTOTYPE_PLAN.md                       # Wiring, 3S 12.6V power system, calibration & state machine
│   ├── WaterQuality_Arduino/
│   │   └── WaterQuality_Arduino.ino            # Arduino UNO R4 WiFi State Machine firmware
│   └── WaterQuality_ESP32CAM/
│       └── WaterQuality_ESP32CAM.ino           # AI-Thinker ESP32-CAM VGA stream + SVGA flash capture
├── backend/
│   ├── Dockerfile                              # Python 3.13 + CPU PyTorch + FastAPI + ML/CV models
│   ├── app.py                                  # Unified FastAPI REST server (port 8000)
│   ├── database.py                             # SQLite persistence layer
│   ├── groq_insights.py                        # Groq AI insights generator
│   ├── requirements.txt                        # Python dependencies
│   ├── .env.example                            # Environment variable template
│   ├── services/                               # DO, Vision (YOLO), Forecasting, and Insights services
│   └── models/                                 # Trained ML/CV model artifacts (DO, YOLO, WQF)
└── frontend/
    ├── Dockerfile                              # Lightweight Nginx static server
    ├── nginx.conf
    ├── index.html                              # Aqualytix Web Dashboard
    ├── css/styles.css
    ├── js/                                     # API client, charts, Home, Historical/Forecast, Visual pages
    └── assets/
```

---

## Quick Start

### Option A — Run with Docker Compose (Recommended)
```powershell
copy backend\.env.example backend\.env
# Edit backend\.env and add your real GROQ_API_KEY
docker compose up --build
```
- **Dashboard (Frontend):** `http://127.0.0.1:5500`
- **Backend API & Docs:** `http://127.0.0.1:8000/docs`
- SQLite data (`/app/data`) and captured images (`/app/images`) persist in Docker named volumes (`aqualytix_data`, `aqualytix_images`) across container restarts.
- Stop containers with: `docker compose down`

### Option B — Run Locally with Python

#### 1. Backend Setup (FastAPI on Port `8000`)
```powershell
cd backend
pip install -r requirements.txt
copy .env.example .env
# Edit backend/.env and set your real GROQ_API_KEY
python app.py
```
- API Base URL: `http://127.0.0.1:8000`
- Interactive API Docs: `http://127.0.0.1:8000/docs`

#### 2. Frontend Setup
```powershell
cd frontend
python -m http.server 5500
```
Open **`http://127.0.0.1:5500`** in your browser.

#### 3. Hardware Setup (Arduino UNO R4 WiFi + ESP32-CAM)
1. Flash `hardware/WaterQuality_ESP32CAM/WaterQuality_ESP32CAM.ino` to the AI-Thinker ESP32-CAM.
2. Open `hardware/WaterQuality_Arduino/WaterQuality_Arduino.ino` and set:
   - `WIFI_SSID` / `WIFI_PASS` (2.4 GHz Wi-Fi)
   - `SERVER_HOST` (your laptop IPv4 printed by `backend/app.py`)
   - `DEMO_MODE` (`true` = 1-minute cycle, `false` = 1-hour field cycle)
3. Flash to the Arduino UNO R4 WiFi. See [hardware/PROTOTYPE_PLAN.md](hardware/PROTOTYPE_PLAN.md) for full pinout, power, and calibration details.

---

## Core API Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/time` | Syncs Arduino RTC with local Unix epoch |
| `POST /api/readings` | Receives sensor cycle JSON, predicts DO, persists to SQLite |
| `GET /api/device/command` | Returns `START_STREAM` or `IDLE` for camera relay control |
| `POST /api/stream/frame` / `GET /stream` | Live MJPEG stream ingestion & broadcast with `X-Cmd` control |
| `POST /api/analyze/photo` | Saves SVGA photo, runs YOLO debris detection, persists results |
| `GET /api/history/cycles` / `/export.csv` | Historical sensor records and CSV download |
| `GET /api/forecast` | 3-day water quality forecast across all 5 parameters |
| `GET /api/analyses` | Saved underwater photo inspection history & annotated images |
| `GET /api/insights` | Cached AI water quality & visual insights (`?refresh=true` to force) |
