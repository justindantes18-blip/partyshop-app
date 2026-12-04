"""Run with: python -B -m unittest discover -s face-verifier -p test_service.py"""
from io import BytesIO
import os
import unittest
from unittest.mock import Mock, patch
from werkzeug.test import encode_multipart
from werkzeug.datastructures import FileStorage, MultiDict

import service
import cv2
import numpy as np

TEST_SECRET = "ab" * 32


class Detector:
    def __init__(self, count=1):
        self.count = count
        self.sizes = []

    def setInputSize(self, size):
        self.sizes.append(size)

    def detect(self, image):
        return 1, np.zeros((self.count, 15), dtype=np.float32) if self.count else None


class Recognizer:
    def __init__(self, score):
        self.score = score
        self.selected_faces = []

    def alignCrop(self, image, face):
        self.selected_faces.append(face.copy())
        return image

    def feature(self, image):
        return np.ones((1, 128), dtype=np.float32)

    def match(self, first, second, metric):
        assert metric == cv2.FaceRecognizerSF_FR_COSINE
        return self.score


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.secret_env = patch.dict(os.environ, {"FACE_VERIFIER_SECRET": TEST_SECRET})
        self.secret_env.start()
        self.addCleanup(self.secret_env.stop)
        self.detector = Detector()
        self.recognizer = Recognizer(0.6721)
        self.loader = Mock(return_value=(self.detector, self.recognizer))
        self.app = service.create_app(self.loader)
        self.client = self.app.test_client()
        self.headers = {"Authorization": f"Bearer {TEST_SECRET}"}
        self.png = cv2.imencode(".png", np.zeros((180, 240, 3), dtype=np.uint8))[1].tobytes()

    def compare(self, selfie=None, government_id=None):
        boundary, data = encode_multipart({
            "selfie": FileStorage(BytesIO(self.png if selfie is None else selfie), "selfie.png", content_type="image/png"),
            "government_id": FileStorage(BytesIO(self.png if government_id is None else government_id), "id.png", content_type="image/png")
        })
        return self.client.post("/verify", headers=self.headers, data=data,
                                content_type=f"multipart/form-data; boundary={boundary}")

    def test_health_and_internal_access(self):
        self.assertEqual(self.client.get("/health", headers=self.headers).json, {"status": "ok"})
        self.assertEqual(self.client.get("/health").status_code, 403)
        self.assertEqual(self.client.get("/health", headers={**self.headers, "Origin": "http://localhost:5000"}).status_code, 403)
        self.assertEqual(self.client.get("/health", headers=self.headers, environ_overrides={"REMOTE_ADDR": "192.0.2.1"}).status_code, 403)

    def test_match_has_only_public_result(self):
        response = self.compare()
        self.assertEqual(response.json, {"success": True, "verified": True, "result": "MATCH"})
        self.assertNotIn("Access-Control-Allow-Origin", response.headers)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(self.detector.sizes, [(240, 180), (240, 180)])

    def test_authentication_rejects_public_header_wrong_secrets_and_browser_requests_before_parsing(self):
        for headers in ({"X-PartyShop-Verifier": "1"}, {"Authorization": "Bearer " + "cd" * 32},
                        {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer \u00e9"},
                        {**self.headers, "Sec-Fetch-Site": "same-origin"}):
            with self.subTest(headers=list(headers)):
                with patch.object(service.MemoryRequest, "_get_file_stream", side_effect=AssertionError("parsed unauthenticated upload")):
                    response = self.client.post("/verify", headers=headers, data={"selfie": (BytesIO(self.png), "test.png")})
                self.assertEqual(response.status_code, 403)
                self.assertFalse(response.json["verified"])
                self.assertNotIn(TEST_SECRET, response.get_data(as_text=True))

    def test_missing_or_weak_secret_prevents_startup_before_models_load(self):
        for value in ("", "1", "not-random", "x" * 64):
            loader = Mock()
            with patch.dict(os.environ, {"FACE_VERIFIER_SECRET": value}):
                with self.assertRaises(RuntimeError):
                    service.create_app(loader)
            loader.assert_not_called()

    def test_threshold_and_not_match(self):
        self.recognizer.score = .363
        self.assertTrue(self.compare().json["verified"])
        self.recognizer.score = .3629
        self.assertEqual(self.compare().json, {"success": True, "verified": False, "result": "NOT_MATCH"})

    def test_no_face(self):
        self.detector.count = 0
        response = self.compare()
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json["code"], "FACE_NOT_DETECTED")
        self.assertNotIn("0.60", response.get_data(as_text=True))

    def test_multiple_selfie_faces(self):
        self.detector.count = 2
        self.assertEqual(self.compare().json["code"], "MULTIPLE_SELFIE_FACES")

    def test_multiple_id_faces_use_largest_area_regardless_of_order(self):
        small = np.array([1, 2, 60, 20] + [0] * 11, dtype=np.float32)
        main = np.array([3, 4, 40, 50] + [0] * 11, dtype=np.float32)
        # The widest face is deliberately not the largest by width * height.
        for faces in (np.array([small, main]), np.array([main, small])):
            with self.subTest(faces=faces[:, :4].tolist()):
                self.detector.detect = Mock(side_effect=[(1, np.array([small])), (1, faces)])
                self.assertTrue(self.compare().json["verified"])
                np.testing.assert_array_equal(self.recognizer.selected_faces[-1], main)

    def test_single_id_face_is_used_unchanged(self):
        face = np.arange(15, dtype=np.float32)
        self.detector.detect = Mock(side_effect=[(1, np.array([face])), (1, np.array([face]))])
        self.assertTrue(self.compare().json["verified"])
        np.testing.assert_array_equal(self.recognizer.selected_faces[-1], face)

    def test_no_id_face_rejects_after_valid_selfie(self):
        self.detector.detect = Mock(side_effect=[(1, np.zeros((1, 15))), (1, None)])
        response = self.compare()
        self.assertEqual(response.json["code"], "FACE_NOT_DETECTED")
        self.assertFalse(response.json["verified"])

    def test_cli_default_remains_strict_and_all_thresholds_unchanged(self):
        import verify
        self.assertEqual(verify.COSINE_THRESHOLD, .363)
        self.assertEqual(verify.YUNET_SCORE_THRESHOLD, .60)
        self.assertEqual(verify.YUNET_NMS_THRESHOLD, .30)
        self.assertEqual(verify.YUNET_TOP_K, 5000)
        with self.assertRaises(verify.VerificationError) as caught:
            verify.extract_feature(np.zeros((180, 240, 3), dtype=np.uint8), "Image 1", Detector(2), self.recognizer)
        self.assertEqual(caught.exception.code, "MULTIPLE_FACES")
        with patch.object(verify, "load_image", return_value=np.zeros((180, 240, 3), dtype=np.uint8)), \
             patch.object(verify, "load_models", return_value=(Detector(), self.recognizer)), \
             patch("builtins.print"):
            self.assertEqual(verify.main(["image1", "image2"]), 0)
            self.recognizer.score = .2
            self.assertEqual(verify.main(["image1", "image2"]), 2)

    def test_invalid_images_and_missing_files(self):
        for data in (b"", b"not an image", b"\x89PNG\r\n\x1a\ninvalid"):
            with self.subTest(data=data):
                self.assertEqual(self.compare(selfie=data).json["code"], "INVALID_IMAGE")
        self.assertEqual(self.client.post("/verify", headers=self.headers).status_code, 400)

    def test_nonfinite_and_internal_errors_are_sanitized(self):
        self.recognizer.score = float("nan")
        self.assertEqual(self.compare().status_code, 503)
        self.recognizer.match = Mock(side_effect=cv2.error("secret model path"))
        response = self.compare()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("secret", response.get_data(as_text=True))

    def test_models_loaded_once_and_uploads_never_spool(self):
        # Encoded blank PNG plus padding exceeds Werkzeug's usual disk spool limit.
        padded = self.png + b"\0" * 600000
        with patch("tempfile.TemporaryFile", side_effect=AssertionError("disk write")), \
             patch("tempfile.SpooledTemporaryFile", side_effect=AssertionError("disk spool")), \
             patch("builtins.open", side_effect=AssertionError("file write")), \
             patch.object(cv2, "imwrite", side_effect=AssertionError("image write")):
            self.assertTrue(self.compare(selfie=padded).json["verified"])
            self.assertTrue(self.compare().json["verified"])
        self.loader.assert_called_once()

    def test_oversized_upload_and_extra_fields(self):
        self.assertFalse(self.compare(selfie=b"\0" * (service.MAX_FILE_BYTES + 1)).json["verified"])
        response = self.client.post("/verify", headers=self.headers, data={"verified": "true"})
        self.assertEqual(response.status_code, 400)

    def test_busy_model_fails_closed(self):
        # Reentrant request during inference must not run the shared models again.
        original = self.recognizer.feature
        def feature(image):
            self.assertEqual(self.compare().status_code, 503)
            return original(image)
        self.recognizer.feature = feature
        self.assertTrue(self.compare().json["verified"])

    def test_real_model_load_and_no_face(self):
        app = service.create_app()
        response = app.test_client().post("/verify", headers=self.headers, data={
            "selfie": (BytesIO(self.png), "selfie.png"),
            "government_id": (BytesIO(self.png), "id.png")
        })
        self.assertEqual(response.json["code"], "FACE_NOT_DETECTED")


class MultipartUploadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Real encodings with realistic upload sizes, generated without photos
        # or disk fixtures. This seed/boundary reproduced the old 64 KiB failure.
        pixels = np.random.default_rng(2026).integers(0, 256, (1024, 1024, 3), dtype=np.uint8)
        cls.jpeg = cv2.imencode(".jpg", pixels)[1].tobytes()
        cls.png = cv2.imencode(".png", pixels)[1].tobytes()

    def setUp(self):
        self.secret_env = patch.dict(os.environ, {"FACE_VERIFIER_SECRET": TEST_SECRET})
        self.secret_env.start()
        self.addCleanup(self.secret_env.stop)
        self.detector = Detector()
        self.recognizer = Recognizer(.6721)
        self.loader = Mock(return_value=(self.detector, self.recognizer))
        self.app = service.create_app(self.loader)
        self.client = self.app.test_client()
        self.headers = {"Authorization": f"Bearer {TEST_SECRET}"}

    def files(self, selfie=None, government_id=None):
        return [
            ("selfie", FileStorage(BytesIO(self.jpeg if selfie is None else selfie), "selfie.jpg", content_type="image/jpeg")),
            ("government_id", FileStorage(BytesIO(self.png if government_id is None else government_id), "id.png", content_type="image/png")),
        ]

    def body(self, parts):
        boundary, data = encode_multipart(MultiDict(parts), boundary="partyshop-multipart-regression")
        return data, f"multipart/form-data; boundary={boundary}"

    def post(self, parts):
        data, content_type = self.body(parts)
        return self.client.post("/verify", headers=self.headers, data=data, content_type=content_type)

    def test_realistic_large_files_reach_match_and_not_match(self):
        for data in (self.jpeg, self.png):
            self.assertGreater(len(data), 65536)
            self.assertLess(len(data), service.MAX_FILE_BYTES)
        for score, verified, result in ((.6721, True, "MATCH"), (.2, False, "NOT_MATCH")):
            with self.subTest(result=result):
                self.recognizer.score = score
                response = self.post(self.files())
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json, {"success": True, "verified": verified, "result": result})
        self.assertEqual(self.detector.sizes, [(1024, 1024)] * 4)
        self.assertEqual(len(self.recognizer.selected_faces), 4)
        self.loader.assert_called_once()

    def test_both_images_allowed_at_and_just_below_per_file_limit(self):
        self.assertEqual(service.MAX_FILE_BYTES, 5 * 1024 * 1024)
        for size in (service.MAX_FILE_BYTES - 1, service.MAX_FILE_BYTES):
            with self.subTest(size=size):
                # Trailing padding preserves the valid image encoding and lets
                # this exercise exact byte limits with the real OpenCV decoder.
                response = self.post(self.files(self.jpeg.ljust(size, b"\0"), self.png.ljust(size, b"\0")))
                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.json["verified"])

    def test_each_individual_image_over_limit_is_rejected(self):
        for name, encoded in (("selfie", self.jpeg), ("government_id", self.png)):
            with self.subTest(name=name):
                response = self.post(self.files(**{name: encoded.ljust(service.MAX_FILE_BYTES + 1, b"\0")}))
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json["code"], "INVALID_IMAGE")
                self.assertFalse(response.json["verified"])
        self.assertEqual(self.detector.sizes, [])

    def test_total_request_bound_has_safe_size_error(self):
        self.assertEqual(self.app.config["MAX_CONTENT_LENGTH"], 2 * service.MAX_FILE_BYTES + 65536)
        self.assertEqual(self.app.config["MAX_FORM_PARTS"], 2)
        data, content_type = self.body(self.files(
            self.jpeg.ljust(service.MAX_FILE_BYTES, b"\0"),
            self.png.ljust(service.MAX_FILE_BYTES, b"\0")))
        # Both individual files are allowed, but the multipart body plus its
        # epilogue must still respect the independent total request bound.
        data += b"\0" * 65536
        self.assertGreater(len(data), self.app.config["MAX_CONTENT_LENGTH"])
        response = self.client.post("/verify", headers=self.headers, data=data, content_type=content_type)
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json, {
            "success": False, "verified": False, "code": "REQUEST_TOO_LARGE",
            "message": "Each image must be JPEG or PNG and no larger than 5 MB. Submit only one ID and one selfie."
        })
        self.assertEqual(self.detector.sizes, [])

    def test_extra_field_and_extra_file_rejected_by_two_part_limit(self):
        for extra in (("verified", "true"), ("extra_file", FileStorage(BytesIO(self.jpeg), "extra.jpg", content_type="image/jpeg"))):
            with self.subTest(name=extra[0]):
                response = self.post(self.files() + [extra])
                self.assertEqual(response.status_code, 413)
                self.assertEqual(response.json["code"], "REQUEST_TOO_LARGE")
                self.assertFalse(response.json["verified"])
        self.assertEqual(self.detector.sizes, [])

    def test_missing_duplicate_unknown_and_non_file_fields_rejected(self):
        for case in ("missing_selfie", "missing_id", "duplicate", "unknown", "text_field"):
            with self.subTest(case=case):
                parts = self.files()
                if case == "missing_selfie":
                    parts = parts[1:]
                elif case == "missing_id":
                    parts = parts[:1]
                elif case == "duplicate":
                    parts[1] = ("selfie", parts[1][1])
                elif case == "unknown":
                    parts[1] = ("other_image", parts[1][1])
                else:
                    parts[1] = ("government_id", "not a file")
                response = self.post(parts)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json["code"], "INVALID_IMAGE")
                self.assertFalse(response.json["verified"])
        self.assertEqual(self.detector.sizes, [])

    def test_invalid_images_and_mime_mismatch_remain_rejected(self):
        for name, data in (("selfie", b""), ("selfie", b"\xff\xd8\xffinvalid"),
                           ("government_id", b"\x89PNG\r\n\x1a\ninvalid"),
                           ("selfie", self.png), ("government_id", self.jpeg)):
            with self.subTest(name=name, size=len(data)):
                response = self.post(self.files(**{name: data}))
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json["code"], "INVALID_IMAGE")
        self.assertEqual(self.detector.sizes, [])

    def test_large_uploads_use_bytesio_and_never_create_disk_files(self):
        data, content_type = self.body(self.files())
        streams = []
        original = service.MemoryRequest._get_file_stream

        def track_stream(request, *args, **kwargs):
            stream = original(request, *args, **kwargs)
            self.assertIsInstance(stream, BytesIO)
            streams.append(stream)
            return stream

        with patch.object(service.MemoryRequest, "_get_file_stream", track_stream), \
             patch("werkzeug.formparser.default_stream_factory", side_effect=AssertionError("default disk spool")), \
             patch("tempfile.TemporaryFile", side_effect=AssertionError("temporary disk file")), \
             patch("werkzeug.formparser.SpooledTemporaryFile", side_effect=AssertionError("disk spool")), \
             patch("builtins.open", side_effect=AssertionError("file write")), \
             patch("os.open", side_effect=AssertionError("file descriptor write")), \
             patch.object(cv2, "imwrite", side_effect=AssertionError("image write")):
            response = self.client.post("/verify", headers=self.headers, data=data, content_type=content_type)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"success": True, "verified": True, "result": "MATCH"})
        self.assertEqual(len(streams), 2)
        self.assertTrue(all(stream.closed for stream in streams))


if __name__ == "__main__":
    unittest.main()
