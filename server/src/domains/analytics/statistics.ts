export type Pair = { x: number; y: number };
export function aggregate(
  values: number[],
  operation: "sum" | "avg" | "min" | "max",
): number | null {
  if (!values.length) return null;
  if (operation === "min") return values.reduce((a, b) => Math.min(a, b));
  if (operation === "max") return values.reduce((a, b) => Math.max(a, b));
  const sum = values.reduce((a, b) => a + b, 0);
  return operation === "sum" ? sum : sum / values.length;
}
export function pearson(pairs: Pair[]): number | null {
  if (pairs.length < 3) return null;
  let mx = 0,
    my = 0,
    xx = 0,
    yy = 0,
    xy = 0,
    n = 0;
  for (const { x, y } of pairs) {
    n++;
    const dx = x - mx,
      dy = y - my;
    mx += dx / n;
    my += dy / n;
    xx += dx * (x - mx);
    yy += dy * (y - my);
    xy += dx * (y - my);
  }
  if (!(xx > 0 && yy > 0)) return null;
  const r = xy / Math.sqrt(xx) / Math.sqrt(yy);
  return Number.isFinite(r) ? Math.max(-1, Math.min(1, r)) : null;
}
export function ranks(values: number[]) {
  const sorted = values
    .map((value, i) => ({ value, i }))
    .sort((a, b) => a.value - b.value);
  const out = Array<number>(values.length);
  for (let i = 0; i < sorted.length;) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].value === sorted[i].value) j++;
    for (let k = i; k < j; k++) out[sorted[k].i] = (i + 1 + j) / 2;
    i = j;
  }
  return out;
}
export function spearman(pairs: Pair[]) {
  const x = ranks(pairs.map((p) => p.x)),
    y = ranks(pairs.map((p) => p.y));
  return pearson(x.map((value, i) => ({ x: value, y: y[i] })));
}
export type Interval = { start: number; end: number };
// Union first: linked sources or simultaneous devices never multiply elapsed time.
export function unionIntervals(items: Interval[]): Interval[] {
  const result: Interval[] = [];
  for (const item of items
    .filter((i) => i.start < i.end)
    .sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && last.end >= item.start) last.end = Math.max(last.end, item.end);
    else result.push({ ...item });
  }
  return result;
}
export function intersection(a: Interval[], b: Interval[]): Interval[] {
  const left = unionIntervals(a),
    right = unionIntervals(b),
    result: Interval[] = [];
  let i = 0,
    j = 0;
  while (i < left.length && j < right.length) {
    const start = Math.max(left[i].start, right[j].start),
      end = Math.min(left[i].end, right[j].end);
    if (start < end) result.push({ start, end });
    if (left[i].end <= right[j].end) i++;
    else j++;
  }
  return result;
}
export function duration(items: Interval[], start: number, end: number) {
  return items.reduce(
    (sum, item) =>
      sum + Math.max(0, Math.min(end, item.end) - Math.max(start, item.start)),
    0,
  );
}
