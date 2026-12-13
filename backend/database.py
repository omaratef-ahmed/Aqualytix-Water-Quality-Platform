"""SQLite database layer for the Water Quality Monitoring System.

Stores:
- sensor_cycles: one row per Arduino POST /api/readings cycle (with timestamps, battery, averages, and AI-predicted DO)
- sensor_readings: the individual timestamped readings per cycle (RTC recorded_at + server received_at)
- photo_analyses: every ESP32-CAM SVGA capture with YOLO-World v2 detection results and timestamp
"""

import csv
import io
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DEFAULT_DB_PATH = DATA_DIR / "water_quality.db"


def local_now_str() -> str:
    """Return current local timestamp as 'YYYY-MM-DD HH:MM:SS'."""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class Database:
    """Thread-safe SQLite wrapper using WAL mode for concurrent reads/writes."""

    def __init__(self, db_path: Path | str = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_db()

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sensor_cycles (
                    id              INTEGER PRIMARY KEY AUTOINCREMENT,
                    received_at     TEXT    NOT NULL,
                    recorded_at     TEXT    NOT NULL,
                    device_id       TEXT    NOT NULL,
                    mode            TEXT    NOT NULL,
                    seq             INTEGER NOT NULL,
                    battery_voltage REAL    NOT NULL,
                    battery_percent INTEGER NOT NULL,
                    avg_temp        REAL    NOT NULL,
                    avg_ph          REAL    NOT NULL,
                    avg_turb        REAL    NOT NULL,
                    avg_tds         REAL    NOT NULL,
                    avg_do          REAL
                );

                CREATE TABLE IF NOT EXISTS sensor_readings (
                    id              INTEGER PRIMARY KEY AUTOINCREMENT,
                    cycle_id        INTEGER NOT NULL,
                    reading_index   INTEGER NOT NULL,
                    recorded_at     TEXT    NOT NULL,
                    received_at     TEXT    NOT NULL,
                    temp            REAL    NOT NULL,
                    ph              REAL    NOT NULL,
                    turb            REAL    NOT NULL,
                    tds             REAL    NOT NULL,
                    predicted_do    REAL,
                    FOREIGN KEY (cycle_id) REFERENCES sensor_cycles(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS photo_analyses (
                    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                    captured_at           TEXT    NOT NULL,
                    original_filename     TEXT    NOT NULL,
                    annotated_filename    TEXT,
                    image_width           INTEGER,
                    image_height          INTEGER,
                    total_detections      INTEGER NOT NULL DEFAULT 0,
                    detected_classes_json TEXT    NOT NULL DEFAULT '[]',
                    detections_json       TEXT    NOT NULL DEFAULT '[]',
                    status                TEXT    NOT NULL DEFAULT 'pending',
                    error_message         TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_cycles_received_at ON sensor_cycles(received_at DESC);
                CREATE INDEX IF NOT EXISTS idx_cycles_recorded_at ON sensor_cycles(recorded_at DESC);
                CREATE INDEX IF NOT EXISTS idx_readings_cycle_id  ON sensor_readings(cycle_id);
                CREATE INDEX IF NOT EXISTS idx_readings_recorded  ON sensor_readings(recorded_at DESC);
                CREATE INDEX IF NOT EXISTS idx_analyses_captured  ON photo_analyses(captured_at DESC);
                """
            )

    # ================= Sensor Cycles & Readings =================
    def insert_sensor_cycle(
        self,
        device_id: str,
        mode: str,
        seq: int,
        battery_voltage: float,
        battery_percent: int,
        avg_temp: float,
        avg_ph: float,
        avg_turb: float,
        avg_tds: float,
        avg_do: float | None,
        readings: list[dict],
        received_at: str | None = None,
    ) -> dict:
        """Insert a cycle and all its individual timestamped readings in one transaction."""
        now_ts = received_at or local_now_str()
        cycle_recorded_at = readings[-1]["recorded_at"] if readings else now_ts

        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO sensor_cycles (
                    received_at, recorded_at, device_id, mode, seq,
                    battery_voltage, battery_percent,
                    avg_temp, avg_ph, avg_turb, avg_tds, avg_do
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now_ts,
                    cycle_recorded_at,
                    device_id,
                    mode,
                    seq,
                    battery_voltage,
                    battery_percent,
                    avg_temp,
                    avg_ph,
                    avg_turb,
                    avg_tds,
                    avg_do,
                ),
            )
            cycle_id = int(cur.lastrowid)

            for idx, item in enumerate(readings, start=1):
                conn.execute(
                    """
                    INSERT INTO sensor_readings (
                        cycle_id, reading_index, recorded_at, received_at,
                        temp, ph, turb, tds, predicted_do
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        cycle_id,
                        idx,
                        item["recorded_at"],
                        now_ts,
                        item["TEMP"],
                        item["pH"],
                        item["TURB"],
                        item["TDS"],
                        item.get("DO"),
                    ),
                )

        return self.get_cycle_by_id(cycle_id)

    def get_cycle_by_id(self, cycle_id: int) -> dict | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM sensor_cycles WHERE id = ?",
                (cycle_id,),
            ).fetchone()
            if row is None:
                return None

            reading_rows = conn.execute(
                """
                SELECT * FROM sensor_readings
                WHERE cycle_id = ?
                ORDER BY reading_index ASC
                """,
                (cycle_id,),
            ).fetchall()

        return self._format_cycle(row, reading_rows)

    def get_latest_cycle(self) -> dict | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM sensor_cycles ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if row is None:
                return None

            reading_rows = conn.execute(
                """
                SELECT * FROM sensor_readings
                WHERE cycle_id = ?
                ORDER BY reading_index ASC
                """,
                (row["id"],),
            ).fetchall()

        return self._format_cycle(row, reading_rows)

    def list_cycles(
        self,
        limit: int = 50,
        offset: int = 0,
        mode: str | None = None,
    ) -> list[dict]:
        query = "SELECT * FROM sensor_cycles"
        params = []
        if mode is not None:
            query += " WHERE mode = ?"
            params.append(mode)
        query += " ORDER BY id DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
            result = []
            for row in rows:
                reading_rows = conn.execute(
                    """
                    SELECT * FROM sensor_readings
                    WHERE cycle_id = ?
                    ORDER BY reading_index ASC
                    """,
                    (row["id"],),
                ).fetchall()
                result.append(self._format_cycle(row, reading_rows))
        return result

    def list_readings(self, limit: int = 200, offset: int = 0) -> list[dict]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    r.id, r.cycle_id, r.reading_index, r.recorded_at, r.received_at,
                    r.temp, r.ph, r.turb, r.tds, r.predicted_do,
                    c.device_id, c.mode, c.seq, c.battery_voltage, c.battery_percent
                FROM sensor_readings r
                JOIN sensor_cycles c ON c.id = r.cycle_id
                ORDER BY r.id DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            ).fetchall()
        return [dict(row) for row in rows]

    def count_cycles(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM sensor_cycles").fetchone()
            return int(row["cnt"]) if row else 0

    def get_daily_averages(self, limit: int = 30) -> list[dict]:
        """Return up to `limit` most recent daily averages (oldest -> newest) for forecasting."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    substr(recorded_at, 1, 10) AS obs_date,
                    AVG(avg_ph)                AS pH,
                    AVG(avg_temp)              AS TEMP_C,
                    AVG(avg_do)                AS DO_mg_L,
                    AVG(avg_tds)               AS TDS_mg_L,
                    AVG(avg_turb)              AS Turbidity_NTU,
                    COUNT(*)                   AS cycles_count
                FROM sensor_cycles
                GROUP BY substr(recorded_at, 1, 10)
                ORDER BY obs_date DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        # Reverse to chronological order (oldest -> newest)
        return [dict(r) for r in reversed(rows)]

    def export_readings_csv(self) -> str:
        """Export all timestamped sensor readings joined with cycle metadata as CSV."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    r.id, r.cycle_id, c.seq, c.device_id, c.mode,
                    r.reading_index, r.recorded_at, r.received_at,
                    r.temp, r.ph, r.turb, r.tds, r.predicted_do,
                    c.battery_voltage, c.battery_percent
                FROM sensor_readings r
                JOIN sensor_cycles c ON c.id = r.cycle_id
                ORDER BY r.id ASC
                """
            ).fetchall()

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "cycle_id",
                "seq",
                "device_id",
                "mode",
                "reading_index",
                "recorded_at",
                "received_at",
                "TEMP",
                "pH",
                "TURB",
                "TDS",
                "DO",
                "battery_voltage",
                "battery_percent",
            ]
        )
        for r in rows:
            writer.writerow(
                [
                    r["id"],
                    r["cycle_id"],
                    r["seq"],
                    r["device_id"],
                    r["mode"],
                    r["reading_index"],
                    r["recorded_at"],
                    r["received_at"],
                    r["temp"],
                    r["ph"],
                    r["turb"],
                    r["tds"],
                    r["predicted_do"],
                    r["battery_voltage"],
                    r["battery_percent"],
                ]
            )
        return buf.getvalue()

    # ================= Photo Analyses =================
    def insert_photo_analysis(
        self,
        original_filename: str,
        annotated_filename: str | None = None,
        image_width: int | None = None,
        image_height: int | None = None,
        total_detections: int = 0,
        detected_classes: list[dict] | None = None,
        detections: list[dict] | None = None,
        status: str = "analyzed",
        error_message: str | None = None,
        captured_at: str | None = None,
    ) -> dict:
        ts = captured_at or local_now_str()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO photo_analyses (
                    captured_at, original_filename, annotated_filename,
                    image_width, image_height, total_detections,
                    detected_classes_json, detections_json, status, error_message
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    original_filename,
                    annotated_filename,
                    image_width,
                    image_height,
                    total_detections,
                    json.dumps(detected_classes or [], ensure_ascii=False),
                    json.dumps(detections or [], ensure_ascii=False),
                    status,
                    error_message,
                ),
            )
            analysis_id = int(cur.lastrowid)
        return self.get_photo_analysis(analysis_id)

    def get_photo_analysis(self, analysis_id: int) -> dict | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM photo_analyses WHERE id = ?",
                (analysis_id,),
            ).fetchone()
        return self._format_analysis(row) if row else None

    def get_latest_photo_analysis(self) -> dict | None:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM photo_analyses ORDER BY id DESC LIMIT 1"
            ).fetchone()
        return self._format_analysis(row) if row else None

    def list_photo_analyses(self, limit: int = 30, offset: int = 0) -> list[dict]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM photo_analyses
                ORDER BY id DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            ).fetchall()
        return [self._format_analysis(r) for r in rows]

    def count_photo_analyses(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM photo_analyses").fetchone()
            return int(row["cnt"]) if row else 0

    # ================= Formatters =================
    @staticmethod
    def _format_cycle(row: sqlite3.Row, reading_rows: list[sqlite3.Row]) -> dict:
        return {
            "id": row["id"],
            "received_at": row["received_at"],
            "recorded_at": row["recorded_at"],
            "device_id": row["device_id"],
            "mode": row["mode"],
            "seq": row["seq"],
            "battery": {
                "voltage": row["battery_voltage"],
                "percent": row["battery_percent"],
            },
            "average": {
                "TEMP": row["avg_temp"],
                "pH": row["avg_ph"],
                "TURB": row["avg_turb"],
                "TDS": row["avg_tds"],
                "DO": row["avg_do"],
            },
            "readings": [
                {
                    "id": r["id"],
                    "reading_index": r["reading_index"],
                    "recorded_at": r["recorded_at"],
                    "received_at": r["received_at"],
                    "TEMP": r["temp"],
                    "pH": r["ph"],
                    "TURB": r["turb"],
                    "TDS": r["tds"],
                    "DO": r["predicted_do"],
                }
                for r in reading_rows
            ],
        }

    @staticmethod
    def _format_analysis(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "captured_at": row["captured_at"],
            "original_filename": row["original_filename"],
            "annotated_filename": row["annotated_filename"],
            "image_width": row["image_width"],
            "image_height": row["image_height"],
            "total_detections": row["total_detections"],
            "detected_classes": json.loads(row["detected_classes_json"] or "[]"),
            "detections": json.loads(row["detections_json"] or "[]"),
            "status": row["status"],
            "error_message": row["error_message"],
        }
