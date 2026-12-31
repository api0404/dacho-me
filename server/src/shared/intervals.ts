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
