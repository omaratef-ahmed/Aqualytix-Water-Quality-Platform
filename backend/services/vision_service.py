"""Marine debris detection service using YOLO-World v2 (13 classes).

Loads weights and class descriptions from:
    Software/APIs/backend/weights/best.pt
    Software/APIs/backend/classes.json
"""

import io
import json
import logging
import os
import threading
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError

logger = logging.getLogger("vision_service")

BACKEND_DIR = Path(__file__).resolve().parents[1]
VISION_DIR = BACKEND_DIR / "models" / "vision"
DEFAULT_CLASSES_PATH = VISION_DIR / "classes.json"
DEFAULT_MODEL_PATH = Path(
    os.getenv("YOLO_MODEL_PATH", str(VISION_DIR / "best.pt"))
)

CLASS_COLORS = [
    "#FF3838", "#FF9D97", "#FF701F", "#FFB21D", "#CFD231",
    "#48F90A", "#92CC17", "#3DDB86", "#1A9334", "#00D4BB",
    "#2C99A8", "#00C2FF", "#344593",
]


class VisionService:
    def __init__(
        self,
        model_path: Path = DEFAULT_MODEL_PATH,
        classes_path: Path = DEFAULT_CLASSES_PATH,
    ) -> None:
        self.model_path = Path(model_path)
        self.classes_path = Path(classes_path)
        self.model = None
        self.classes = {}
        self.load_error: str | None = None
        self._lock = threading.Lock()

    def load(self) -> bool:
        if self.classes_path.exists():
            with self.classes_path.open("r", encoding="utf-8") as f:
                raw = json.load(f)
            self.classes = {int(k): v for k, v in raw.items()}

        if not self.model_path.exists():
            self.model = None
            self.load_error = f"YOLO weights not found at: {self.model_path}"
            logger.warning(self.load_error)
            return False

        try:
            from ultralytics import YOLO

            self.model = YOLO(str(self.model_path))
            self.load_error = None
            logger.info("Loaded YOLO model from %s", self.model_path.name)
            return True
        except Exception as exc:
            self.model = None
            self.load_error = f"Failed to load YOLO model: {exc}"
            logger.exception("Failed to load YOLO model")
            return False

    @property
    def is_ready(self) -> bool:
        return self.model is not None

    def _get_class_info(self, class_id: int) -> dict:
        if class_id in self.classes:
            return self.classes[class_id]
        model_names = getattr(self.model, "names", {}) or {}
        name = model_names.get(class_id, f"class_{class_id}")
        return {"id": class_id, "name": name, "description": name}

    @staticmethod
    def _draw_boxes(image: Image.Image, detections: list[dict]) -> Image.Image:
        annotated = image.copy()
        draw = ImageDraw.Draw(annotated)
        font = ImageFont.load_default()
        line_width = max(2, min(annotated.size) // 250)

        for det in detections:
            bbox = det["bbox"]
            x1, y1, x2, y2 = bbox["x1"], bbox["y1"], bbox["x2"], bbox["y2"]
            color = CLASS_COLORS[det["class_id"] % len(CLASS_COLORS)]
            label = f"{det['class_name']} {det['confidence']:.2f}"

            draw.rectangle([x1, y1, x2, y2], outline=color, width=line_width)

            text_bbox = draw.textbbox((x1, y1), label, font=font)
            text_w = text_bbox[2] - text_bbox[0]
            text_h = text_bbox[3] - text_bbox[1]
            pad = 4
            label_top = max(0.0, y1 - text_h - pad * 2)

            draw.rectangle(
                [x1, label_top, x1 + text_w + pad * 2, label_top + text_h + pad * 2],
                fill=color,
            )
            draw.text((x1 + pad, label_top + pad), label, fill="#FFFFFF", font=font)

        return annotated

    @staticmethod
    def _to_jpeg(image: Image.Image) -> bytes:
        buf = io.BytesIO()
        image.save(buf, format="JPEG", quality=92)
        return buf.getvalue()

    def analyze_bytes(
        self,
        image_bytes: bytes,
        conf: float = 0.25,
        iou: float = 0.45,
    ) -> tuple[dict, bytes | None]:
        """Run YOLO inference on raw JPEG bytes.

        Returns (metadata_dict, annotated_jpeg_bytes_or_None).
        """
        try:
            image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        except (UnidentifiedImageError, OSError) as exc:
            return (
                {
                    "status": "error",
                    "error_message": f"Invalid image bytes: {exc}",
                    "image_width": None,
                    "image_height": None,
                    "total_detections": 0,
                    "detected_classes": [],
                    "detections": [],
                },
                None,
            )

        if not self.is_ready:
            return (
                {
                    "status": "model_unavailable",
                    "error_message": self.load_error or "YOLO model not loaded.",
                    "image_width": image.width,
                    "image_height": image.height,
                    "total_detections": 0,
                    "detected_classes": [],
                    "detections": [],
                },
                None,
            )

        with self._lock:
            results = self.model.predict(
                source=image,
                imgsz=640,
                conf=conf,
                iou=iou,
                verbose=False,
            )

        result = results[0]
        detections = []
        class_counts = {}

        if result.boxes is not None:
            for box in result.boxes:
                class_id = int(box.cls[0].item())
                confidence = round(float(box.conf[0].item()), 4)
                x1, y1, x2, y2 = [round(float(v), 2) for v in box.xyxy[0].tolist()]
                info = self._get_class_info(class_id)

                detections.append(
                    {
                        "class_id": class_id,
                        "class_name": info["name"],
                        "description": info["description"],
                        "confidence": confidence,
                        "bbox": {"x1": x1, "y1": y1, "x2": x2, "y2": y2},
                    }
                )
                class_counts[class_id] = class_counts.get(class_id, 0) + 1

        detected_classes = [
            {
                "class_id": cid,
                "class_name": self._get_class_info(cid)["name"],
                "description": self._get_class_info(cid)["description"],
                "count": count,
            }
            for cid, count in sorted(class_counts.items())
        ]

        annotated_img = self._draw_boxes(image, detections)
        annotated_bytes = self._to_jpeg(annotated_img)

        return (
            {
                "status": "analyzed",
                "error_message": None,
                "image_width": image.width,
                "image_height": image.height,
                "total_detections": len(detections),
                "detected_classes": detected_classes,
                "detections": detections,
            },
            annotated_bytes,
        )
