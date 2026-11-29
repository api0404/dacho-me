// Shared by the normal Atlas analysis and the morph comparison workspace.
import { formatHarmonyValue, formatIdealRanges, harmonyScoreAt, harmonyScoreBand, isWithinIdealRanges } from "../../../landmarking/geometry/harmony.js";

// @ts-ignore -- Measurement definitions are supplied by the existing JS geometry engine.
export function createMeasurementRow(result, reference, options: { label?: string; showRange?: boolean } = {}) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = `measurement ${result.status}`;
  row.innerHTML = `<span class="measurement-copy"><span class="measurement-name"></span><output></output><small class="harmony-range"></small></span><span class="measurement-score hidden"></span>`;
  row.querySelector(".measurement-name")!.textContent = options.label || result.label;
  const range = row.querySelector(".harmony-range")!;
  const score = row.querySelector(".measurement-score")!;
  const output = row.querySelector("output")!;
  if (reference && options.showRange !== false) range.textContent = `Ideal ${formatIdealRanges(reference.idealRanges, result.unit)}`;
  else range.remove();
  if (result.status === "complete") {
    output.textContent = `${result.signConvention && result.value > 0 ? "+" : ""}${formatHarmonyValue(result.value, result.unit)}`;
    if (reference) {
      const normalized = harmonyScoreAt(reference.displayCurve, result.value);
      score.textContent = `${normalized.toFixed(1)}/10`;
      score.classList.remove("hidden");
      row.classList.add(`score-${harmonyScoreBand(normalized)}`, isWithinIdealRanges(result.value, reference.idealRanges) ? "within-ideal" : "outside-ideal");
    } else row.classList.add("score-supporting");
  } else output.textContent = "—";
  return row;
}
