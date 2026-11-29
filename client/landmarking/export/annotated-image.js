import { imageToAnatomical } from "../geometry/transforms.js?v=6";
import { estimatedFHLineInImage } from "../geometry/frankfort.js?v=6";
import { nPerpendicularLineInImage } from "../geometry/reference-planes.js?v=6";

const markerColor = "#f2b84b";

function drawLine(ctx, points, ids) {
  if (!ids.every((id) => points[id])) return;
  ctx.beginPath();
  ctx.moveTo(points[ids[0]].x, points[ids[0]].y);
  for (const id of ids.slice(1)) ctx.lineTo(points[id].x, points[id].y);
  ctx.stroke();
}

export async function createAnnotatedPng(
  imageElement,
  state,
  measurements,
  options,
) {
  const canvas = document.createElement("canvas");
  canvas.width = state.image.width;
  canvas.height = state.image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas export is unavailable in this browser.");
  ctx.drawImage(imageElement, 0, 0, canvas.width, canvas.height);
  const unit = Math.max(1, Math.min(canvas.width, canvas.height) / 1000);
  const radius = 5.5 * unit;
  const fontSize = 15 * unit;

  if (options.referenceLines || options.nPerpendicular) {
    ctx.save();
    ctx.strokeStyle = "rgba(242,184,75,.7)";
    ctx.lineWidth = Math.max(1.5, 1.5 * unit);
    ctx.setLineDash([8 * unit, 7 * unit]);
    if (options.referenceLines && state.view === "front") {
      drawLine(ctx, state.landmarks, ["Tr", "Me"]);
      drawLine(ctx, state.landmarks, ["PuL", "PuR"]);
    } else if (state.view === "profile") {
      if (options.referenceLines) {
        drawLine(ctx, state.landmarks, ["Prn", "Pg"]);
        drawLine(ctx, state.landmarks, ["Trg", "Or"]);
        drawLine(ctx, state.landmarks, ["Go", "Me"]);
        drawLine(ctx, state.landmarks, ["Trg", "Ex"]);
        if (state.settings?.estimatedFH) {
          const anatomicalPoints = Object.fromEntries(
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
          const line = estimatedFHLineInImage(state, anatomicalPoints);
          if (line) {
            ctx.save();
            ctx.strokeStyle = "rgba(114,190,255,.9)";
            ctx.lineWidth = Math.max(1.5, 1.5 * unit);
            ctx.beginPath();
            ctx.moveTo(line.start.x, line.start.y);
            ctx.lineTo(line.end.x, line.end.y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
            ctx.fillStyle = "rgba(15,16,17,.82)";
            const label = "Estimated FH (Ex–Trg)";
            const width = ctx.measureText(label).width;
            ctx.fillRect(
              state.landmarks.Trg.x + 8 * unit,
              state.landmarks.Trg.y - fontSize * 1.8,
              width + 8 * unit,
              fontSize * 1.4,
            );
            ctx.fillStyle = "#72beff";
            ctx.fillText(
              label,
              state.landmarks.Trg.x + 12 * unit,
              state.landmarks.Trg.y - fontSize,
            );
            ctx.restore();
          }
        }
      }
      if (options.nPerpendicular) {
        const anatomicalPoints = Object.fromEntries(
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
        const line = nPerpendicularLineInImage(state, anatomicalPoints);
        if (line) {
          ctx.save();
          ctx.strokeStyle = "rgba(255,255,255,.9)";
          ctx.lineWidth = Math.max(1.5, 1.5 * unit);
          ctx.setLineDash([5 * unit, 5 * unit]);
          ctx.beginPath();
          ctx.moveTo(line.start.x, line.start.y);
          ctx.lineTo(line.end.x, line.end.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
          ctx.fillStyle = "#ffffff";
          ctx.fillText(
            "N′-perp",
            state.landmarks.N.x + 12 * unit,
            state.landmarks.N.y - fontSize,
          );
          ctx.restore();
        }
      }
    }
    ctx.restore();
  }

  for (const [id, point] of Object.entries(state.landmarks)) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = markerColor;
    ctx.fill();
    ctx.strokeStyle = "rgba(15,16,17,.95)";
    ctx.lineWidth = Math.max(1.5, 2 * unit);
    ctx.stroke();
    if (options.labels) {
      ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textBaseline = "middle";
      const labelWidth = ctx.measureText(id).width;
      const x = point.x + radius + 5 * unit;
      const y = point.y;
      ctx.fillStyle = "rgba(15,16,17,.82)";
      ctx.fillRect(
        x - 3 * unit,
        y - fontSize * 0.7,
        labelWidth + 6 * unit,
        fontSize * 1.4,
      );
      ctx.fillStyle = "#ffffff";
      ctx.fillText(id, x, y);
    }
  }

  const completeMeasurements = Object.values(measurements).filter(
    (item) => item.status === "complete",
  );
  if (options.measurements && completeMeasurements.length) {
    const lines = completeMeasurements.map(
      (m) =>
        `${m.label}: ${m.signConvention && m.value > 0 ? "+" : ""}${m.value.toFixed(m.unit === "ratio" ? 3 : 1)} ${m.unit === "percent" ? "%" : m.unit}`,
    );
    ctx.font = `500 ${fontSize}px ui-sans-serif, system-ui, sans-serif`;
    const padding = 14 * unit;
    const lineHeight = fontSize * 1.45;
    const width =
      Math.max(...lines.map((line) => ctx.measureText(line).width)) +
      padding * 2;
    const height = lines.length * lineHeight + padding * 2;
    ctx.fillStyle = "rgba(15,16,17,.82)";
    ctx.fillRect(padding, canvas.height - height - padding, width, height);
    ctx.fillStyle = "#ffffff";
    lines.forEach((line, index) =>
      ctx.fillText(
        line,
        padding * 2,
        canvas.height - height + padding + index * lineHeight,
      ),
    );
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(
              new Error(
                "PNG export failed. The image may exceed this browser's canvas limit.",
              ),
            ),
      "image/png",
    ),
  );
}
