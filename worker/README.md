# Atlas morph worker

Atlas owns photos, canonical landmarks, calibration, reference planes, ratios,
target ranges, Harmony scoring, plans and project revisions. This directory
contains only the extracted deformation machinery: regional control responses,
Catmull–Rom contour interpolation, stiffness/support masks and thin-plate-spline
image remapping. It has no web server, accounts, case store, measurement engine,
reference ranges or optimizer. The original `/home/niki/morph_tool` is unchanged.

## Use

Open a saved side photo in Atlas and select **morph** to enter the integrated
workspace. The project header stays visible; movement controls, comparison
images and measurements occupy Atlas's three panels. Select **morph** again or
**Back to analysis** to return without losing your view. Place the listed Atlas
profile points and calibrate a known distance on that same photo. Adjust maxilla,
mandible and chin advancement; expand **Vertical movement and rotation** for
vertical movement and rotation. Rotation requires `Trg` and uses it as the hinge.
Positive rotation is clockwise in the normalized right-facing workspace.

Both image views share zoom/pan. Original and simulation readings reuse Atlas's
normal measurement component, including custom palette colors, score rails,
normalized /10 badges, and ideal-range status. The comparison panel has search,
category/availability and improved/worsened filters, and opens the same score
curve dialog. Hover or keyboard-focus highlights the measurement's landmarks.
Numerical change and score improvement are separate; supporting measurements
are not assigned invented scores. All returned landmarks are measured by Atlas's
existing measurement functions and compared against its selected Harmony profile.
The original reference plane and pixels-per-millimeter remain fixed throughout
comparison. Source photos and original landmarks are never overwritten. Named
plans and the current movement parameters are stored under
`views.profile.morph`, version 1, through Atlas's existing revisioned autosave.
Reopening a plan applies it to the *current* source geometry. PNG exports are
the 1000-pixel preview, and comparison JSON includes original-coordinate
landmarks, movements, engine version, reference basis, and Atlas measurements.

## Running locally

From the application root:

```sh
python3 -m venv worker/.venv
worker/.venv/bin/pip install -r worker/requirements.txt
npm --prefix server run build
```

Fastify starts one persistent child process lazily on the first render. The build
copies Python sources to `server/dist/worker/`. The backend uses `MORPH_PYTHON`
when set, otherwise the deployed worker's virtual environment, the development
virtual environment, or `python3`. The deployment script installs the pinned
dependencies in `/opt/dacho-me/dist/worker/.venv`; no new public route outside the
authenticated Atlas API and no separate systemd service are needed.

`POST /landmark-api/projects/:id/morph` accepts a revision, source dimensions,
Atlas landmark snapshot, an orthonormal reference basis, pixels-per-millimeter,
and bounded movement parameters. Fastify resolves the owned photo path itself.
Clients cannot supply filesystem paths. The private stdin/stdout protocol carries
one render at a time; concurrent requests get 429 and renders time out after 45
seconds. The process is killed on timeout or backend shutdown. A subsequent
request restarts it. Results are discarded if the project revision changed.

The worker inherits only runtime variables needed by Python, not application
secrets. Its stderr is drained, while user-facing installation failures report
503. Check the virtual environment imports directly if the worker cannot start.

## Geometry and limits

- Canonical Atlas IDs are used throughout. `Tr` remains trichion; only `Trg`
  anchors the ear. Atlas's `Sl`, `Pg`, `CervicalPoint` and `NeckPoint` drive their
  respective contour regions using Atlas's definitions. There is no imported
  tangent-intersection definition for `CervicalPoint` or guessed gonion.
- The extracted contour segment list was corrected to match its anchor list;
  it no longer includes the removed `Sm` anchor from the source implementation.
- The selected Atlas orientation/reference basis normalizes the deformation
  field, including left-facing and rotated photos. The original photo is sampled
  once, directly through that field; the source image itself is never mirrored
  or rotated on disk.
- Every Atlas landmark, including ones outside the sparse control contour, is
  located by numerical inversion of the same masked field used for rendering.
  This avoids the source tool's separate visual and analytical response models.
  Inversion residual must be below 0.05 working pixels. Folded fields and points
  leaving the photo are rejected rather than reported with misleading ratios.
- Source images are EXIF-normalized to match browser orientation and checked
  against the project dimensions. Images are limited to 40 megapixels and less
  than 32767 pixels per side. Preview fields/raster have a 1000-pixel source-axis
  limit; returned landmarks remain in original-image coordinates.
- Tissue-response coefficients are approximate visual parameters, not patient
  outcome estimates. The first release has one TPS model, automatic contour
  interpolation and fixed regional stiffness. No optimizer, manual contour
  editor, full-resolution export or alternative warp models are included.

## Verification

```sh
OPENBLAS_NUM_THREADS=1 worker/.venv/bin/python -m unittest discover -s worker/tests -v
npm run check
npm test
```

For environments with read-only generated `server/dist` files, use
`DACHO_BUILD_DIR=.morph-test-dist npm --prefix server run build`, then run the
server test suite from `server/` with
`DACHO_TEST_BUILD_DIR=../.morph-test-dist node --test test/*.test.mjs`.

Browser integration tests use a generated profile fixture and the real Python
engine behind intercepted project requests. Serve a built frontend at
`http://127.0.0.1:8098` and run `npm --prefix client run test:morph-browser`.
Override `LANDMARKING_TEST_URL` with the `/landmarking/` base URL if necessary.
This checks rendering, Atlas scoring, plan persistence/reopening, unchanged source
landmarks, both exports, native workspace navigation, shared score colors, filters,
score-curve inspection and mobile overflow. API tests separately exercise the
actual Fastify-to-worker path and access control with a temporary database.

Numerical implementation references:
[SciPy RBFInterpolator](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.RBFInterpolator.html)
and [OpenCV remapping](https://docs.opencv.org/4.x/da/d54/group__imgproc__transform.html).
