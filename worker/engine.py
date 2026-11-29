"""Atlas deformation only. No measurements, scoring, targets, or case storage.

The inverse displacement field is shared by raster rendering and landmark
inversion; a second analytical landmark-response model is deliberately absent.
"""
import base64
import io

import cv2
import numpy as np
from PIL import Image, ImageOps
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import map_coordinates
from scipy.optimize import least_squares

from config import REQUIRED_LANDMARKS, SurgicalPlan, WarpConfig
from control import control_pairs, stiffness_mask

cv2.setNumThreads(1)
Image.MAX_IMAGE_PIXELS = 40_000_000
ENGINE_VERSION = "atlas-tps-1"


def sample(field, points):
    points = np.asarray(points)
    return np.column_stack([
        map_coordinates(field[:, :, axis], [points[:, 1], points[:, 0]],
                        order=1, mode="nearest", prefilter=False)
        for axis in range(2)
    ])


def inverse_field(shape, landmarks, plan, config):
    source, target, contour = control_pairs(shape, landmarks, plan, config)
    h, w = shape[:2]
    # De-duplicate stationary boundary corners and reject conflicting controls.
    unique = {}
    for before, after in zip(source, target):
        key = tuple(np.round(after, 3))
        if key in unique and np.linalg.norm(unique[key][0] - before) > .5:
            raise ValueError("Movement collapses contour controls. Reduce the movement.")
        unique[key] = (before, after)
    pairs = list(unique.values())
    a, b = np.array([p[0] for p in pairs]), np.array([p[1] for p in pairs])
    model = RBFInterpolator(b, a-b, kernel="thin_plate_spline", smoothing=0, degree=1)
    mask = stiffness_mask(shape, landmarks, contour, target, config)
    # Bounded coarse evaluation, as in morph_tool, followed by pixel-aligned
    # interpolation. This keeps latency independent of the uploaded resolution.
    xs = np.linspace(0, w-1, int(np.ceil((w-1)/3))+1)
    ys = np.linspace(0, h-1, int(np.ceil((h-1)/3))+1)
    xx, yy = np.meshgrid(xs, ys)
    queries = np.column_stack((xx.ravel(), yy.ravel()))
    support = cv2.dilate((mask > 0).astype(np.uint8), np.ones((7, 7), np.uint8))
    indices = np.round(queries).astype(int)
    active = support[indices[:, 1], indices[:, 0]] > 0
    delta = np.zeros_like(queries)
    ids = np.flatnonzero(active)
    for start in range(0, len(ids), 2048):
        batch = ids[start:start+2048]
        delta[batch] = model(queries[batch])
    coarse = delta.reshape(len(ys), len(xs), 2)
    gy, gx = np.mgrid[:h, :w]
    field = sample(coarse, np.column_stack((gx.ravel()*(len(xs)-1)/(w-1),
                                           gy.ravel()*(len(ys)-1)/(h-1))))
    field = field.reshape(h, w, 2) * mask[:, :, None]
    # Folded fields have ambiguous forward landmarks and cannot be measured.
    dx_y, dx_x = np.gradient(field[:, :, 0])
    dy_y, dy_x = np.gradient(field[:, :, 1])
    determinant = (1+dx_x)*(1+dy_y) - dx_y*dy_x
    if not np.isfinite(field).all() or determinant.min() <= .03:
        raise ValueError("This movement folds the image. Reduce the movement or check the landmarks.")
    return field


def render(payload):
    with Image.open(payload["imagePath"]) as source:
        if source.width * source.height > 40_000_000 or max(source.size) >= 32767:
            raise ValueError("Use a photo below 40 megapixels and 32767 pixels per side.")
        image = np.asarray(ImageOps.exif_transpose(source).convert("RGB"))
    height, width = image.shape[:2]
    if [width, height] != [payload["width"], payload["height"]]:
        raise ValueError("Photo dimensions changed. Reload the project before rendering.")
    landmarks = payload["landmarks"]
    missing = [name for name in REQUIRED_LANDMARKS if name not in landmarks]
    if missing:
        raise ValueError("Place these Atlas points first: " + ", ".join(missing))
    names = list(landmarks)
    original = np.array([[landmarks[n]["x"], landmarks[n]["y"]] for n in names], float)
    if not np.isfinite(original).all():
        raise ValueError("Landmarks must be finite.")
    basis = np.asarray(payload["basis"], float)
    if basis.shape != (2, 2) or not np.allclose(basis @ basis.T, np.eye(2), atol=1e-6):
        raise ValueError("Invalid Atlas reference frame.")
    # Canonical frame: anterior/right and inferior/down. Original image pixels
    # remain authoritative; only the deformation field uses this workspace.
    scale = min(1., 1000/max(width, height))
    corners = np.array([[0, 0], [width-1, 0], [0, height-1], [width-1, height-1]])
    corner_frame = corners @ basis.T * scale
    offset = corner_frame.min(axis=0)
    frame_shape = tuple((np.ceil(corner_frame.max(axis=0)-offset).astype(int)+1)[::-1])
    points = original @ basis.T * scale - offset
    controls = dict(zip(names, points))
    if controls["Prn"][0] <= controls["N"][0] or controls["Me"][1] <= controls["N"][1]:
        raise ValueError("Check side facing and head orientation in Atlas before morphing.")
    plan = SurgicalPlan(**payload["plan"])
    if "Trg" in controls:
        from dataclasses import replace
        plan = replace(plan, rotation_center_px=tuple(controls["Trg"]))
    elif plan.mandibular_rotation_deg:
        raise ValueError("Place Trg to use mandibular rotation.")
    config = WarpConfig(px_per_mm=payload["pxPerMm"]*scale)
    zero = not any(payload["plan"].values())
    field = np.zeros((*frame_shape, 2)) if zero else inverse_field(frame_shape, controls, plan, config)
    moved = points.copy()
    for index, point in enumerate(points):
        if zero:
            continue
        def residual(q):
            return q + sample(field, [q])[0] - point
        guess = np.clip(point - sample(field, [point])[0], [0, 0], np.array(frame_shape[::-1])-1)
        result = least_squares(residual, guess, bounds=([0, 0], np.array(frame_shape[::-1])-1),
                               diff_step=1e-4, max_nfev=80, ftol=1e-9, xtol=1e-9, gtol=1e-9)
        if np.linalg.norm(residual(result.x)) > .05:
            raise ValueError("A landmark leaves the renderable area. Reduce the movement.")
        moved[index] = result.x
    restored = (moved + offset) @ basis / scale
    if ((restored < -.1).any() or (restored > np.array([width-1, height-1])+.1).any()):
        raise ValueError("A landmark leaves the photo. Use a wider crop or reduce the movement.")
    out_width, out_height = max(2, round(width*scale)), max(2, round(height*scale))
    # Map output endpoints exactly to original pixel endpoints, for overlays.
    xx, yy = np.meshgrid(np.linspace(0, width-1, out_width), np.linspace(0, height-1, out_height))
    destinations = np.column_stack((xx.ravel(), yy.ravel()))
    frame = destinations @ basis.T * scale - offset
    donors = (frame + sample(field, frame) + offset) @ basis / scale
    raster = cv2.remap(image, donors[:, 0].reshape(out_height, out_width).astype(np.float32),
                       donors[:, 1].reshape(out_height, out_width).astype(np.float32),
                       cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    data = io.BytesIO()
    Image.fromarray(raster).save(data, format="PNG")
    return {"engineVersion": ENGINE_VERSION, "width": out_width, "height": out_height,
            "image": "data:image/png;base64," + base64.b64encode(data.getvalue()).decode(),
            "landmarks": {name: {"x": float(p[0]), "y": float(p[1])}
                          for name, p in zip(names, restored)}}
