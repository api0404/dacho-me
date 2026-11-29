// @ts-nocheck -- Atlas DOM workspace; domain calculations stay in geometry/morph.js.
import { cleanMorphPlan, morphBasis, morphMeasurements, morphMovements, morphReadiness, zeroMorphPlan } from "../../../landmarking/geometry/morph.js";
import { formatHarmonyValue, formatIdealRanges, harmonyScoreAt } from "../../../landmarking/geometry/harmony.js";
import { createMeasurementRow } from "./measurement-row";
import { downloadBlob, downloadJson } from "../../../landmarking/export/project.js";

export function openMorphWorkspace({ state, sourceImage, harmonyProfile, pxPerMm, persist, render, inspect, onClose }) {
  const dialog = document.createElement("section");
  dialog.className = "morph-workspace";
  dialog.setAttribute("aria-label", "Morph profile workspace");
  dialog.innerHTML = `
      <aside class="panel morph-controls" aria-label="Morph movements and plans">
        <section class="panel-section"><div class="section-heading"><h2>Morph profile</h2><button type="button" class="text-button" data-close>Back to analysis</button></div><p class="hint">Explore movements on your side photo.</p><p data-readiness class="hint"></p></section>
        <section class="panel-section"><div class="section-heading"><h2>Movements</h2><button type="button" class="text-button" data-reset>reset</button></div><div data-movements></div><details class="morph-advanced"><summary>Vertical movement and rotation</summary><div data-advanced></div></details><p class="hint">Positive advancement moves forward. Rotation uses Trg as its hinge.</p></section>
        <section class="panel-section"><div class="section-heading"><h2>Saved plans</h2></div><label class="field"><span>Plan name</span><input type="text" data-plan-name maxlength="80" placeholder="Plan A"></label><button type="button" data-save-plan>Save plan</button><div data-plans></div></section>
        <section class="panel-section"><h2>Export</h2><div class="export-actions"><button type="button" data-png disabled>Preview PNG</button><button type="button" data-json disabled>Comparison JSON</button></div><p class="hint">PNG uses the preview resolution, up to 1000 px.</p></section>
      </aside>
      <section class="morph-results" aria-label="Profile comparison">
        <div class="viewer-toolbar morph-toolbar"><strong>Profile comparison</strong><div class="morph-actions"><label class="check"><input type="checkbox" data-points checked>Points</label><button type="button" data-fit>fit</button><button type="button" data-render>render</button></div></div>
        <div class="morph-viewers"><figure><figcaption>Original</figcaption><canvas data-before aria-label="Original profile"></canvas></figure><figure><figcaption>Simulation</figcaption><canvas data-after aria-label="Simulated profile"></canvas></figure></div>
        <div class="morph-status"><p data-status role="status" aria-live="polite"></p><p class="hint">Scroll to zoom · drag to pan both images · hover a measurement to highlight its points</p></div>
        <p class="measurement-note">Geometric simulation using approximate tissue responses; not a prediction of a surgical outcome.</p>
      </section>
      <aside class="panel morph-measurements" aria-label="Measurement comparison"><section class="panel-section">
        <div class="section-heading"><h2>Measurements</h2><span data-count></span></div>
        <div class="harmony-reference"><span>Reference ranges</span><strong data-reference></strong></div>
        <div class="measurement-filter"><input type="search" data-search placeholder="Find a measurement…" aria-label="Find a morph measurement"><select data-filter aria-label="Filter morph measurements"><option value="available">Available</option><option value="all">All</option><option value="changed">Changed</option><option value="improved">Improved</option><option value="worsened">Worsened</option><option value="harmony">Harmony</option><option value="supporting">Supporting</option><option value="incomplete">Incomplete</option></select></div>
        <p class="hint morph-measurement-help">Original and simulation use the same Atlas score colors. Select a value to inspect its score curve.</p>
        <div data-measurements class="morph-measurement-list"></div>
      </section></aside>`;
  document.querySelector(".atlas-page").append(dialog);
  document.body.classList.add("morph-mode");
  const $ = selector => dialog.querySelector(selector);
  const stored = state.morph?.version === 1 ? state.morph : {};
  let plan = cleanMorphPlan(stored.plan);
  let plans = (Array.isArray(stored.plans) ? stored.plans : []).slice(0, 20).map(item => ({ name: String(item.name || "Plan").slice(0, 80), plan: cleanMorphPlan(item.plan) }));
  let generation = 0, timer, busy = false, queued = false, closed = false;
  let result = null, afterImage = null, afterMeasurements = null, focusedMeasurement = null;
  let zoom = 1, panX = 0, panY = 0, drag = null;
  const readiness = morphReadiness(state, pxPerMm);
  const before = morphMeasurements(state, state.landmarks, pxPerMm);
  const status = message => { $("[data-status]").textContent = message; };
  const save = () => persist({ version: 1, model: "thin-plate-spline", plan: { ...plan }, plans: structuredClone(plans) });
  const invalidate = () => {
    generation += 1;
    result = null;
    afterImage = null;
    $("[data-png]").disabled = $("[data-json]").disabled = true;
    afterMeasurements = null;
    showMeasurements();
    draw();
  };
  function changed() {
    invalidate();
    save();
    clearTimeout(timer);
    status(readiness || "Movement changed · preparing preview…");
    if (!readiness) timer = setTimeout(run, 500);
  }
  function syncInputs() {
    for (const { key } of morphMovements) {
      dialog.querySelectorAll(`[data-movement="${key}"]`).forEach(input => { input.value = plan[key]; });
    }
  }
  for (const item of morphMovements) {
    const row = document.createElement("label");
    row.className = "morph-movement";
    const title = document.createElement("span");
    title.textContent = `${item.label} (${item.unit})`;
    row.append(title);
    for (const type of ["range", "number"]) {
      const input = document.createElement("input");
      Object.assign(input, { type, min: item.min, max: item.max, step: .1, value: plan[item.key] });
      input.dataset.movement = item.key;
      input.setAttribute("aria-label", `${item.label} ${type === "range" ? "slider" : "value"}`);
      input.disabled = Boolean(readiness) || (item.key === "mandibular_rotation_deg" && !state.landmarks.Trg);
      input.addEventListener("input", () => {
        if (input.value === "" || !input.validity.valid) return;
        plan[item.key] = Number(input.value);
        syncInputs();
        changed();
      });
      row.append(input);
    }
    $(["lf1_y", "genio_y", "mandibular_rotation_deg"].includes(item.key) ? "[data-advanced]" : "[data-movements]").append(row);
  }
  function showPlans() {
    $("[data-plans]").replaceChildren();
    plans.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "morph-plan";
      const load = document.createElement("button");
      load.textContent = item.name;
      load.type = "button";
      load.addEventListener("click", () => { plan = cleanMorphPlan(item.plan); syncInputs(); changed(); });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${item.name}`);
      remove.addEventListener("click", () => { plans.splice(index, 1); save(); showPlans(); });
      row.append(load, remove);
      $("[data-plans]").append(row);
    });
  }
  function draw() {
    for (const [selector, image, landmarks] of [["[data-before]", sourceImage, state.landmarks], ["[data-after]", afterImage, result?.landmarks]]) {
      const canvas = $(selector);
      const bounds = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(bounds.width*dpr));
      canvas.height = Math.max(1, Math.round(bounds.height*dpr));
      const ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);
      ctx.fillStyle = getComputedStyle(dialog).getPropertyValue("--surface").trim() || "#121314";
      ctx.fillRect(0, 0, bounds.width, bounds.height);
      if (!image) {
        ctx.fillStyle = "#aaa"; ctx.font = "14px sans-serif";
        ctx.fillText(busy ? "Rendering…" : "Preview appears here", 18, 32);
        continue;
      }
      const scale = Math.min(bounds.width/state.image.width, bounds.height/state.image.height)*zoom;
      const x = (bounds.width-state.image.width*scale)/2+panX;
      const y = (bounds.height-state.image.height*scale)/2+panY;
      ctx.drawImage(image, x, y, state.image.width*scale, state.image.height*scale);
      if ($("[data-points]").checked) {
        ctx.fillStyle = getComputedStyle(dialog).getPropertyValue("--accent-primary").trim() || "#f2b84b";
        ctx.strokeStyle = "#171719";
        ctx.lineWidth = 1;
        for (const [id, p] of Object.entries(landmarks || {})) {
          const selected = focusedMeasurement?.requiredLandmarks?.includes(id);
          ctx.globalAlpha = focusedMeasurement && !selected ? .2 : 1;
          ctx.beginPath(); ctx.arc(x+p.x*scale, y+p.y*scale, selected ? 4 : 2.5, 0, Math.PI*2); ctx.fill(); ctx.stroke();
          if (selected) { ctx.font = "11px system-ui"; ctx.fillText(id, x+p.x*scale+7, y+p.y*scale-6); }
        }
        ctx.globalAlpha = 1;
      }
    }
  }
  function showMeasurements(after = afterMeasurements) {
    afterMeasurements = after;
    const list = $("[data-measurements]");
    const scroll = $(".morph-measurements").scrollTop;
    list.replaceChildren();
    const query = $("[data-search]").value.trim().toLowerCase();
    const filter = $("[data-filter]").value;
    let group = null, count = 0;
    for (const [id, original] of Object.entries(before)) {
      const next = after?.[id];
      const complete = original.status === "complete";
      const comparable = complete && next?.status === "complete";
      const ref = original.type === "harmony" ? harmonyProfile?.measurements?.side?.[id] : null;
      const delta = comparable ? next.value-original.value : null;
      const scoreDelta = comparable && ref ? harmonyScoreAt(ref.scoringCurve, next.value)-harmonyScoreAt(ref.scoringCurve, original.value) : null;
      const change = scoreDelta == null ? "unscored" : scoreDelta > .005 ? "improved" : scoreDelta < -.005 ? "worsened" : "unchanged";
      if (!`${original.label} ${id} ${original.formula}`.toLowerCase().includes(query)) continue;
      if (filter === "available" && !complete || filter === "incomplete" && complete) continue;
      if (["harmony", "supporting"].includes(filter) && original.type !== filter) continue;
      if (filter === "changed" && (delta == null || Math.abs(delta) < 1e-7)) continue;
      if (["improved", "worsened"].includes(filter) && change !== filter) continue;
      if (original.group !== group) {
        group = original.group;
        const heading = document.createElement("div"); heading.className = "measurement-group"; heading.textContent = group; list.append(heading);
      }
      count++;
      const card = document.createElement("article");
      card.className = "morph-measurement";
      card.dataset.measurementId = id;
      card.dataset.change = change;
      const title = document.createElement("h3"); title.textContent = original.label; title.title = original.formula;
      const readings = document.createElement("div"); readings.className = "morph-readings";
      for (const [reading, label] of [[original, "Original"], [next || { ...original, status: "pending" }, "Simulation"]]) {
        const row = createMeasurementRow(reading, ref, { label, showRange: false });
        const detail = reading.status === "incomplete" ? `Missing: ${(reading.missingLandmarks || []).join(", ")}` : reading.status === "pending" ? "Render to compare" : reading.error || original.formula;
        row.title = detail;
        row.setAttribute("aria-label", `${original.label}, ${label}: ${row.querySelector("output").textContent}. ${detail}`);
        row.addEventListener("click", () => {
          focusedMeasurement = original; draw();
          if (ref && reading.status === "complete") inspect(reading, ref, label);
        });
        row.addEventListener("focus", () => { focusedMeasurement = original; draw(); });
        row.addEventListener("blur", () => { focusedMeasurement = null; draw(); });
        readings.append(row);
      }
      card.append(title, readings);
      if (ref) { const range = document.createElement("small"); range.className = "harmony-range"; range.textContent = `Ideal ${formatIdealRanges(ref.idealRanges, original.unit)}`; card.append(range); }
      const summary = document.createElement("p"); summary.className = `morph-change ${change}`;
      summary.textContent = comparable ? `${delta > 0 ? "+" : ""}${formatHarmonyValue(delta, original.unit)} · ${scoreDelta == null ? "Supporting measurement" : `${change === "unchanged" ? "No score change" : change === "improved" ? "Improved" : "Worsened"} (${scoreDelta > 0 ? "+" : ""}${scoreDelta.toFixed(2)} pts)`}` : complete ? "Render to compare" : `Missing: ${(original.missingLandmarks || []).join(", ") || original.error || "unavailable geometry"}`;
      card.append(summary);
      card.addEventListener("mouseenter", () => { focusedMeasurement = original; draw(); });
      card.addEventListener("mouseleave", () => { focusedMeasurement = null; draw(); });
      list.append(card);
    }
    $("[data-count]").textContent = `${count} shown`;
    if (!count) { const empty = document.createElement("p"); empty.className = "empty-copy"; empty.textContent = "No measurements match this filter."; list.append(empty); }
    $(".morph-measurements").scrollTop = scroll;
  }
  async function run() {
    clearTimeout(timer);
    if (closed || readiness) return;
    if (busy) { queued = true; return; }
    busy = true;
    queued = false;
    const token = generation;
    const requestedPlan = { ...plan };
    status("Rendering profile…");
    draw();
    try {
      const rendered = await render({ width: state.image.width, height: state.image.height, landmarks: state.landmarks, basis: morphBasis(state), pxPerMm, plan: requestedPlan });
      if (closed || token !== generation) return;
      const image = new Image();
      image.src = rendered.image;
      await image.decode();
      if (closed || token !== generation) return;
      result = { ...rendered, plan: requestedPlan };
      afterImage = image;
      showMeasurements(morphMeasurements(state, result.landmarks, pxPerMm));
      $("[data-png]").disabled = $("[data-json]").disabled = false;
      status("Preview ready · original landmarks preserved");
    } catch (error) {
      if (!closed && token === generation) status(error.message);
    } finally {
      busy = false;
      if (!closed) { draw(); if (queued || token !== generation) run(); }
    }
  }
  function close() {
    if (closed) return;
    closed = true; generation += 1; clearTimeout(timer); observer.disconnect(); dialog.remove();
    document.body.classList.remove("morph-mode"); onClose();
  }
  $("[data-close]").addEventListener("click", close);
  $("[data-search]").addEventListener("input", () => showMeasurements());
  $("[data-filter]").addEventListener("change", () => showMeasurements());
  $("[data-reset]").addEventListener("click", () => { plan = zeroMorphPlan(); syncInputs(); changed(); });
  $("[data-render]").disabled = Boolean(readiness);
  $("[data-render]").addEventListener("click", run);
  $("[data-save-plan]").addEventListener("click", () => {
    const name = $("[data-plan-name]").value.trim();
    if (!name) return status("Enter a name for this plan.");
    if (plans.length >= 20) return status("Keep up to 20 plans per profile. Remove a plan first.");
    plans.push({ name, plan: { ...plan } }); save(); showPlans();
    $("[data-plan-name]").value = "";
    status(`Saved plan: ${name}`);
  });
  $("[data-points]").addEventListener("change", draw);
  $("[data-fit]").addEventListener("click", () => { zoom = 1; panX = panY = 0; draw(); });
  $("[data-png]").addEventListener("click", () => {
    if (!result) return;
    const bytes = Uint8Array.from(atob(result.image.split(",")[1]), character => character.charCodeAt(0));
    downloadBlob(new Blob([bytes], { type: "image/png" }), "atlas-morph-preview.png");
  });
  $("[data-json]").addEventListener("click", () => {
    if (!result) return;
    downloadJson({ schema: "atlas-morph-comparison", version: 1, engineVersion: result.engineVersion,
      image: state.image, plan: result.plan, pxPerMm, basis: morphBasis(state),
      transform: state.transform, profileFacing: state.profileFacing, referencePlane: state.profileReferencePlane,
      harmonyProfile: harmonyProfile?.id || null,
      before: { landmarks: state.landmarks, measurements: before },
      after: { landmarks: result.landmarks, measurements: morphMeasurements(state, result.landmarks, pxPerMm) },
    }, "atlas-morph-comparison.json");
  });
  for (const canvas of dialog.querySelectorAll("canvas")) {
    canvas.addEventListener("wheel", event => { event.preventDefault(); zoom = Math.max(1, Math.min(8, zoom*Math.exp(-event.deltaY*.001))); draw(); }, { passive: false });
    canvas.addEventListener("pointerdown", event => { drag = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener("pointermove", event => { if (!drag) return; panX += event.clientX-drag.x; panY += event.clientY-drag.y; drag = { x: event.clientX, y: event.clientY }; draw(); });
    canvas.addEventListener("pointerup", () => { drag = null; });
    canvas.addEventListener("pointercancel", () => { drag = null; });
  }
  $("[data-reference]").textContent = harmonyProfile?.label || "No reference profile selected";
  const observer = new ResizeObserver(draw);
  observer.observe($(".morph-viewers"));
  showPlans();
  $("[data-readiness]").textContent = readiness || "Uses your Atlas calibration and reference plane.";
  showMeasurements();
  status(readiness || "Ready to render");
  draw();
  if (!readiness) run();
  return { close };
}
