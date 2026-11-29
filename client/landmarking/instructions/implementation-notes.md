# FaceIQ implementation notes

The canonical specification uses explicit derived constructions where a score depends on a calculated reference point or line:

- `BrowLevel` is calculated as the mean anatomical y-coordinate of `BrowInnerL` and `BrowInnerR`. The canonical JSON lists `BrowLevel` as derived but does not declare its source landmarks.
- `UpperLipCenter` is the two-dimensional midpoint of `CupidPeakL` and `CupidPeakR`. Measurements referring to upper-lip height use this point. `CupidDip` is used only for Cupid's-bow depth.
- `ChinVerticalIntersection` is the intersection of `MandibleLine` with the reference-oriented vertical through `ChinBottom`. Because `ChinBottom` lies on `MandibleLine`, the intersection is `ChinBottom`. This follows the measurement Markdown's “vertical through the chin endpoint” wording.

All millimetre measurements require explicit project calibration. Without calibration they report `invalid` with a calibration-required message rather than substituting pixels or returning zero.

Harmony scoring uses `scoringCurveConfig.customPoints` from the demographic curve artifact. The measured value is used as curve x; the corresponding Bézier parameter is found by monotonic binary search, and the resulting curve y is the signed weighted score contribution. Values outside the curve use the nearest endpoint score. The `displayCurveConfig` curve is retained separately for standardized visualization, while top-level `idealMin` and `idealMax` remain the authoritative displayed range. Curve points are authoritative even if a source curve's nominal `maxScore` metadata differs from an actual point.
