import { accountOrAddress } from "../../shared/client-address.js";
import { readGuide } from "../assistant-guide/service.js";
import { exportJournal } from "../journal/store.js";
import {
  devices as digitalDevices,
  settings as digitalSettings,
  rules as digitalRules,
} from "../digital-activity/store.js";
import { exportLiftShares } from "../fitness-media/lift-shares.js";
import { exportFitnessMedia } from "../fitness-media/service.js";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { postgresConnection } from "../../shared/postgres.js";
import { exportSleep } from "../activity/sleep-store.js";
import { readActivityDays } from "../activity/store.js";
import { HttpError } from "../../shared/errors.js";
import { type FileRecord, type LinkRecord } from "../../shared/types.js";
import { trainingAnalytics } from "../training/service.js";
import { readBodyRows, readWeights } from "../weight/body.js";
import { effectiveWeightSettings } from "../goals/service.js";
import { epochMillis, fileColumns, publicRecord } from "../library/records.js";
import { publicLink } from "../library/links.js";
import { catalog, range, readGoals, targetHistory } from "../nutrition/data.js";
import { requireBrowser } from "./authorization.js";
import { ownedPublicPages } from "./public-pages.js";
import { archivedProjects } from "./archived-projects.js";
import { modulesFor } from "./modules.js";
import { personalDetails } from "./personal-details.js";
import { presentOverrides } from "../nutrition/food-nutrients.js";
import { readMeals } from "../nutrition/meals.js";
import { readProfile } from "../nutrition/nutrient-assessment.js";

async function accountData(user: string) {
  const db = postgresConnection();
  const {
    rows: [profile],
  } = await db.query(
    `
    SELECT id,name,email,"emailVerified",image,calendar_timezone AS timezone,${epochMillis('"createdAt"')} AS "createdAt"
    FROM identity."user" WHERE id=$1
  `,
    [user],
  );
  if (!profile) throw new HttpError(404, "Account not found.");
  const [
    fitnessMedia,
    fitnessLiftShares,
    publicPages,
    modules,
    { rows: files },
    { rows: collections },
    { rows: collectionMemberships },
    { rows: shortLinks },
    atlasProjects,
  ] = await Promise.all([
    exportFitnessMedia(user),
    exportLiftShares(user),
    ownedPublicPages(user),
    modulesFor(user),
    db.query<FileRecord>(
      `SELECT ${fileColumns} FROM library.files f WHERE f.user_id=$1 ORDER BY f.created_at`,
      [user],
    ),
    db.query(
      `
      SELECT id,name,visibility,${epochMillis("created_at")} AS "createdAt",${epochMillis("expires_at")} AS "expiresAt"
      FROM library.collections WHERE user_id=$1 ORDER BY created_at
    `,
      [user],
    ),
    db.query(
      `
      SELECT collection_id AS "collectionId",file_id AS "fileId",position
      FROM library.collection_files WHERE user_id=$1 ORDER BY collection_id,position
    `,
      [user],
    ),
    db.query<LinkRecord>(
      "SELECT * FROM library.short_links WHERE user_id=$1 ORDER BY created_at",
      [user],
    ),
    archivedProjects(user),
  ]);
  const notion = (
    await db.query(
      "SELECT command_enabled,command_source_id IS NOT NULL AS ready,command_error FROM core.notion_connections WHERE user_id=$1",
      [user],
    )
  ).rows;
  return {
    profile,
    personalDetails: await personalDetails(user),
    notion,
    assistantGuide: await readGuide(user),
    journal: await exportJournal(user),
    physicalActivity: {
      sessions: (
        await db.query(
          "SELECT id,sport,day,timezone,started_at,completed_at,duration_seconds,duration_kind,interval_source,title,location,notes,rpe,origin,revision FROM physical_activity.sessions WHERE user_id=$1 ORDER BY day,id",
          [user],
        )
      ).rows,
      skiDays: (
        await db.query(
          "SELECT account_id,day_id,season,local_day,resort_id,session_id,summary,graph FROM skiline.days WHERE user_id=$1 ORDER BY local_day,day_id",
          [user],
        )
      ).rows,
      skiPasses: (
        await db.query(
          "SELECT account_id,pass_id,payload FROM skiline.passes WHERE user_id=$1 ORDER BY pass_id",
          [user],
        )
      ).rows,
      providers: (
        await db.query(
          "SELECT provider,state,last_attempt,last_success FROM integrations.connections WHERE user_id=$1",
          [user],
        )
      ).rows,
    },
    digitalActivity: {
      devices: await digitalDevices(user),
      settings: await digitalSettings(user),
      rules: await digitalRules(user),
      exportPath: "/api/digital-activity/export",
    },
    widgetDevices: {
      devices: (
        await db.query(
          "SELECT id,label,created_at,paired_at,expires_at,revoked_at FROM identity.widget_devices WHERE user_id=$1 ORDER BY created_at,id",
          [user],
        )
      ).rows,
      grants: (
        await db.query(
          "SELECT g.device_id,g.widget,g.approved_bindings,g.development_enabled FROM identity.widget_device_grants g JOIN identity.widget_devices d ON d.id=g.device_id WHERE d.user_id=$1 ORDER BY g.device_id,g.widget",
          [user],
        )
      ).rows,
    },
    fitnessMedia,
    fitnessLiftShares,
    publicPages,
    publicPageAssets: (
      await db.query(
        'SELECT a.id,a.page_id AS "pageId",a.mime,octet_length(a.bytes) AS size,a.created_at AS "createdAt" FROM identity.public_page_assets a JOIN identity.public_pages p ON p.id=a.page_id WHERE p.user_id=$1 ORDER BY a.created_at',
        [user],
      )
    ).rows,
    publicPagePublishedContent: (
      await db.query(
        "SELECT id,published_content AS content FROM identity.public_pages WHERE user_id=$1 AND published_content IS NOT NULL",
        [user],
      )
    ).rows,
    modules,
    files: files.map(publicRecord),
    collections,
    collectionMemberships,
    shortLinks: shortLinks.map(publicLink),
    atlasProjects,
  };
}

const trackers = [
  { key: "nutrition", grant: "nutrition" },
  { key: "weight", grant: "weight" },
  { key: "body", grant: "weight" },
  { key: "training", grant: "boostcamp" },
  { key: "activity", grant: "boostcamp" },
] as const;
type Tracker = (typeof trackers)[number]["key"];

async function trackerData(user: string, tracker: Tracker) {
  if (tracker === "training") return trainingAnalytics(user);
  if (tracker === "activity")
    return {
      days: await readActivityDays(user, "1900-01-01", "9999-12-31"),
      sleep: await exportSleep(user),
    };
  if (tracker === "body") return readBodyRows(user);
  if (tracker === "weight") {
    const [target, weights] = await Promise.all([
      effectiveWeightSettings(user),
      readWeights(user),
    ]);
    return {
      targetKg: target.target,
      direction: target.direction,
      activeGoal: target.activeGoal,
      ...weights,
    };
  }
  const [foods, entries, targets, history, nutrients, meals, reports] =
    await Promise.all([
      catalog(user),
      range(user, "1900-01-01", "9999-12-31"),
      readGoals(user),
      targetHistory(user),
      readProfile(user),
      readMeals(user),
      postgresConnection().query(
        `
      SELECT day::text,name,kcal,protein,carbs,fat,min_kcal,max_kcal,weight_kg,completeness,confidence,notes,source
      FROM nutrition.reported_days WHERE user_id=$1 ORDER BY day,id
    `,
        [user],
      ),
    ]);
  const overrides = await presentOverrides(
    user,
    foods.map((food) => food.id),
  );
  return {
    foods: foods.map((food) => ({
      ...food,
      nutrientOverrides: overrides.get(food.id) ?? null,
    })),
    entries,
    meals,
    targets,
    targetHistory: history,
    nutrientSource: nutrients.source,
    reportedDays: reports.rows,
  };
}

export async function registerDataExport(app: FastifyInstance) {
  app.addHook("onRequest", requireBrowser);
  await app.register(rateLimit, {
    global: false,
    keyGenerator: accountOrAddress,
  });
  app.get<{ Params: { scope: string } }>(
    "/account/export/:scope",
    {
      config: { rateLimit: { max: 12, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const user = request.principal!.id;
      const scope = request.params.scope;
      let data;
      if (scope === "account") {
        data = await accountData(user);
      } else {
        const tracker = trackers.find((item) => item.key === scope);
        if (!tracker) throw new HttpError(404, "Export type not found.");
        if (!(await modulesFor(user))[tracker.grant])
          throw new HttpError(
            403,
            "This tracker is not enabled for your account.",
          );
        data = await trackerData(user, tracker.key);
      }
      const exportedAt = new Date().toISOString();
      reply.header(
        "Content-Disposition",
        'attachment; filename="dacho-' +
          scope +
          "-" +
          exportedAt.slice(0, 10) +
          '.json"',
      );
      return { schemaVersion: 1, scope, exportedAt, data };
    },
  );
}
