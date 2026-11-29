"""Deformation parameters only; Atlas owns measurement definitions and targets."""

from dataclasses import dataclass, field
import copy


@dataclass(frozen=True)
class SurgicalPlan:
    lf1_x: float = 0.0
    lf1_y: float = 0.0  # positive is down in image coordinates
    bsso_x: float = 0.0
    mandibular_rotation_deg: float = 0.0  # positive is clockwise on screen
    genio_x: float = 0.0
    genio_y: float = 0.0
    rotation_center_px: tuple[float, float] | None = None



DEFAULT_VISUAL_RESPONSE = {
    "LF1": {"G": 0.0, "N": 0.0, "Prn": 0.08, "Cm": 0.20, "Sn": 0.62,
            "UL": 0.72, "LL": 0.08, "Sl": 0.0, "Pg": 0.0,
            "Me": 0.0, "CervicalPoint": 0.0, "NeckPoint": 0.0},
    "BSSO": {"G": 0.0, "N": 0.0, "Prn": 0.0, "Cm": 0.0, "Sn": 0.0,
             "UL": 0.02, "LL": 0.54, "Sl": 0.94, "Pg": 0.96,
             "Me": 0.88, "CervicalPoint": 0.08, "NeckPoint": 0.0},
    "Genio": {"G": 0.0, "N": 0.0, "Prn": 0.0, "Cm": 0.0, "Sn": 0.0,
              "UL": 0.0, "LL": 0.0, "Sl": 0.30, "Pg": 0.91,
              "Me": 0.90, "CervicalPoint": 0.04, "NeckPoint": 0.0},
    "Rotation": {"G": 0.0, "N": 0.0, "Prn": 0.0, "Cm": 0.0, "Sn": 0.0,
                 "UL": 0.02, "LL": 0.35, "Sl": 0.88, "Pg": 1.0,
                 "Me": 1.0, "CervicalPoint": 0.10, "NeckPoint": 0.0},
}

DEFAULT_REGION_STIFFNESS = {
    "hair": 1.0, "ear": 1.0, "upper_skull": 1.0,
    "clothing_background": 1.0, "cheek": 0.55,
    "lips": 0.0, "chin": 0.0, "submental": 0.0, "neck": 0.85,
}


REQUIRED_LANDMARKS = ["G", "N", "Prn", "Cm", "Sn", "UL", "LL", "Sl", "Pg", "Me", "CervicalPoint", "NeckPoint"]

@dataclass
class WarpConfig:
    px_per_mm: float
    pad_right: int = 0
    contour_points: list = field(default_factory=list)
    rotation_center_rel: tuple = (.38, .47)
    visual_response: dict = field(default_factory=lambda: copy.deepcopy(DEFAULT_VISUAL_RESPONSE))
    region_stiffness: dict = field(default_factory=lambda: dict(DEFAULT_REGION_STIFFNESS))
