import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import type { Scope } from "../integrations/scopes.js";
import {
  isLiveValue,
  liveValues,
  readLiveValues,
  type LiveValueName,
  type ReadValue,
} from "./values.js";

export const guideLimit = 8000;
const placeholder = /\{\{([^{}]*)\}\}/g;
const nameOf = (inner: string) => inner.trim().toLowerCase();
const placeholders = (content: string) =>
  [...content.matchAll(placeholder)].map(([, inner]) => nameOf(inner));

export async function readGuide(user: string) {
  const {
    rows: [guide],
  } = await postgresConnection().query<{
    content: string;
    revision: number;
    updatedAt: Date;
  }>(
    'SELECT content,revision,updated_at AS "updatedAt" FROM core.assistant_guides WHERE user_id=$1',
    [user],
  );
  return guide
    ? { ...guide, updatedAt: guide.updatedAt.toISOString() }
    : { content: "", revision: 0, updatedAt: null };
}

/** Pass the revision that was edited; 0 creates the guide. */
export async function saveGuide(
  user: string,
  input: { content: string; revision: number },
) {
  const content = input.content.replace(/\r\n?/g, "\n").trim();
  if (content.length > guideLimit)
    throw new HttpError(400, `Use up to ${guideLimit} characters.`);
  if (content.includes("\0"))
    throw new HttpError(400, "The guide contains an unsupported character.");
  const unknown = placeholders(content).find((name) => !isLiveValue(name));
  if (unknown !== undefined)
    throw new HttpError(400, `Unknown live value: {{${unknown}}}`);
  const { rowCount } = await postgresConnection().query(
    `INSERT INTO core.assistant_guides AS g (user_id,content) VALUES ($1,$2)
     ON CONFLICT (user_id) DO UPDATE SET content=$2,revision=g.revision+1,updated_at=CURRENT_TIMESTAMP
     WHERE g.revision=$3`,
    [user, content, input.revision],
  );
  if (!rowCount)
    throw new HttpError(
      409,
      "The guide was changed elsewhere. Reload it before saving.",
    );
  return readGuide(user);
}

function shown(name: LiveValueName, value: ReadValue) {
  if (value.state === "ready") return value.text;
  const reason = {
    empty: "nothing recorded",
    failed: "could not be read",
    not_shared: "not shared with this connection",
  }[value.state];
  return `[${liveValues[name].label}: ${reason}]`;
}

/** Fill in the live values that this reader is allowed to see. */
export async function renderGuide(
  user: string,
  has: (scope: Scope) => boolean,
) {
  const { content, updatedAt } = await readGuide(user);
  if (!content) return null;
  const values = await readLiveValues(
    user,
    placeholders(content).filter(isLiveValue),
    has,
  );
  return {
    // One pass: text that comes from a value is never expanded again.
    text: content.replace(placeholder, (source, inner: string) => {
      const name = nameOf(inner);
      return isLiveValue(name) ? shown(name, values.get(name)!) : source;
    }),
    updatedAt,
    valuesReadAt: new Date().toISOString(),
  };
}

/** Every value the owner can use, with what it currently shows. */
export async function guideValues(
  user: string,
  has: (scope: Scope) => boolean,
) {
  const values = await readLiveValues(
    user,
    Object.keys(liveValues) as LiveValueName[],
    has,
  );
  return [...values].flatMap(([name, value]) =>
    value.state === "not_shared"
      ? []
      : [{ name, label: liveValues[name].label, text: shown(name, value) }],
  );
}
