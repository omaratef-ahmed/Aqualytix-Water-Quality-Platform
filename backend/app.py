"""Unified FastAPI Backend for the Water Quality Monitoring System.

Integrates:
- Arduino UNO R4 WiFi + ESP32-CAM hardware endpoints (port 8000, drop-in compatible with sensors_test.py)
- SQLite persistence (data/water_quality.db) with explicit RTC & server timestamps
- Dissolved Oxygen (DO) soft-sensor prediction model (best_model_with_site.joblib)
- Marine Debris Vision Detection model (YOLO-World v2, backend/weights/best.pt)

Run:
    python "Software\\APIs\\app.py"
or:
    python -m uvicorn app:app --host 0.0.0.0 --port 8000
"""

import asyncio
import logging
import socket
import time
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    FileResponse,
    PlainTextResponse,
    Response,
    StreamingResponse,
)
from pydantic import BaseModel, Field

from database import Database, local_now_str
from services.do_service import DOService
from services.forecast_service import ForecastService
from services.insights_service import InsightsService
from services.vision_service import VisionService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("water_quality_app")

PORT = 8000
BASE_DIR = Path(__file__).resolve().parent
IMAGES_DIR = BASE_DIR / "images"
ANNOTATED_DIR = IMAGES_DIR / "annotated"
IMAGES_DIR.mkdir(parents=True, exist_ok=True)
ANNOTATED_DIR.mkdir(parents=True, exist_ok=True)


# ================= Pydantic Schemas (Arduino Contract) =================
class BatteryInfo(BaseModel):
    voltage: float
    percent: int = Field(ge=0, le=100)


class SingleReading(BaseModel):
    year: int
    month: int
    day: int
    hour: int
    minute: int
    second: int
    TEMP: float
    pH: float
    TURB: float
    TDS: float


class SensorAverage(BaseModel):
    TEMP: float
    pH: float
    TURB: float
    TDS: float


class SensorPacketIn(BaseModel):
    device_id: str = "arduino-r4-wifi"
    mode: Literal["demo", "field"] = "demo"
    seq: int = Field(ge=0)
    battery: BatteryInfo
    readings: list[SingleReading]
    average: SensorAverage


# ================= Shared Runtime State =================
class RuntimeState:
    def __init__(self) -> None:
        self.db = Database()
        self.do_service = DOService()
        self.vision_service = VisionService()
        self.forecast_service = ForecastService()
        self.insights_service = InsightsService()
        self.visual_active: bool = False
        self.capture_requested: bool = False
        self.latest_frame: bytes | None = None
        self.frame_counter: int = 0
        self.last_frame_at: str | None = None
        self.frame_event: asyncio.Event = asyncio.Event()


state = RuntimeState()


@asynccontextmanager
async def lifespan(_: FastAPI):
    state.db.init_db()
    state.do_service.load()
    state.vision_service.load()
    state.forecast_service.load()
    state.insights_service.load()
    yield


app = FastAPI(
    title="Water Quality Unified Backend",
    description="SQLite-backed FastAPI server for Arduino R4 WiFi, ESP32-CAM, DO Soft-Sensor, and YOLO Marine Debris Detection.",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_local_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def get_local_epoch() -> int:
    now = datetime.now()
    offset = int(now.astimezone().utcoffset().total_seconds())
    return int(time.time()) + offset


def _format_rtc(item: SingleReading) -> tuple[str, str, str]:
    date_str = f"{item.year:04d}-{item.month:02d}-{item.day:02d}"
    time_str = f"{item.hour:02d}:{item.minute:02d}:{item.second:02d}"
    return date_str, time_str, f"{date_str} {time_str}"


# ================= Root & Health Endpoints =================
@app.get("/")
async def root():
    return {
        "service": "Water Quality Unified Backend API",
        "version": "2.0.0",
        "status": "ok",
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "server_time": local_now_str(),
        "database_path": str(state.db.db_path),
        "cycles_count": state.db.count_cycles(),
        "analyses_count": state.db.count_photo_analyses(),
        "models": {
            "do_ready": state.do_service.is_ready,
            "do_error": state.do_service.load_error,
            "yolo_ready": state.vision_service.is_ready,
            "yolo_error": state.vision_service.load_error,
            "forecast_ready": state.forecast_service.is_ready,
            "forecast_error": state.forecast_service.load_error,
            "insights_ready": state.insights_service.is_ready,
            "insights_error": state.insights_service.load_error,
        },
    }


@app.get("/api/status")
async def get_status():
    latest_cycle = state.db.get_latest_cycle()
    latest_analysis = state.db.get_latest_photo_analysis()
    return {
        "visual_active": state.visual_active,
        "frame_counter": state.frame_counter,
        "last_frame_at": state.last_frame_at,
        "cycles_count": state.db.count_cycles(),
        "analyses_count": state.db.count_photo_analyses(),
        "latest_cycle": latest_cycle,
        "latest_analysis": latest_analysis,
        "models": {
            "do_ready": state.do_service.is_ready,
            "yolo_ready": state.vision_service.is_ready,
            "forecast_ready": state.forecast_service.is_ready,
            "insights_ready": state.insights_service.is_ready,
        },
    }


# ================= History & Export Endpoints =================
@app.get("/api/history/cycles")
async def history_cycles(
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    mode: Literal["demo", "field"] | None = Query(default=None),
):
    cycles = state.db.list_cycles(limit=limit, offset=offset, mode=mode)
    return {
        "total": state.db.count_cycles(),
        "returned": len(cycles),
        "cycles": cycles,
    }


@app.get("/api/history/readings")
async def history_readings(
    limit: int = Query(default=200, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
):
    readings = state.db.list_readings(limit=limit, offset=offset)
    return {"returned": len(readings), "readings": readings}


@app.get("/api/history/export.csv")
async def export_csv():
    csv_data = state.db.export_readings_csv()
    filename = f"water_quality_readings_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
    return Response(
        content=csv_data,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ================= 3-Day Forecasting Endpoint =================
@app.get("/api/forecast")
async def get_forecast(
    include_history: bool = Query(
        default=True,
        description="Include the 30-day lookback window used as input (useful for plotting charts)",
    ),
):
    """Predict the next 3 days of pH, TEMP, DO, TDS, and TURB using the WQF Ridge model."""
    if not state.forecast_service.is_ready:
        raise HTTPException(
            status_code=503,
            detail=state.forecast_service.load_error or "Forecasting model is not loaded.",
        )

    daily_rows = state.db.get_daily_averages(limit=30)
    result = state.forecast_service.forecast(daily_rows)
    if not include_history:
        result.pop("history_window", None)
    return result


# ================= Groq AI Insights Endpoint (Cached) =================
@app.get("/api/insights")
async def get_insights(
    refresh: bool = Query(
        default=False,
        description="Set true to force regenerating fresh insights from Groq",
    ),
):
    """Return cached AI insights; regenerates automatically on new sensor/photo data or refresh=true."""
    if not state.insights_service.is_ready:
        raise HTTPException(
            status_code=503,
            detail=state.insights_service.load_error or "GROQ_API_KEY is not configured.",
        )

    latest_cycle = state.db.get_latest_cycle()
    recent_cycles = state.db.list_cycles(limit=10)
    latest_analysis = state.db.get_latest_photo_analysis()

    forecast_3days = []
    if state.forecast_service.is_ready:
        daily_rows = state.db.get_daily_averages(limit=30)
        forecast_3days = state.forecast_service.forecast(daily_rows)["forecast"]

    try:
        return await asyncio.to_thread(
            state.insights_service.get_insights,
            latest_cycle,
            recent_cycles,
            forecast_3days,
            latest_analysis,
            refresh,
        )
    except Exception as exc:
        logger.exception("Failed to generate Groq insights")
        raise HTTPException(
            status_code=502,
            detail=f"Groq insights request failed: {exc}",
        ) from exc


# ================= Photo Analysis Endpoints =================
@app.get("/api/analyses")
async def list_analyses(
    limit: int = Query(default=30, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    items = state.db.list_photo_analyses(limit=limit, offset=offset)
    return {
        "total": state.db.count_photo_analyses(),
        "returned": len(items),
        "analyses": items,
    }


@app.get("/api/analyses/{analysis_id}")
async def get_analysis(analysis_id: int):
    record = state.db.get_photo_analysis(analysis_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Photo analysis not found.")
    return record


@app.get("/api/analyses/{analysis_id}/original")
async def get_analysis_original(analysis_id: int):
    record = state.db.get_photo_analysis(analysis_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Photo analysis not found.")
    path = IMAGES_DIR / record["original_filename"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Original image file missing on disk.")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/api/analyses/{analysis_id}/annotated")
async def get_analysis_annotated(analysis_id: int):
    record = state.db.get_photo_analysis(analysis_id)
    if record is None or not record["annotated_filename"]:
        raise HTTPException(status_code=404, detail="Annotated image not available.")
    path = ANNOTATED_DIR / record["annotated_filename"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Annotated image file missing on disk.")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/latest-hd")
async def get_latest_hd():
    latest = state.db.get_latest_photo_analysis()
    if latest is None:
        raise HTTPException(status_code=404, detail="No HD photo captured yet.")
    path = IMAGES_DIR / latest["original_filename"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Latest HD photo file missing.")
    return FileResponse(path, media_type="image/jpeg")


@app.get("/latest-hd-annotated")
async def get_latest_hd_annotated():
    latest = state.db.get_latest_photo_analysis()
    if latest is None or not latest["annotated_filename"]:
        raise HTTPException(status_code=404, detail="No annotated HD photo available yet.")
    path = ANNOTATED_DIR / latest["annotated_filename"]
    if not path.exists():
        raise HTTPException(status_code=404, detail="Annotated HD photo file missing.")
    return FileResponse(path, media_type="image/jpeg")


# ================= Visual Control & MJPEG Stream =================
@app.post("/api/visual/open")
async def open_visual():
    state.visual_active = True
    logger.info("[UI] Visual page OPENED -> Arduino will power ON ESP32-CAM")
    return {"status": "ok", "visual_active": True}


@app.post("/api/visual/close")
async def close_visual():
    state.visual_active = False
    state.capture_requested = False
    logger.info("[UI] Visual page CLOSED -> Arduino will power OFF ESP32-CAM")
    return {"status": "ok", "visual_active": False}


@app.post("/api/request-capture")
async def request_capture():
    state.capture_requested = True
    logger.info("[UI] Image Analysis requested!")
    return {"status": "queued"}


@app.get("/stream")
async def video_stream(request: Request):
    async def frame_generator():
        last_sent = -1
        while True:
            if await request.is_disconnected():
                break
            if state.frame_counter == last_sent or state.latest_frame is None:
                state.frame_event.clear()
                try:
                    await asyncio.wait_for(state.frame_event.wait(), timeout=2.0)
                except asyncio.TimeoutError:
                    continue
            if state.latest_frame is not None and state.frame_counter != last_sent:
                jpg = state.latest_frame
                last_sent = state.frame_counter
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    + f"Content-Length: {len(jpg)}\r\n\r\n".encode()
                    + jpg
                    + b"\r\n"
                )

    return StreamingResponse(
        frame_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, private", "Pragma": "no-cache"},
    )


# ================= Arduino Hardware Endpoints (Contract Preserved) =================
@app.get("/api/time", response_class=PlainTextResponse)
async def get_time():
    return PlainTextResponse(str(get_local_epoch()))


@app.get("/api/device/command", response_class=PlainTextResponse)
async def get_device_command():
    return PlainTextResponse("START_STREAM" if state.visual_active else "IDLE")


@app.post("/api/readings", status_code=status.HTTP_201_CREATED)
async def receive_readings(packet: SensorPacketIn):
    enriched_readings: list[dict] = []
    do_values: list[float] = []

    for item in packet.readings:
        date_str, time_str, recorded_at = _format_rtc(item)
        pred_do = state.do_service.predict(
            pH=item.pH,
            temperature=item.TEMP,
            obs_date=date_str,
            obs_time=time_str,
        )
        if pred_do is not None:
            do_values.append(pred_do)

        enriched_readings.append(
            {
                "recorded_at": recorded_at,
                "TEMP": item.TEMP,
                "pH": item.pH,
                "TURB": item.TURB,
                "TDS": item.TDS,
                "DO": pred_do,
            }
        )

    if do_values:
        avg_do: float | None = round(sum(do_values) / len(do_values), 3)
    else:
        fallback_dt = datetime.now()
        avg_do = state.do_service.predict(
            pH=packet.average.pH,
            temperature=packet.average.TEMP,
            obs_date=fallback_dt.strftime("%Y-%m-%d"),
            obs_time=fallback_dt.strftime("%H:%M:%S"),
        )

    saved_cycle = state.db.insert_sensor_cycle(
        device_id=packet.device_id,
        mode=packet.mode,
        seq=packet.seq,
        battery_voltage=packet.battery.voltage,
        battery_percent=packet.battery.percent,
        avg_temp=packet.average.TEMP,
        avg_ph=packet.average.pH,
        avg_turb=packet.average.TURB,
        avg_tds=packet.average.TDS,
        avg_do=avg_do,
        readings=enriched_readings,
    )
    state.insights_service.invalidate_cache()

    logger.info(
        "[CYCLE #%d | seq=%d | %s] Battery=%sV (%d%%) | Temp=%.2f pH=%.2f Turb=%.1f TDS=%.1f DO(AI)=%s",
        saved_cycle["id"],
        packet.seq,
        saved_cycle["recorded_at"],
        packet.battery.voltage,
        packet.battery.percent,
        packet.average.TEMP,
        packet.average.pH,
        packet.average.TURB,
        packet.average.TDS,
        avg_do,
    )

    return {
        "status": "received",
        "cycle_id": saved_cycle["id"],
        "seq": packet.seq,
        "recorded_at": saved_cycle["recorded_at"],
        "received_at": saved_cycle["received_at"],
        "avg_do": avg_do,
    }


@app.post("/api/stream/frame", response_class=PlainTextResponse)
async def receive_stream_frame(request: Request):
    data = await request.body()
    state.latest_frame = data
    state.frame_counter += 1
    state.last_frame_at = local_now_str()
    state.frame_event.set()

    if not state.visual_active:
        cmd_str = "STOP"
    elif state.capture_requested:
        cmd_str = "CAPTURE"
    else:
        cmd_str = "OK"

    if state.frame_counter % 15 == 1 or cmd_str != "OK":
        logger.info("[STREAM #%d] %d bytes -> %s", state.frame_counter, len(data), cmd_str)

    return PlainTextResponse(cmd_str, headers={"X-Cmd": cmd_str})


@app.post("/api/analyze/photo", response_class=PlainTextResponse)
async def receive_analysis_photo(request: Request):
    data = await request.body()
    captured_at = local_now_str()
    ts_slug = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")

    original_name = f"analysis_{ts_slug}.jpg"
    original_path = IMAGES_DIR / original_name
    original_path.write_bytes(data)

    state.capture_requested = False

    # Run YOLO inference in a worker thread so the async server stays responsive.
    meta, annotated_bytes = await asyncio.to_thread(
        state.vision_service.analyze_bytes,
        data,
    )

    annotated_name: str | None = None
    if annotated_bytes is not None:
        annotated_name = f"annotated_{ts_slug}.jpg"
        (ANNOTATED_DIR / annotated_name).write_bytes(annotated_bytes)

    saved = state.db.insert_photo_analysis(
        captured_at=captured_at,
        original_filename=original_name,
        annotated_filename=annotated_name,
        image_width=meta["image_width"],
        image_height=meta["image_height"],
        total_detections=meta["total_detections"],
        detected_classes=meta["detected_classes"],
        detections=meta["detections"],
        status=meta["status"],
        error_message=meta["error_message"],
    )
    state.insights_service.invalidate_cache()

    logger.info(
        "[PHOTO #%d | %s] %s (%d bytes) -> status=%s detections=%d",
        saved["id"],
        captured_at,
        original_name,
        len(data),
        saved["status"],
        saved["total_detections"],
    )
    return PlainTextResponse("OK", headers={"X-Cmd": "OK"})


if __name__ == "__main__":
    ip = get_local_ip()
    print("=" * 64)
    print("  Water Quality Unified Backend API (SQLite + DO + YOLO + WQF + Groq)")
    print(f'  Arduino Target:  SERVER_HOST = "{ip}"  |  SERVER_PORT = {PORT}')
    print(f"  API Base URL:    http://127.0.0.1:{PORT}")
    print(f"  Swagger Docs:    http://127.0.0.1:{PORT}/docs")
    print(f"  SQLite DB:       {state.db.db_path}")
    print(f"  Photos Dir:      {IMAGES_DIR}")
    print("=" * 64)
    uvicorn.run(app, host="0.0.0.0", port=PORT, access_log=False)
