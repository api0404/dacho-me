import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { seal, unseal } from "../../shared/credential-seal.js";
import { HttpError } from "../../shared/errors.js";
import { appOrigin } from "../../shared/origins.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { startPoller } from "../runtime/poller.js";
import {
  isExam,
  renderCalendar,
  withoutRepeats,
  type FeedItem,
} from "./calendar.js";
import { http, type Http } from "./http.js";
import {
  SchoolError,
  timetableKinds,
  type Pulled,
  type SourceId,
} from "./model.js";
import { moodleLink, pullMoodle } from "./moodle.js";
import {
  knownNames,
  preferencesInput,
  rename,
  type Aliases,
} from "./names.js";
import { parseQrLink, pullWebuntis, webuntisSecret } from "./webuntis.js";

const adapters: Record<
  SourceId,
  {
    credential: (input: unknown) => string;
    pull: (secret: string, http: Http) => Promise<Pulled>;
  }
> = {
  webuntis: {
    credential(input) {
      const { link, ...fields } = input as Record<string, unknown>;
      if (typeof link === "string" && link.trim())
        return JSON.stringify(parseQrLink(link));
      const parsed = webuntisSecret.safeParse(fields);
      if (!parsed.success)
        throw new HttpError(
          400,
          "Enter the server, school, user and key shown under Data access.",
        );
      return JSON.stringify(parsed.data);
    },
    pull: (secret, client) =>
      pullWebuntis(webuntisSecret.parse(JSON.parse(secret)), client),
  },
  moodle: {
    credential: (input) =>
      moodleLink(String((input as Record<string, unknown>).link ?? "")),
    pull: pullMoodle,
  },
};
export function sourceId(value: string): SourceId {
  if (value !== "webuntis" && value !== "moodle")
    throw new HttpError(404, "Not found");
  return value;
}

const secretField = (source: string) => "school:" + source;
const problem = (error: unknown) =>
  error instanceof SchoolError
    ? error
    : new SchoolError("unreadable", "The school sent an unreadable response.");
const clip = (value: string | undefined, length: number) =>
  (value ?? "").replaceAll("\u0000", "").slice(0, length);
const partial = (unavailable: string[]) =>
  unavailable.length ? "Not available: " + unavailable.join(", ") + "." : null;

async function save(
  client: PoolClient,
  user: string,
  source: SourceId,
  pulled: Pulled,
) {
  for (const [kind, items] of Object.entries(pulled.kinds)) {
    const timetable = timetableKinds.includes(kind);
    const ids = items.map((item) => item.id);
    // A lesson that is now cancelled or changed replaces its earlier version.
    if (timetable)
      await client.query(
        "DELETE FROM school.items WHERE user_id=$1 AND source=$2 AND kind<>$3 AND kind=ANY($4) AND id=ANY($5)",
        [user, source, kind, timetableKinds, ids],
      );
    // Past items stay after a source stops listing them.
    await client.query(
      "DELETE FROM school.items WHERE user_id=$1 AND source=$2 AND kind=$3 AND ends_at>now() AND NOT id=ANY($4) AND ($5::timestamptz IS NULL OR starts_at<$5)",
      [
        user,
        source,
        kind,
        ids,
        (timetable && pulled.timetableUntil) || null,
      ],
    );
    for (const item of items)
      await client.query(
        `INSERT INTO school.items AS old(user_id,source,kind,id,title,starts_at,ends_at,day,location,detail)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(user_id,source,kind,id) DO UPDATE SET
        title=excluded.title,starts_at=excluded.starts_at,ends_at=excluded.ends_at,day=excluded.day,
        location=excluded.location,detail=excluded.detail,updated_at=now()
        WHERE (old.title,old.starts_at,old.ends_at,old.day,old.location,old.detail) IS DISTINCT FROM
        (excluded.title,excluded.starts_at,excluded.ends_at,excluded.day,excluded.location,excluded.detail)`,
        [
          user,
          source,
          kind,
          item.id,
          clip(item.title, 300),
          item.startsAt,
          item.endsAt,
          item.day ?? null,
          clip(item.location, 300),
          clip(item.detail, 2000),
        ],
      );
  }
  await client.query(
    "DELETE FROM school.items WHERE user_id=$1 AND source=$2 AND ends_at<now()-interval '1 year'",
    [user, source],
  );
}

export async function connectSchool(
  user: string,
  source: SourceId,
  input: unknown,
  client: Http = http,
) {
  let secret: string, pulled: Pulled;
  try {
    secret = adapters[source].credential(
      input && typeof input === "object" ? input : {},
    );
    // Only a connection that has worked once is stored.
    pulled = await adapters[source].pull(secret, client);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    const known = problem(error);
    throw new HttpError(
      known.code === "unavailable" ? 502 : 400,
      known.message,
    );
  }
  await inTransaction(postgresPool(), async (db) => {
    // A different school account must not inherit saved items.
    await db.query("DELETE FROM school.sources WHERE user_id=$1 AND source=$2", [
      user,
      source,
    ]);
    await db.query(
      `INSERT INTO school.sources(user_id,source,connection_id,secret,last_success,last_error,next_run)
      VALUES($1,$2,$3,$4,now(),$5,now()+interval '2 hours')`,
      [
        user,
        source,
        randomUUID(),
        seal(user, secretField(source), secret),
        partial(pulled.unavailable),
      ],
    );
    await save(db, user, source, pulled);
    await newFeed(db, user, false);
  });
  return schoolStatus(user);
}

export async function disconnectSchool(user: string, source: SourceId) {
  await inTransaction(postgresPool(), async (db) => {
    await db.query("DELETE FROM school.sources WHERE user_id=$1 AND source=$2", [
      user,
      source,
    ]);
    await db.query(
      "DELETE FROM school.feeds WHERE user_id=$1 AND NOT EXISTS(SELECT 1 FROM school.sources WHERE user_id=$1)",
      [user],
    );
  });
  return schoolStatus(user);
}

// The claim moves next_run first, so one check runs per source at a time and a
// crash cannot cause a retry loop.
export async function syncSchool(
  user: string,
  source: SourceId,
  client: Http = http,
  scheduled = false,
) {
  const {
    rows: [claim],
  } = await postgresConnection().query<{
    connection_id: string;
    secret: string;
  }>(
    `UPDATE school.sources SET next_run=now()+interval '2 hours' WHERE user_id=$1 AND source=$2
    AND (NOT $3::boolean OR next_run<=now()) RETURNING connection_id,secret`,
    [user, source, scheduled],
  );
  if (!claim) {
    if (scheduled) return;
    throw new HttpError(404, "Connect this source first.");
  }
  try {
    const pulled = await adapters[source].pull(
      unseal(user, secretField(source), claim.secret),
      client,
    );
    await inTransaction(postgresPool(), async (db) => {
      // Skip the write when the source was removed or replaced meanwhile.
      const current = await db.query(
        "UPDATE school.sources SET last_success=now(),last_error=$4 WHERE user_id=$1 AND source=$2 AND connection_id=$3",
        [user, source, claim.connection_id, partial(pulled.unavailable)],
      );
      if (current.rowCount) await save(db, user, source, pulled);
    });
  } catch (error) {
    const known = problem(error);
    // Rejected access stops automatic checks, which avoids locking the account
    // and lets the integration go quiet once school access ends.
    await postgresConnection().query(
      `UPDATE school.sources SET last_error=$4,next_run=CASE WHEN $5 THEN NULL ELSE next_run END
      WHERE user_id=$1 AND source=$2 AND connection_id=$3`,
      [
        user,
        source,
        claim.connection_id,
        known.message,
        known.code === "auth",
      ],
    );
  }
}

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
async function newFeed(db: PoolClient, user: string, replace: boolean) {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `INSERT INTO school.feeds(user_id,token_hash,token_secret) VALUES($1,$2,$3) ON CONFLICT(user_id) ` +
      (replace
        ? "DO UPDATE SET token_hash=excluded.token_hash,token_secret=excluded.token_secret"
        : "DO NOTHING"),
    [user, hash(token), seal(user, secretField("feed"), token)],
  );
}
export async function replaceFeed(user: string) {
  await inTransaction(postgresPool(), async (db) => {
    const connected = await db.query(
      "SELECT 1 FROM school.sources WHERE user_id=$1 LIMIT 1",
      [user],
    );
    if (!connected.rowCount)
      throw new HttpError(409, "Connect a school source first.");
    await newFeed(db, user, true);
  });
  return schoolStatus(user);
}

type Preferences = {
  aliases: Aliases;
  separateExams: boolean;
  updatedAt: Date | null;
};
async function preferences(user: string): Promise<Preferences> {
  const { rows } = await postgresConnection().query<Preferences>(
    `SELECT aliases,separate_exams AS "separateExams",updated_at AS "updatedAt"
    FROM school.preferences WHERE user_id=$1`,
    [user],
  );
  return rows[0] ?? { aliases: {}, separateExams: false, updatedAt: null };
}
export async function savePreferences(user: string, input: unknown) {
  const parsed = preferencesInput.safeParse(input);
  if (!parsed.success)
    throw new HttpError(400, "Names can have at most 100 characters.");
  await postgresConnection().query(
    `INSERT INTO school.preferences(user_id,aliases,separate_exams) VALUES($1,$2,$3)
    ON CONFLICT(user_id) DO UPDATE SET aliases=excluded.aliases,
    separate_exams=excluded.separate_exams,updated_at=now()`,
    [user, JSON.stringify(parsed.data.aliases), parsed.data.separateExams],
  );
  return schoolStatus(user);
}

const itemColumns = `i.source,i.kind,i.id,i.title,i.starts_at AS "startsAt",i.ends_at AS "endsAt",
  i.day::text AS day,i.location,i.detail,i.updated_at AS "updatedAt"`;
// With separate exams, the main feed leaves them to the exams feed, so nothing
// appears twice and each calendar can have its own color.
export async function schoolFeed(token: string, examsOnly = false) {
  const db = postgresConnection();
  const {
    rows: [feed],
  } = await db.query<{ user_id: string }>(
    `SELECT f.user_id FROM school.feeds f JOIN identity."user" u ON u.id=f.user_id
    WHERE f.token_hash=$1 AND u.role='admin'`,
    [hash(token)],
  );
  if (!feed) throw new HttpError(404, "Not found");
  const { rows } = await db.query<FeedItem>(
    `SELECT ${itemColumns} FROM school.items i WHERE i.user_id=$1 ORDER BY i.starts_at,i.id`,
    [feed.user_id],
  );
  const { aliases, separateExams, updatedAt } = await preferences(feed.user_id);
  const items = withoutRepeats(rows)
    .filter((item) => (examsOnly ? isExam(item) : !separateExams || !isExam(item)))
    .map((item) => ({
      ...rename(item, aliases),
      // A new name counts as an update for calendar services.
      updatedAt:
        updatedAt && updatedAt > item.updatedAt ? updatedAt : item.updatedAt,
    }));
  return renderCalendar(items, examsOnly ? "School exams" : "School");
}

export async function schoolStatus(user: string) {
  const db = postgresConnection();
  const { rows: sources } = await db.query<{
    source: SourceId;
    lastSuccess: Date;
    lastError: string | null;
    paused: boolean;
  }>(
    `SELECT source,last_success AS "lastSuccess",last_error AS "lastError",next_run IS NULL AS paused
    FROM school.sources WHERE user_id=$1 ORDER BY source DESC`,
    [user],
  );
  const {
    rows: [feed],
  } = await db.query<{ token_secret: string }>(
    "SELECT token_secret FROM school.feeds WHERE user_id=$1",
    [user],
  );
  const { rows } = await db.query<FeedItem>(
    `SELECT ${itemColumns} FROM school.items i WHERE i.user_id=$1 ORDER BY i.starts_at,i.id`,
    [user],
  );
  const { aliases, separateExams } = await preferences(user);
  const now = new Date();
  const items = withoutRepeats(rows.filter((item) => item.endsAt >= now)).map(
    (item) => rename(item, aliases),
  );
  const lessons = items.filter((item) => timetableKinds.includes(item.kind));
  // Regular lessons would bury everything that needs attention.
  const upcoming = items.filter((item) => item.kind !== "lesson");
  const address =
    feed &&
    appOrigin +
      "/api/school/calendar/" +
      unseal(user, secretField("feed"), feed.token_secret);
  return {
    sources,
    feedUrl: address ? address + ".ics" : null,
    examsUrl: address && separateExams ? address + "/exams.ics" : null,
    separateExams,
    names: knownNames(rows, aliases),
    timetable: lessons.length
      ? { lessons: lessons.length, until: lessons.at(-1)!.startsAt }
      : null,
    total: upcoming.length,
    upcoming: upcoming
      .slice(0, 20)
      .map(({ source, kind, id, title, startsAt, day, location }) => ({
        key: source + ":" + kind + ":" + id,
        title,
        startsAt,
        day,
        location,
      })),
  };
}

export function startSchoolScheduler(client: Http = http) {
  return startPoller({
    intervalMs: 60000,
    immediate: true,
    errorMessage: "School scheduler could not check for due work.",
    async poll() {
      const { rows } = await postgresConnection().query<{
        user_id: string;
        source: SourceId;
      }>(
        `SELECT s.user_id,s.source FROM school.sources s JOIN identity."user" u ON u.id=s.user_id
        WHERE u.role='admin' AND s.next_run<=now() ORDER BY s.next_run LIMIT 5`,
      );
      for (const row of rows)
        await syncSchool(row.user_id, row.source, client, true).catch(
          () => undefined,
        );
    },
  });
}
