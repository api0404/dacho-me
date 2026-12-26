// Shows WebUntis codes under the names the user chose. Stored items keep the
// original codes, so changing a name never needs another WebUntis request.
import { z } from "zod";

const names = z
  .record(z.string().min(1).max(300), z.string().trim().max(100))
  .refine((value) => Object.keys(value).length <= 300)
  .transform((value) =>
    Object.fromEntries(Object.entries(value).filter(([, name]) => name)),
  );
export const preferencesInput = z.strictObject({
  aliases: z.strictObject({ subject: names, teacher: names }),
  separateExams: z.boolean(),
});
export type Aliases = {
  subject?: Record<string, string>;
  teacher?: Record<string, string>;
};

type Item = { source: string; kind: string; title: string; detail: string };
const titleParts = /^((?:Exam|Changed|Cancelled|Homework): )?(.*)$/s;
const detailLine = /^(Subject|Teacher): (.*)$/;
const codes = (value: string) => value.split(", ").filter(Boolean);

export function rename<T extends Item>(item: T, aliases: Aliases): T {
  if (item.source !== "webuntis") return item;
  const show = (kind: keyof Aliases, value: string) => {
    const known = aliases[kind] ?? {};
    return value
      .split(" → ")
      .map((side) =>
        side
          .split(", ")
          .map((code) => (Object.hasOwn(known, code) ? known[code]! : code))
          .join(", "),
      )
      .join(" → ");
  };
  const [, prefix = "", subject = ""] = titleParts.exec(item.title) ?? [];
  return {
    ...item,
    title: prefix + show("subject", subject),
    detail: item.detail
      .split("\n")
      .map((line) => {
        const [, label, value] = detailLine.exec(line) ?? [];
        return label
          ? label +
              ": " +
              show(label === "Teacher" ? "teacher" : "subject", value!)
          : line;
      })
      .join("\n"),
  };
}

// Lists every code in the saved timetable, plus named codes no longer in it.
export function knownNames(items: Item[], aliases: Aliases) {
  const subjects = new Map<string, string>(),
    teachers = new Set<string>();
  for (const item of items) {
    // Special events have no "Changed: " prefix, and their title is no subject.
    const changed = item.title.startsWith("Changed: ");
    if (item.kind !== "lesson" && !(item.kind === "change" && changed))
      continue;
    const [first = "", ...rest] = item.detail.split("\n");
    const subject = codes(titleParts.exec(item.title)?.[2] ?? "");
    const fullName =
      subject.length === 1 && !/^(Subject|Teacher|Room): /.test(first)
        ? first
        : "";
    for (const code of subject)
      if (!subjects.get(code)) subjects.set(code, fullName);
    for (const line of [first, ...rest]) {
      const [, label, value] = detailLine.exec(line) ?? [];
      if (label === "Teacher" && !value!.includes(" → "))
        for (const code of codes(value!)) teachers.add(code);
    }
  }
  const list = (
    found: Iterable<readonly [string, string]>,
    named: Record<string, string> = {},
  ) => {
    const all = new Map(found);
    for (const code of Object.keys(named))
      if (!all.has(code)) all.set(code, "");
    return [...all]
      .map(([code, fullName]) => ({
        code,
        fullName,
        alias: Object.hasOwn(named, code) ? named[code]! : "",
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
  };
  return {
    subject: list(subjects, aliases.subject),
    teacher: list(
      [...teachers].map((code) => [code, ""] as const),
      aliases.teacher,
    ),
  };
}
