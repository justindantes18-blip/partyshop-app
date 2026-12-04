"""Build an allowlisted VPS bundle, excluding photos, secrets and local venvs."""
from pathlib import Path
import argparse
import zipfile

ROOT = Path(__file__).resolve().parents[1] / "face-verifier"
FILES = (
    "service.py", "verify.py", "test_service.py", "test_verify.py", "requirements.txt",
    "models/face_detection_yunet_2026may.onnx",
    "models/face_recognition_sface_2021dec.onnx",
    "deploy/partyshop-face-verifier.service", "deploy/nginx.conf",
    "deploy/partyshop-face-verifier.tmpfiles.conf", "deploy/verifier.env.example",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New ZIP path; existing files are never overwritten")
    args = parser.parse_args()
    for name in FILES:
        source = (ROOT / name).resolve(strict=True)
        if not source.is_relative_to(ROOT.resolve()) or not source.is_file():
            raise ValueError("Bundle input must be a regular file inside face-verifier")
    with zipfile.ZipFile(args.output, "x", zipfile.ZIP_DEFLATED) as bundle:
        for name in FILES:
            bundle.write(ROOT / name, name)
    with zipfile.ZipFile(args.output) as bundle:
        assert set(bundle.namelist()) == set(FILES)
        assert bundle.testzip() is None
    print(f"Verified {len(FILES)} allowlisted files in {args.output}")


if __name__ == "__main__":
    main()
