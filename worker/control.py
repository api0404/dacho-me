"""Anatomy-guided visual control displacements and stiffness masks."""

from __future__ import annotations

import math

import cv2
import numpy as np

from config import SurgicalPlan
from contours import control_points


def _response(config, action, name):
    return float(config.visual_response.get(action, {}).get(name, 0.0))


def _face_scale(landmarks):
    return max(20.0, float(landmarks["Me"][1] - landmarks["N"][1]))


def _smoothstep(start, end, value):
    t = np.clip((value-start) / max(end-start, 1e-6), 0, 1)
    return t*t*(3-2*t)


def _point_stiffness(point, config):
    region = {
        "rigid": "upper_skull", "upper_lip": "lips", "lower_lip": "lips",
        "mentolabial": "lips", "suprapogonion": "chin",
        "mandibular_submental": "submental", "cervical": "neck",
    }.get(point.region, point.region)
    return np.clip(float(config.region_stiffness.get(region, 0)), 0, 1)


def _rotation_center(image_shape, plan, config):
    if plan.rotation_center_px is not None:
        return np.asarray(plan.rotation_center_px, dtype=float)
    h, w = image_shape[:2]
    return np.asarray((config.rotation_center_rel[0] * w,
                       config.rotation_center_rel[1] * h), dtype=float)


def anchor_displacement(name, location, image_shape, plan: SurgicalPlan, config):
    scale = float(config.px_per_mm)
    dx = scale * (
        _response(config, "LF1", name) * plan.lf1_x
        + _response(config, "BSSO", name) * plan.bsso_x
        + _response(config, "Genio", name) * plan.genio_x
    )
    dy = scale * (
        _response(config, "LF1", name) * plan.lf1_y
        + _response(config, "Genio", name) * plan.genio_y
    )
    if plan.mandibular_rotation_deg:
        angle = math.radians(plan.mandibular_rotation_deg)
        x, y = np.asarray(location, dtype=float) - _rotation_center(image_shape, plan, config)
        rotated = np.array((math.cos(angle)*x - math.sin(angle)*y,
                            math.sin(angle)*x + math.cos(angle)*y))
        dx_rot, dy_rot = (rotated - (x, y)) * _response(config, "Rotation", name)
        dx += dx_rot
        dy += dy_rot
    return np.asarray((dx, dy), dtype=float)


def control_pairs(image_shape, landmarks, plan, config):
    """Return source/destination controls and ordered contour points."""
    points = control_points(landmarks, config.contour_points)
    anchors = {name: anchor_displacement(name, xy, image_shape, plan, config)
               for name, xy in landmarks.items()}
    generated = control_points(landmarks)
    generated_by_region = {}
    for point in generated:
        if point.anchor_a == point.anchor_b:
            delta = anchors.get(point.anchor_a, np.zeros(2))
        else:
            delta = ((1-point.t) * anchors[point.anchor_a]
                     + point.t * anchors[point.anchor_b])
        generated_by_region.setdefault(point.region, []).append((point, delta))

    source, target = [], []
    for point in points:
        location = np.asarray((point.x, point.y), dtype=float)
        if point.name in anchors:
            delta = anchors[point.name]
        elif point.anchor_a in anchors and point.anchor_b in anchors:
            delta = ((1-point.t) * anchors[point.anchor_a]
                     + point.t * anchors[point.anchor_b])
        else:
            choices = generated_by_region.get(point.region, generated_by_region["chin"])
            nearest = min(choices, key=lambda item: np.linalg.norm(
                location - (item[0].x, item[0].y)))
            delta = nearest[1]
        # Apply the user's regional stiffness once, at the source controls.
        # Broad cheek/neck masks must not attenuate an unrelated chin anchor.
        delta = delta * (1 - _point_stiffness(point, config))
        source.append(location)
        target.append(location + delta)

    h, w = image_shape[:2]
    pad = max(0, int(config.pad_right))
    contour = np.asarray(source)
    displacement = np.asarray(target) - contour
    scale = _face_scale(landmarks)
    tangent = np.gradient(contour, axis=0)
    normal = np.column_stack((tangent[:, 1], -tangent[:, 0]))
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-6)
    # Carry a narrow band of tissue with the outline. Controls only on a
    # one-dimensional curve otherwise let nearby texture shear independently.
    for index in range(len(points)):
        for offset in (-.035*scale, .035*scale):
            location = contour[index] + offset*normal[index]
            destination = location + displacement[index]
            if (0 < location[0] < w+pad-1 and 0 < location[1] < h-1
                    and np.min(np.linalg.norm(np.asarray(source)-location, axis=1)) > 2):
                source.append(location)
                target.append(destination)
    for x in np.linspace(0, w+pad-1, 9):
        for y in (0, h-1):
            source.append((x, y)); target.append((x, y))
    for y in np.linspace(0, h-1, 9):
        for x in (0, w+pad-1):
            source.append((x, y)); target.append((x, y))
    # Firm interior anchors keep hair, ear and posterior neck from following
    # the moving lip/chin controls through the interpolation model.
    for x, y in ((0.18*w, 0.28*h), (0.36*w, 0.28*h), (0.40*w, 0.42*h),
                 (0.16*w, 0.62*h), (0.25*w, 0.88*h)):
        source.append((x, y)); target.append((x, y))
    # User-placed posterior references constrain the ear and jaw angle without
    # joining them into the front-profile contour or its normal-offset band.
    for name in ("Trg",):
        if name in landmarks:
            location = np.asarray(landmarks[name], dtype=float)
            source.append(location); target.append(location.copy())
    # Anchor the infraorbital area relative to the nose, independent of crop.
    for x in (landmarks["N"][0]-.14*scale, landmarks["N"][0]-.32*scale):
        for y in np.linspace(landmarks["N"][1], landmarks["Prn"][1], 4):
            source.append((x, y)); target.append((x, y))
    return np.asarray(source, dtype=np.float64), np.asarray(target, dtype=np.float64), points


def prepare_canvas(image, config):
    pad = max(0, int(config.pad_right))
    if not pad:
        return image.copy()
    # Continue each edge row, avoiding a flat-color seam that the moving
    # contour would otherwise bend into a visible stripe.
    return cv2.copyMakeBorder(image, 0, 0, 0, pad, cv2.BORDER_REPLICATE)


def stiffness_mask(shape, landmarks, points, targets, config):
    """Destination-space support; the swept contour retains full movement.

    A new chin projects into pixels that used to be background. Clipping to
    the original silhouette, or applying overlapping neck Gaussians there,
    defeats the interpolator's landmark constraints.
    """
    h, width = shape[:2]
    yy, xx = np.mgrid[:h, :width].astype(np.float32)
    contour = np.asarray([(p.x, p.y) for p in points])
    destinations = np.asarray(targets[:len(points)])
    active = np.linalg.norm(destinations-contour, axis=1) > 1e-7
    if not active.any():
        return np.zeros((h, width), dtype=np.float32)
    swept = np.zeros((h, width), dtype=np.uint8)
    old = np.round(contour).astype(np.int32)
    new = np.round(destinations).astype(np.int32)
    for index in np.flatnonzero(active):
        cv2.line(swept, tuple(old[index]), tuple(new[index]), 255, 2)
    for index in range(len(points)-1):
        if active[index] or active[index+1]:
            polygon = np.array((old[index], old[index+1], new[index+1], new[index]))
            cv2.fillPoly(swept, [polygon], 255)
            cv2.line(swept, tuple(old[index]), tuple(old[index+1]), 255, 2)
            cv2.line(swept, tuple(new[index]), tuple(new[index+1]), 255, 2)
    scale = _face_scale(landmarks)
    distance = cv2.distanceTransform(255-swept, cv2.DIST_L2, 5)
    support = 1 - _smoothstep(.065*scale, .38*scale, distance)
    strengths = config.region_stiffness
    mask = 1 - float(strengths.get("clothing_background", 1))*(1-support)

    # Keep the stationary prefix fixed (e.g. upper lip for isolated genio).
    first = int(np.flatnonzero(active)[0])
    if first > 0:
        top = min(contour[first-1, 1], destinations[first-1, 1],
                  destinations[first, 1]-1)
        end = max(top+1, min(contour[first, 1], destinations[first, 1]))
        mask *= _smoothstep(top, end, yy)

    n = np.asarray(landmarks["N"])
    prn = np.asarray(landmarks["Prn"])
    sn = np.asarray(landmarks["Sn"])
    li = np.asarray(landmarks["LL"])
    # Full protection over the orbit and infraorbital cheek, with the
    # transition on the nasal side and below the nose tip.
    upper = ((1-_smoothstep(n[0]-.03*scale, n[0]+.09*scale, xx))
             * (1-_smoothstep(prn[1], sn[1], yy)))
    mask *= 1 - float(strengths.get("upper_skull", 1))*upper
    hair = ((1-_smoothstep(n[0]-.22*scale, n[0]-.08*scale, xx))
            * (1-_smoothstep(n[1], prn[1], yy)))
    mask *= 1 - float(strengths.get("hair", 1))*hair
    posterior = 1-_smoothstep(n[0]-.65*scale, n[0]-.35*scale, xx)
    mask *= 1 - float(strengths.get("ear", 1))*posterior
    # Cheek stiffness acts deeper than the lip/chin band. It cannot reduce
    # the projection of the surface controls.
    cheek = ((1-_smoothstep(sn[0]-.25*scale, sn[0]-.10*scale, xx))
             * _smoothstep(prn[1], sn[1], yy)
             * (1-_smoothstep(sn[1], li[1], yy)))
    mask *= 1 - float(strengths.get("cheek", .55))*cheek
    return np.clip(mask, 0, 1).astype(np.float32)
