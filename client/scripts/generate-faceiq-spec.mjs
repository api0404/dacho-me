import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../landmarking/", import.meta.url);
const json = JSON.parse(await readFile(new URL("instructions/faceiq-landmarking-spec.json", root), "utf8"));
const markdown = await readFile(new URL("instructions/faceiq-landmarks.md", root), "utf8");

const descriptions = { front: new Map(), side: new Map() };
let view = null;
for (const line of markdown.split(/\r?\n/)) {
  if (line === "## FRONT") view = "front";
  else if (line === "## SIDE PROFILE") view = "side";
  else if (line.startsWith("## ")) view = null;
  else if (view && /^\| [^|-]/.test(line)) {
    const cells = line.split("|").slice(1, -1).map(value => value.trim());
    if (cells.length >= 3 && cells[0] !== "ID") descriptions[view].set(cells[0], { name: cells[1], description: cells[2] });
  }
}

const frontGroups = {
  "face / thirds": ["Tr", "TempleL", "TempleR"],
  eyes: ["PuL", "PuR", "EnL", "EnR", "ExL", "ExR", "UpperLidL", "UpperLidR", "LowerLidL", "LowerLidR", "OuterHoodL", "OuterHoodR", "LidCreaseL", "LidCreaseR"],
  brows: ["BrowInnerL", "BrowInnerR", "BrowArchL", "BrowArchR", "BrowTailL", "BrowTailR", "BrowUpperL", "BrowUpperR", "BrowLowerL", "BrowLowerR"],
  cheekbones: ["ZyL", "ZyR"],
  nose: ["BridgeL", "BridgeR", "NoseBottom", "NasalBase", "AlL", "AlR", "Sn"],
  lips: ["CupidPeakL", "CupidPeakR", "CupidDip", "Ls", "Sto", "Li", "ChL", "ChR"],
  jaw: ["CheekL", "CheekR", "GoL", "GoR", "ChinBorderL", "ChinBorderR", "Me"],
  ears: ["OuterEarL", "OuterEarR", "EarCheekRefL", "EarCheekRefR", "EarAngleRefL", "EarAngleRefR"],
  neck: ["NeckL", "NeckR"],
};
const sideGroups = {
  forehead: ["Tr", "UpperForehead", "G", "N"],
  "eye / orbit": ["Ex", "CornealApex", "Or", "LowerEyelidPoint", "LateralEyelidEndpoint"],
  ear: ["Trg", "EarNotch"],
  nose: ["Rhinion", "Supratip", "Prn", "Infratip", "Cm", "Sn", "Subalare"],
  lips: ["UL", "Sto", "LL", "Sl", "MouthCorner"],
  chin: ["Pg", "Gn", "Me", "ChinBottom"],
  jaw: ["UpperGonion", "LowerGonion"],
  neck: ["CervicalPoint", "NeckPoint"],
};
const groupLookup = groups => Object.fromEntries(Object.entries(groups).flatMap(([group, ids]) => ids.map(id => [id, group])));

const enrichLandmarks = (items, viewName, groups) => {
  const lookup = groupLookup(groups);
  return items.map(item => ({ ...item, ...(descriptions[viewName].get(item.id) || {}), view: viewName, group: lookup[item.id] || "other" }));
};
const payload = {
  schema: json.schema,
  version: json.version,
  description: json.description,
  conventions: json.conventions,
  referencePlanes: json.referencePlanes,
  derived: json.derived,
  landmarks: {
    front: enrichLandmarks(json.landmarks.front, "front", frontGroups),
    side: enrichLandmarks(json.landmarks.side, "side", sideGroups),
  },
  measurements: json.measurements,
};

const output = `// Generated from instructions/faceiq-landmarking-spec.json and faceiq-landmarks.md. Do not edit by hand.\nexport const faceIqSpec = ${JSON.stringify(payload, null, 2)};\n`;
await writeFile(new URL("landmarks/faceiq-spec.generated.js", root), output);
