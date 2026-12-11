const categoryIcons: Record<string, string> = {
  home: "home",
  education: "education",
  work: "work",
  training: "training",
  social: "social",
  shopping: "shopping",
  leisure: "leisure",
  travel: "travel",
};
export function categoryIcon(category: string): string {
  return Object.hasOwn(categoryIcons, category.toLowerCase())
    ? categoryIcons[category.toLowerCase()]!
    : "pin";
}

// Saturated mid-tone colors remain recognizable against light and dark map layers.
const palette = [
  "#769bc9",
  "#c17ba5",
  "#369c7a",
  "#db9945",
  "#8d72cf",
  "#cf645b",
  "#279ec0",
  "#a4ad46",
  "#b07749",
  "#d76e93",
  "#4d83d6",
  "#36a9a0",
  "#e0b83e",
  "#a35ec7",
  "#d17b43",
  "#5f9c50",
  "#bb586d",
  "#5487ad",
  "#b4a1db",
  "#3c9b9d",
  "#d3a16f",
  "#77954a",
  "#bd7ebc",
  "#d1a947",
];
type Lab = [number, number, number];
function lab(hex: string): Lab {
  const linear = (part: string) => {
    const n = parseInt(part, 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  const r = linear(hex.slice(1, 3)),
    g = linear(hex.slice(3, 5)),
    b = linear(hex.slice(5, 7));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const distance = (a: Lab, b: Lab) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const candidates = palette.map((color) => ({ color, lab: lab(color) }));

// Maximize the distance to the nearest already used color in OKLab.
export function distinctZoneColor(usedColors: readonly string[]): string {
  const used = [
    ...new Set(
      usedColors
        .map((color) => color.toLowerCase())
        .filter((color) => /^#[0-9a-f]{6}$/.test(color)),
    ),
  ];
  if (!used.length) return palette[0]!;
  const references = used.map(lab);
  const available = candidates.filter(
    (candidate) => !used.includes(candidate.color),
  );
  let best = (available.length ? available : candidates)[0]!;
  let score = -1;
  for (const candidate of available.length ? available : candidates) {
    const nearest = Math.min(
      ...references.map((reference) => distance(candidate.lab, reference)),
    );
    if (nearest > score) {
      best = candidate;
      score = nearest;
    }
  }
  return best.color;
}
