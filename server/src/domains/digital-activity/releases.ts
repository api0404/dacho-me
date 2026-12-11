import { HttpError } from "../../shared/errors.js";

const repository = "api0404/dacho-me";
const origin = "https://github.com/" + repository + "/releases/download/";
const tagPattern = /^digital-activity-v\d+\.\d+\.\d+-build\.(\d+)$/;
const filename = "DachoActivitySetup.exe";
const ttl = 60_000;
type Release = {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
};
type Candidate = { build: number; url: string };
let cached: { candidate: Candidate; expires: number } | undefined;
let pending: Promise<Candidate> | undefined;

export function selectWindowsRelease(input: unknown): Candidate | undefined {
  if (!Array.isArray(input)) return undefined;
  let latest: Candidate | undefined;
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Release;
    if (
      r.draft !== false ||
      r.prerelease !== false ||
      typeof r.tag_name !== "string" ||
      !Array.isArray(r.assets)
    )
      continue;
    const match = tagPattern.exec(r.tag_name);
    if (!match) continue;
    const build = Number(match[1]);
    if (!Number.isSafeInteger(build) || build < 1) continue;
    const url = origin + r.tag_name + "/" + filename;
    const ready = (name: string) =>
      r.assets instanceof Array &&
      r.assets.some(
        (a) =>
          a &&
          a.name === name &&
          a.state === "uploaded" &&
          typeof a.size === "number" &&
          a.size > 0 &&
          a.browser_download_url === origin + r.tag_name + "/" + name,
      );
    if (!ready(filename) || !ready("SHA256SUMS.txt")) continue;
    if (!latest || build > latest.build) latest = { build, url };
  }
  return latest;
}

async function lookup(): Promise<Candidate> {
  let latest: Candidate | undefined;
  // The repository is public; no GitHub credentials or user information
  // are sent. Scan published releases rather than the global latest tag.
  for (let page = 1; page <= 3; page++) {
    const response = await fetch(
      "https://api.github.com/repos/" +
        repository +
        "/releases?per_page=100&page=" +
        page,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "dacho-me-windows-release",
        },
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      },
    );
    if (!response.ok) throw new Error("Release lookup failed.");
    const items: unknown = await response.json();
    if (!Array.isArray(items)) throw new Error("Invalid release listing.");
    const candidate = selectWindowsRelease(items);
    if (candidate && (!latest || candidate.build > latest.build))
      latest = candidate;
    if (items.length < 100) break;
  }
  if (!latest) throw new Error("No published Windows build.");
  return latest;
}

export async function windowsReleaseUrl(): Promise<string> {
  if (cached && cached.expires > Date.now()) return cached.candidate.url;
  if (!pending) {
    pending = lookup()
      .then((candidate) => {
        cached = { candidate, expires: Date.now() + ttl };
        return candidate;
      })
      .finally(() => {
        pending = undefined;
      });
  }
  try {
    return (await pending).url;
  } catch {
    // Fail explicitly instead of silently serving an old local installer.
    throw new HttpError(
      503,
      "The Windows download is temporarily unavailable. Try again shortly.",
    );
  }
}
