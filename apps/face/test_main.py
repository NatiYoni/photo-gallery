"""Tests for everything around the model: token, file checks, and what is sent back.

The model itself is replaced, so the tests are fast and need no download.
Run them in this folder: pip install -r requirements-test.txt && python -m pytest
"""
import os
import sys
from types import ModuleType, SimpleNamespace

import cv2
import numpy as np
import pytest

os.environ["FACE_SERVICE_TOKEN"] = "test-token"


class FakeModel:
    faces = []
    seen = None

    def __init__(self, **options):
        pass

    def prepare(self, **options):
        pass

    def get(self, image):
        FakeModel.seen = image.shape
        return FakeModel.faces


insightface = ModuleType("insightface")
insightface.app = ModuleType("insightface.app")
insightface.app.FaceAnalysis = FakeModel
sys.modules["insightface"] = insightface
sys.modules["insightface.app"] = insightface.app

from fastapi.testclient import TestClient  # noqa: E402

import main  # noqa: E402

client = TestClient(main.app)
TOKEN = {"x-service-token": "test-token"}


def face(score):
    return SimpleNamespace(bbox=np.array([1, 2, 3, 4]), normed_embedding=np.full(512, 0.5), det_score=score)


@pytest.fixture
def photo():
    return cv2.imencode(".webp", np.zeros((60, 90, 3), np.uint8))[1].tobytes()


def detect(data, headers=TOKEN):
    return client.post("/detect", files={"file": ("photo.webp", data, "image/webp")}, headers=headers)


def test_health_needs_no_token():
    assert client.get("/health").json() == {"ok": True}


def test_wrong_or_missing_token_is_refused(photo):
    assert detect(photo, {"x-service-token": "wrong"}).status_code == 401
    assert detect(photo, {}).status_code == 401


def test_returns_box_and_embedding_of_clear_faces_only(photo):
    FakeModel.faces = [face(0.9), face(0.59)]
    answer = detect(photo)
    assert answer.status_code == 200
    assert FakeModel.seen == (60, 90, 3)
    [found] = answer.json()["faces"]
    assert found["box"] == [1, 2, 3, 4]
    assert found["embedding"] == [0.5] * 512  # the database column expects 512 numbers


def test_photo_without_faces(photo):
    FakeModel.faces = []
    assert detect(photo).json() == {"faces": []}


def test_file_that_is_not_an_image():
    assert detect(b"not an image").status_code == 400


def test_file_that_is_too_large(monkeypatch, photo):
    monkeypatch.setattr(main, "MAX_BYTES", len(photo) - 1)
    assert detect(photo).status_code == 413
