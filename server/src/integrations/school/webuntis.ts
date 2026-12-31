import { shiftDay } from "../../shared/calendar.js";
// Read-only WebUntis access through the mobile app's QR login. The request
// shapes follow the MIT-licensed homeassistant-WebUntis and SchoolUtils/WebUntis
// projects. The API is unofficial.
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Http } from "./http.js";
import {
  schoolDay,
  schoolTime,
  timetableKinds,
  SchoolError,
  type Pulled,
  type SchoolItem,
} from "./model.js";

export const webuntisSecret = z.strictObject({
  server: z
    .string()
    .toLowerCase()
    .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.webuntis\.com$/),
  school: z.string().min(1).max(200),
  user: z.string().min(1).max(200),
  key: z
    .string()
    .transform((value) => value.replace(/[\s=-]/g, "").toUpperCase())
    .pipe(z.string().regex(/^[A-Z2-7]{8,128}$/)),
});
export type WebuntisSecret = z.infer<typeof webuntisSecret>;

// The QR code holds untis://setschool?url=…&school=…&user=…&key=…
export function parseQrLink(link: string): WebuntisSecret {
  try {
    const query = new URL(link.trim()).searchParams;
    return webuntisSecret.parse({
      server: (query.get("url") ?? "")
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, ""),
      school: query.get("school"),
      user: query.get("user"),
      key: query.get("key"),
    });
  } catch {
    throw new SchoolError(
      "unreadable",
      "This is not a complete WebUntis QR code link.",
    );
  }
}

export function totp(key: string, now = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...key]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const bytes = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const digest = createHmac("sha1", bytes).update(counter).digest();
  const start = digest[19]! & 15;
  return String((digest.readUInt32BE(start) & 0x7fffffff) % 1e6).padStart(
    6,
    "0",
  );
}

const optionalText = z
  .string()
  .nullish()
  .transform((value) => value?.trim() ?? "");
const loginResult = z.object({
  result: z.object({
    userData: z.object({ elemId: z.number().int(), elemType: z.unknown() }),
  }),
});
const untisDay = z
  .union([z.number(), z.string()])
  .transform(String)
  .pipe(z.string().regex(/^\d{8}$/))
  .transform((v) => v.slice(0, 4) + "-" + v.slice(4, 6) + "-" + v.slice(6));
const untisClock = z
  .number()
  .int()
  .min(0)
  .max(2359)
  .transform((v) => {
    const digits = String(v).padStart(4, "0");
    return digits.slice(0, 2) + ":" + digits.slice(2);
  });
const examsResponse = z.object({
  data: z.object({
    exams: z.array(
      z.object({
        id: z.number(),
        examType: optionalText,
        name: optionalText,
        subject: optionalText,
        text: optionalText,
        examDate: untisDay,
        startTime: untisClock,
        endTime: untisClock,
        rooms: z.array(z.string()).nullish(),
      }),
    ),
  }),
});
const homeworkResponse = z.object({
  data: z.object({
    homeworks: z.array(
      z.object({
        id: z.number(),
        lessonId: z.number().nullish(),
        dueDate: untisDay,
        text: optionalText,
        completed: z.boolean().nullish(),
      }),
    ),
    lessons: z
      .array(z.object({ id: z.number(), subject: optionalText }))
      .nullish(),
  }),
});
const element = z
  .object({
    type: optionalText,
    shortName: optionalText,
    displayName: optionalText,
    longName: optionalText,
  })
  .nullish();
const position = z
  .array(z.object({ current: element, removed: element }))
  .nullish();
const localTime = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d/);
const timetableResponse = z.object({
  days: z.array(
    z.object({
      gridEntries: z
        .array(
          z.object({
            ids: z.array(z.number()).nullish(),
            duration: z.object({ start: localTime, end: localTime }),
            type: optionalText,
            status: optionalText,
            name: optionalText,
            lessonInfo: optionalText,
            substitutionText: optionalText,
            position1: position,
            position2: position,
            position3: position,
            position4: position,
            position5: position,
            position6: position,
            position7: position,
          }),
        )
        .nullish(),
    }),
  ),
});

const lines = (...values: string[]) =>
  [...new Set(values.filter(Boolean))].join("\n");

export function readExams(value: unknown): SchoolItem[] {
  return examsResponse.parse(value).data.exams.map((exam) => ({
    id: String(exam.id),
    title: "Exam: " + (exam.subject || exam.name || "Unnamed"),
    startsAt: schoolTime(exam.examDate, exam.startTime),
    endsAt: schoolTime(exam.examDate, exam.endTime),
    location: exam.rooms?.join(", ") ?? "",
    detail: lines(exam.examType, exam.name, exam.text),
  }));
}
export function readHomework(value: unknown): SchoolItem[] {
  const { homeworks, lessons } = homeworkResponse.parse(value).data;
  return homeworks
    .filter((item) => !item.completed)
    .map((item) => ({
      id: String(item.id),
      title:
        "Homework: " +
        (lessons?.find((l) => l.id === item.lessonId)?.subject || "School"),
      startsAt: schoolTime(item.dueDate),
      endsAt: schoolTime(shiftDay(item.dueDate, 1)),
      day: item.dueDate,
      detail: item.text,
    }));
}
type Lesson = SchoolItem & { kind: string };
export function readTimetable(value: unknown): Lesson[] {
  const lessons: Lesson[] = [];
  for (const day of timetableResponse.parse(value).days)
    for (const entry of day.gridEntries ?? []) {
      const slots = [
        entry.position1,
        entry.position2,
        entry.position3,
        entry.position4,
        entry.position5,
        entry.position6,
        entry.position7,
      ].flatMap((p) => p ?? []);
      const names = (
        which: "current" | "removed",
        kind: string,
        name: "shortName" | "longName" = "shortName",
      ) =>
        slots
          .map((slot) => slot[which])
          .filter((e) => e?.type.toUpperCase() === kind)
          .map((e) => e![name] || e!.displayName || e!.longName || e!.shortName)
          .filter(Boolean)
          .join(", ");
      const lessonSubject =
        names("current", "SUBJECT") || names("removed", "SUBJECT");
      // Special events have no subject and carry their title in a text field.
      const subject =
        lessonSubject ||
        [
          entry.name,
          names("current", "INFO"),
          entry.lessonInfo,
          entry.substitutionText,
        ]
          .map((value) => value.split("\n")[0]!.trim())
          .find(Boolean) ||
        "School event";
      const fullName =
        names("current", "SUBJECT", "longName") ||
        names("removed", "SUBJECT", "longName");
      const at = (local: string) =>
        schoolTime(local.slice(0, 10), local.slice(11, 16));
      const replaced = (
        [
          ["Subject", "SUBJECT"],
          ["Teacher", "TEACHER"],
          ["Room", "ROOM"],
        ] as const
      )
        .filter(([, kind]) => names("removed", kind))
        .map(
          ([label, kind]) =>
            label +
            ": " +
            names("removed", kind) +
            " → " +
            (names("current", kind) || "none"),
        );
      const teacher = names("current", "TEACHER");
      const status = entry.status.toUpperCase();
      const kind = status.includes("CANCEL")
        ? "cancelled"
        : entry.type.toUpperCase().includes("EXAM")
          ? "lesson-exam"
          : replaced.length || entry.substitutionText || status === "CHANGED"
            ? "change"
            : "lesson";
      const prefix = {
        cancelled: "Cancelled: ",
        "lesson-exam": "Exam: ",
        change: lessonSubject ? "Changed: " : "",
        lesson: "",
      }[kind];
      lessons.push({
        kind,
        id: entry.ids?.length
          ? entry.ids.join("-")
          : entry.duration.start + " " + subject,
        title: prefix + subject,
        startsAt: at(entry.duration.start),
        endsAt: at(entry.duration.end),
        location: names("current", "ROOM"),
        detail: lines(
          fullName === subject ? "" : fullName,
          teacher && "Teacher: " + teacher,
          ...replaced,
          ...[entry.substitutionText, entry.name, entry.lessonInfo].map(
            (value) => (value === subject ? "" : value),
          ),
        ),
      });
    }
  return lessons;
}

// WebUntis lists single periods. Join periods that differ only in time and are
// separated by at most a normal break.
export function joinPeriods(lessons: Lesson[]): Lesson[] {
  const joined: Lesson[] = [];
  const open = new Map<string, Lesson>();
  for (const lesson of [...lessons].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  )) {
    const key = JSON.stringify([
      lesson.kind,
      lesson.title,
      lesson.location,
      lesson.detail,
    ]);
    const previous = open.get(key);
    const gap = previous
      ? lesson.startsAt.getTime() - previous.endsAt.getTime()
      : -1;
    if (previous && gap >= 0 && gap <= 20 * 60000)
      previous.endsAt = lesson.endsAt;
    else {
      const block = { ...lesson };
      joined.push(block);
      open.set(key, block);
    }
  }
  return joined;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new SchoolError(
      "unreadable",
      "WebUntis sent an unreadable response.",
    );
  }
}

export async function pullWebuntis(
  secret: WebuntisSecret,
  http: Http,
  now = new Date(),
): Promise<Pulled> {
  const url = (path: string, query: Record<string, string>) => {
    const target = new URL("https://" + secret.server + "/WebUntis/" + path);
    for (const [key, value] of Object.entries(query))
      target.searchParams.set(key, value);
    return target;
  };
  const login = await http(
    url("jsonrpc_intern.do", {
      m: "getUserData2017",
      school: secret.school,
      v: "i3.2",
    }),
    {
      headers: { "User-Agent": "UntisMobileAndroid" },
      json: {
        id: "school",
        jsonrpc: "2.0",
        method: "getUserData2017",
        params: [
          {
            auth: {
              user: secret.user,
              otp: Number(totp(secret.key, now.getTime())),
              clientTime: now.getTime(),
            },
            deviceOs: "AND",
            deviceOsVersion: "13",
          },
        ],
      },
    },
  );
  if (login.status !== 200)
    throw new SchoolError("unavailable", "WebUntis is unavailable.");
  const parsed = parseJson(login.body);
  // Untis answers rejected credentials with a JSON-RPC error and status 200.
  if (parsed && typeof parsed === "object" && "error" in parsed && parsed.error)
    throw new SchoolError(
      "auth",
      "WebUntis rejected this sign-in. Check the QR code data and reconnect.",
    );
  const account = loginResult.safeParse(parsed);
  const session = login.cookies
    .map((cookie) => /^JSESSIONID=([^;\r\n]+)/.exec(cookie)?.[1])
    .find(Boolean);
  if (!account.success || !session)
    throw new SchoolError(
      "unreadable",
      "WebUntis sent an unreadable response.",
    );
  const { elemId, elemType } = account.data.result.userData;
  if (elemType !== 5 && String(elemType).toUpperCase() !== "STUDENT")
    throw new SchoolError("auth", "Connect a WebUntis student account.");

  const headers: Record<string, string> = {
    Accept: "application/json",
    Cookie:
      "JSESSIONID=" +
      session +
      '; schoolname="_' +
      Buffer.from(secret.school).toString("base64") +
      '"',
  };
  const get = async (path: string, query: Record<string, string> = {}) => {
    const response = await http(url(path, query), { headers });
    if (response.status !== 200)
      throw new SchoolError("unavailable", "WebUntis is unavailable.");
    return response.body;
  };

  const today = schoolDay(now),
    from = shiftDay(today, -7),
    compact = (day: string) => day.replaceAll("-", "");
  const range = {
    startDate: compact(from),
    endDate: compact(shiftDay(today, 120)),
  };
  const kinds: Pulled["kinds"] = {},
    unavailable: string[] = [];
  // Schools can disable individual views, so each one may fail on its own.
  const attempt = async (label: string, read: () => Promise<void>) => {
    try {
      await read();
    } catch {
      unavailable.push(label);
    }
  };
  await attempt("exams", async () => {
    kinds.exam = readExams(
      parseJson(
        await get("api/exams", {
          ...range,
          klasseId: "-1",
          withGrades: "false",
        }),
      ),
    );
  });
  await attempt("homework", async () => {
    kinds.homework = readHomework(
      parseJson(await get("api/homeworks/lessons", range)),
    );
  });
  let timetableUntil: Date | undefined;
  await attempt("timetable", async () => {
    const token = (await get("api/token/new")).trim().replace(/^"|"$/g, "");
    const claims = z
      .object({ tenant_id: z.union([z.string(), z.number()]).optional() })
      .parse(
        JSON.parse(
          Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
        ),
      );
    headers.Authorization = "Bearer " + token;
    if (claims.tenant_id !== undefined)
      headers["Tenant-Id"] = String(claims.tenant_id);
    const lessons = new Map<string, Lesson>();
    // Large ranges are slow. Requests share a boundary day so none is missed.
    for (let part = 0; part < 3; part++) {
      const start = shiftDay(from, part * 30);
      try {
        for (const lesson of readTimetable(
          parseJson(
            await get("api/rest/view/v1/timetable/entries", {
              start,
              end: shiftDay(start, 30),
              format: "4",
              resourceType: "STUDENT",
              resources: String(elemId),
              periodTypes: "",
              timetableType: "MY_TIMETABLE",
            }),
          ),
        ))
          lessons.set(lesson.id, lesson);
      } catch (error) {
        if (!part) throw error;
        // The next school year may not exist yet. Keep what was readable.
        timetableUntil = schoolTime(start);
        unavailable.push("timetable from " + start);
        break;
      }
    }
    for (const kind of timetableKinds) kinds[kind] = [];
    for (const { kind, ...lesson } of joinPeriods([...lessons.values()]))
      if (!timetableUntil || lesson.startsAt < timetableUntil)
        kinds[kind]!.push(lesson);
  });
  if (!Object.keys(kinds).length)
    throw new SchoolError(
      "unavailable",
      "WebUntis accepted the sign-in but returned no school data.",
    );
  return { kinds, unavailable, timetableUntil };
}
