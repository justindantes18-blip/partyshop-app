"""Compare two supplied images locally with YuNet and SFace, entirely in memory."""

import argparse
import math
from pathlib import Path
import sys

import cv2
import numpy as np


# Initial reference threshold only. Later, test/calibrate it using our actual
# ID-photo-versus-camera-selfie test cases.
COSINE_THRESHOLD = 0.363
YUNET_SCORE_THRESHOLD = 0.60
YUNET_NMS_THRESHOLD = 0.30
YUNET_TOP_K = 5000
BASE_DIR = Path(__file__).resolve().parent
YUNET_PATH = BASE_DIR / "models" / "face_detection_yunet_2026may.onnx"
SFACE_PATH = BASE_DIR / "models" / "face_recognition_sface_2021dec.onnx"


class VerificationError(Exception):
    """An input or processing problem that prevents verification."""

    def __init__(self, message, code="PROCESSING_ERROR"):
        super().__init__(message)
        self.code = code


class ArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        # argparse normally uses exit code 2, reserved here for NOT MATCH.
        self.print_usage(sys.stderr)
        self.exit(1, f"Error: {message}\n")


def read_bytes(path, label):
    try:
        return path.read_bytes()
    except FileNotFoundError as exc:
        raise VerificationError(f"{label} does not exist: {path}") from exc
    except OSError as exc:
        raise VerificationError(f"Cannot read {label} '{path}': {exc}") from exc


def load_image(filename, label):
    path = Path(filename)
    data = read_bytes(path, label)
    if not data:
        raise VerificationError(f"{label} is empty: {path}")
    # Python reads Unicode Windows paths reliably; OpenCV decodes in memory.
    try:
        image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    except cv2.error as exc:
        raise VerificationError(f"Cannot decode {label} '{path}': {exc}") from exc
    if image is None or image.size == 0:
        raise VerificationError(f"Cannot decode {label} as an image: {path}")
    return image


def load_models():
    # Buffer loaders also support model paths containing non-ASCII characters.
    yunet = np.frombuffer(read_bytes(YUNET_PATH, "YuNet model"), dtype=np.uint8)
    sface = np.frombuffer(read_bytes(SFACE_PATH, "SFace model"), dtype=np.uint8)
    if yunet.size == 0 or sface.size == 0:
        raise VerificationError("A model file is empty; check both ONNX files.")
    empty_config = np.empty(0, dtype=np.uint8)
    try:
        detector = cv2.FaceDetectorYN.create(
            "onnx",
            yunet,
            empty_config,
            (320, 320),
            YUNET_SCORE_THRESHOLD,
            YUNET_NMS_THRESHOLD,
            YUNET_TOP_K,
        )
        recognizer = cv2.FaceRecognizerSF.create("onnx", sface, empty_config)
    except cv2.error as exc:
        raise VerificationError(f"OpenCV could not load the YuNet/SFace models: {exc}") from exc
    return detector, recognizer


def extract_feature(image, label, detector, recognizer, *, image_role="selfie"):
    # Generic CLI inputs retain the strict one-face rule. Only the explicit ID
    # role may select a main portrait when an ID also has a smaller security face.
    if image_role not in ("selfie", "government_id"):
        raise VerificationError("Unsupported image role.")
    try:
        height, width = image.shape[:2]
        detector.setInputSize((width, height))
        _, faces = detector.detect(image)
        if faces is None or len(faces) == 0:
            raise VerificationError(
                f"{label}: no face detected at YuNet score threshold "
                f"{YUNET_SCORE_THRESHOLD:.2f}. "
                "Use a clear, front-facing, well-lit image.",
                code="FACE_NOT_DETECTED",
            )
        if len(faces) > 1 and image_role == "selfie":
            raise VerificationError(
                f"{label}: {len(faces)} faces detected. Supply an image with exactly one face.",
                code="MULTIPLE_FACES",
            )
        face = max(faces, key=lambda row: float(row[2]) * float(row[3])) if image_role == "government_id" else faces[0]
        aligned = recognizer.alignCrop(image, face)
        # Keep an independent copy in memory before the next inference.
        feature = recognizer.feature(aligned)
        if feature is None or feature.size == 0 or not np.isfinite(feature).all():
            raise VerificationError(f"{label}: SFace produced an invalid facial feature.")
        return feature.copy()
    except cv2.error as exc:
        raise VerificationError(f"OpenCV could not process {label}: {exc}") from exc


def print_detection_diagnostics(image, detector):
    """CLI-only box metadata; never extracts or prints facial features."""
    height, width = image.shape[:2]
    detector.setInputSize((width, height))
    _, faces = detector.detect(image)
    faces = [] if faces is None else faces
    print(f"Detection count: {len(faces)}")
    # Report raw YuNet boxes without filtering, clipping, or selecting a face.
    areas = []
    for face in faces:
        x, y, box_width, box_height = map(float, face[:4])
        valid = all(math.isfinite(value) for value in (x, y, box_width, box_height))
        area = box_width * box_height
        areas.append(area if valid and box_width > 0 and box_height > 0
                     and math.isfinite(area) else 0.0)
    largest_area = max(areas, default=0.0)
    for index, (face, area) in enumerate(zip(faces, areas), start=1):
        x, y, box_width, box_height = map(float, face[:4])
        area_text = f"{area:.4f}" if area > 0 else "INVALID"
        ratio = f"{area / largest_area:.6f}" if area > 0 and largest_area > 0 else "N/A"
        print(f"Face {index}: x={x:.4f}, y={y:.4f}, width={box_width:.4f}, "
              f"height={box_height:.4f}, area={area_text}, "
              f"confidence={float(face[14]):.6f}, area_ratio={ratio}")


def main(argv=None):
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("image1", help="Path to the first image (exactly one face)")
    parser.add_argument("image2", nargs="?", help="Path to the second image (exactly one face)")
    parser.add_argument("--diagnose", action="store_true",
                        help="Print only YuNet detection metadata for image1; omit image2")
    args = parser.parse_args(argv)
    if args.diagnose and args.image2 is not None:
        parser.error("--diagnose takes one image only")
    if not args.diagnose and args.image2 is None:
        parser.error("image2 is required for face verification")

    try:
        image1 = load_image(args.image1, "Image 1")
        if args.diagnose:
            detector, _ = load_models()
            print_detection_diagnostics(image1, detector)
            return 0
        image2 = load_image(args.image2, "Image 2")
        detector, recognizer = load_models()
        feature1 = extract_feature(image1, "Image 1", detector, recognizer)
        feature2 = extract_feature(image2, "Image 2", detector, recognizer)
        similarity = float(recognizer.match(feature1, feature2, cv2.FaceRecognizerSF_FR_COSINE))
        if not math.isfinite(similarity):
            raise VerificationError("SFace returned an invalid cosine similarity.")
    except (VerificationError, cv2.error, OSError, ValueError, AttributeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    matched = similarity >= COSINE_THRESHOLD
    print("FACE VERIFICATION")
    print("--------------------------------")
    print("Image 1 face: DETECTED")
    print("Image 2 face: DETECTED")
    print(f"Cosine similarity: {similarity:.4f}")
    print(f"Threshold: {COSINE_THRESHOLD:.4f}")
    print(f"Result: {'MATCH' if matched else 'NOT MATCH'}")
    print("--------------------------------")
    return 0 if matched else 2


if __name__ == "__main__":
    # Keep error reporting readable even in terminals with a legacy encoding.
    sys.stdout.reconfigure(errors="backslashreplace")
    sys.stderr.reconfigure(errors="backslashreplace")
    sys.exit(main())
