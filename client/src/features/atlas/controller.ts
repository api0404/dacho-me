// @ts-nocheck -- Canvas interaction controller; geometry and API boundaries remain separate.
import { openMorphWorkspace } from "./morph";
import { createMeasurementRow } from "./measurement-row";
import {
  canonicalLandmarksForView,
  landmarksForView,
  faceIqSpec,
} from "../../../landmarking/landmarks/definitions.js";
import {
  imageToNormalized,
  imageToViewport,
  viewportToImage,
  clampToImage,
} from "../../../landmarking/geometry/coordinates.js";
import {
  anatomicalToImage,
  imageToAnatomical,
  rotationToHorizontal,
  rotationToVertical,
} from "../../../landmarking/geometry/transforms.js";
import { distance } from "../../../landmarking/geometry/geometry.js";
import {
  calculateMeasurements,
  measurementsUsingLandmark,
} from "../../../landmarking/geometry/measurements.js";
import { calculateDerivedConstructions } from "../../../landmarking/geometry/derived.js";
import {
  calculateFrankfortEstimate,
  defaultFrankfortEstimateSettings,
  estimatedFHLineInImage,
} from "../../../landmarking/geometry/frankfort.js";
import {
  nPerpendicularLineInImage,
  orientPointsToProfileReference,
  profileReferenceAngleDegrees,
  referencePointToImage,
} from "../../../landmarking/geometry/reference-planes.js";
import {
  buildExportData,
  downloadBlob,
  downloadJson,
} from "../../../landmarking/export/project.js";
import { createAnnotatedPng } from "../../../landmarking/export/annotated-image.js";
import {
  buildHarmonyPlot,
  formatHarmonyValue,
  formatIdealRanges,
  harmonyScoreAt,
  harmonyScoreBand,
  harmonyView,
  isWithinIdealRanges,
  validateHarmonyProfile,
} from "../../../landmarking/geometry/harmony.js";
import harmonyCatalogData from "../../../landmarking/data/harmony/catalog.json";
const harmonyProfileModules = import.meta.glob(
  "../../../landmarking/data/harmony/*.json",
  { eager: true, import: "default" },
);

export function mountAtlas() {
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const canvas = $("#canvas");
const ctx = canvas.getContext("2d", { alpha: false });
const viewport = $("#viewport");
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const heicTypes = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);
const isHeicFile = (file) =>
  heicTypes.has(file?.type) || /\.(?:heic|heif)$/i.test(file?.name || "");
const isSupportedImage = (file) =>
  allowedTypes.has(file?.type) || isHeicFile(file);
const landmarkingBasePath = "/landmarking/";
const defaultLayoutWidths = { left: 292, right: 318, reviewPreview: null };
const appearanceColors = {
  accentPrimary: {
    input: "#accent-primary",
    css: "--accent-primary",
    default: "#f2b84b",
  },
  accentSecondary: {
    input: "#accent-secondary",
    css: "--accent-secondary",
    default: "#72beff",
  },
  scoreExcellent: {
    input: "#score-excellent",
    css: "--score-excellent",
    default: "#78b98d",
  },
  scoreGood: { input: "#score-good", css: "--score-good", default: "#d2ae5f" },
  scoreFair: { input: "#score-fair", css: "--score-fair", default: "#d28b5f" },
  scoreLow: { input: "#score-low", css: "--score-low", default: "#ca7b7b" },
  scoreSupporting: {
    input: "#score-supporting",
    css: "--score-supporting",
    default: "#96979b",
  },
  harmonyRange: {
    input: "#harmony-range",
    css: "--harmony-range",
    default: "#f2b84b",
  },
  harmonyCurrent: {
    input: "#harmony-current",
    css: "--harmony-current",
    default: "#ececed",
  },
};
const defaultAppearanceColors = () =>
  Object.fromEntries(
    Object.entries(appearanceColors).map(([key, config]) => [
      key,
      config.default,
    ]),
  );

function readLayoutWidths() {
  try {
    return {
      ...defaultLayoutWidths,
      ...JSON.parse(localStorage.getItem("dacho-landmarking-layout") || "{}"),
    };
  } catch {
    return { ...defaultLayoutWidths };
  }
}

let layoutWidths = readLayoutWidths();

const slugFromLocation = () => {
  const match = location.pathname.match(/^\/landmarking\/([a-z0-9-]+)\/?$/i);
  return match ? decodeURIComponent(match[1]) : null;
};

const projectPath = (slug) =>
  `${landmarkingBasePath}${encodeURIComponent(slug)}`;
const setProjectLocation = (slug, replace = false) => {
  const target = slug ? projectPath(slug) : landmarkingBasePath;
  history[
    replace || location.pathname === target ? "replaceState" : "pushState"
  ]({ landmarkProjectSlug: slug || null }, "", target);
};

const freshState = () => ({
  schemaVersion: 2,
  measurementSpec: { schema: faceIqSpec.schema, version: faceIqSpec.version },
  workflow: { stage: "mapping", completedAt: null, previewVisible: true },
  view: "front",
  profileFacing: "right",
  image: { filename: "", width: 0, height: 0 },
  transform: { rotationDegrees: 0, flipX: false },
  calibration: { type: "none" },
  frankfortEstimate: defaultFrankfortEstimateSettings(),
  profileReferencePlane: "analysis-horizontal",
  landmarks: {},
  settings: {
    points: true,
    labels: true,
    referenceLines: true,
    measurements: false,
    estimatedFH: true,
    nPerpendicular: false,
    derivedConstructions: false,
    constructionMeasurementId: null,
    harmonyProfileId: null,
    autoAdvance: true,
    ...defaultAppearanceColors(),
  },
});

const validAccent = (value) => /^#[0-9a-f]{6}$/i.test(value || "");
const rgba = (hex, alpha) => {
  const value = validAccent(hex) ? hex.slice(1) : "ffffff";
  return `rgba(${parseInt(value.slice(0, 2), 16)},${parseInt(value.slice(2, 4), 16)},${parseInt(value.slice(4, 6), 16)},${alpha})`;
};

function applyAccentColors() {
  for (const [key, config] of Object.entries(appearanceColors)) {
    const value = validAccent(state.settings[key])
      ? state.settings[key].toLowerCase()
      : config.default;
    state.settings[key] = value;
    document.documentElement.style.setProperty(config.css, value);
    $(config.input).value = value;
  }
}

function migrateProjectState(project) {
  if (
    project.schemaVersion !== 2 ||
    project.measurementSpec?.schema !== faceIqSpec.schema ||
    project.measurementSpec?.version !== faceIqSpec.version
  ) {
    throw new Error(
      "This project uses the retired landmark schema and cannot be opened in the canonical FaceIQ workspace.",
    );
  }
  const migrated = {
    ...freshState(),
    ...project,
    schemaVersion: 2,
    measurementSpec: { schema: faceIqSpec.schema, version: faceIqSpec.version },
    workflow: { ...freshState().workflow, ...(project.workflow || {}) },
    settings: { ...freshState().settings, ...(project.settings || {}) },
    frankfortEstimate: {
      ...defaultFrankfortEstimateSettings(),
      ...(project.frankfortEstimate || {}),
    },
    landmarks: { ...(project.landmarks || {}) },
  };
  return migrated;
}

let state = freshState();
let morphWorkspace = null;
let imageElement = null;
let imageObjectUrl = null;
let sourceFile = null;
let selectedId = "Tr";
let pendingPairedView = null;
let pendingLandmarkAdvance = false;
let newProjectFiles = { front: null, profile: null };
let overlayTemporarilyHidden = false;
let view = { scale: 1, offsetX: 0, offsetY: 0 };
let pointerImage = null;
let dragMode = null;
let dragStart = null;
let spaceHeld = false;
let undoStack = [];
let resizePending = false;
let authenticated = false;
let currentProject = null;
let projectDocument = null;
let saveTimer = null;
let saveInFlight = false;
let saveQueued = false;
let activeSavePromise = null;
let dirty = false;
let changeVersion = 0;
let conflictServerProject = null;
const activePointers = new Map();
let pinch = null;
let hoveredMeasurementId = null;
let measurementFocusBaseView = null;
let measurementFocusAnimation = null;
let measurementFocusRestoreTimer = null;
let harmonyCatalog = null;
const harmonyProfiles = new Map();
let harmonyDialogMeasurementId = null;

const activeHarmonyProfile = () =>
  harmonyProfiles.get(state.settings.harmonyProfileId) ||
  harmonyProfiles.get(harmonyCatalog?.defaultProfileId) ||
  harmonyProfiles.values().next().value ||
  null;
const harmonyEntry = (measurementId) =>
  activeHarmonyProfile()?.measurements?.[harmonyView(state.view)]?.[
    measurementId
  ] || null;
const harmonyCurveScore = (entry, value) =>
  harmonyScoreAt(entry.scoringCurve, value);
const harmonyDisplayScore = (entry, value) =>
  harmonyScoreAt(entry.displayCurve, value);
const formatHarmonyScore = (entry, value) => {
  const score = harmonyCurveScore(entry, value);
  return `${score > 0 ? "+" : ""}${score.toFixed(1)} pts`;
};

async function loadHarmonyProfiles() {
  try {
    const catalog = harmonyCatalogData;
    if (
      catalog.schema !== "dacho-harmony-reference-catalog" ||
      catalog.version !== 1 ||
      !Array.isArray(catalog.profiles)
    )
      throw new Error("Invalid reference catalog.");
    for (const item of catalog.profiles) {
      const profilePath = Object.keys(harmonyProfileModules).find((path) =>
        path.endsWith(`/${item.id}.json`),
      );
      const profile = profilePath ? harmonyProfileModules[profilePath] : null;
      if (!validateHarmonyProfile(profile) || profile.id !== item.id)
        throw new Error(`Invalid reference profile ${item.id}.`);
      harmonyProfiles.set(profile.id, profile);
    }
    harmonyCatalog = catalog;
    updateMeasurements();
  } catch (error) {
    console.warn("Harmony references were not loaded:", error.message);
  }
}

const landmarksEditable = () =>
  Boolean(imageElement) &&
  state.workflow.stage !== "measurements" &&
  state.settings.points &&
  !overlayTemporarilyHidden;
function updateEditingState() {
  const editable = landmarksEditable();
  const reason =
    state.workflow.stage === "measurements"
      ? "ratio review"
      : !state.settings.points || overlayTemporarilyHidden
        ? "points hidden"
        : "";
  viewport.classList.toggle("landmarks-locked", !editable);
  const status = $("#edit-lock-status");
  status.textContent = editable
    ? "Landmarks editable"
    : `Landmarks locked${reason ? ` · ${reason}` : ""}`;
  status.classList.toggle("locked", !editable);
  status.title = editable
    ? "Click or drag to edit landmarks"
    : `Landmark coordinates cannot be changed while ${reason || "editing is unavailable"}.`;
  $("#delete-point").disabled = !editable || !state.landmarks[selectedId];
  $("#undo").disabled = !editable || !undoStack.length;
}

function applyLayoutWidths() {
  const root = document.documentElement.style;
  root.setProperty("--sidebar-left", `${layoutWidths.left}px`);
  root.setProperty("--sidebar-right", `${layoutWidths.right}px`);
  root.setProperty(
    "--review-preview-width",
    layoutWidths.reviewPreview ? `${layoutWidths.reviewPreview}px` : "44vw",
  );
  $("#left-resizer").setAttribute(
    "aria-valuenow",
    String(Math.round(layoutWidths.left)),
  );
  const reviewing = state.workflow.stage === "measurements";
  const rightValue = reviewing
    ? layoutWidths.reviewPreview || innerWidth * 0.44
    : layoutWidths.right;
  $("#right-resizer").setAttribute(
    "aria-valuenow",
    String(Math.round(rightValue)),
  );
  $("#right-resizer").setAttribute(
    "aria-label",
    reviewing
      ? "Resize image and measurements split"
      : "Resize measurements panel",
  );
}

function saveLayoutWidths() {
  try {
    localStorage.setItem(
      "dacho-landmarking-layout",
      JSON.stringify(layoutWidths),
    );
  } catch {
    /* Layout persistence is optional. */
  }
}

function layoutLimit(kind) {
  const centerMinimum = innerWidth <= 1120 ? 340 : 420;
  if (kind === "left")
    return {
      min: 220,
      max: Math.max(
        220,
        Math.min(420, innerWidth - layoutWidths.right - centerMinimum - 14),
      ),
    };
  if (kind === "right")
    return {
      min: 260,
      max: Math.max(
        260,
        Math.min(560, innerWidth - layoutWidths.left - centerMinimum - 14),
      ),
    };
  return { min: 340, max: Math.max(340, innerWidth - 420 - 7) };
}

function setLayoutWidth(kind, value) {
  const { min, max } = layoutLimit(kind);
  layoutWidths[kind] = Math.max(min, Math.min(max, value));
  applyLayoutWidths();
}

function setupPanelResizer(element, kind) {
  const activeKind = () =>
    kind === "right" && state.workflow.stage === "measurements"
      ? "reviewPreview"
      : kind;
  element.addEventListener("pointerdown", (event) => {
    if (innerWidth <= 800 || event.button !== 0) return;
    event.preventDefault();
    const resizing = activeKind();
    element.setPointerCapture(event.pointerId);
    element.classList.add("active");
    document.body.classList.add("resizing-panels");
    const move = (pointerEvent) =>
      setLayoutWidth(
        resizing,
        resizing === "left" || resizing === "reviewPreview"
          ? pointerEvent.clientX
          : innerWidth - pointerEvent.clientX,
      );
    const finish = () => {
      element.classList.remove("active");
      document.body.classList.remove("resizing-panels");
      saveLayoutWidths();
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", finish);
      element.removeEventListener("pointercancel", finish);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", finish);
    element.addEventListener("pointercancel", finish);
  });
  element.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const resizing = activeKind();
    const amount = event.shiftKey ? 40 : 12;
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const current =
      resizing === "reviewPreview"
        ? layoutWidths.reviewPreview || innerWidth * 0.44
        : layoutWidths[resizing];
    setLayoutWidth(
      resizing,
      current + direction * amount * (resizing === "right" ? -1 : 1),
    );
    saveLayoutWidths();
  });
  element.addEventListener("dblclick", () => {
    const resizing = activeKind();
    layoutWidths[resizing] = defaultLayoutWidths[resizing];
    applyLayoutWidths();
    saveLayoutWidths();
  });
}

const api = async (path, options = {}) => {
  const response = await fetch(`/api${path}`, {
    cache: "no-store",
    ...options,
  });
  let data = {};
  if (response.status !== 204) {
    const text = await response.text();
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Server unavailable (${response.status})`);
    }
  }
  if (!response.ok) {
    const error = new Error(
      data.error || `Request failed (${response.status})`,
    );
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

const toast = (message) => {
  const element = $("#toast");
  element.textContent = message;
  element.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add("hidden"), 3200);
};

const setSaveStatus = (value) => {
  $("#save-state").textContent = value;
};
const stateSnapshot = () => JSON.parse(JSON.stringify(state));
const projectSnapshot = () => {
  const document = projectDocument || {
    schemaVersion: 2,
    measurementSpec: { schema: faceIqSpec.schema, version: faceIqSpec.version },
    activeView: state.view,
    views: {},
  };
  document.activeView = state.view;
  document.views[state.view] = stateSnapshot();
  return JSON.parse(JSON.stringify(document));
};

function pushUndo() {
  undoStack.push(JSON.stringify(state.landmarks));
  if (undoStack.length > 80) undoStack.shift();
  $("#undo").disabled = false;
}

function markChanged({ immediate = false } = {}) {
  changeVersion += 1;
  dirty = true;
  setSaveStatus(currentProject ? "unsaved changes" : "not saved");
  try {
    localStorage.setItem(
      "dacho-landmarking-recovery",
      JSON.stringify({
        projectId: currentProject?.id,
        revision: currentProject?.revision,
        project: projectSnapshot(),
        savedAt: Date.now(),
      }),
    );
  } catch {
    /* Cache is optional. */
  }
  if (!currentProject || !authenticated) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProject, immediate ? 0 : 900);
}

function saveProject() {
  if (!currentProject || !dirty || conflictServerProject) return;
  if (saveInFlight) {
    saveQueued = true;
    return activeSavePromise;
  }
  saveInFlight = true;
  const savingVersion = changeVersion;
  setSaveStatus("saving…");
  activeSavePromise = (async () => {
    try {
      const result = await api(`/landmark-api/projects/${currentProject.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: currentProject.revision,
          project: projectSnapshot(),
          name: currentProject.name,
        }),
      });
      currentProject = { ...currentProject, ...result.project };
      projectDocument = result.project.project || projectDocument;
      dirty = changeVersion !== savingVersion;
      setSaveStatus(dirty ? "unsaved changes" : "saved");
    } catch (error) {
      if (error.status === 409) {
        conflictServerProject = error.data.current;
        setSaveStatus("save conflict");
        $("#conflict-dialog").showModal();
      } else {
        setSaveStatus("offline · cached locally");
        toast(`Autosave failed: ${error.message}`);
      }
    } finally {
      saveInFlight = false;
      activeSavePromise = null;
      if (saveQueued) {
        saveQueued = false;
        await saveProject();
      }
    }
  })();
  return activeSavePromise;
}

async function flushAutosave() {
  clearTimeout(saveTimer);
  if (activeSavePromise) await activeSavePromise;
  if (dirty && currentProject && !conflictServerProject) await saveProject();
  return !dirty && !conflictServerProject;
}

const getDefinition = (id) =>
  landmarksForView(state.view).find((item) => item.id === id);

function updateLandmarkList() {
  const definitions = landmarksForView(state.view);
  const query = $("#landmark-search").value.trim().toLowerCase();
  const filter = $("#landmark-status-filter").value;
  const currentMeasurement =
    getMeasurements()[state.settings.constructionMeasurementId];
  const list = $("#landmark-list");
  list.replaceChildren();
  let previousGroup = null;
  for (const definition of definitions.filter((item) => {
    if (
      !`${item.id} ${item.name} ${item.description} ${item.group}`
        .toLowerCase()
        .includes(query)
    )
      return false;
    if (filter === "placed" && !state.landmarks[item.id]) return false;
    if (filter === "missing" && state.landmarks[item.id]) return false;
    if (
      filter === "current-measurement" &&
      !currentMeasurement?.requiredLandmarks.includes(item.id)
    )
      return false;
    return true;
  })) {
    if (definition.group !== previousGroup) {
      const heading = document.createElement("div");
      heading.className = "landmark-group";
      heading.textContent = definition.group;
      list.append(heading);
      previousGroup = definition.group;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `landmark-row${state.landmarks[definition.id] ? " placed" : ""}${selectedId === definition.id ? " selected" : ""}`;
    button.dataset.id = definition.id;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(selectedId === definition.id));
    button.title = definition.description;
    button.innerHTML = `<span class="status-dot"></span><span class="landmark-code"></span><span class="landmark-name"></span><span class="landmark-info" aria-hidden="true">ⓘ</span>`;
    button.querySelector(".landmark-code").textContent = definition.id;
    button.querySelector(".landmark-name").textContent = definition.name;
    button.addEventListener("click", () => selectLandmark(definition.id));
    list.append(button);
  }
  const canonical = canonicalLandmarksForView(state.view);
  const placed = canonical.filter((item) => state.landmarks[item.id]).length;
  $("#landmark-progress").textContent =
    `${placed} / ${canonical.length} placed`;
  const selectedRow = list.querySelector(
    `.landmark-row[data-id="${CSS.escape(selectedId)}"]`,
  );
  if (selectedRow)
    requestAnimationFrame(() => {
      const listBounds = list.getBoundingClientRect();
      const rowBounds = selectedRow.getBoundingClientRect();
      if (rowBounds.top < listBounds.top)
        list.scrollTop -= listBounds.top - rowBounds.top;
      else if (rowBounds.bottom > listBounds.bottom)
        list.scrollTop += rowBounds.bottom - listBounds.bottom;
    });
}

function selectLandmark(id) {
  selectedId = id;
  updateLandmarkList();
  updateSelectedPanel();
  draw();
  updateWorkflowGuide();
  viewport.focus({ preventScroll: true });
}

function selectNextMissing(afterSelected = true) {
  const definitions = landmarksForView(state.view);
  const start = afterSelected
    ? Math.max(0, definitions.findIndex((item) => item.id === selectedId) + 1)
    : 0;
  const ordered = [...definitions.slice(start), ...definitions.slice(0, start)];
  selectLandmark(
    (
      ordered.find((item) => !state.landmarks[item.id]) ||
      ordered[0] ||
      definitions[0]
    ).id,
  );
}

function updateWorkflowGuide() {
  const definitions = canonicalLandmarksForView(state.view);
  const placed = definitions.filter((item) => state.landmarks[item.id]).length;
  const remaining = definitions.length - placed;
  const reviewing = state.workflow.stage === "measurements";
  const selected = getDefinition(selectedId);
  $("#review-workflow").disabled =
    !imageElement || (!reviewing && placed === 0);
  $("#review-workflow").title = !imageElement
    ? "Add a photo first"
    : !reviewing && placed === 0
      ? "Place at least one landmark first"
      : "";
  $("#guide-step-photo").className = imageElement ? "complete" : "active";
  $("#guide-step-map").className = reviewing
    ? "complete"
    : imageElement
      ? "active"
      : "";
  $("#guide-step-review").className = reviewing ? "active" : "";
  const action = $("#guide-action");
  if (!imageElement) {
    $("#guide-title").textContent = "Add at least one photo";
    $("#guide-copy").textContent =
      "Front and side are separate; either one is enough to begin.";
    action.textContent = "Start project";
    action.dataset.action = "start";
  } else if (reviewing) {
    $("#guide-title").textContent = "Reviewing available ratios";
    $("#guide-copy").textContent =
      "Landmarks are locked here to prevent accidental changes.";
    action.textContent = "Edit landmarks";
    action.dataset.action = "edit";
  } else if (remaining) {
    $("#guide-title").textContent = placed
      ? `${remaining} ${remaining === 1 ? "landmark" : "landmarks"} left in this view`
      : "Place the first landmark";
    $("#guide-copy").textContent = selected
      ? `Select ${selected.name} (${selected.id}) on the photo. The next missing point will follow automatically.`
      : "Choose a landmark, then place it on the photo.";
    action.textContent = placed ? "Next missing" : "Start mapping";
    action.dataset.action = "next";
  } else {
    $("#guide-title").textContent =
      `${state.view === "profile" ? "Side" : "Front"} mapping complete`;
    $("#guide-copy").textContent =
      "Review the ratios now, or switch views to map the other photo.";
    action.textContent = "Review ratios";
    action.dataset.action = "review";
  }
  $("#mapping-prompt-title").textContent = !imageElement
    ? "Add a photo first"
    : reviewing
      ? "Landmarks locked"
      : selected
        ? `${selected.name} (${selected.id})`
        : "Choose a landmark";
  $("#mapping-prompt-copy").textContent = !imageElement
    ? "Start a project to begin mapping."
    : reviewing
      ? "Return to editing before changing any point."
      : state.landmarks[selectedId]
        ? "Drag the point to refine it, or select the next missing landmark."
        : "Click its exact location on the photo.";
  $("#mapping-prompt").classList.toggle(
    "complete",
    Boolean(state.landmarks[selectedId]),
  );
}

function updateSelectedPanel() {
  const definition = getDefinition(selectedId);
  const point = state.landmarks[selectedId];
  $("#selected-empty").classList.toggle("hidden", Boolean(definition));
  $("#selected-details").classList.toggle("hidden", !definition);
  $("#delete-point").disabled = !point || !landmarksEditable();
  if (!definition) return;
  $("#selected-id").textContent = definition.id;
  $("#selected-name").textContent = definition.name;
  $("#selected-description").textContent = definition.description;
  $("#selected-group").textContent = definition.group;
  const usedBy = measurementsUsingLandmark(
    state.view,
    definition.id,
    state.profileReferencePlane,
  );
  $("#selected-used-by").innerHTML = usedBy.length
    ? `<strong>Used by</strong>${usedBy.map((item) => item.name).join(" · ")}`
    : `<strong>Used by</strong>No canonical measurements`;
  if (!point || !state.image.width) {
    [
      "#coord-x",
      "#coord-y",
      "#coord-nx",
      "#coord-ny",
      "#coord-ax",
      "#coord-ay",
    ].forEach((selector) => ($(selector).textContent = "not placed"));
    return;
  }
  const normalized = imageToNormalized(point, state.image);
  $("#coord-x").textContent = `${point.x.toFixed(2)} px`;
  $("#coord-y").textContent = `${point.y.toFixed(2)} px`;
  $("#coord-nx").textContent = normalized.x.toFixed(8);
  $("#coord-ny").textContent = normalized.y.toFixed(8);
  const anatomical = imageToAnatomical(
    point,
    state.image,
    state.transform,
    state.view,
    state.profileFacing,
  );
  $("#coord-ax").textContent = `${anatomical.x.toFixed(2)} px`;
  $("#coord-ay").textContent = `${anatomical.y.toFixed(2)} px`;
}

function anatomicalPoints() {
  return Object.fromEntries(
    Object.entries(state.landmarks).map(([id, point]) => [
      id,
      imageToAnatomical(
        point,
        state.image,
        state.transform,
        state.view,
        state.profileFacing,
      ),
    ]),
  );
}

function currentFrankfortEstimate(points = anatomicalPoints()) {
  return state.view === "profile"
    ? calculateFrankfortEstimate(points, state.frankfortEstimate)
    : null;
}

function measurementAnatomicalPoints() {
  const points = anatomicalPoints();
  if (state.view !== "profile") return points;
  return orientPointsToProfileReference(
    points,
    profileReferenceAngleDegrees(state, points),
  );
}

function currentPxPerMm() {
  const calibration = state.calibration;
  if (calibration.type === "none") return null;
  if (calibration.type === "ipd") {
    const a = state.landmarks.PuL;
    const b = state.landmarks.PuR;
    return a && b && calibration.referenceMm > 0
      ? distance(a, b) / calibration.referenceMm
      : null;
  }
  const a = state.landmarks[calibration.pointA];
  const b = state.landmarks[calibration.pointB];
  return a && b && calibration.referenceMm > 0
    ? distance(a, b) / calibration.referenceMm
    : null;
}

function getMeasurements() {
  if (!state.image.width) return {};
  const labels = {
    "analysis-horizontal": "analysis horizontal",
    "estimated-fh": "Estimated FH (Ex–Trg)",
    "trg-or": "Trg–Or photographic reference",
  };
  return calculateMeasurements(
    state.view,
    state.landmarks,
    measurementAnatomicalPoints(),
    currentPxPerMm(),
    labels[state.profileReferencePlane] || "analysis horizontal",
    { referencePlaneId: state.profileReferencePlane },
  );
}

function updateFrankfortDisplay() {
  const settings = {
    ...defaultFrankfortEstimateSettings(),
    ...(state.frankfortEstimate || {}),
  };
  const estimate = currentFrankfortEstimate();
  $("#frankfort-source").textContent =
    settings.source === "custom" ? "Custom" : "Population default";
  $("#frankfort-result").textContent = estimate
    ? `Ex–Trg ${estimate.exTrgAngleDeg.toFixed(1)}° · Estimated FH ${estimate.estimatedFHAngleDeg.toFixed(1)}°`
    : "Place Ex and Trg to calculate the estimate.";
  if (!estimate && state.profileReferencePlane === "estimated-fh")
    $("#frankfort-result").textContent +=
      " Measurements will use the analysis horizontal until both points are placed.";
}

function updateMeasurements() {
  updateFrankfortDisplay();
  const measurements = getMeasurements();
  const list = $("#measurements-list");
  list.replaceChildren();
  const entries = Object.values(measurements);
  const profile = activeHarmonyProfile();
  $("#harmony-reference").classList.toggle("hidden", !profile);
  if (profile) $("#harmony-reference-name").textContent = profile.label;
  const complete = entries.filter((item) => item.status === "complete").length;
  $("#measurement-count").textContent =
    `${complete} / ${entries.length} available`;
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "empty-copy";
    empty.textContent =
      "Place the required landmarks to calculate measurements.";
    list.append(empty);
    return;
  }
  const query = $("#measurement-search").value.trim().toLowerCase();
  const filter = $("#measurement-status-filter").value;
  let previousGroup = null;
  for (const result of entries.filter((item) => {
    if (
      !`${item.name} ${item.id} ${item.formula}`.toLowerCase().includes(query)
    )
      return false;
    if (filter === "available" && item.status !== "complete") return false;
    if (filter === "incomplete" && item.status === "complete") return false;
    if (filter === "harmony" && item.type !== "harmony") return false;
    if (filter === "supporting" && item.type !== "supporting") return false;
    return true;
  })) {
    if (result.group !== previousGroup) {
      const heading = document.createElement("div");
      heading.className = "measurement-group";
      heading.textContent = result.group;
      list.append(heading);
      previousGroup = result.group;
    }
    const reference =
      result.type === "harmony" ? harmonyEntry(result.id) : null;
    const row = createMeasurementRow(result, reference);
    row.classList.toggle("active", state.settings.constructionMeasurementId === result.id);
    const detail =
      result.status === "incomplete"
        ? `Missing: ${result.missingLandmarks.map((id) => getDefinition(id)?.name || id).join(", ")}`
        : result.status === "invalid"
          ? result.error
          : result.formula;
    row.title = `${result.label} — ${detail}`;
    row.setAttribute(
      "aria-label",
      `${result.label}, ${row.querySelector("output").textContent}. ${detail}`,
    );
    row.addEventListener("click", () => {
      if (state.workflow.stage === "measurements" && reference)
        return openHarmonyDetail(result, reference);
      state.settings.constructionMeasurementId =
        state.settings.constructionMeasurementId === result.id
          ? null
          : result.id;
      if (state.settings.constructionMeasurementId)
        beginMeasurementFocus(result.id);
      else if (!hoveredMeasurementId) restoreMeasurementView();
      updateMeasurements();
      updateLandmarkList();
      draw();
      markChanged();
    });
    row.addEventListener("mouseenter", () => beginMeasurementFocus(result.id));
    row.addEventListener("mouseleave", () => endMeasurementHover(result.id));
    row.addEventListener("focus", () => beginMeasurementFocus(result.id));
    row.addEventListener("blur", () => endMeasurementHover(result.id));
    list.append(row);
  }
}

const svgElement = (name, attributes = {}) => {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes))
    element.setAttribute(key, String(value));
  return element;
};

function renderHarmonyChart(result, reference) {
  const svg = $("#harmony-chart");
  const title = $("#harmony-chart-title");
  const description = $("#harmony-chart-description");
  svg.replaceChildren(title, description);
  title.textContent = `${result.label} harmony score curve`;
  const statusText =
    result.status === "complete"
      ? `Current value ${formatHarmonyValue(result.value, result.unit)} produces harmony score ${harmonyDisplayScore(reference, result.value).toFixed(1)} out of 10.`
      : "The current value is not available.";
  description.textContent = `${statusText} Highlighted bands show the profile's reference ranges.`;
  const plot = buildHarmonyPlot(reference, reference.displayCurve, {
    sampleCount: 180,
  });
  const defs = svgElement("defs");
  const clip = svgElement("clipPath", { id: "harmony-plot-clip" });
  clip.append(svgElement("rect", plot.bounds));
  defs.append(clip);
  const gradient = svgElement("linearGradient", {
    id: "harmony-area-gradient",
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
  });
  gradient.append(
    svgElement("stop", { offset: "0%", class: "harmony-area-start" }),
    svgElement("stop", { offset: "100%", class: "harmony-area-end" }),
  );
  defs.append(gradient);
  svg.append(defs);
  for (const band of plot.bands)
    svg.append(
      svgElement("rect", {
        class: "harmony-band",
        x: band.x,
        y: plot.bounds.y,
        width: band.width,
        height: plot.bounds.height,
        rx: 4,
        "clip-path": "url(#harmony-plot-clip)",
      }),
    );
  for (const score of [plot.yMin, (plot.yMin + plot.yMax) / 2, plot.yMax]) {
    const y = plot.scaleY(score);
    svg.append(
      svgElement("line", {
        class: "harmony-grid",
        x1: plot.bounds.x,
        x2: plot.bounds.x + plot.bounds.width,
        y1: y,
        y2: y,
      }),
    );
    const label = svgElement("text", {
      class: "harmony-score-label",
      x: plot.bounds.x - 8,
      y: y + 4,
      "text-anchor": "end",
    });
    label.textContent = Number(score).toFixed(0);
    svg.append(label);
  }
  for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
    const value =
      reference.domain.min +
      (reference.domain.max - reference.domain.min) * fraction;
    const x = plot.scaleX(value);
    svg.append(
      svgElement("line", {
        class: "harmony-x-tick",
        x1: x,
        x2: x,
        y1: plot.bounds.y + plot.bounds.height,
        y2: plot.bounds.y + plot.bounds.height + 5,
      }),
    );
    const label = svgElement("text", {
      class: "harmony-x-label",
      x,
      y: plot.bounds.y + plot.bounds.height + 19,
      "text-anchor":
        fraction === 0 ? "start" : fraction === 1 ? "end" : "middle",
    });
    label.textContent = formatHarmonyValue(value, result.unit);
    svg.append(label);
  }
  svg.append(
    svgElement("path", {
      class: "harmony-area",
      d: plot.areaPath,
      "clip-path": "url(#harmony-plot-clip)",
    }),
  );
  svg.append(
    svgElement("path", {
      class: "harmony-curve",
      d: plot.path,
      "clip-path": "url(#harmony-plot-clip)",
    }),
  );
  if (result.status === "complete") {
    const x = plot.clampX(result.value);
    svg.append(
      svgElement("line", {
        class: "harmony-current",
        x1: x,
        x2: x,
        y1: plot.bounds.y,
        y2: plot.bounds.y + plot.bounds.height,
      }),
    );
    const score = harmonyDisplayScore(reference, result.value);
    svg.append(
      svgElement("circle", {
        class: "harmony-current-dot",
        cx: x,
        cy: plot.scaleY(score),
        r: 5,
      }),
    );
    const labelAbove = plot.scaleY(score) > plot.bounds.y + 28;
    const label = svgElement("text", {
      class: "harmony-current-label",
      x: x + (x > plot.bounds.x + plot.bounds.width * 0.82 ? -8 : 8),
      y: plot.scaleY(score) + (labelAbove ? -10 : 18),
      "text-anchor":
        x > plot.bounds.x + plot.bounds.width * 0.82 ? "end" : "start",
    });
    label.textContent = `Current ${formatHarmonyValue(result.value, result.unit)} · ${score.toFixed(1)}/10`;
    svg.append(label);
  }
}

const harmonyMetaItem = (label, value, className = "") => {
  const item = document.createElement("div");
  if (className) item.className = className;
  const caption = document.createElement("span");
  caption.textContent = label;
  const content = document.createElement("strong");
  content.textContent = value;
  item.append(caption, content);
  return item;
};

function openHarmonyDetail(result, reference, { sourceLabel = "Current value", allowConstruction = true } = {}) {
  const profile = activeHarmonyProfile();
  if (!profile) return;
  harmonyDialogMeasurementId = result.id;
  $("#harmony-profile-label").textContent = profile.label;
  $("#harmony-title").textContent = result.label;
  const rangeText = formatIdealRanges(reference.idealRanges, result.unit);
  const complete = result.status === "complete";
  const within =
    complete && isWithinIdealRanges(result.value, reference.idealRanges);
  const currentText = complete
    ? `${formatHarmonyValue(result.value, result.unit)} · ${within ? "within range" : "outside range"}`
    : `Missing ${result.missingLandmarks.length} landmark${result.missingLandmarks.length === 1 ? "" : "s"}`;
  $("#harmony-result").replaceChildren(
    harmonyMetaItem(sourceLabel, currentText),
    harmonyMetaItem("Reference plateau", rangeText),
    harmonyMetaItem(
      "Weighted contribution",
      complete ? formatHarmonyScore(reference, result.value) : "—",
      "secondary",
    ),
  );
  $("#harmony-min").textContent = formatHarmonyValue(
    reference.domain.min,
    result.unit,
  );
  $("#harmony-ideal-label").textContent = `Reference ${rangeText}`;
  $("#harmony-max").textContent = formatHarmonyValue(
    reference.domain.max,
    result.unit,
  );
  $("#harmony-note").textContent =
    "FaceIQ demographic reference; not a medical or universal standard.";
  $("#show-harmony-construction").disabled = !complete || !allowConstruction;
  renderHarmonyChart(result, reference);
  $("#harmony-dialog").showModal();
}

function updateCalibration() {
  const mode = $("#calibration-mode").value;
  $("#known-distance-fields").classList.toggle(
    "hidden",
    mode !== "known-distance",
  );
  $("#reference-mm-wrap").classList.toggle("hidden", mode === "none");
  $("#reference-mm-label").textContent =
    mode === "ipd" ? "Actual IPD (mm)" : "Distance (mm)";
  const referenceMm = Number($("#reference-mm").value);
  state.calibration =
    mode === "none"
      ? { type: "none" }
      : mode === "ipd"
        ? {
            type: "ipd",
            referenceMm: Number.isFinite(referenceMm) ? referenceMm : 0,
          }
        : {
            type: "known-distance",
            pointA: $("#calibration-a").value,
            pointB: $("#calibration-b").value,
            referenceMm: Number.isFinite(referenceMm) ? referenceMm : 0,
          };
  const pxPerMm = currentPxPerMm();
  $("#calibration-result").textContent = pxPerMm
    ? `${pxPerMm.toFixed(4)} px/mm · estimated from a 2D photograph`
    : mode === "none"
      ? "Measurements use image pixels."
      : "Place both reference points and enter a valid distance.";
  updateMeasurements();
  draw();
  markChanged();
}

function populateCalibrationPoints() {
  for (const selector of ["#calibration-a", "#calibration-b"]) {
    const select = $(selector);
    const previous = select.value;
    select.replaceChildren();
    for (const definition of landmarksForView(state.view)) {
      const option = document.createElement("option");
      option.value = definition.id;
      option.textContent = `${definition.id} — ${definition.name}`;
      select.append(option);
    }
    if ([...select.options].some((option) => option.value === previous))
      select.value = previous;
  }
  if (!$("#calibration-a").value)
    $("#calibration-a").value = landmarksForView(state.view)[0].id;
  if (!$("#calibration-b").value)
    $("#calibration-b").value = landmarksForView(state.view)[1].id;
}

function setCanvasSize() {
  const rect = viewport.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const width = Math.max(1, Math.round(rect.width * dpr));
  const height = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width: rect.width, height: rect.height, dpr };
}

function fitImage() {
  if (!imageElement) return;
  cancelMeasurementFocus();
  view = fittedImageView();
  updateZoomOutput();
  draw();
}

function fittedImageView() {
  const rect = viewport.getBoundingClientRect();
  const scale =
    Math.min(rect.width / state.image.width, rect.height / state.image.height) *
    0.96;
  return {
    scale,
    offsetX: (rect.width - state.image.width * scale) / 2,
    offsetY: (rect.height - state.image.height * scale) / 2,
  };
}

function updateZoomOutput() {
  $("#zoom-output").textContent = imageElement
    ? `${Math.round(view.scale * 100)}%`
    : "—";
}

function zoomAt(factor, center) {
  if (!imageElement) return;
  const before = viewportToImage(center, view);
  view.scale = Math.max(0.005, Math.min(32, view.scale * factor));
  view.offsetX = center.x - before.x * view.scale;
  view.offsetY = center.y - before.y * view.scale;
  updateZoomOutput();
  draw();
}

function drawReferenceLines() {
  const primary = state.settings.accentPrimary;
  const secondary = state.settings.accentSecondary;
  ctx.save();
  ctx.strokeStyle = rgba(primary, 0.68);
  ctx.lineWidth = 1;
  ctx.setLineDash([7, 6]);
  const drawPath = (ids) => {
    if (!ids.every((id) => state.landmarks[id])) return;
    ctx.beginPath();
    ids.forEach((id, index) => {
      const p = imageToViewport(state.landmarks[id], view);
      index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
    });
    ctx.stroke();
  };
  if (state.view === "front") {
    if (state.settings.referenceLines) {
      drawPath(["Tr", "Me"]);
      drawPath(["PuL", "PuR"]);
    }
  } else {
    if (state.settings.referenceLines) {
      drawPath(["Prn", "Pg"]);
      drawPath(["Trg", "Or"]);
      drawPath(["Go", "Me"]);
      drawPath(["Trg", "Ex"]);
    }
    if (state.settings.estimatedFH) {
      const line = estimatedFHLineInImage(state, anatomicalPoints());
      if (line) {
        const start = imageToViewport(line.start, view);
        const end = imageToViewport(line.end, view);
        ctx.save();
        ctx.strokeStyle = rgba(secondary, 0.92);
        ctx.setLineDash([10, 5]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        const anchor = imageToViewport(state.landmarks.Trg, view);
        ctx.setLineDash([]);
        ctx.font = "600 11px ui-sans-serif,system-ui,sans-serif";
        ctx.fillStyle = secondary;
        ctx.fillText("Estimated FH (Ex–Trg)", anchor.x + 10, anchor.y - 10);
        ctx.restore();
      }
    }
    if (state.settings.nPerpendicular) {
      const line = nPerpendicularLineInImage(state, anatomicalPoints());
      if (line) {
        const start = imageToViewport(line.start, view);
        const end = imageToViewport(line.end, view);
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.9)";
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        const anchor = imageToViewport(state.landmarks.N, view);
        ctx.setLineDash([]);
        ctx.font = "600 11px ui-sans-serif,system-ui,sans-serif";
        ctx.fillStyle = "rgba(255,255,255,.95)";
        ctx.fillText("N′-perp", anchor.x + 10, anchor.y - 10);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function measurementPointToViewport(point) {
  return imageToViewport(measurementPointToImage(point), view);
}

function measurementPointToImage(point) {
  const rawAnatomical = anatomicalPoints();
  return state.view === "profile"
    ? referencePointToImage(
        point,
        state,
        profileReferenceAngleDegrees(state, rawAnatomical),
      )
    : anatomicalToImage(
        point,
        state.image,
        state.transform,
        state.view,
        state.profileFacing,
      );
}

function animateViewTo(target, duration = 180) {
  if (measurementFocusAnimation)
    cancelAnimationFrame(measurementFocusAnimation);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    view = { ...target };
    updateZoomOutput();
    draw();
    return;
  }
  const start = { ...view };
  const startedAt = performance.now();
  const frame = (now) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    view.scale = start.scale + (target.scale - start.scale) * eased;
    view.offsetX = start.offsetX + (target.offsetX - start.offsetX) * eased;
    view.offsetY = start.offsetY + (target.offsetY - start.offsetY) * eased;
    updateZoomOutput();
    draw();
    measurementFocusAnimation =
      progress < 1 ? requestAnimationFrame(frame) : null;
  };
  measurementFocusAnimation = requestAnimationFrame(frame);
}

function focusViewForMeasurement(measurementId) {
  if (
    !imageElement ||
    (state.workflow.stage === "measurements" && !state.workflow.previewVisible)
  )
    return;
  const result = getMeasurements()[measurementId];
  if (!result) return;
  const available = measurementAnatomicalPoints();
  const construction = result.construction || {
    points: Object.fromEntries(
      result.requiredLandmarks
        .filter((id) => available[id])
        .map((id) => [id, available[id]]),
    ),
    derivedPoints: {},
  };
  const imagePoints = Object.values({
    ...(construction.points || {}),
    ...(construction.derivedPoints || {}),
  })
    .map(measurementPointToImage)
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (!imagePoints.length) return;
  const rect = viewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const xs = imagePoints.map((point) => point.x);
  const ys = imagePoints.map((point) => point.y);
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
  const minimumSpan = Math.max(state.image.width, state.image.height) * 0.055;
  const spanX = Math.max(Math.max(...xs) - Math.min(...xs), minimumSpan);
  const spanY = Math.max(Math.max(...ys) - Math.min(...ys), minimumSpan);
  const padding = Math.min(110, Math.min(rect.width, rect.height) * 0.17);
  const fitScale =
    Math.min(rect.width / state.image.width, rect.height / state.image.height) *
    0.96;
  const scale = Math.max(
    fitScale,
    Math.min(
      8,
      (rect.width - padding * 2) / spanX,
      (rect.height - padding * 2) / spanY,
    ),
  );
  animateViewTo({
    scale,
    offsetX: rect.width / 2 - centerX * scale,
    offsetY: rect.height / 2 - centerY * scale,
  });
}

function beginMeasurementFocus(measurementId) {
  clearTimeout(measurementFocusRestoreTimer);
  if (!measurementFocusBaseView) measurementFocusBaseView = { ...view };
  hoveredMeasurementId = measurementId;
  focusViewForMeasurement(measurementId);
  draw();
}

function endMeasurementHover(measurementId) {
  if (hoveredMeasurementId === measurementId) hoveredMeasurementId = null;
  clearTimeout(measurementFocusRestoreTimer);
  measurementFocusRestoreTimer = setTimeout(() => {
    if (hoveredMeasurementId) return;
    if (state.settings.constructionMeasurementId)
      focusViewForMeasurement(state.settings.constructionMeasurementId);
    else restoreMeasurementView();
    draw();
  }, 70);
}

function restoreMeasurementView() {
  clearTimeout(measurementFocusRestoreTimer);
  if (imageElement) animateViewTo(fittedImageView());
  measurementFocusBaseView = null;
}

function cancelMeasurementFocus() {
  clearTimeout(measurementFocusRestoreTimer);
  hoveredMeasurementId = null;
  measurementFocusBaseView = null;
  if (measurementFocusAnimation)
    cancelAnimationFrame(measurementFocusAnimation);
  measurementFocusAnimation = null;
}

function drawDerivedConstructions() {
  const derived = calculateDerivedConstructions(measurementAnatomicalPoints());
  const extent = Math.max(state.image.width, state.image.height) * 2;
  ctx.save();
  ctx.strokeStyle = rgba(state.settings.accentSecondary, 0.82);
  ctx.fillStyle = state.settings.accentSecondary;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([4, 5]);
  for (const [id, item] of Object.entries(derived)) {
    if (id === "ZyLevel" || id === "JawLineIntersection") continue;
    if (item.type === "point") {
      const point = measurementPointToViewport(item);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.setLineDash([]);
      ctx.font = "600 10px ui-sans-serif,system-ui,sans-serif";
      ctx.fillText(id, point.x + 7, point.y - 7);
      ctx.setLineDash([4, 5]);
    } else {
      const startPoint =
        item.type === "horizontal-line"
          ? { x: -extent, y: item.y }
          : item.start;
      const endPoint =
        item.type === "horizontal-line" ? { x: extent, y: item.y } : item.end;
      if (!startPoint || !endPoint) continue;
      const start = measurementPointToViewport(startPoint);
      const end = measurementPointToViewport(endPoint);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawMeasurementConstruction(
  measurementId = state.settings.constructionMeasurementId,
) {
  const result = getMeasurements()[measurementId];
  if (!result) return;
  const availablePoints = measurementAnatomicalPoints();
  const construction = result.construction || {
    points: Object.fromEntries(
      result.requiredLandmarks
        .filter((id) => availablePoints[id])
        .map((id) => [id, availablePoints[id]]),
    ),
    derivedPoints: {},
    lines: [],
    angles: [],
  };
  const accent = state.settings.accentSecondary;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const roleStyle = (role) =>
    ({
      primary: { color: accent, width: 2.4, dash: [], opacity: 1 },
      secondary: {
        color: "rgba(255,255,255,.72)",
        width: 1.75,
        dash: [7, 5],
        opacity: 0.84,
      },
      reference: {
        color: "rgba(255,255,255,.48)",
        width: 1.35,
        dash: [4, 6],
        opacity: 0.72,
      },
    })[role] || { color: accent, width: 2.1, dash: [], opacity: 0.9 };
  const drawDimensionCaps = (start, end, style) => {
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (length < 8) return;
    const nx = -(end.y - start.y) / length;
    const ny = (end.x - start.x) / length;
    const half = 5;
    ctx.beginPath();
    ctx.moveTo(start.x - nx * half, start.y - ny * half);
    ctx.lineTo(start.x + nx * half, start.y + ny * half);
    ctx.moveTo(end.x - nx * half, end.y - ny * half);
    ctx.lineTo(end.x + nx * half, end.y + ny * half);
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.setLineDash([]);
    ctx.stroke();
  };
  const displayLines = [];
  for (const line of construction.lines) {
    if (!line.start || !line.end) continue;
    const start = measurementPointToViewport(line.start);
    const end = measurementPointToViewport(line.end);
    const style = roleStyle(line.role);
    displayLines.push({
      start,
      end,
      label: line.label,
      role: line.role,
      kind: line.kind,
    });
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = "rgba(5,6,7,.72)";
    ctx.lineWidth = style.width + 3.4;
    ctx.stroke();
    ctx.setLineDash(style.dash);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = style.color;
    ctx.globalAlpha = style.opacity;
    ctx.lineWidth = style.width;
    if (line.role === "primary") {
      ctx.shadowColor = rgba(accent, 0.38);
      ctx.shadowBlur = 7;
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    if (line.kind === "dimension") drawDimensionCaps(start, end, style);
    if (line.label) {
      const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
      const nx = -(end.y - start.y) / length;
      const ny = (end.x - start.x) / length;
      const x = (start.x + end.x) / 2 + nx * 13;
      const y = (start.y + end.y) / 2 + ny * 13;
      drawCanvasBadge(line.label, x, y, {
        compact: true,
        muted: line.role !== "primary",
      });
    }
  }
  let valuePosition = null;
  const drawAngleArc = (angleConstruction, index = 0) => {
    const vertex = measurementPointToViewport(angleConstruction.vertex);
    const rayA = measurementPointToViewport(angleConstruction.rayA);
    const rayB = measurementPointToViewport(angleConstruction.rayB);
    const startAngle = Math.atan2(rayA.y - vertex.y, rayA.x - vertex.x);
    const endAngle = Math.atan2(rayB.y - vertex.y, rayB.x - vertex.x);
    let delta = endAngle - startAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const shortestRay = Math.min(
      Math.hypot(rayA.x - vertex.x, rayA.y - vertex.y),
      Math.hypot(rayB.x - vertex.x, rayB.y - vertex.y),
    );
    const radius = Math.max(18, Math.min(34 + index * 2, shortestRay * 0.38));
    const style = roleStyle(angleConstruction.role);
    ctx.beginPath();
    ctx.arc(
      vertex.x,
      vertex.y,
      radius,
      startAngle,
      startAngle + delta,
      delta < 0,
    );
    ctx.strokeStyle = style.color;
    ctx.lineWidth = 2.25;
    ctx.setLineDash([]);
    ctx.stroke();
    const middle = startAngle + delta / 2;
    const labelPosition = {
      x: vertex.x + Math.cos(middle) * (radius + 28),
      y: vertex.y + Math.sin(middle) * (radius + 28),
    };
    if (angleConstruction.label)
      drawCanvasBadge(
        angleConstruction.label,
        labelPosition.x,
        labelPosition.y,
        { compact: true, muted: true },
      );
    return labelPosition;
  };
  if (construction.angles?.length) {
    const angleLabels = construction.angles.map((item, index) =>
      drawAngleArc(item, index),
    );
    valuePosition = {
      x:
        angleLabels.reduce((sum, point) => sum + point.x, 0) /
        angleLabels.length,
      y:
        angleLabels.reduce((sum, point) => sum + point.y, 0) /
        angleLabels.length,
    };
  } else if (result.unit === "deg" && displayLines.length >= 2) {
    const first = displayLines[0];
    const second = displayLines[1];
    const x1 = first.start.x;
    const y1 = first.start.y;
    const dx1 = first.end.x - x1;
    const dy1 = first.end.y - y1;
    const x2 = second.start.x;
    const y2 = second.start.y;
    const dx2 = second.end.x - x2;
    const dy2 = second.end.y - y2;
    const denominator = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(denominator) > 1e-6) {
      const t = ((x2 - x1) * dy2 - (y2 - y1) * dx2) / denominator;
      const vertex = { x: x1 + t * dx1, y: y1 + t * dy1 };
      const targetAngle = Math.min(
        Math.abs(result.value),
        360 - Math.abs(result.value),
      );
      let best = null;
      for (const directionA of [1, -1])
        for (const directionB of [1, -1]) {
          const startAngle = Math.atan2(dy1 * directionA, dx1 * directionA);
          const endAngle = Math.atan2(dy2 * directionB, dx2 * directionB);
          let delta = endAngle - startAngle;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          const score = Math.abs(
            (Math.abs(delta) * 180) / Math.PI - targetAngle,
          );
          if (!best || score < best.score) best = { startAngle, delta, score };
        }
      const { startAngle, delta } = best;
      const radius = 34;
      ctx.beginPath();
      ctx.arc(
        vertex.x,
        vertex.y,
        radius,
        startAngle,
        startAngle + delta,
        delta < 0,
      );
      ctx.strokeStyle = "rgba(255,255,255,.96)";
      ctx.lineWidth = 2.25;
      ctx.stroke();
      const middle = startAngle + delta / 2;
      valuePosition = {
        x: vertex.x + Math.cos(middle) * (radius + 30),
        y: vertex.y + Math.sin(middle) * (radius + 30),
      };
    }
  }
  const displayedPoints = Object.entries({
    ...construction.points,
    ...construction.derivedPoints,
  });
  const showPointLabels = displayedPoints.length <= 6;
  for (const [id, point] of displayedPoints) {
    const display = measurementPointToViewport(point);
    const derivedPoint = Object.hasOwn(construction.derivedPoints || {}, id);
    ctx.beginPath();
    ctx.arc(display.x, display.y, derivedPoint ? 5 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(8,9,10,.88)";
    ctx.fill();
    ctx.strokeStyle = derivedPoint ? accent : "rgba(255,255,255,.88)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    if (showPointLabels || derivedPoint) {
      ctx.font = "600 10px ui-sans-serif,system-ui,sans-serif";
      ctx.fillStyle = "rgba(255,255,255,.78)";
      ctx.shadowColor = "rgba(0,0,0,.94)";
      ctx.shadowBlur = 4;
      ctx.fillText(id, display.x + 8, display.y - 8);
      ctx.shadowBlur = 0;
    }
  }
  if (result.status === "complete") {
    const places = result.unit === "ratio" ? 3 : 1;
    const sign = result.signConvention && result.value > 0 ? "+" : "";
    const value = `${sign}${result.value.toFixed(places)}${result.unit === "percent" ? "%" : ` ${result.unit}`}`;
    if (!valuePosition) {
      const points = Object.values({
        ...construction.points,
        ...construction.derivedPoints,
      }).map(measurementPointToViewport);
      valuePosition = points.length
        ? {
            x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
            y:
              points.reduce((sum, point) => sum + point.y, 0) / points.length -
              28,
          }
        : displayLines[0]
          ? {
              x: (displayLines[0].start.x + displayLines[0].end.x) / 2,
              y: (displayLines[0].start.y + displayLines[0].end.y) / 2 - 28,
            }
          : null;
    }
    if (valuePosition) drawCanvasBadge(value, valuePosition.x, valuePosition.y);
  }
  ctx.restore();
}

function drawCanvasBadge(text, centerX, centerY, options = {}) {
  ctx.save();
  const compact = Boolean(options.compact);
  const muted = Boolean(options.muted);
  ctx.font = `${compact ? 550 : 650} ${compact ? 10 : 12}px ui-sans-serif,system-ui,sans-serif`;
  const paddingX = compact ? 6 : 8;
  const height = compact ? 18 : 23;
  const width = ctx.measureText(text).width + paddingX * 2;
  const x = centerX - width / 2;
  const y = centerY - height / 2;
  const radius = compact ? 4 : 5;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = compact ? "rgba(13,14,16,.76)" : "rgba(13,14,16,.8)";
  ctx.fill();
  ctx.strokeStyle = compact
    ? muted
      ? "rgba(255,255,255,.1)"
      : "rgba(255,255,255,.16)"
    : rgba(state.settings.accentSecondary, 0.5);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = compact
    ? muted
      ? "rgba(255,255,255,.62)"
      : "rgba(255,255,255,.82)"
    : "rgba(255,255,255,.88)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, centerX, centerY + 0.5);
  ctx.restore();
}

function draw() {
  const size = setCanvasSize();
  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  ctx.fillStyle = "#090a0b";
  ctx.fillRect(0, 0, size.width, size.height);
  if (!imageElement) return;
  ctx.imageSmoothingEnabled = view.scale < 4;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    imageElement,
    view.offsetX,
    view.offsetY,
    state.image.width * view.scale,
    state.image.height * view.scale,
  );
  if (overlayTemporarilyHidden) return;
  const focusedMeasurement =
    hoveredMeasurementId || state.settings.constructionMeasurementId;
  if (
    !focusedMeasurement &&
    (state.settings.referenceLines ||
      state.settings.estimatedFH ||
      state.settings.nPerpendicular)
  )
    drawReferenceLines();
  if (!focusedMeasurement && state.settings.derivedConstructions)
    drawDerivedConstructions();
  if (!focusedMeasurement && state.settings.points) {
    for (const [id, point] of Object.entries(state.landmarks)) {
      const display = imageToViewport(point, view);
      const selected = id === selectedId;
      ctx.beginPath();
      ctx.arc(display.x, display.y, selected ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = selected ? "#ffffff" : state.settings.accentPrimary;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(15,16,17,.92)";
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(display.x, display.y, 10, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(state.settings.accentPrimary, 0.92);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (state.settings.labels) {
        ctx.font = "600 12px ui-sans-serif,system-ui,sans-serif";
        ctx.textBaseline = "middle";
        const width = ctx.measureText(id).width;
        const x = display.x + 10;
        const y = display.y;
        ctx.fillStyle = "rgba(15,16,17,.78)";
        ctx.fillRect(x - 3, y - 9, width + 6, 18);
        ctx.fillStyle = "#fff";
        ctx.fillText(id, x, y);
      }
    }
  }
  if (focusedMeasurement) {
    ctx.fillStyle = "rgba(3,4,5,.1)";
    ctx.fillRect(0, 0, size.width, size.height);
    drawMeasurementConstruction(focusedMeasurement);
  }
  if (
    landmarksEditable() &&
    pointerImage &&
    selectedId &&
    !state.landmarks[selectedId] &&
    dragMode !== "pan"
  ) {
    const p = imageToViewport(pointerImage, view);
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.75)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x - 10, p.y);
    ctx.lineTo(p.x + 10, p.y);
    ctx.moveTo(p.x, p.y - 10);
    ctx.lineTo(p.x, p.y + 10);
    ctx.stroke();
    ctx.restore();
  }
}

function pointAtViewport(position) {
  if (!landmarksEditable()) return null;
  let best = null;
  let bestDistance = 13;
  for (const [id, point] of Object.entries(state.landmarks)) {
    const displayed = imageToViewport(point, view);
    const d = Math.hypot(displayed.x - position.x, displayed.y - position.y);
    if (d < bestDistance) {
      best = id;
      bestDistance = d;
    }
  }
  return best;
}

function placeSelected(point) {
  if (!selectedId || !landmarksEditable()) return;
  const wasMissing = !state.landmarks[selectedId];
  pushUndo();
  state.landmarks[selectedId] = clampToImage(point, state.image);
  pendingLandmarkAdvance = wasMissing && state.settings.autoAdvance !== false;
  updateLandmarkList();
  updateSelectedPanel();
  updateMeasurements();
  updateWorkflowGuide();
  draw();
  markChanged();
}

function removeSelected() {
  if (!landmarksEditable() || !state.landmarks[selectedId]) return;
  pushUndo();
  delete state.landmarks[selectedId];
  updateLandmarkList();
  updateSelectedPanel();
  updateMeasurements();
  draw();
  markChanged({ immediate: true });
}

function pointerPosition(event) {
  const rect = viewport.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

viewport.addEventListener("pointerdown", (event) => {
  if (!imageElement) return;
  viewport.setPointerCapture(event.pointerId);
  activePointers.set(event.pointerId, pointerPosition(event));
  if (activePointers.size === 2) {
    const [a, b] = [...activePointers.values()];
    pinch = {
      distance: Math.hypot(b.x - a.x, b.y - a.y),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
    dragMode = "pinch";
    return;
  }
  const position = pointerPosition(event);
  if (spaceHeld || event.button === 1) {
    dragMode = "pan";
    dragStart = { ...position, offsetX: view.offsetX, offsetY: view.offsetY };
    viewport.classList.add("panning");
  } else if (!landmarksEditable()) {
    dragMode = null;
  } else {
    const hit = pointAtViewport(position);
    if (hit) {
      selectLandmark(hit);
      pushUndo();
      dragMode = "point";
      viewport.classList.add("dragging-point");
    } else {
      const point = viewportToImage(position, view);
      if (
        point.x >= 0 &&
        point.y >= 0 &&
        point.x <= state.image.width &&
        point.y <= state.image.height
      ) {
        placeSelected(point);
        dragMode = "point";
      }
    }
  }
});

viewport.addEventListener("pointermove", (event) => {
  const position = pointerPosition(event);
  activePointers.set(event.pointerId, position);
  pointerImage = imageElement ? viewportToImage(position, view) : null;
  if (dragMode === "pinch" && activePointers.size >= 2) {
    const [a, b] = [...activePointers.values()];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pinch?.distance) zoomAt(d / pinch.distance, center);
    pinch = { distance: d, center };
    return;
  }
  if (dragMode === "pan" && dragStart) {
    view.offsetX = dragStart.offsetX + position.x - dragStart.x;
    view.offsetY = dragStart.offsetY + position.y - dragStart.y;
    draw();
    return;
  }
  if (
    dragMode === "point" &&
    landmarksEditable() &&
    selectedId &&
    state.landmarks[selectedId]
  ) {
    state.landmarks[selectedId] = clampToImage(
      viewportToImage(position, view),
      state.image,
    );
    updateSelectedPanel();
    updateMeasurements();
    draw();
    return;
  }
  draw();
});

const endPointer = (event) => {
  activePointers.delete(event.pointerId);
  if (dragMode === "point") markChanged();
  if (activePointers.size < 2) pinch = null;
  dragMode = null;
  dragStart = null;
  viewport.classList.remove("panning", "dragging-point");
  if (pendingLandmarkAdvance) {
    pendingLandmarkAdvance = false;
    selectNextMissing(true);
  }
};
viewport.addEventListener("pointerup", endPointer);
viewport.addEventListener("pointercancel", endPointer);
viewport.addEventListener("pointerleave", () => {
  if (!dragMode) {
    pointerImage = null;
    draw();
  }
});
viewport.addEventListener(
  "wheel",
  (event) => {
    if (!imageElement) return;
    event.preventDefault();
    zoomAt(Math.exp(-event.deltaY * 0.0015), pointerPosition(event));
  },
  { passive: false },
);

function editableTarget(target) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}
document.addEventListener("keydown", (event) => {
  if (
    document.body.classList.contains("morph-mode") ||
    editableTarget(event.target) ||
    $("#project-home").contains(event.target) ||
    $("#conflict-dialog").open ||
    $("#new-project-dialog").open ||
    $("#replace-view-dialog").open ||
    $("#harmony-dialog").open
  )
    return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (!landmarksEditable()) return;
    const previous = undoStack.pop();
    if (previous) {
      state.landmarks = JSON.parse(previous);
      updateAll();
      markChanged();
    }
    return;
  }
  if (event.code === "Space") {
    event.preventDefault();
    spaceHeld = true;
  }
  if (event.key.toLowerCase() === "h") {
    overlayTemporarilyHidden = true;
    dragMode = null;
    viewport.classList.remove("dragging-point");
    updateEditingState();
    draw();
  }
  if (["Delete", "Backspace"].includes(event.key)) {
    event.preventDefault();
    removeSelected();
  }
  if (event.key === "Enter") {
    event.preventDefault();
    selectNextMissing(true);
  }
  if (
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) &&
    landmarksEditable() &&
    state.landmarks[selectedId]
  ) {
    event.preventDefault();
    pushUndo();
    const step = event.shiftKey ? 0.1 : 1;
    const point = state.landmarks[selectedId];
    if (event.key === "ArrowLeft") point.x -= step;
    if (event.key === "ArrowRight") point.x += step;
    if (event.key === "ArrowUp") point.y -= step;
    if (event.key === "ArrowDown") point.y += step;
    state.landmarks[selectedId] = clampToImage(point, state.image);
    updateSelectedPanel();
    updateMeasurements();
    draw();
    markChanged();
  }
});
document.addEventListener("keyup", (event) => {
  if (event.code === "Space") spaceHeld = false;
  if (event.key.toLowerCase() === "h") {
    overlayTemporarilyHidden = false;
    updateEditingState();
    draw();
  }
});

async function decodeImage(blob, filename) {
  if (isHeicFile({ type: blob.type, name: filename })) {
    setSaveStatus("converting HEIC…");
    const response = await fetch("/api/media/convert-heic", {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "application/octet-stream",
        "X-File-Name": encodeURIComponent(filename || "photo.heic"),
      },
      body: blob,
    });
    if (!response.ok) {
      let message = "HEIC conversion failed.";
      try {
        message = (await response.json()).error || message;
      } catch {
        /* Keep the useful fallback. */
      }
      throw new Error(message);
    }
    const convertedName = `${String(filename || "photo").replace(/\.(?:heic|heif)$/i, "")}.jpg`;
    blob = new File([await response.blob()], convertedName, {
      type: "image/jpeg",
      lastModified: blob.lastModified || Date.now(),
    });
    filename = convertedName;
  }
  if (!allowedTypes.has(blob.type))
    throw new Error("Choose a JPEG, PNG, or WebP image.");
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () =>
        reject(new Error("The image could not be decoded."));
      image.src = url;
    });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  if (!image.naturalWidth || !image.naturalHeight) {
    URL.revokeObjectURL(url);
    throw new Error("The image has invalid dimensions.");
  }
  if (
    image.naturalWidth * image.naturalHeight > 100_000_000 &&
    !confirm(
      "This image exceeds 100 megapixels and may be slow or exceed browser export limits. Continue?",
    )
  ) {
    URL.revokeObjectURL(url);
    throw new Error("Image cancelled.");
  }
  if (imageObjectUrl) URL.revokeObjectURL(imageObjectUrl);
  imageObjectUrl = url;
  imageElement = image;
  sourceFile =
    blob instanceof File
      ? blob
      : new File([blob], filename, { type: blob.type });
  return { filename, width: image.naturalWidth, height: image.naturalHeight };
}

async function startNewProject(
  file,
  initialView = "front",
  requestedName = "",
) {
  try {
    if (currentProject && !(await flushAutosave()))
      throw new Error(
        "Resolve the current save conflict before starting another project.",
      );
    if (
      !currentProject &&
      imageElement &&
      Object.keys(state.landmarks).length &&
      !confirm("Discard the current unsaved local project?")
    )
      return;
    const image = await decodeImage(
      file,
      file.name || `pasted-${Date.now()}.png`,
    );
    state = freshState();
    state.view = initialView;
    state.image = image;
    selectedId = landmarksForView(initialView)[0].id;
    undoStack = [];
    currentProject = null;
    conflictServerProject = null;
    projectDocument = {
      schemaVersion: 2,
      measurementSpec: {
        schema: faceIqSpec.schema,
        version: faceIqSpec.version,
      },
      activeView: state.view,
      views: { [state.view]: stateSnapshot() },
    };
    updateAll();
    fitImage();
    openWorkspace();
    const defaultName =
      image.filename.replace(/\.[^.]+$/, "") || "Untitled project";
    const name = requestedName.trim() || defaultName;
    setSaveStatus("uploading private image…");
    const form = new FormData();
    form.append("name", name);
    form.append("view", state.view);
    form.append("project", JSON.stringify(projectSnapshot()));
    form.append("image", sourceFile, image.filename);
    const result = await api("/landmark-api/projects", {
      method: "POST",
      body: form,
    });
    currentProject = { ...result.project, name: result.project.name || name };
    projectDocument = result.project.project || projectDocument;
    dirty = false;
    setProjectLocation(currentProject.slug);
    setSaveStatus("saved");
    updateAll();
    await loadProjects();
    return true;
  } catch (error) {
    setSaveStatus(imageElement ? "local only · not saved" : "not saved");
    toast(
      imageElement
        ? `Image opened locally. Private save failed: ${error.message}`
        : error.message,
    );
    return false;
  }
}

async function loadProject(projectId, { replaceUrl = false } = {}) {
  setSaveStatus("loading…");
  try {
    if (currentProject?.id !== projectId && !(await flushAutosave()))
      throw new Error(
        "Resolve the current save conflict before opening another project.",
      );
    const result = await api(`/landmark-api/projects/${projectId}`);
    const project = result.project;
    const document = project.project;
    if (
      document.schemaVersion !== 2 ||
      document.measurementSpec?.schema !== faceIqSpec.schema
    )
      throw new Error(
        "This project uses the retired landmark schema and cannot be opened.",
      );
    const activeView =
      document.activeView && document.views[document.activeView]
        ? document.activeView
        : Object.keys(document.views)[0];
    const image = project.views[activeView];
    if (!image)
      throw new Error("The selected project view has no private source image.");
    const imageResponse = await fetch(`/api${image.url}`, {
      cache: "no-store",
    });
    if (!imageResponse.ok)
      throw new Error("Private source image could not be loaded.");
    const blob = await imageResponse.blob();
    await decodeImage(blob, image.filename);
    state = migrateProjectState({
      ...document.views[activeView],
      image: {
        filename: image.filename,
        width: image.width,
        height: image.height,
      },
    });
    projectDocument = document;
    currentProject = project;
    selectedId =
      landmarksForView(state.view).find((item) => state.landmarks[item.id])
        ?.id || landmarksForView(state.view)[0].id;
    dirty = false;
    conflictServerProject = null;
    undoStack = [];
    setProjectLocation(project.slug, replaceUrl);
    updateAll();
    fitImage();
    setSaveStatus("saved");
    openWorkspace({ updateUrl: false });
  } catch (error) {
    toast(error.message);
    setSaveStatus("load failed");
  }
}

async function openProjectView(targetView) {
  if (
    !currentProject ||
    !projectDocument?.views[targetView] ||
    !currentProject.views[targetView]
  )
    return false;
  projectDocument.views[state.view] = stateSnapshot();
  const image = currentProject.views[targetView];
  const response = await fetch(`/api${image.url}`, { cache: "no-store" });
  if (!response.ok)
    throw new Error("Private source image could not be loaded.");
  await decodeImage(await response.blob(), image.filename);
  state = migrateProjectState({
    ...projectDocument.views[targetView],
    image: {
      filename: image.filename,
      width: image.width,
      height: image.height,
    },
  });
  projectDocument.activeView = targetView;
  selectedId =
    landmarksForView(targetView).find((item) => state.landmarks[item.id])?.id ||
    landmarksForView(targetView)[0].id;
  undoStack = [];
  updateAll();
  fitImage();
  return true;
}

async function addPairedView(file, requestedView = null) {
  if (!currentProject || !projectDocument)
    return toast("Save the first project view before adding its pair.");
  const targetView =
    requestedView || (state.view === "front" ? "profile" : "front");
  try {
    if (!(await flushAutosave()))
      throw new Error(
        "Resolve the current save conflict before adding a paired view.",
      );
    if (currentProject.views?.[targetView]) return openProjectView(targetView);
    projectDocument.views[state.view] = stateSnapshot();
    const image = await decodeImage(file, file.name || `${targetView}.png`);
    state = freshState();
    state.view = targetView;
    state.image = image;
    state.profileFacing = "right";
    projectDocument.views[targetView] = stateSnapshot();
    projectDocument.activeView = targetView;
    selectedId = landmarksForView(targetView)[0].id;
    updateAll();
    fitImage();
    setSaveStatus(
      `uploading ${targetView === "profile" ? "side" : "front"} photo…`,
    );
    const form = new FormData();
    form.append("view", targetView);
    form.append("revision", String(currentProject.revision));
    form.append("project", JSON.stringify(projectSnapshot()));
    form.append("image", sourceFile, image.filename);
    const result = await api(
      `/landmark-api/projects/${currentProject.id}/views/${targetView}`,
      { method: "POST", body: form },
    );
    currentProject = result.project;
    projectDocument = result.project.project;
    dirty = false;
    setSaveStatus("saved");
    await loadProjects();
  } catch (error) {
    setSaveStatus("additional photo not saved");
    toast(error.message);
  }
}

async function replaceProjectView(file) {
  if (
    !currentProject ||
    !projectDocument ||
    !currentProject.views?.[state.view]
  )
    return toast("Open a saved project photo before replacing it.");
  const targetView = state.view;
  const previousState = stateSnapshot();
  const previousDocument = JSON.parse(JSON.stringify(projectDocument));
  const previousSourceFile = sourceFile;
  try {
    if (!(await flushAutosave()))
      throw new Error(
        "Resolve the current save conflict before replacing a photo.",
      );
    const image = await decodeImage(file, file.name || `${targetView}.png`);
    const replacement = freshState();
    replacement.view = targetView;
    replacement.image = image;
    if (targetView === "profile")
      replacement.profileFacing = previousState.profileFacing || "right";
    state = replacement;
    projectDocument.views[targetView] = stateSnapshot();
    projectDocument.activeView = targetView;
    selectedId = landmarksForView(targetView)[0].id;
    undoStack = [];
    updateAll();
    fitImage();
    setSaveStatus(
      `replacing ${targetView === "profile" ? "side" : "front"} photo…`,
    );
    const replacementFile = sourceFile;
    const form = new FormData();
    form.append("view", targetView);
    form.append("revision", String(currentProject.revision));
    form.append("project", JSON.stringify(projectSnapshot()));
    form.append("image", replacementFile, image.filename);
    const result = await api(
      `/landmark-api/projects/${currentProject.id}/views/${targetView}`,
      { method: "PUT", body: form },
    );
    currentProject = result.project;
    projectDocument = result.project.project;
    dirty = false;
    setSaveStatus("saved");
    updateAll();
    await loadProjects();
    toast(
      `${targetView === "profile" ? "Side" : "Front"} photo replaced. Its landmarks were cleared.`,
    );
  } catch (error) {
    projectDocument = previousDocument;
    state = migrateProjectState(previousState);
    if (previousSourceFile) {
      try {
        await decodeImage(previousSourceFile, previousState.image.filename);
      } catch {
        /* The saved view can still be reopened. */
      }
    }
    selectedId =
      landmarksForView(targetView).find((item) => state.landmarks[item.id])
        ?.id || landmarksForView(targetView)[0].id;
    updateAll();
    fitImage();
    setSaveStatus("replacement failed");
    toast(`Photo was not replaced: ${error.message}`);
  }
}

function openWorkspace({ updateUrl = true } = {}) {
  $("#project-home").classList.add("hidden");
  document.body.classList.remove("project-browser-open");
  $("#close-projects").classList.remove("hidden");
  if (updateUrl && currentProject?.slug)
    setProjectLocation(currentProject.slug);
}
function openProjects({ updateUrl = true } = {}) {
  $("#project-home").classList.remove("hidden");
  document.body.classList.add("project-browser-open");
  $("#close-projects").classList.toggle("hidden", !imageElement);
  if (updateUrl) setProjectLocation(null);
  loadProjects();
}

function renderProjects(projects) {
  const list = $("#project-list");
  list.replaceChildren();
  if (!projects.length) {
    const empty = document.createElement("p");
    empty.className = "empty-copy";
    empty.textContent = "No saved projects yet.";
    list.append(empty);
    return;
  }
  for (const project of projects) {
    const card = document.createElement("article");
    card.className = "project-card";
    const viewNames = Object.keys(project.views);
    const dimensions = viewNames
      .map(
        (view) =>
          `${view === "profile" ? "side" : "front"} ${project.views[view].width}×${project.views[view].height}`,
      )
      .join(" · ");
    card.innerHTML = `<div class="project-thumb">${viewNames.map((view) => (view === "front" ? "F" : "S")).join("+")}</div><div class="project-meta"><strong></strong><span class="project-slug"></span><span class="project-summary"></span></div><div class="project-card-actions"><button data-action="open">open</button><button data-action="rename">rename</button><button data-action="duplicate">duplicate</button><button data-action="delete" class="danger">delete</button></div>`;
    card.querySelector("strong").textContent = project.name;
    card.querySelector(".project-slug").textContent = project.slug;
    card.querySelector(".project-summary").textContent =
      `${dimensions} · ${project.landmarkCount} points · ${new Date(project.updatedAt).toLocaleString()}`;
    card.querySelector('[data-action="open"]').onclick = () =>
      loadProject(project.id);
    card.querySelector('[data-action="rename"]').onclick = async () => {
      const name = prompt("Rename project", project.name);
      if (!name || name === project.name) return;
      try {
        await api(`/landmark-api/projects/${project.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revision: project.revision, name }),
        });
        loadProjects();
      } catch (error) {
        toast(error.message);
      }
    };
    card.querySelector('[data-action="duplicate"]').onclick = async () => {
      try {
        await api(`/landmark-api/projects/${project.id}/duplicate`, {
          method: "POST",
        });
        toast("Project duplicated");
        loadProjects();
      } catch (error) {
        toast(error.message);
      }
    };
    card.querySelector('[data-action="delete"]').onclick = async () => {
      if (
        !confirm(
          `Delete “${project.name}” and its private source images? This cannot be undone.`,
        )
      )
        return;
      try {
        await api(`/landmark-api/projects/${project.id}`, { method: "DELETE" });
        if (currentProject?.id === project.id) {
          currentProject = null;
          projectDocument = null;
          setSaveStatus("deleted");
        }
        loadProjects();
      } catch (error) {
        toast(error.message);
      }
    };
    list.append(card);
  }
}

async function loadProjects() {
  if (!authenticated) return [];
  try {
    const data = await api("/landmark-api/projects");
    renderProjects(data.projects);
    return data.projects;
  } catch (error) {
    toast(error.message);
    return [];
  }
}

async function openProjectFromLocation(projects = null, replaceUrl = true) {
  const slug = slugFromLocation();
  if (!slug || !authenticated) return false;
  const available = projects || (await loadProjects());
  const project = available.find((item) => item.slug === slug);
  if (!project) {
    toast("That private analysis was not found for this account.");
    setProjectLocation(null, true);
    return false;
  }
  await loadProject(project.id, { replaceUrl });
  return true;
}

async function initialiseSession() {
  try {
    const response = await fetch("/auth/get-session", { cache: "no-store" });
    const session = await response.json();
    authenticated = Boolean(session.user);
    $("#signin-form").classList.toggle("hidden", authenticated);
    $("#project-browser").classList.toggle("hidden", !authenticated);
    if (authenticated) {
      const projects = await loadProjects();
      await openProjectFromLocation(projects);
    }
  } catch {
    authenticated = false;
    $("#signin-form").classList.remove("hidden");
  }
}

function updateAll() {
  $("#open-morph").disabled = !currentProject || state.view !== "profile" || !imageElement;
  state.frankfortEstimate = {
    ...defaultFrankfortEstimateSettings(),
    ...(state.frankfortEstimate || {}),
  };
  state.profileReferencePlane ||= "analysis-horizontal";
  state.settings = { ...freshState().settings, ...(state.settings || {}) };
  state.workflow = { ...freshState().workflow, ...(state.workflow || {}) };
  applyAccentColors();
  applyLayoutWidths();
  $("#header-project-name").textContent =
    currentProject?.name || "Facial landmarking";
  const reviewing = state.workflow.stage === "measurements";
  document.body.classList.toggle("measurement-review", reviewing);
  document.body.classList.toggle(
    "review-preview-hidden",
    reviewing && !state.workflow.previewVisible,
  );
  $("#review-workflow").textContent = reviewing
    ? "edit landmarks"
    : "review ratios";
  $("#review-workflow").disabled =
    !imageElement || (!reviewing && !Object.keys(state.landmarks).length);
  $("#review-workflow").title = !imageElement
    ? "Add a photo first"
    : !reviewing && !Object.keys(state.landmarks).length
      ? "Place at least one landmark first"
      : "";
  $("#toggle-review-preview").classList.toggle("hidden", !reviewing);
  $("#toggle-review-preview").textContent = state.workflow.previewVisible
    ? "hide image"
    : "show image";
  const availableViews = currentProject?.views || projectDocument?.views || {};
  $$("[data-view]").forEach((button) => {
    const available = Boolean(availableViews[button.dataset.view]);
    button.classList.toggle("active", button.dataset.view === state.view);
    button.classList.toggle("missing", !available);
    button.setAttribute(
      "aria-label",
      `${button.dataset.view === "profile" ? "Side" : "Front"} photo: ${available ? "added" : "missing"}`,
    );
  });
  $("#front-view-status").textContent = availableViews.front
    ? "Added"
    : "Missing";
  $("#profile-view-status").textContent = availableViews.profile
    ? "Added"
    : "Missing";
  $("#profile-facing-wrap").classList.toggle(
    "hidden",
    state.view !== "profile",
  );
  $("#profile-facing").value = state.profileFacing || "right";
  $("#frankfort-panel").classList.toggle("hidden", state.view !== "profile");
  $("#alignment-help").textContent =
    state.view === "profile"
      ? "Uses Trg–Or as a horizontal reference."
      : "Uses Tr–Me as the facial midline.";
  $("#rotation").value = state.transform.rotationDegrees || 0;
  $("#rotation-output").textContent =
    `${Number(state.transform.rotationDegrees || 0).toFixed(1)}°`;
  $("#analysis-flip").checked = Boolean(state.transform.flipX);
  $("#show-points").checked = state.settings.points;
  $("#show-labels").checked = state.settings.labels;
  $("#show-lines").checked = state.settings.referenceLines;
  $("#show-measurements").checked = state.settings.measurements;
  $("#auto-advance").checked = state.settings.autoAdvance !== false;
  $("#show-estimated-fh").checked = state.settings.estimatedFH;
  $("#show-n-perpendicular").checked = state.settings.nPerpendicular;
  $("#show-derived").checked = state.settings.derivedConstructions;
  $("#n-perpendicular-toggle").classList.toggle(
    "hidden",
    state.view !== "profile",
  );
  $("#frankfort-offset").value = state.frankfortEstimate.offsetDegrees;
  $("#frankfort-note").value = state.frankfortEstimate.note || "";
  $("#profile-reference-plane").value = state.profileReferencePlane;
  const mode = state.calibration.type || "none";
  $("#calibration-mode").value = mode;
  populateCalibrationPoints();
  if (mode === "known-distance") {
    $("#calibration-a").value =
      state.calibration.pointA || $("#calibration-a").value;
    $("#calibration-b").value =
      state.calibration.pointB || $("#calibration-b").value;
  }
  $("#reference-mm").value = state.calibration.referenceMm || "";
  $("#known-distance-fields").classList.toggle(
    "hidden",
    mode !== "known-distance",
  );
  $("#reference-mm-wrap").classList.toggle("hidden", mode === "none");
  $("#empty-state").classList.toggle("hidden", Boolean(imageElement));
  viewport.classList.toggle("empty", !imageElement);
  $("#drop-zone").classList.toggle("hidden", Boolean(imageElement));
  $("#image-action-title").textContent =
    `Choose or drop a ${state.view === "profile" ? "side" : "front"} photo`;
  $("#image-summary").textContent = state.image.width
    ? `${state.view === "profile" ? "Side" : "Front"} · ${state.image.width} × ${state.image.height}`
    : "No photo";
  const pairedTarget = state.view === "front" ? "profile" : "front";
  $("#paired-view-button").classList.toggle(
    "hidden",
    !currentProject || Boolean(currentProject?.views?.[pairedTarget]),
  );
  $("#paired-view-button span").textContent =
    `Add ${pairedTarget === "profile" ? "side" : "front"} photo`;
  const canReplaceView = Boolean(currentProject?.views?.[state.view]);
  $("#replace-view").classList.toggle("hidden", !canReplaceView);
  $("#replace-view").textContent =
    `Replace ${state.view === "profile" ? "side" : "front"} photo…`;
  $("#viewer-status").textContent = state.image.width
    ? `${state.image.filename} · original ${state.image.width} × ${state.image.height} px`
    : "Ready";
  ["#export-json", "#export-png", "#save-project"].forEach(
    (selector) => ($(selector).disabled = !imageElement),
  );
  updateLandmarkList();
  updateSelectedPanel();
  updateMeasurements();
  updateEditingState();
  updateWorkflowGuide();
  const pxPerMm = currentPxPerMm();
  $("#calibration-result").textContent = pxPerMm
    ? `${pxPerMm.toFixed(4)} px/mm · estimated from a 2D photograph`
    : mode === "none"
      ? "Measurements use image pixels."
      : "Place both reference points and enter a valid distance.";
  draw();
}

$$("[data-view]").forEach((button) =>
  button.addEventListener("click", async () => {
    if (button.dataset.view === state.view) return;
    const targetView = button.dataset.view;
    try {
      if (currentProject && projectDocument?.views[targetView]) {
        await flushAutosave();
        await openProjectView(targetView);
        return;
      }
      if (currentProject) {
        pendingPairedView = targetView;
        $("#paired-view-file").click();
        return;
      }
      if (!imageElement) {
        state.view = targetView;
        selectedId = landmarksForView(targetView)[0].id;
        updateAll();
        return;
      }
      if (
        Object.keys(state.landmarks).length &&
        !confirm(
          "Switching an unsaved local view clears its landmarks. Continue?",
        )
      )
        return;
      pushUndo();
      state.view = targetView;
      state.landmarks = {};
      state.calibration = { type: "none" };
      state.settings.constructionMeasurementId = null;
      selectedId = landmarksForView(state.view)[0].id;
      updateAll();
      markChanged();
    } catch (error) {
      toast(error.message);
    }
  }),
);
$("#profile-facing").addEventListener("change", (event) => {
  state.profileFacing = event.target.value;
  updateMeasurements();
  draw();
  markChanged();
});
$("#frankfort-offset").addEventListener("input", (event) => {
  const value = Number(event.target.value);
  if (!Number.isFinite(value)) return;
  state.frankfortEstimate.offsetDegrees = value;
  state.frankfortEstimate.source = "custom";
  updateMeasurements();
  draw();
  markChanged();
});
$("#frankfort-note").addEventListener("input", (event) => {
  state.frankfortEstimate.note = event.target.value.slice(0, 500);
  markChanged();
});
$("#show-estimated-fh").addEventListener("change", (event) => {
  state.settings.estimatedFH = event.target.checked;
  draw();
  markChanged();
});
$("#show-n-perpendicular").addEventListener("change", (event) => {
  state.settings.nPerpendicular = event.target.checked;
  draw();
  markChanged();
});
$("#show-derived").addEventListener("change", (event) => {
  state.settings.derivedConstructions = event.target.checked;
  draw();
  markChanged();
});
for (const [key, config] of Object.entries(appearanceColors))
  $(config.input).addEventListener("input", (event) => {
    if (!validAccent(event.target.value)) return;
    state.settings[key] = event.target.value.toLowerCase();
    applyAccentColors();
    updateMeasurements();
    draw();
    markChanged();
  });
$("#reset-accents").addEventListener("click", () => {
  Object.assign(state.settings, defaultAppearanceColors());
  applyAccentColors();
  updateMeasurements();
  draw();
  markChanged();
});
$("#profile-reference-plane").addEventListener("change", (event) => {
  state.profileReferencePlane = event.target.value;
  updateMeasurements();
  draw();
  markChanged();
});
$("#landmark-search").addEventListener("input", updateLandmarkList);
$("#landmark-status-filter").addEventListener("change", updateLandmarkList);
$("#next-missing").addEventListener("click", () => selectNextMissing(true));
$("#auto-advance").addEventListener("change", (event) => {
  state.settings.autoAdvance = event.target.checked;
  markChanged();
});
$("#measurement-search").addEventListener("input", updateMeasurements);
$("#measurement-status-filter").addEventListener("change", updateMeasurements);
$("#delete-point").addEventListener("click", removeSelected);
$("#rotation").addEventListener("input", (event) => {
  state.transform.rotationDegrees = Number(event.target.value);
  $("#rotation-output").textContent =
    `${state.transform.rotationDegrees.toFixed(1)}°`;
  updateMeasurements();
  draw();
  markChanged();
});
$("#analysis-flip").addEventListener("change", (event) => {
  state.transform.flipX = event.target.checked;
  updateMeasurements();
  draw();
  markChanged();
});
$("#align-reference").addEventListener("click", () => {
  const a = state.view === "front" ? state.landmarks.Tr : state.landmarks.Trg;
  const b = state.view === "front" ? state.landmarks.Me : state.landmarks.Or;
  if (!a || !b)
    return toast(
      state.view === "front"
        ? "Place Tr and Me first."
        : "Place Trg and Or first.",
    );
  state.transform.rotationDegrees =
    state.view === "front"
      ? rotationToVertical(a, b)
      : rotationToHorizontal(a, b);
  state.transform.rotationDegrees = Math.max(
    -45,
    Math.min(45, state.transform.rotationDegrees),
  );
  updateAll();
  markChanged();
});
$("#calibration-mode").addEventListener("change", updateCalibration);
$("#calibration-a").addEventListener("change", updateCalibration);
$("#calibration-b").addEventListener("change", updateCalibration);
$("#reference-mm").addEventListener("input", updateCalibration);
for (const [selector, key] of [
  ["#show-points", "points"],
  ["#show-labels", "labels"],
  ["#show-lines", "referenceLines"],
  ["#show-measurements", "measurements"],
])
  $(selector).addEventListener("change", (event) => {
    state.settings[key] = event.target.checked;
    updateEditingState();
    draw();
    markChanged();
  });
$("#hide-overlay").addEventListener("click", () => {
  const hidden =
    state.settings.points ||
    state.settings.labels ||
    state.settings.referenceLines ||
    state.settings.estimatedFH ||
    state.settings.nPerpendicular ||
    state.settings.derivedConstructions ||
    state.settings.constructionMeasurementId;
  state.settings.points =
    state.settings.labels =
    state.settings.referenceLines =
    state.settings.estimatedFH =
    state.settings.nPerpendicular =
    state.settings.derivedConstructions =
      !hidden;
  state.settings.constructionMeasurementId = null;
  updateAll();
  markChanged();
});
$("#fit-view").addEventListener("click", fitImage);
$("#review-mode").addEventListener("click", () => {
  state.settings.points =
    state.settings.labels =
    state.settings.referenceLines =
      true;
  updateAll();
  fitImage();
});
$("#actual-size").addEventListener("click", () => {
  const rect = viewport.getBoundingClientRect();
  view.scale = 1;
  view.offsetX = (rect.width - state.image.width) / 2;
  view.offsetY = (rect.height - state.image.height) / 2;
  updateZoomOutput();
  draw();
});
$("#zoom-in").addEventListener("click", () =>
  zoomAt(1.3, { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }),
);
$("#zoom-out").addEventListener("click", () =>
  zoomAt(1 / 1.3, {
    x: viewport.clientWidth / 2,
    y: viewport.clientHeight / 2,
  }),
);
$("#undo").addEventListener("click", () => {
  if (!landmarksEditable()) return;
  const previous = undoStack.pop();
  if (!previous) return;
  state.landmarks = JSON.parse(previous);
  updateAll();
  markChanged();
  $("#undo").disabled = !undoStack.length;
});

$("#export-json").addEventListener("click", () => {
  try {
    downloadJson(
      buildExportData(state, getMeasurements(), {
        projectSlug: currentProject?.slug,
      }),
      `${(currentProject?.slug || currentProject?.name || "facial-landmarks").replace(/[^a-z0-9_-]+/gi, "-")}.json`,
    );
  } catch (error) {
    toast(error.message);
  }
});
$("#export-png").addEventListener("click", async () => {
  try {
    setSaveStatus("rendering export…");
    const blob = await createAnnotatedPng(
      imageElement,
      state,
      getMeasurements(),
      {
        labels: state.settings.labels,
        referenceLines: state.settings.referenceLines,
        nPerpendicular: state.settings.nPerpendicular,
        measurements: state.settings.measurements,
      },
    );
    downloadBlob(
      blob,
      `${(currentProject?.name || "facial-landmarks").replace(/[^a-z0-9_-]+/gi, "-")}-annotated.png`,
    );
    setSaveStatus(dirty ? "unsaved changes" : "saved");
  } catch (error) {
    toast(error.message);
  }
});
$("#save-project").addEventListener("click", () =>
  downloadJson(
    {
      schema: "dacho-landmarking-project",
      version: 2,
      project: projectSnapshot(),
    },
    `${currentProject?.slug || currentProject?.name || "landmarking-project"}.json`,
  ),
);
$("#load-project").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const document = data.project || data;
    if (document.schemaVersion !== 2 || !document.views)
      throw new Error(
        "This project file does not use the canonical paired-view schema.",
      );
    const activeView =
      document.activeView && document.views[document.activeView]
        ? document.activeView
        : Object.keys(document.views)[0];
    const loaded = document.views[activeView];
    if (!loaded?.image?.width) throw new Error("Invalid project file.");
    toast(
      `Select the matching ${activeView} image: ${loaded.image.filename} (${loaded.image.width} × ${loaded.image.height})`,
    );
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept =
      "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
    picker.onchange = async () => {
      const image = await decodeImage(picker.files[0], picker.files[0].name);
      if (
        image.width !== loaded.image.width ||
        image.height !== loaded.image.height
      )
        return toast("Image dimensions do not match this project.");
      projectDocument = document;
      state = migrateProjectState({ ...loaded, image });
      currentProject = null;
      selectedId = landmarksForView(state.view)[0].id;
      updateAll();
      fitImage();
      openWorkspace();
    };
    picker.click();
  } catch (error) {
    toast(error.message);
  } finally {
    event.target.value = "";
  }
});

const missingProjectView = () =>
  ["front", "profile"].find((candidate) => !currentProject?.views?.[candidate]);
async function handleIncomingPhoto(file, preferredView = null) {
  if (!file) return;
  if (currentProject) {
    const targetView = preferredView || missingProjectView();
    if (!targetView)
      return toast(
        "This project already has front and side photos. Start a new project to use another photo.",
      );
    return addPairedView(file, targetView);
  }
  return startNewProject(file, preferredView || state.view);
}
$("#file-input").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (file) handleIncomingPhoto(file, state.view);
  event.target.value = "";
});
function updateNewProjectSetup() {
  $("#new-front-label").textContent =
    newProjectFiles.front?.name || "Drop or choose a front photo";
  $("#new-side-label").textContent =
    newProjectFiles.profile?.name || "Drop or choose a side photo";
  $("#create-new-project").disabled =
    !newProjectFiles.front && !newProjectFiles.profile;
  $("#new-project-error").classList.add("hidden");
}
function resetNewProjectSetup() {
  newProjectFiles = { front: null, profile: null };
  $("#new-project-form").reset();
  updateNewProjectSetup();
}
for (const [selector, targetView] of [
  ["#new-project-file", "front"],
  ["#new-profile-project-file", "profile"],
]) {
  $(selector).addEventListener("change", (event) => {
    newProjectFiles[targetView] = event.target.files[0] || null;
    updateNewProjectSetup();
  });
  const dropin = $(selector).closest(".project-photo-dropin");
  dropin.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropin.classList.add("drag");
  });
  dropin.addEventListener("dragleave", () => dropin.classList.remove("drag"));
  dropin.addEventListener("drop", (event) => {
    event.preventDefault();
    dropin.classList.remove("drag");
    const file = [...event.dataTransfer.files].find(isSupportedImage);
    if (!file) return toast("Drop a JPEG, PNG, WebP, HEIC, or HEIF photo.");
    newProjectFiles[targetView] = file;
    updateNewProjectSetup();
  });
}
$("#start-new-project").addEventListener("click", () => {
  resetNewProjectSetup();
  $("#new-project-dialog").showModal();
});
$("#cancel-new-project").addEventListener("click", () => {
  $("#new-project-dialog").close();
  resetNewProjectSetup();
});
$("#new-project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!newProjectFiles.front && !newProjectFiles.profile) {
    $("#new-project-error").classList.remove("hidden");
    return;
  }
  const files = { ...newProjectFiles };
  const name = $("#new-project-name").value;
  $("#new-project-dialog").close();
  resetNewProjectSetup();
  const primaryView = files.front ? "front" : "profile";
  const created = await startNewProject(files[primaryView], primaryView, name);
  if (created && files.front && files.profile) {
    await addPairedView(files.profile, "profile");
    if (currentProject?.views?.front) await openProjectView("front");
  }
});
$("#paired-view-file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (file) handleIncomingPhoto(file, pendingPairedView);
  pendingPairedView = null;
  event.target.value = "";
});
$("#replace-view").addEventListener("click", () => {
  const label = state.view === "profile" ? "side" : "front";
  $("#replace-view-title").textContent = `Replace ${label} photo?`;
  $("#replace-view-warning").textContent =
    `This permanently replaces the ${label} source photo and clears only its landmarks, calibration, and alignment. The other photo is not changed.`;
  $("#replace-view-dialog").showModal();
});
$("#cancel-replace-view").addEventListener("click", () =>
  $("#replace-view-dialog").close(),
);
$("#replace-view-file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  $("#replace-view-dialog").close();
  if (file) replaceProjectView(file);
  event.target.value = "";
});
const closeHarmonyDialog = () => {
  harmonyDialogMeasurementId = null;
  $("#harmony-dialog").close();
};
$("#close-harmony").addEventListener("click", closeHarmonyDialog);
$("#done-harmony").addEventListener("click", closeHarmonyDialog);
$("#harmony-dialog").addEventListener("click", (event) => {
  if (event.target === $("#harmony-dialog")) closeHarmonyDialog();
});
$("#show-harmony-construction").addEventListener("click", () => {
  if (!harmonyDialogMeasurementId) return;
  state.settings.constructionMeasurementId = harmonyDialogMeasurementId;
  state.workflow.previewVisible = true;
  const measurementId = harmonyDialogMeasurementId;
  closeHarmonyDialog();
  beginMeasurementFocus(measurementId);
  updateAll();
  markChanged();
});
const dropZone = $("#drop-zone");
for (const target of [dropZone, viewport]) {
  target.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropZone.classList.add("drag");
  });
  target.addEventListener("dragleave", () => dropZone.classList.remove("drag"));
  target.addEventListener("drop", (event) => {
    event.preventDefault();
    dropZone.classList.remove("drag");
    const file = [...event.dataTransfer.files].find(isSupportedImage);
    if (file) handleIncomingPhoto(file);
    else toast("Drop a JPEG, PNG, WebP, HEIC, or HEIF photo.");
  });
}
document.addEventListener("paste", (event) => {
  if (editableTarget(event.target) || document.body.classList.contains("morph-mode")) return;
  const file = [...event.clipboardData.files].find(isSupportedImage);
  if (file)
    handleIncomingPhoto(
      new File([file], file.name || `pasted-${Date.now()}.png`, {
        type: file.type,
      }),
    );
});

$("#signin-form").addEventListener("submit", (event) => {
  event.preventDefault();
  location.href = "/sign-in?next=" + encodeURIComponent(location.pathname);
});
$("#signout").addEventListener("click", async () => {
  await fetch("/auth/sign-out", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  location.href = "/sign-in";
});
$("#show-projects").addEventListener("click", openProjects);
$("#close-projects").addEventListener("click", openWorkspace);
$("#guide-action").addEventListener("click", () => {
  const action = $("#guide-action").dataset.action;
  if (action === "start") {
    openProjects();
    $("#start-new-project").click();
  } else if (action === "next") selectNextMissing(false);
  else if (action === "review" || action === "edit")
    $("#review-workflow").click();
});
$("#review-workflow").addEventListener("click", () => {
  if (!imageElement)
    return toast("Open an image before finishing landmark mapping.");
  const entering = state.workflow.stage !== "measurements";
  state.workflow = {
    stage: entering ? "measurements" : "mapping",
    completedAt: entering
      ? new Date().toISOString()
      : state.workflow.completedAt,
    previewVisible: true,
  };
  hoveredMeasurementId = null;
  document.body.classList.remove("mobile-panels-open");
  if (entering)
    $("#measurement-status-filter").value = Object.values(
      getMeasurements(),
    ).some((result) => result.status === "complete")
      ? "available"
      : "all";
  updateAll();
  markChanged({ immediate: true });
  requestAnimationFrame(() => fitImage());
});
$("#toggle-review-preview").addEventListener("click", () => {
  state.workflow.previewVisible = !state.workflow.previewVisible;
  updateAll();
  markChanged();
  if (state.workflow.previewVisible) requestAnimationFrame(() => fitImage());
});
$("#reload-server").addEventListener("click", () => {
  const id = currentProject.id;
  $("#conflict-dialog").close();
  conflictServerProject = null;
  loadProject(id);
});
$("#duplicate-conflict").addEventListener("click", async () => {
  try {
    const localProject = projectSnapshot();
    const result = await api(
      `/landmark-api/projects/${currentProject.id}/duplicate`,
      { method: "POST" },
    );
    currentProject = result.project;
    projectDocument = localProject;
    conflictServerProject = null;
    dirty = true;
    state = projectDocument.views[projectDocument.activeView];
    $("#conflict-dialog").close();
    await saveProject();
    toast("Your edits were saved as a separate copy.");
  } catch (error) {
    toast(error.message);
  }
});

$("#mobile-controls").addEventListener("click", () => {
  const open = document.body.classList.toggle("mobile-panels-open");
  $("#mobile-controls").setAttribute("aria-expanded", String(open));
});
$("#mobile-backdrop").addEventListener("click", () => {
  document.body.classList.remove("mobile-panels-open");
  $("#mobile-controls").setAttribute("aria-expanded", "false");
});
window.addEventListener("popstate", async () => {
  if (slugFromLocation()) await openProjectFromLocation(null, true);
  else openProjects({ updateUrl: false });
});
new ResizeObserver(() => {
  if (resizePending) return;
  resizePending = true;
  requestAnimationFrame(() => {
    resizePending = false;
    if (!imageElement) return draw();
    if (hoveredMeasurementId) focusViewForMeasurement(hoveredMeasurementId);
    else if (state.settings.constructionMeasurementId)
      focusViewForMeasurement(state.settings.constructionMeasurementId);
    else if (state.workflow.stage === "measurements") fitImage();
    else draw();
  });
}).observe(viewport);
window.addEventListener("beforeunload", (event) => {
  if (dirty && currentProject) {
    event.preventDefault();
    event.returnValue = "";
  }
});

setupPanelResizer($("#left-resizer"), "left");
for (const selector of ["#show-projects", "#review-workflow"]) {
  $(selector).addEventListener("click", () => morphWorkspace?.close(), { capture: true });
}
window.addEventListener("popstate", () => morphWorkspace?.close(), { capture: true });
$("#open-morph").addEventListener("click", () => {
  if (morphWorkspace) return morphWorkspace.close();
  if (!currentProject || state.view !== "profile" || !imageElement) return;
  const projectId = currentProject.id;
  const snapshot = stateSnapshot();
  $("#open-morph").setAttribute("aria-pressed", "true");
  morphWorkspace = openMorphWorkspace({
    onClose: () => { morphWorkspace = null; $("#open-morph").setAttribute("aria-pressed", "false"); },
    inspect: (result, reference, sourceLabel) => openHarmonyDetail(result, reference, { sourceLabel, allowConstruction: false }),
    state: snapshot, sourceImage: imageElement, harmonyProfile: activeHarmonyProfile(), pxPerMm: currentPxPerMm(),
    persist: morph => {
      if (currentProject?.id !== projectId || state.view !== "profile") return;
      state.morph = morph;
      markChanged();
    },
    render: async payload => {
      // Flush pending Atlas edits before pinning a render to a project revision.
      for (let attempt = 0; dirty && attempt < 3; attempt++) await saveProject();
      if (dirty || conflictServerProject) throw new Error("Save or resolve the project conflict before rendering.");
      if (currentProject?.id !== projectId) throw new Error("Project changed. Reopen Morph.");
      return api(`/landmark-api/projects/${projectId}/morph`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, revision: currentProject.revision }),
      });
    },
  });
});
setupPanelResizer($("#right-resizer"), "right");
applyLayoutWidths();
populateCalibrationPoints();
updateAll();
loadHarmonyProfiles();
initialiseSession();
}
