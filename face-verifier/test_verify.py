"""Focused tests for the optional, metadata-only CLI diagnostic."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import unittest
from unittest.mock import Mock, patch

import numpy as np

import verify


class DetectionDiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.image = np.zeros((300, 400, 3), dtype=np.uint8)
        self.detector = Mock()

    def diagnose(self, faces):
        self.detector.detect.return_value = (1, faces)
        output = StringIO()
        with redirect_stdout(output):
            verify.print_detection_diagnostics(self.image, self.detector)
        self.detector.setInputSize.assert_called_with((400, 300))
        self.detector.detect.assert_called_once_with(self.image)
        return output.getvalue()

    def test_two_boxes_report_metadata_and_area_ratios_without_filtering(self):
        # Synthetic geometry only; these are not measurements of a real selfie.
        faces = np.array([
            [10, 20, 10, 20] + [12345] * 10 + [.65],
            [30, 40, 100, 200] + [12345] * 10 + [.95],
        ], dtype=np.float32)
        original = faces.copy()
        output = self.diagnose(faces)
        self.assertEqual(output, (
            "Detection count: 2\n"
            "Face 1: x=10.0000, y=20.0000, width=10.0000, height=20.0000, "
            "area=200.0000, confidence=0.650000, area_ratio=0.010000\n"
            "Face 2: x=30.0000, y=40.0000, width=100.0000, height=200.0000, "
            "area=20000.0000, confidence=0.950000, area_ratio=1.000000\n"
        ))
        np.testing.assert_array_equal(faces, original)

    def test_single_box_has_ratio_one(self):
        output = self.diagnose(np.array([[10, 20, 100, 200] + [0] * 10 + [.9]]))
        self.assertIn("Detection count: 1", output)
        self.assertIn("area_ratio=1.000000", output)

    def test_no_detections(self):
        self.assertEqual(self.diagnose(None), "Detection count: 0\n")

    def test_invalid_boxes_do_not_produce_misleading_ratios(self):
        faces = np.array([
            [0, 0, 0, 10] + [0] * 10 + [.9],
            [0, 0, -10, -10] + [0] * 10 + [.9],
            [float("nan"), 0, 10, 10] + [0] * 10 + [.9],
        ])
        output = self.diagnose(faces)
        self.assertEqual(output.count("area=INVALID"), 3)
        self.assertEqual(output.count("area_ratio=N/A"), 3)

    def test_diagnostic_cli_never_aligns_extracts_or_matches(self):
        recognizer = Mock()
        self.detector.detect.return_value = (1, None)
        with patch.object(verify, "load_image", return_value=self.image) as load_image, \
             patch.object(verify, "load_models", return_value=(self.detector, recognizer)), \
             patch.object(verify, "extract_feature") as extract_feature, \
             redirect_stdout(StringIO()):
            self.assertEqual(verify.main(["--diagnose", "selfie.jpg"]), 0)
        load_image.assert_called_once_with("selfie.jpg", "Image 1")
        extract_feature.assert_not_called()
        self.assertEqual(recognizer.mock_calls, [])

    def test_cli_requires_two_images_except_in_diagnostic_mode(self):
        for arguments in (["selfie.jpg"], ["--diagnose", "selfie.jpg", "id.jpg"]):
            with self.subTest(arguments=arguments), redirect_stderr(StringIO()):
                with self.assertRaises(SystemExit) as caught:
                    verify.main(arguments)
                self.assertEqual(caught.exception.code, 1)

    def test_diagnostic_opencv_failure_has_error_exit_code(self):
        with patch.object(verify, "load_image", return_value=self.image), \
             patch.object(verify, "load_models", return_value=(self.detector, Mock())), \
             redirect_stderr(StringIO()) as error:
            self.detector.detect.side_effect = verify.cv2.error("Detection failed")
            self.assertEqual(verify.main(["--diagnose", "selfie.jpg"]), 1)
        self.assertIn("Error:", error.getvalue())


if __name__ == "__main__":
    unittest.main()
