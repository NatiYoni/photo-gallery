# Face detection + embeddings. Models: non-commercial research only.
import os
import secrets

import cv2
import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from insightface.app import FaceAnalysis

TOKEN = os.environ["FACE_SERVICE_TOKEN"]
MAX_BYTES = 10 * 1024 * 1024

model = FaceAnalysis(
    name=os.getenv("FACE_MODEL", "buffalo_l"),
    allowed_modules=["detection", "recognition"],
    providers=["CPUExecutionProvider"],
)
model.prepare(ctx_id=-1, det_size=(640, 640))

app = FastAPI(title="Face service")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/detect")
def detect(file: UploadFile = File(...), x_service_token: str = Header("")):
    if not secrets.compare_digest(x_service_token.encode(), TOKEN.encode()):
        raise HTTPException(401, "Bad service token")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Image too large")
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(400, "Not an image")
    return {
        "faces": [
            {"box": [float(v) for v in f.bbox], "embedding": [float(v) for v in f.normed_embedding]}
            for f in model.get(image)
            if f.det_score >= 0.6
        ]
    }
