export interface BodyRow {
  id: string;
  day: string;
  values: { field: string; value: number }[];
  notes: string;
  revision: string;
}

export const bodyGroups = [
  { label: "General", names: ["Height"] },
  {
    label: "Upper body",
    names: [
      "Bideltoid width",
      "Shoulder circumference",
      "Chest circumference",
      "Upper arm circumference",
      "Forearm circumference",
      "Neck circumference",
    ],
  },
  { label: "Torso", names: ["Waist circumference", "Hip circumference"] },
  { label: "Lower body", names: ["Thigh circumference", "Calf circumference"] },
];
export const cm = (name: string) => name + " (cm)";
export const guidance: Record<string, string> = {
  Height: "Measure barefoot, standing upright against a wall with your head level.",
  "Bideltoid width":
    "Measure the straight horizontal distance between the outermost points of the deltoids with your shoulders relaxed. Use a straight measuring tool, not a tape following the body.",
  "Shoulder circumference":
    "Measure around your shoulders with the tape passing over the widest part of both deltoids. Keep your arms relaxed.",
  "Chest circumference":
    "Place the tape horizontally around the chest at a consistent landmark. Keep your arms relaxed and read after a normal exhalation.",
  "Waist circumference": "Measure around your waist at navel level after a normal exhalation, without pulling your stomach in.",
  "Hip circumference": "Measure horizontally around the widest part of your buttocks with your feet together.",
  "Upper arm circumference":
    "Measure flexed at the largest part of the upper arm, using the same arm and technique each time.",
  "Forearm circumference": "Measure around the widest part of the forearm, using the same arm and posture each time.",
  "Neck circumference": "Measure just below the larynx with your head level and the tape resting lightly against the skin.",
  "Thigh circumference": "Use a consistent marked location on the same thigh. Stand with your weight evenly distributed and keep your muscles relaxed.",
  "Calf circumference": "Measure around the widest part of the same calf while standing with your weight evenly distributed.",
};
export const ratios = [
  {
    label: "Shoulder-to-waist",
    a: cm("Shoulder circumference"),
    b: cm("Waist circumference"),
  },
  {
    label: "Chest-to-waist",
    a: cm("Chest circumference"),
    b: cm("Waist circumference"),
  },
  { label: "Bideltoid-to-height", a: cm("Bideltoid width"), b: cm("Height") },
];
export const reading = (row: BodyRow, field: string) =>
  row.values.find((value) => value.field === field)?.value;
export const formatValue = (value: number, digits = 2) =>
  value.toLocaleString(undefined, { maximumFractionDigits: digits });

export function ratioReading(row: BodyRow, ratio: (typeof ratios)[number]) {
  const a = reading(row, ratio.a),
    b = reading(row, ratio.b);
  return a !== undefined && b !== undefined && a > 0 && b > 0
    ? { value: a / b, detail: `${formatValue(a)} cm ÷ ${formatValue(b)} cm` }
    : undefined;
}
