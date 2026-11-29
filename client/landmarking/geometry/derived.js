import { lineIntersection, lineThrough, midpoint } from "./geometry.js?v=6";

const level = (a, b) =>
  a && b ? { type: "horizontal-line", y: (a.y + b.y) / 2 } : null;

export function calculateDerivedConstructions(points) {
  const derived = {};
  if (points.PuL && points.PuR)
    derived.PupilLevel = level(points.PuL, points.PuR);
  if (points.BrowInnerL && points.BrowInnerR)
    derived.BrowLevel = level(points.BrowInnerL, points.BrowInnerR);
  if (points.ZyL && points.ZyR) {
    derived.ZygionLevel = level(points.ZyL, points.ZyR);
    derived.ZyLevel = derived.ZygionLevel;
  }
  if (points.ChL && points.ChR)
    derived.MouthLevel = level(points.ChL, points.ChR);
  if (points.UpperLidL && points.LowerLidL)
    derived.EyeOpeningHeightL = {
      type: "segment",
      start: points.UpperLidL,
      end: points.LowerLidL,
    };
  if (points.UpperLidR && points.LowerLidR)
    derived.EyeOpeningHeightR = {
      type: "segment",
      start: points.UpperLidR,
      end: points.LowerLidR,
    };
  if (points.CupidPeakL && points.CupidPeakR) {
    derived.UpperLipCenter = {
      type: "point",
      ...midpoint(points.CupidPeakL, points.CupidPeakR),
    };
    derived.CupidPeakY = level(points.CupidPeakL, points.CupidPeakR);
  }
  if (points.Sn && points.Prn)
    derived.SLineNasalPoint = {
      type: "point",
      ...midpoint(points.Sn, points.Prn),
    };

  if (points.EarNotch && points.UpperGonion)
    derived.RamusLine = {
      type: "line",
      start: points.EarNotch,
      end: points.UpperGonion,
      line: lineThrough(points.EarNotch, points.UpperGonion),
    };
  if (points.ChinBottom && points.LowerGonion)
    derived.MandibleLine = {
      type: "line",
      start: points.ChinBottom,
      end: points.LowerGonion,
      line: lineThrough(points.ChinBottom, points.LowerGonion),
    };
  if (derived.RamusLine && derived.MandibleLine) {
    const intersection = lineIntersection(
      derived.RamusLine.line,
      derived.MandibleLine.line,
    );
    if (intersection) {
      derived.ConstructedGo = { type: "point", ...intersection };
      derived.JawLineIntersection = derived.ConstructedGo;
    }
  }
  if (derived.MandibleLine && points.ChinBottom) {
    const vertical = lineThrough(points.ChinBottom, {
      x: points.ChinBottom.x,
      y: points.ChinBottom.y + 1,
    });
    const intersection = lineIntersection(derived.MandibleLine.line, vertical);
    if (intersection)
      derived.ChinVerticalIntersection = { type: "point", ...intersection };
  }
  if (points.Prn && points.Rhinion && points.N) {
    const dorsum = lineThrough(points.Prn, points.Rhinion);
    const rootLevel = lineThrough(
      { x: points.N.x - 1, y: points.N.y },
      { x: points.N.x + 1, y: points.N.y },
    );
    const intersection = lineIntersection(dorsum, rootLevel);
    if (intersection)
      derived.ExtendedDorsumPoint = { type: "point", ...intersection };
  }
  return derived;
}

export function serializeDerivedConstructions(derived) {
  return Object.fromEntries(
    Object.entries(derived).map(([id, value]) => {
      const clean = { ...value };
      delete clean.line;
      return [id, clean];
    }),
  );
}
