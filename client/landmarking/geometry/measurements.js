import { faceIqSpec } from "../landmarks/faceiq-spec.generated.js?v=7";
import {
  angle,
  distance,
  horizontalDistance,
  verticalDistance,
  lineThrough,
  projectPointOntoLine,
  ratio,
  signedPerpendicularDistance,
} from "./geometry.js?v=6";
import { calculateDerivedConstructions } from "./derived.js?v=7";

const mean = (...values) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const degrees = (radians) => (radians * 180) / Math.PI;
const signedRiseAngle = (a, b) =>
  degrees(Math.atan2(b.y - a.y, Math.abs(b.x - a.x)));
const lineAngle = (a, b) => degrees(Math.atan2(b.y - a.y, b.x - a.x));
const acute = (value) => {
  const normalized = Math.abs(((value + 180) % 360) - 180);
  return Math.min(normalized, 180 - normalized);
};
const acuteHorizontal = (a, b) => acute(lineAngle(a, b));
const acuteVertical = (a, b) => Math.abs(90 - acuteHorizontal(a, b));
const interiorAcute = (a, vertex, b) => {
  const value = angle(a, vertex, b);
  return Math.min(value, 180 - value);
};
const divide = (numerator, denominator) =>
  denominator ? numerator / denominator : Number.NaN;
const H = horizontalDistance;
const V = verticalDistance;
const d = distance;
const A = angle;
const mm = (pixels, context) =>
  context.pxPerMm ? pixels / context.pxPerMm : Number.NaN;

const derivedDependencies = {
  BrowLevel: ["BrowInnerL", "BrowInnerR"],
  PupilLevel: ["PuL", "PuR"],
  ZyLevel: ["ZyL", "ZyR"],
  ZygionLevel: ["ZyL", "ZyR"],
  UpperLipCenter: ["CupidPeakL", "CupidPeakR"],
  CupidPeakY: ["CupidPeakL", "CupidPeakR"],
  SLineNasalPoint: ["Sn", "Prn"],
  ExtendedDorsumPoint: ["Prn", "Rhinion", "N"],
  RamusLine: ["EarNotch", "UpperGonion"],
  MandibleLine: ["ChinBottom", "LowerGonion"],
  ConstructedGo: ["EarNotch", "UpperGonion", "ChinBottom", "LowerGonion"],
  ChinVerticalIntersection: ["ChinBottom", "LowerGonion"],
};

const regionById = (id) => {
  if (/Third|faceWidth|FacialWidth|midfaceRatio|bitemporal|cheekbone/i.test(id))
    return "facial thirds / global";
  if (/eye|brow|canthal|orbital|midfaceProjection/i.test(id))
    return "eyes / brows / orbit";
  if (/nas|nose|alar|frankfortTip/i.test(id)) return "nose";
  if (/lip|mouth|cupids|Line|holdaway/i.test(id)) return "mouth / lips";
  if (/jaw|gon|mandib|ramus|chin|neck|ear|submental/i.test(id))
    return "jaw / ears / neck";
  return "global profile";
};

export const measurementDefinitions = {
  front: faceIqSpec.measurements.front.map((item) => ({
    ...item,
    group: regionById(item.id),
    formulaDescription: item.formula,
  })),
  profile: faceIqSpec.measurements.side.map((item) => ({
    ...item,
    view: "profile",
    group: regionById(item.id),
    formulaDescription: item.formula,
  })),
};

const lipSignConvention =
  "positive = lip posterior / behind reference line; negative = lip anterior / in front of reference line";
const anteriorSignConvention = "positive = anterior; negative = posterior";
const signConventions = {
  lowerLipSLine: lipSignConvention,
  upperLipSLine: lipSignConvention,
  lowerLipELine: lipSignConvention,
  upperLipELine: lipSignConvention,
  lowerLipBurstoneLine: lipSignConvention,
  upperLipBurstoneLine: lipSignConvention,
  holdawayHLine: lipSignConvention,
  chinPositionRelativeToFrankfort: anteriorSignConvention,
  orbitalVector:
    "positive = orbitale anterior to corneal apex; negative = posterior",
  eyeProtrusion:
    "positive = corneal apex anterior to lower-eyelid point; negative = posterior",
  lateralCanthalTilt: "positive = outer canthus superior to inner canthus",
  noseTipPosition:
    "signed in anatomical y: positive = superior; negative = inferior",
  mouthCornerPosition:
    "signed in anatomical y according to mean Sto-minus-mouth-corner level",
  gonionToMouthLine:
    "signed in anatomical y: positive = ConstructedGo superior to mouth corner",
};

const lipDistance = (point, a, b, context) =>
  -mm(
    signedPerpendicularDistance(point, lineThrough(a, b), { x: 1, y: 0 }),
    context,
  );
const p = (derived, id) =>
  derived[id] && { x: derived[id].x, y: derived[id].y };

const calculators = {
  topThird: (q, z) =>
    divide(V(q.Tr, { x: 0, y: z.BrowLevel.y }), V(q.Tr, q.Me)) * 100,
  middleThird: (q, z) =>
    divide(Math.abs(z.BrowLevel.y - q.NasalBase.y), V(q.Tr, q.Me)) * 100,
  lowerThird: (q) => divide(V(q.NasalBase, q.Me), V(q.Tr, q.Me)) * 100,
  faceWidthToHeightRatio: (q, z) =>
    divide(H(q.ZyL, q.ZyR), V(z.BrowLevel, z.UpperLipCenter)),
  totalFacialWidthToHeightRatio: (q) => divide(V(q.Tr, q.Me), H(q.ZyL, q.ZyR)),
  midfaceRatio: (q, z) =>
    divide(H(q.PuL, q.PuR), V(z.PupilLevel, z.UpperLipCenter)),
  bitemporalWidth: (q) =>
    divide(H(q.TempleL, q.TempleR), H(q.ZyL, q.ZyR)) * 100,
  cheekboneHeight: (q, z) =>
    divide(V(z.UpperLipCenter, z.ZyLevel), V(z.UpperLipCenter, z.PupilLevel)) *
    100,
  eyeSeparationRatio: (q) => divide(H(q.PuL, q.PuR), H(q.ZyL, q.ZyR)) * 100,
  eyeAspectRatio: (q) =>
    mean(
      divide(H(q.EnL, q.ExL), V(q.UpperLidL, q.LowerLidL)),
      divide(H(q.EnR, q.ExR), V(q.UpperLidR, q.LowerLidR)),
    ),
  oneEyeApartTest: (q) =>
    divide(
      H(q.EnL, q.EnR),
      mean(H(q.EnL, q.OuterHoodL), H(q.EnR, q.OuterHoodR)),
    ),
  lateralCanthalTilt: (q) =>
    mean(signedRiseAngle(q.EnL, q.ExL), signedRiseAngle(q.EnR, q.ExR)),
  eyebrowTilt: (q) =>
    mean(
      signedRiseAngle(q.BrowInnerL, q.BrowArchL),
      signedRiseAngle(q.BrowInnerR, q.BrowArchR),
    ),
  eyebrowLowSetness: (q) =>
    divide(
      mean(V(q.PuL, q.BrowInnerL), V(q.PuR, q.BrowInnerR)),
      mean(V(q.UpperLidL, q.LowerLidL), V(q.UpperLidR, q.LowerLidR)),
    ),
  browThickness: (q) =>
    mean(
      divide(V(q.BrowUpperL, q.BrowLowerL), H(q.BrowInnerL, q.OuterHoodL)),
      divide(V(q.BrowUpperR, q.BrowLowerR), H(q.BrowInnerR, q.OuterHoodR)),
    ) * 100,
  browLengthToFaceWidthRatio: (q) =>
    divide(
      H(q.BrowInnerL, q.BrowTailL) + H(q.BrowInnerR, q.BrowTailR),
      H(q.ZyL, q.ZyR),
    ),
  upperEyelidExposure: (q) =>
    mean(
      divide(V(q.UpperLidL, q.LidCreaseL), V(q.UpperLidL, q.LowerLidL)),
      divide(V(q.UpperLidR, q.LidCreaseR), V(q.UpperLidR, q.LowerLidR)),
    ),
  noseTipPosition: (q, z, c) => mm(q.NoseBottom.y - q.NasalBase.y, c),
  intercanthalNasalWidthRatio: (q) => divide(H(q.AlL, q.AlR), H(q.EnL, q.EnR)),
  noseBridgeToNoseWidth: (q) =>
    divide(H(q.AlL, q.AlR), H(q.BridgeL, q.BridgeR)),
  ipsilateralAlarAngle: (q) => A(q.OuterHoodL, q.NoseBottom, q.OuterHoodR),
  midfaceJawAngleDifference: (q) =>
    Math.abs(
      calculators.ipsilateralAlarAngle(q) - calculators.jawFrontalAngle(q),
    ),
  lipThickness: (q, z) =>
    divide(V(z.UpperLipCenter, q.Li), V(q.NasalBase, q.Me)) * 100,
  lowerLipToUpperLipRatio: (q, z) =>
    divide(V(q.Sto, q.Li), V(z.UpperLipCenter, q.Sto)),
  cupidsBowDepth: (q, z, c) => mm(Math.abs(q.CupidDip.y - z.CupidPeakY.y), c),
  mouthToNoseWidthRatio: (q) => divide(H(q.ChL, q.ChR), H(q.AlL, q.AlR)),
  interpupillaryMouthWidthRatio: (q) =>
    divide(H(q.ChL, q.ChR), H(q.PuL, q.PuR)),
  mouthCornerPosition: (q, z, c) =>
    mm(mean(q.Sto.y - q.ChL.y, q.Sto.y - q.ChR.y), c),
  chinToPhiltrumRatio: (q, z) =>
    divide(V(q.Li, q.Me), V(q.Sn, z.UpperLipCenter)),
  jawFrontalAngle: (q) =>
    180 -
    A(
      { x: q.ChinBorderL.x - q.GoL.x, y: q.ChinBorderL.y - q.GoL.y },
      { x: 0, y: 0 },
      { x: q.ChinBorderR.x - q.GoR.x, y: q.ChinBorderR.y - q.GoR.y },
    ),
  jawSlope: (q) =>
    mean(A(q.CheekL, q.GoL, q.ChinBorderL), A(q.CheekR, q.GoR, q.ChinBorderR)),
  bigonialWidth: (q) => divide(H(q.GoL, q.GoR), H(q.ZyL, q.ZyR)) * 100,
  lowerThirdProportion: (q) =>
    divide(V(q.NasalBase, q.Sto), V(q.NasalBase, q.Me)) * 100,
  earProtrusionRatio: (q) =>
    divide(
      mean(
        Math.abs(q.OuterEarL.x - q.EarCheekRefL.x),
        Math.abs(q.OuterEarR.x - q.EarCheekRefR.x),
      ),
      H(q.ZyL, q.ZyR),
    ) * 100,
  earProtrusionAngle: (q) =>
    mean(
      acuteVertical(q.OuterEarL, q.EarAngleRefL),
      acuteVertical(q.OuterEarR, q.EarAngleRefR),
    ),
  neckWidth: (q) => divide(H(q.NeckL, q.NeckR), H(q.GoL, q.GoR)) * 100,

  browridgeInclinationAngle: (q) => acuteVertical(q.Tr, q.G),
  nasofrontalAngle: (q) => A(q.G, q.N, q.Supratip),
  upperForeheadSlope: (q) => A(q.Tr, q.G, q.UpperForehead),
  browBossingAngle: (q) => A({ x: q.N.x, y: q.N.y + 1 }, q.N, q.G),
  facialConvexityNasion: (q) => A(q.N, q.Sn, q.Pg),
  facialConvexityGlabella: (q) => A(q.G, q.Sn, q.Pg),
  totalFacialConvexity: (q) => A(q.G, q.Prn, q.Pg),
  facialDepthToHeightRatio: (q) => divide(d(q.Trg, q.Sn), d(q.N, q.Sl)),
  orbitalVector: (q, z, c) => mm(q.Or.x - q.CornealApex.x, c),
  interiorMidfaceProjectionAngle: (q) =>
    acuteHorizontal(q.Subalare, q.LateralEyelidEndpoint),
  zAngle: (q) => acuteHorizontal(q.Pg, q.UL),
  anteriorFacialDepth: (q) => A(q.Trg, q.Subalare, q.LowerEyelidPoint),
  eyeProtrusion: (q, z, c) => mm(q.CornealApex.x - q.LowerEyelidPoint.x, c),
  nasalProjection: (q, z) =>
    divide(H(q.Subalare, q.Prn), d(q.Prn, p(z, "ExtendedDorsumPoint"))),
  nasalTipAngle: (q) => A(q.Supratip, q.Prn, q.Infratip),
  noseTipRotationAngle: (q) => lineAngle(q.Sn, q.Cm),
  nasolabialAngle: (q) => A(q.Cm, q.Sn, q.UL),
  nasofacialAngle: (q) => interiorAcute(q.Prn, q.N, q.Pg),
  nasomentalAngle: (q) => A(q.N, q.Prn, q.Pg),
  nasalWidthToHeightRatio: (q) =>
    divide(
      Math.abs(q.Prn.x - q.Subalare.x),
      Math.abs(q.CornealApex.y - q.Prn.y),
    ),
  frankfortTipAngle: (q) => acuteHorizontal(q.Sn, q.Prn),
  lowerLipSLine: (q, z, c) =>
    lipDistance(q.LL, p(z, "SLineNasalPoint"), q.Pg, c),
  upperLipSLine: (q, z, c) =>
    lipDistance(q.UL, p(z, "SLineNasalPoint"), q.Pg, c),
  lowerLipELine: (q, z, c) => lipDistance(q.LL, q.Prn, q.Pg, c),
  upperLipELine: (q, z, c) => lipDistance(q.UL, q.Prn, q.Pg, c),
  lowerLipBurstoneLine: (q, z, c) => lipDistance(q.LL, q.Sn, q.Pg, c),
  upperLipBurstoneLine: (q, z, c) => lipDistance(q.UL, q.Sn, q.Pg, c),
  holdawayHLine: (q, z, c) => lipDistance(q.LL, q.UL, q.Pg, c),
  mentolabialAngle: (q) => A(q.LL, q.Sl, q.Pg),
  gonialAngle: (q, z) => A(q.EarNotch, p(z, "ConstructedGo"), q.ChinBottom),
  mandibularPlaneAngle: (q) => acuteHorizontal(q.LowerGonion, q.ChinBottom),
  ramusToMandibleRatio: (q, z) =>
    divide(
      d(q.Trg, p(z, "ConstructedGo")),
      d(p(z, "ConstructedGo"), p(z, "ChinVerticalIntersection")),
    ),
  gonionToMouthLine: (q, z, c) =>
    mm(p(z, "ConstructedGo").y - q.MouthCorner.y, c),
  chinPositionRelativeToFrankfort: (q, z, c) => mm(q.Pg.x - q.N.x, c),
  submentalCervicalAngle: (q) => A(q.Me, q.CervicalPoint, q.NeckPoint),
};

function allDependencies(definition, referencePlaneId) {
  const dependencies = new Set(definition.requiredLandmarks);
  for (const derived of definition.derivedConstructions || [])
    for (const id of derivedDependencies[derived] || []) dependencies.add(id);
  if (
    (definition.derivedConstructions || []).some(
      (id) => id === "FrankfortPlane" || id === "ReferenceHorizontal",
    )
  ) {
    if (referencePlaneId === "estimated-fh") {
      dependencies.add("Ex");
      dependencies.add("Trg");
    }
    if (referencePlaneId === "trg-or") {
      dependencies.add("Trg");
      dependencies.add("Or");
    }
  }
  return [...dependencies];
}

function constructionFor(definition, points, derived) {
  const requiredPoints = Object.fromEntries(
    definition.requiredLandmarks
      .filter((id) => points[id])
      .map((id) => [id, points[id]]),
  );
  const lines = [];
  const angles = [];
  const add = (a, b, label = null, role = "primary", kind = "line") => {
    if (a && b && [a.x, a.y, b.x, b.y].every(Number.isFinite))
      lines.push({ start: a, end: b, label, role, kind });
  };
  const addDimension = (a, b, label = null, role = "primary") =>
    add(a, b, label, role, "dimension");
  const addAngle = (vertex, rayA, rayB, label = null, role = "primary") => {
    if (
      vertex &&
      rayA &&
      rayB &&
      [vertex.x, vertex.y, rayA.x, rayA.y, rayB.x, rayB.y].every(
        Number.isFinite,
      )
    )
      angles.push({ vertex, rayA, rayB, label, role });
  };
  const namedPoint = (name, anchor = null) => {
    if (points[name]) return points[name];
    const item = derived[name];
    if (!item) return null;
    if (item.type === "horizontal-line")
      return { x: anchor?.x ?? 0, y: item.y };
    return p(derived, name);
  };
  const addAxis = (origin, axis, label = null, span = 160) => {
    if (!origin) return;
    const extent = Math.max(24, span);
    if (axis === "vertical")
      add(
        { x: origin.x, y: origin.y - extent },
        { x: origin.x, y: origin.y + extent },
        label || "vertical",
        "reference",
      );
    else
      add(
        { x: origin.x - extent, y: origin.y },
        { x: origin.x + extent, y: origin.y },
        label ||
          (axis === "horizontal" ? "horizontal" : "reference horizontal"),
        "reference",
      );
  };
  const addDirectedAngle = (a, b, axis, label = null) => {
    if (!a || !b) return;
    const span = Math.max(distance(a, b) * 1.35, 24);
    const reference =
      axis === "vertical"
        ? { x: a.x, y: a.y + (b.y >= a.y ? span : -span) }
        : { x: a.x + (b.x >= a.x ? span : -span), y: a.y };
    add(a, b, label || "measured line", "primary");
    addAxis(a, axis, axis === "vertical" ? "vertical" : "reference", span);
    addAngle(a, reference, b);
  };
  const dimensionRoles = {
    eyeAspectRatio: ["primary", "secondary", "primary", "secondary"],
    eyebrowLowSetness: ["primary", "primary", "secondary", "secondary"],
    browThickness: ["primary", "secondary", "primary", "secondary"],
    browLengthToFaceWidthRatio: ["primary", "primary", "secondary"],
    upperEyelidExposure: ["primary", "secondary", "primary", "secondary"],
  };
  const formulaDimensions = () => {
    const matches = [...definition.formula.matchAll(/(H|V|d)\((\w+),(\w+)\)/g)];
    const roles =
      dimensionRoles[definition.id] ||
      matches.map((_, index) => (index ? "secondary" : "primary"));
    matches.forEach((match, index) => {
      const first = namedPoint(match[2]);
      const second = namedPoint(match[3], first);
      const resolvedFirst = namedPoint(match[2], second);
      const shortLabel =
        matches.length === 2 ? (index ? "reference" : "measured") : null;
      addDimension(
        resolvedFirst,
        second,
        shortLabel,
        roles[index] || "secondary",
      );
    });
  };
  const id = definition.id;
  if (["topThird", "middleThird", "lowerThird"].includes(id)) {
    const levels = {
      topThird: [points.Tr, namedPoint("BrowLevel", points.Tr)],
      middleThird: [
        namedPoint("BrowLevel", points.NasalBase),
        points.NasalBase,
      ],
      lowerThird: [points.NasalBase, points.Me],
    }[id];
    const x = mean(levels[0].x, levels[1].x, points.Tr.x, points.Me.x);
    addDimension(
      { x, y: levels[0].y },
      { x, y: levels[1].y },
      "measured third",
      "primary",
    );
    addDimension(
      { x: x + 18, y: points.Tr.y },
      { x: x + 18, y: points.Me.y },
      "total face",
      "secondary",
    );
  } else if (id === "faceWidthToHeightRatio") {
    addDimension(points.ZyL, points.ZyR, "facial width");
    addDimension(
      { x: derived.UpperLipCenter.x, y: derived.BrowLevel.y },
      derived.UpperLipCenter,
      "facial height",
      "secondary",
    );
  } else if (id === "midfaceRatio") {
    addDimension(points.PuL, points.PuR, "pupil distance");
    addDimension(
      derived.UpperLipCenter,
      { x: derived.UpperLipCenter.x, y: derived.PupilLevel.y },
      "midface height",
      "secondary",
    );
  } else if (id === "cheekboneHeight") {
    addDimension(
      derived.UpperLipCenter,
      { x: derived.UpperLipCenter.x, y: derived.ZyLevel.y },
      "cheekbone level",
    );
    addDimension(
      { x: derived.UpperLipCenter.x + 16, y: derived.UpperLipCenter.y },
      { x: derived.UpperLipCenter.x + 16, y: derived.PupilLevel.y },
      "pupil reference",
      "secondary",
    );
  } else if (["lateralCanthalTilt", "eyebrowTilt"].includes(id)) {
    const pairs =
      id === "lateralCanthalTilt"
        ? [
            [points.EnL, points.ExL],
            [points.EnR, points.ExR],
          ]
        : [
            [points.BrowInnerL, points.BrowArchL],
            [points.BrowInnerR, points.BrowArchR],
          ];
    pairs.forEach(([a, b], index) =>
      addDirectedAngle(a, b, "horizontal", index ? "right" : "left"),
    );
  } else if (id === "earProtrusionAngle") {
    [
      [points.OuterEarL, points.EarAngleRefL],
      [points.OuterEarR, points.EarAngleRefR],
    ].forEach(([a, b], index) =>
      addDirectedAngle(a, b, "vertical", index ? "right" : "left"),
    );
  } else if (id === "earProtrusionRatio") {
    addDimension(
      points.OuterEarL,
      { x: points.EarCheekRefL.x, y: points.OuterEarL.y },
      "left offset",
    );
    addDimension(
      points.OuterEarR,
      { x: points.EarCheekRefR.x, y: points.OuterEarR.y },
      "right offset",
    );
    addDimension(points.ZyL, points.ZyR, "face width", "secondary");
  } else if (id === "ipsilateralAlarAngle") {
    add(points.NoseBottom, points.OuterHoodL);
    add(points.NoseBottom, points.OuterHoodR);
    addAngle(points.NoseBottom, points.OuterHoodL, points.OuterHoodR);
  } else if (id === "jawFrontalAngle") {
    add(points.GoL, points.ChinBorderL, "left jaw");
    add(points.GoR, points.ChinBorderR, "right jaw");
  } else if (id === "jawSlope") {
    [
      [points.CheekL, points.GoL, points.ChinBorderL],
      [points.CheekR, points.GoR, points.ChinBorderR],
    ].forEach(([a, vertex, b], index) => {
      add(vertex, a, index ? "right" : "left");
      add(vertex, b);
      addAngle(vertex, a, b);
    });
  } else if (id === "midfaceJawAngleDifference") {
    add(points.NoseBottom, points.OuterHoodL, "alar");
    add(points.NoseBottom, points.OuterHoodR);
    addAngle(points.NoseBottom, points.OuterHoodL, points.OuterHoodR, "alar");
    add(points.GoL, points.ChinBorderL, "jaw", "secondary");
    add(points.GoR, points.ChinBorderR, null, "secondary");
  } else if (id === "nasalProjection") {
    addDimension(points.Subalare, points.Prn, "projection");
    addDimension(
      points.Prn,
      p(derived, "ExtendedDorsumPoint"),
      "dorsum reference",
      "secondary",
    );
    add(points.Prn, points.Rhinion, null, "reference");
  } else if (
    ["gonialAngle", "ramusToMandibleRatio", "gonionToMouthLine"].includes(id)
  ) {
    const go = p(derived, "ConstructedGo");
    if (id === "gonialAngle") {
      add(go, points.EarNotch, "ramus");
      add(go, points.ChinBottom, "mandible");
      addAngle(go, points.EarNotch, points.ChinBottom);
    } else {
      add(points.EarNotch, points.UpperGonion, "ramus line", "reference");
      add(points.ChinBottom, points.LowerGonion, "mandible line", "reference");
    }
    if (id === "ramusToMandibleRatio") {
      addDimension(points.Trg, go, "ramus");
      addDimension(
        go,
        p(derived, "ChinVerticalIntersection"),
        "mandible",
        "secondary",
      );
    }
    if (id === "gonionToMouthLine")
      addDimension(go, { x: go.x, y: points.MouthCorner.y }, "vertical offset");
  } else if (id === "mandibularPlaneAngle") {
    addDirectedAngle(
      points.LowerGonion,
      points.ChinBottom,
      "horizontal",
      "mandibular plane",
    );
  } else if (id === "zAngle") {
    addDirectedAngle(points.Pg, points.UL, "horizontal", "profile line");
  } else if (id === "chinPositionRelativeToFrankfort") {
    const span = Math.max(distance(points.N, points.Pg) * 1.25, 24);
    addAxis(points.N, "vertical", "N′-perp", span);
    addDimension({ x: points.N.x, y: points.Pg.y }, points.Pg, "signed offset");
  } else if (id === "noseTipPosition")
    addDimension(
      points.NoseBottom,
      { x: points.NoseBottom.x, y: points.NasalBase.y },
      "vertical offset",
    );
  else if (id === "mouthCornerPosition") {
    addDimension(points.ChL, { x: points.ChL.x, y: points.Sto.y }, "left");
    addDimension(points.ChR, { x: points.ChR.x, y: points.Sto.y }, "right");
    add(
      { x: points.ChL.x, y: points.Sto.y },
      { x: points.ChR.x, y: points.Sto.y },
      "stomion level",
      "reference",
    );
  } else if (id === "cupidsBowDepth") {
    const peak = p(derived, "CupidPeakY");
    add(points.CupidPeakL, points.CupidPeakR, "peak level", "reference");
    addDimension(
      points.CupidDip,
      { x: points.CupidDip.x, y: peak.y },
      "bow depth",
    );
  } else if (id === "orbitalVector") {
    addDimension(
      points.Or,
      { x: points.CornealApex.x, y: points.Or.y },
      "horizontal offset",
    );
    add(
      { x: points.CornealApex.x, y: points.Or.y - 18 },
      { x: points.CornealApex.x, y: points.Or.y + 18 },
      "corneal plane",
      "reference",
    );
  } else if (id === "eyeProtrusion") {
    addDimension(
      points.CornealApex,
      { x: points.LowerEyelidPoint.x, y: points.CornealApex.y },
      "horizontal offset",
    );
    add(
      { x: points.LowerEyelidPoint.x, y: points.CornealApex.y - 18 },
      { x: points.LowerEyelidPoint.x, y: points.CornealApex.y + 18 },
      "lid plane",
      "reference",
    );
  } else if (id === "nasalWidthToHeightRatio") {
    addDimension(
      points.Subalare,
      { x: points.Prn.x, y: points.Subalare.y },
      "nasal depth",
    );
    addDimension(
      points.Prn,
      { x: points.Prn.x, y: points.CornealApex.y },
      "nasal height",
      "secondary",
    );
  } else if (id === "browBossingAngle") {
    const aboveNasion = {
      x: points.N.x,
      y: points.N.y + Math.max(distance(points.N, points.G) * 1.25, 24),
    };
    add(points.N, points.G, "brow line");
    addAxis(points.N, "vertical", "vertical", distance(points.N, aboveNasion));
    addAngle(points.N, aboveNasion, points.G);
  } else {
    const aesthetic = {
      lowerLipSLine: [p(derived, "SLineNasalPoint"), points.Pg, points.LL],
      upperLipSLine: [p(derived, "SLineNasalPoint"), points.Pg, points.UL],
      lowerLipELine: [points.Prn, points.Pg, points.LL],
      upperLipELine: [points.Prn, points.Pg, points.UL],
      lowerLipBurstoneLine: [points.Sn, points.Pg, points.LL],
      upperLipBurstoneLine: [points.Sn, points.Pg, points.UL],
      holdawayHLine: [points.UL, points.Pg, points.LL],
    }[id];
    if (aesthetic) {
      const [a, b, lip] = aesthetic;
      add(a, b, "reference line", "reference");
      const foot = projectPointOntoLine(lip, lineThrough(a, b));
      addDimension(lip, foot, "signed distance");
    } else {
      formulaDimensions();
      for (const match of definition.formula.matchAll(
        /angle\((\w+),(\w+),(\w+)\)/g,
      )) {
        const a = namedPoint(match[1]);
        const vertex = namedPoint(match[2]);
        const b = namedPoint(match[3]);
        add(vertex, a);
        add(vertex, b);
        addAngle(vertex, a, b);
      }
      for (const match of definition.formula.matchAll(
        /(?:signedAngle|acuteAngle|angle)\((\w+)→(\w+),(horizontal|vertical|FrankfortPlane|ReferenceHorizontal)\)/g,
      )) {
        addDirectedAngle(
          namedPoint(match[1]),
          namedPoint(match[2]),
          match[3] === "vertical" ? "vertical" : "horizontal",
        );
      }
      const twoRay = definition.formula.match(
        /acuteAngle\((\w+)→(\w+),(\w+)→(\w+)\)/,
      );
      if (twoRay) {
        const vertex = namedPoint(twoRay[1]);
        const a = namedPoint(twoRay[2]);
        const b = namedPoint(twoRay[4]);
        add(vertex, a);
        add(vertex, b);
        addAngle(vertex, a, b);
      }
    }
  }
  const derivedPoints = Object.fromEntries(
    (definition.derivedConstructions || [])
      .filter((id) => derived[id]?.type === "point")
      .map((id) => [id, p(derived, id)]),
  );
  return { points: requiredPoints, derivedPoints, lines, angles };
}

export function calculateMeasurements(
  view,
  originalPoints,
  anatomicalPoints,
  pxPerMm = null,
  referencePlane = "analysis horizontal",
  options = {},
) {
  const normalizedView = view === "side" ? "profile" : view;
  const definitions = measurementDefinitions[normalizedView] || [];
  const derived = calculateDerivedConstructions(anatomicalPoints);
  const context = {
    pxPerMm,
    referencePlane,
    referencePlaneId: options.referencePlaneId || "analysis-horizontal",
  };
  const results = {};
  for (const definition of definitions) {
    const dependencies = allDependencies(definition, context.referencePlaneId);
    const missingLandmarks = dependencies.filter((id) => !anatomicalPoints[id]);
    const base = {
      ...definition,
      label: definition.name,
      requiredLandmarks: dependencies,
      signConvention: signConventions[definition.id] || null,
    };
    if (missingLandmarks.length) {
      results[definition.id] = {
        ...base,
        status: "incomplete",
        missingLandmarks,
        value: null,
      };
      continue;
    }
    if (definition.unit === "mm" && !pxPerMm) {
      results[definition.id] = {
        ...base,
        status: "invalid",
        missingLandmarks: [],
        value: null,
        error: "Calibration required for millimetres.",
      };
      continue;
    }
    try {
      const value = calculators[definition.id]?.(
        anatomicalPoints,
        derived,
        context,
      );
      if (!Number.isFinite(value))
        throw new Error("Construction is degenerate for the current points.");
      results[definition.id] = {
        ...base,
        status: "complete",
        missingLandmarks: [],
        value,
        construction: constructionFor(definition, anatomicalPoints, derived),
        referencePlane:
          normalizedView === "profile" &&
          (definition.derivedConstructions || []).some((id) =>
            ["FrankfortPlane", "ReferenceHorizontal"].includes(id),
          )
            ? context.referencePlaneId
            : null,
      };
    } catch (error) {
      results[definition.id] = {
        ...base,
        status: "invalid",
        missingLandmarks: [],
        value: null,
        error: error.message,
      };
    }
  }
  return results;
}

export const measurementsUsingLandmark = (
  view,
  landmarkId,
  referencePlaneId = "analysis-horizontal",
) =>
  (measurementDefinitions[view === "side" ? "profile" : view] || []).filter(
    (definition) =>
      allDependencies(definition, referencePlaneId).includes(landmarkId),
  );
