import base64
import copy
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
from PIL import Image, ImageDraw
from config import REQUIRED_LANDMARKS, SurgicalPlan, WarpConfig
from contours import generate_semilandmarks
from engine import inverse_field, render, sample

POINTS = {
    "G": (218, 88), "N": (210, 145), "Prn": (301, 233), "Cm": (264, 262),
    "Sn": (245, 287), "UL": (267, 325), "LL": (267, 358), "Sl": (238, 406),
    "Pg": (269, 454), "Me": (246, 485), "CervicalPoint": (176, 508),
    "NeckPoint": (151, 538), "Trg": (184, 214), "Tr": (175, 40),
    "Sto": (250, 341), "ChinBottom": (252, 480), "LowerEyelidPoint": (196, 218),
}


class EngineTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "source.png"
        image = Image.new("RGB", (350, 585), "white")
        draw = ImageDraw.Draw(image)
        for x, y in POINTS.values():
            draw.ellipse((x-3, y-3, x+3, y+3), fill="black")
        image.save(self.path)
        self.payload = dict(imagePath=str(self.path), width=350, height=585,
                            landmarks={k: dict(x=x, y=y) for k, (x, y) in POINTS.items()},
                            basis=[[1, 0], [0, 1]], pxPerMm=4,
                            plan=dict(lf1_x=0, lf1_y=0, bsso_x=0, genio_x=0,
                                      genio_y=0, mandibular_rotation_deg=0))

    def decoded(self, result):
        return np.asarray(Image.open(io.BytesIO(base64.b64decode(result["image"].split(",")[1]))))

    def test_zero_is_identity_and_never_changes_source(self):
        original = self.path.read_bytes()
        result = render(self.payload)
        self.assertEqual(result["landmarks"], self.payload["landmarks"])
        np.testing.assert_array_equal(self.decoded(result), np.asarray(Image.open(self.path)))
        self.assertEqual(original, self.path.read_bytes())

    def test_contour_uses_atlas_ids_and_never_treats_trichion_as_ear(self):
        points = generate_semilandmarks(POINTS)
        self.assertEqual([p.name for p in points if p.kind == "landmark"], REQUIRED_LANDMARKS)
        self.assertNotIn("Tr", [p.name for p in points])
        self.payload["plan"]["bsso_x"] = 2
        result = render(self.payload)
        for name in ["Tr", "Trg", "LowerEyelidPoint"]:
            np.testing.assert_allclose(list(result["landmarks"][name].values()), POINTS[name], atol=.15)

    def test_landmarks_invert_render_field_including_extra_atlas_points(self):
        self.payload["plan"]["genio_x"] = 2
        result = render(self.payload)
        field = inverse_field((585, 350), POINTS, SurgicalPlan(genio_x=2), WarpConfig(4))
        for name, original in POINTS.items():
            p = result["landmarks"][name]
            moved = np.array([p["x"], p["y"]])
            np.testing.assert_allclose(moved + sample(field, [moved])[0], original, atol=.051)
        self.assertGreater(result["landmarks"]["ChinBottom"]["x"], POINTS["ChinBottom"][0]+1)
        # A dark landmark painted on the source must move to the returned point.
        raster = self.decoded(result)
        for name in ["Pg", "ChinBottom"]:
            p = result["landmarks"][name]
            self.assertLess(raster[round(p["y"]), round(p["x"])].mean(), 40)

    def test_mirror_equivalence(self):
        self.payload["plan"]["bsso_x"] = 2
        right = render(self.payload)
        with Image.open(self.path) as image:
            image.transpose(Image.Transpose.FLIP_LEFT_RIGHT).save(self.path)
        for p in self.payload["landmarks"].values(): p["x"] = 349-p["x"]
        self.payload["basis"] = [[-1, 0], [0, 1]]
        left = render(self.payload)
        for name, p in left["landmarks"].items():
            self.assertAlmostEqual(349-p["x"], right["landmarks"][name]["x"], places=3)
        np.testing.assert_array_equal(self.decoded(left)[:, ::-1], self.decoded(right))

    def test_rotated_photo_uses_reference_basis(self):
        self.payload["plan"]["genio_x"] = 2
        right = render(self.payload)
        with Image.open(self.path) as image:
            image.transpose(Image.Transpose.ROTATE_270).save(self.path)
        self.payload.update(width=585, height=350, basis=[[0, 1], [-1, 0]])
        for p in self.payload["landmarks"].values(): p["x"], p["y"] = 584-p["y"], p["x"]
        rotated = render(self.payload)
        for name, p in rotated["landmarks"].items():
            np.testing.assert_allclose([p["y"], 584-p["x"]], list(right["landmarks"][name].values()), atol=.01)

    def test_large_source_preserves_original_coordinate_units(self):
        with Image.open(self.path) as image:
            image.resize((700, 1170)).save(self.path)
        self.payload.update(width=700, height=1170, pxPerMm=8)
        for p in self.payload["landmarks"].values(): p["x"] *= 2; p["y"] *= 2
        self.payload["plan"]["genio_x"] = 2
        result = render(self.payload)
        self.assertEqual(result["height"], 1000)
        self.assertAlmostEqual(result["landmarks"]["Pg"]["x"] - 538, 2*8*.91, delta=.3)

    def test_missing_points_bad_orientation_and_missing_hinge_are_rejected(self):
        for change in ["missing", "orientation", "hinge", "dimensions"]:
            payload = copy.deepcopy(self.payload)
            if change == "missing": del payload["landmarks"]["Sl"]
            if change == "orientation": payload["basis"] = [[-1, 0], [0, 1]]
            if change == "hinge":
                del payload["landmarks"]["Trg"]
                payload["plan"]["mandibular_rotation_deg"] = 2
            if change == "dimensions": payload["width"] += 1
            with self.subTest(change=change), self.assertRaises(ValueError): render(payload)

    def test_worker_recovers_after_invalid_request(self):
        bad = copy.deepcopy(self.payload)
        del bad["landmarks"]["N"]
        process = subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1]/"worker.py")],
                                 input=json.dumps(bad)+"\n"+json.dumps(self.payload)+"\n", text=True,
                                 capture_output=True, timeout=15,
                                 env={**os.environ, "OPENBLAS_NUM_THREADS": "1"})
        self.assertEqual(process.returncode, 0, process.stderr)
        replies = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertIn("error", replies[0])
        self.assertIn("result", replies[1])


if __name__ == "__main__": unittest.main()
