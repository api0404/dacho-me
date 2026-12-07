import { exportLiftShares } from "../fitness-media/lift-shares.js";
import { exportFitnessMedia } from "../fitness-media/service.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { db } from "../../shared/database.js";
import { activitySettings } from "../activity/store.js";
import { HttpError } from "../../shared/errors.js";
import { type FileRecord } from "../../shared/types.js";
import { trainingSettings } from "../training/routes.js";
import { bodySourceFor, settingsFor } from "../weight/settings.js";
import { publicRecord } from "../library/records.js";
import { notionFor } from "../integrations/notion/connection.js";
import { sourcesFor } from "../nutrition/settings.js";
import { requireBrowser } from "./authorization.js";
import { ownedPublicPages } from "./public-pages.js";
import { archivedProjects } from "./archived-projects.js";
import { modulesFor } from "./modules.js";

function accountData(user: string) {
  const profile = db.prepare(`SELECT u.id,u.name,u.email,u.emailVerified,u.image,u.createdAt,
    p.slug,p.bio,p.instagram,p.github,p.website FROM user u
    LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=?`).get(user);
  if (!profile) throw new HttpError(404, "Account not found.");
  return {
    profile,
    fitnessMedia: exportFitnessMedia(user),
    fitnessLiftShares: exportLiftShares(user),
    publicPages: ownedPublicPages(user),
    modules: modulesFor(user),
    files: db.prepare<[string], FileRecord>("SELECT * FROM files WHERE user_id=? ORDER BY created_at").all(user).map(publicRecord),
    collections: db.prepare(`SELECT id,name,visibility,created_at AS createdAt,expires_at AS expiresAt
      FROM bundles WHERE user_id=? ORDER BY created_at`).all(user),
    collectionMemberships: db.prepare(`SELECT bf.bundle_id AS collectionId,bf.file_id AS fileId,bf.position
      FROM bundle_files bf JOIN bundles b ON b.id=bf.bundle_id JOIN files f ON f.id=bf.file_id
      WHERE b.user_id=? AND f.user_id=? ORDER BY bf.bundle_id,bf.position`).all(user, user),
    shortLinks: db.prepare(`SELECT id,slug,name,target,created_at AS createdAt,expires_at AS expiresAt,
      access_count AS accessCount FROM short_links WHERE user_id=? ORDER BY created_at`).all(user),
    atlasProjects: archivedProjects(user),
  };
}

const trackers = [
  { key: "nutrition", grant: "nutrition" },
  { key: "weight", grant: "weight" },
  { key: "body", grant: "weight" },
  { key: "training", grant: "boostcamp" },
  { key: "activity", grant: "boostcamp" },
] as const;
type Tracker = typeof trackers[number]["key"];

function trackerSources(user: string, tracker: Tracker): Record<string, string | null | undefined> {
  switch (tracker) {
    case "nutrition": {
      const sources = sourcesFor(user);
      return {
        "Food Catalog": sources?.catalog, "Food Entries": sources?.entries,
        "Daily Log": sources?.daily, "Nutrition Goals": sources?.goals,
      };
    }
    case "weight": return { Weight: settingsFor(user).source };
    case "body": return { "Body Measurements": bodySourceFor(user) };
    case "activity": return { "Daily Activity": activitySettings(user).source };
    case "training": {
      const { logSource, planSource } = trainingSettings(user);
      return { "Training Log": logSource, "Training Plan": planSource, "Daily Activity": activitySettings(user).source };
    }
  }
}

async function trackerData(user: string, tracker: Tracker) {
  const notion = notionFor(user);
  if (!notion) throw new HttpError(409, "Connect Notion before exporting this tracker.");
  const tables = Object.entries(trackerSources(user, tracker)).filter(
    (table): table is [string, string] => !!table[1],
  );
  if (!tables.length) throw new HttpError(409, "Connect a Notion table before exporting this tracker.");

  return {
    ...(tracker === "weight" && { targetKg: settingsFor(user).target }),
    tables: await Promise.all(tables.map(async ([name, sourceId]) => ({
      name, sourceId,
      rows: (await notion.query(sourceId)).map(page => ({
        id: page.id, createdAt: page.created_time, updatedAt: page.last_edited_time,
        properties: page.properties,
      })),
    }))),
  };
}

export async function registerDataExport(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  await app.register(rateLimit, { global: false, keyGenerator: request => request.principal?.id || request.ip });
  app.get<{ Params: { scope: string } }>("/account/export/:scope", {
    config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const user = request.principal!.id;
    const scope = request.params.scope;
    let data;
    if (scope === "account") {
      data = accountData(user);
    } else {
      const tracker = trackers.find(item => item.key === scope);
      if (!tracker) throw new HttpError(404, "Export type not found.");
      if (!modulesFor(user)[tracker.grant]) throw new HttpError(403, "This tracker is not enabled for your account.");
      data = await trackerData(user, tracker.key);
    }
    const exportedAt = new Date().toISOString();
    reply.header("Content-Disposition", 'attachment; filename="dacho-' + scope + "-" + exportedAt.slice(0, 10) + '.json"');
    return { schemaVersion: 1, scope, exportedAt, data };
  });
}

