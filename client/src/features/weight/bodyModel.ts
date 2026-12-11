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
  Height: "Measure barefoot.",
  "Bideltoid width":
    "Measure straight across the widest points of your shoulders.",
  "Shoulder circumference":
    "Measure around your shoulders with the tape passing over the deltoids.",
  "Waist circumference": "Measure around your waist at navel level.",
  "Upper arm circumference":
    "Measure flexed, using the same arm and technique each time.",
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
