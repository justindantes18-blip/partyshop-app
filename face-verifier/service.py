"""Internal, memory-only HTTP wrapper for the existing CLI verifier."""

import os
import hmac
import re

# Bound decoded image allocation before importing OpenCV.
os.environ["OPENCV_IO_MAX_IMAGE_PIXELS"] = str(16_000_000)
os.environ["OPENCV_IO_MAX_IMAGE_WIDTH"] = "8000"
os.environ["OPENCV_IO_MAX_IMAGE_HEIGHT"] = "8000"
os.environ["OPENCV_LOG_LEVEL"] = "SILENT"

from io import BytesIO
import math
from threading import Lock

import cv2
import numpy as np
from flask import Flask, Request, jsonify, request
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge

from verify import COSINE_THRESHOLD, VerificationError, extract_feature, load_models

MAX_FILE_BYTES = 5 * 1024 * 1024
UNAVAILABLE = "Identity verification is temporarily unavailable. Please try again."


class MemoryRequest(Request):
    def _get_file_stream(self, total_content_length, content_type, filename=None, content_length=None):
        # Werkzeug's default spool can write larger uploads to disk.
        return BytesIO()


def create_app(model_loader=load_models):
    secret = os.environ.get("FACE_VERIFIER_SECRET", "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", secret):
        raise RuntimeError("FACE_VERIFIER_SECRET must contain 64 random hexadecimal characters.")
    expected_auth = f"Bearer {secret}".encode("ascii")
    app = Flask(__name__)
    app.request_class = MemoryRequest
    # Werkzeug checks buffered boundary bytes PLUS each 64 KiB read against
    # max_form_memory_size, even for file parts. Bound the whole request here;
    # individual files are still checked against MAX_FILE_BYTES below.
    app.config.update(MAX_CONTENT_LENGTH=2 * MAX_FILE_BYTES + 65536,
                      MAX_FORM_PARTS=2, MAX_FORM_MEMORY_SIZE=None)
    detector, recognizer = model_loader()  # Once per service startup, never per request.
    model_lock = Lock()  # setInputSize and DNN inference share mutable model state.

    def failure(code, message, status=422):
        return jsonify(success=False, verified=False, code=code, message=message), status

    @app.before_request
    def internal_only():
        # Nginx connects over loopback. Never trust forwarded IPs as authentication.
        supplied_auth = request.headers.get("Authorization", "").encode("utf-8")
        if (request.remote_addr not in ("127.0.0.1", "::1") or request.headers.get("Origin")
                or request.headers.get("Sec-Fetch-Site")
                or not hmac.compare_digest(supplied_auth, expected_auth)):
            return failure("FORBIDDEN", "Internal service only.", 403)

    @app.after_request
    def no_cache(response):
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(HTTPException)
    def input_error(error):
        if isinstance(error, RequestEntityTooLarge):
            return failure("REQUEST_TOO_LARGE", "Each image must be JPEG or PNG and no larger than 5 MB. Submit only one ID and one selfie.", 413)
        return failure("INVALID_IMAGE", "Submit one JPEG or PNG ID and one selfie, up to 5 MB each.", error.code)

    @app.errorhandler(Exception)
    def processing_error(error):
        # No image contents, paths, model details, or exception text in responses/logs.
        return failure("SERVICE_UNAVAILABLE", UNAVAILABLE, 503)

    @app.get("/health")
    def health():
        return jsonify(status="ok")

    @app.post("/verify")
    def verify_images():
        if (request.form or set(request.files) != {"selfie", "government_id"}
                or any(len(request.files.getlist(name)) != 1 for name in request.files)):
            return failure("INVALID_IMAGE", "Submit one government ID and one camera selfie.", 400)

        images = {}
        for name in ("selfie", "government_id"):
            upload = request.files[name]
            data = upload.read(MAX_FILE_BYTES + 1)
            jpeg = data.startswith(b"\xff\xd8\xff") and upload.mimetype == "image/jpeg"
            png = data.startswith(b"\x89PNG\r\n\x1a\n") and upload.mimetype == "image/png"
            if not data or len(data) > MAX_FILE_BYTES or not (jpeg or png):
                return failure("INVALID_IMAGE", "Use JPEG or PNG images up to 5 MB each.", 400)
            try:
                decoded = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
            except cv2.error:
                decoded = None
            if decoded is None or decoded.size == 0:
                return failure("INVALID_IMAGE", "The image could not be read. Choose a clear JPEG or PNG.", 400)
            height, width = decoded.shape[:2]
            if width > 8000 or height > 8000 or width * height > 16_000_000:
                return failure("INVALID_IMAGE", "Use an image no larger than 16 megapixels.", 400)
            images[name] = decoded

        # Avoid unbounded concurrent inference and cross-request model races.
        if not model_lock.acquire(blocking=False):
            return failure("SERVICE_UNAVAILABLE", UNAVAILABLE, 503)
        try:
            features = {}
            for name in ("selfie", "government_id"):
                try:
                    features[name] = extract_feature(images[name], name, detector, recognizer, image_role=name)
                except VerificationError as error:
                    if error.code == "FACE_NOT_DETECTED":
                        return failure(error.code, "We couldn't detect a clear face. Please use a clear, front-facing, well-lit image and try again.")
                    if error.code == "MULTIPLE_FACES" and name == "selfie":
                        return failure("MULTIPLE_SELFIE_FACES", "Only one person should appear in the selfie.")
                    return failure("SERVICE_UNAVAILABLE", UNAVAILABLE, 503)
            similarity = float(recognizer.match(features["government_id"], features["selfie"], cv2.FaceRecognizerSF_FR_COSINE))
            if not math.isfinite(similarity):
                return failure("SERVICE_UNAVAILABLE", UNAVAILABLE, 503)
            matched = similarity >= COSINE_THRESHOLD
            return jsonify(success=True, verified=matched, result="MATCH" if matched else "NOT_MATCH")
        finally:
            model_lock.release()

    return app


if __name__ == "__main__":
    try:
        application = create_app()
    except Exception:
        raise SystemExit("Face verification service could not load its models. Check the local model files and Python environment.")
    application.run(host="127.0.0.1", port=5001, debug=False, use_reloader=False, threaded=False)
