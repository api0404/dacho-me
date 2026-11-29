"""Sparse landmarks, editable contour points, and dense semilandmarks."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Mapping

import numpy as np

from config import REQUIRED_LANDMARKS


REGIONS = (
    "nasal", "philtrum", "upper_lip", "lower_lip", "mentolabial",
    "suprapogonion", "chin", "mandibular_submental", "cervical",
    "cheek", "rigid",
)

SEGMENTS = (
    ("G", "N", "rigid"), ("N", "Prn", "nasal"),
    ("Prn", "Cm", "nasal"), ("Cm", "Sn", "nasal"),
    ("Sn", "UL", "philtrum"), ("UL", "LL", "upper_lip"),
    ("LL", "Sl", "mentolabial"),
    ("Sl", "Pg", "suprapogonion"), ("Pg", "Me", "chin"),
    ("Me", "CervicalPoint", "mandibular_submental"), ("CervicalPoint", "NeckPoint", "cervical"),
)

LANDMARK_REGIONS = {
    "Trg": "rigid", "Sto": "upper_lip",
    "G": "rigid", "N": "nasal", "Prn": "nasal", "Cm": "nasal",
    "Sn": "philtrum", "UL": "upper_lip", "LL": "lower_lip",
    "Sl": "suprapogonion", "Pg": "chin",
    "Me": "chin", "CervicalPoint": "cervical", "NeckPoint": "cervical",
}


@dataclass
class ContourPoint:
    name: str
    x: float
    y: float
    region: str
    kind: str = "semilandmark"
    anchor_a: str | None = None
    anchor_b: str | None = None
    t: float = 0.0

    def to_dict(self):
        return asdict(self)


def _catmull_rom(p0, p1, p2, p3, t):
    t2, t3 = t*t, t*t*t
    return 0.5 * ((2*p1) + (-p0+p2)*t
                  + (2*p0-5*p1+4*p2-p3)*t2
                  + (-p0+3*p1-3*p2+p3)*t3)


def generate_semilandmarks(landmarks: Mapping[str, list[float]], per_segment=6):
    """Interpolate the Atlas profile contour without redefining its landmarks."""
    missing = [name for name in REQUIRED_LANDMARKS if name not in landmarks]
    if missing:
        raise ValueError(f"Missing contour landmarks: {', '.join(missing)}")
    if per_segment < 2:
        raise ValueError("per_segment must be at least 2")
    anchors = [np.asarray(landmarks[name], dtype=float) for name in REQUIRED_LANDMARKS]
    result = []
    for i, (a, b, region) in enumerate(SEGMENTS):
        p0 = anchors[max(i-1, 0)]
        p1 = anchors[i]
        p2 = anchors[i+1]
        p3 = anchors[min(i+2, len(anchors)-1)]
        result.append(ContourPoint(a, float(p1[0]), float(p1[1]),
                                   LANDMARK_REGIONS[a], "landmark", a, a, 0.0))
        for j in range(1, per_segment+1):
            t = j / (per_segment+1)
            position = _catmull_rom(p0, p1, p2, p3, t)
            # Avoid large overshoots from unusually spaced input landmarks.
            margin = 0.12 * np.linalg.norm(p2-p1)
            position = np.clip(position, np.minimum(p1, p2)-margin,
                               np.maximum(p1, p2)+margin)
            result.append(ContourPoint(f"{a}-{b}-{j}", float(position[0]),
                                       float(position[1]), region, "semilandmark", a, b, t))
    last = REQUIRED_LANDMARKS[-1]
    p = anchors[-1]
    result.append(ContourPoint(last, float(p[0]), float(p[1]),
                               LANDMARK_REGIONS[last], "landmark", last, last, 0.0))
    return result


def control_points(landmarks, edited_points=None, per_segment=6):
    """Combine generated contour with user-edited points by stable name."""
    generated = generate_semilandmarks(landmarks, per_segment)
    overrides = {}
    for raw in edited_points or []:
        point = raw if isinstance(raw, ContourPoint) else ContourPoint(**raw)
        overrides[point.name] = point
    generated_names = {point.name for point in generated if point.kind == "semilandmark"}
    explicit_contour = bool(generated_names.intersection(overrides))
    ordered = []
    for point in generated:
        if point.kind == "landmark" or not explicit_contour or point.name in overrides:
            ordered.append(overrides.pop(point.name, point))
    for point in overrides.values():
        distances = [(point.x-other.x)**2 + (point.y-other.y)**2 for other in ordered]
        index = int(np.argmin(distances)) + 1 if distances else 0
        ordered.insert(index, point)
    return ordered
