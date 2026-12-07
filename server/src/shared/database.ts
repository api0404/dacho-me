import BetterSqlite3 from "better-sqlite3";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { initializeIntegrationSchema } from "../domains/integrations/schema.js";
import { initializeIdentitySchema } from "../domains/identity/schema.js";
import { initializeLibrarySchema } from "../domains/library/schema.js";
import { dataDir, tempDir, uploadDir } from "./config.js";
import { initializeFitnessMediaSchema } from "../domains/fitness-media/schema.js";
import { initializePlacesSchema } from "../domains/places/schema.js";
import { migrateOwnership } from "./ownership-migration.js";

await mkdir(uploadDir, { recursive: true });
await mkdir(tempDir, { recursive: true });

export const databasePath = path.join(dataDir, "media.sqlite");
export const db = new BetterSqlite3(databasePath);
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");

initializeIdentitySchema(db);
initializeIntegrationSchema(db);
initializeLibrarySchema(db);
await migrateOwnership(db);
initializeFitnessMediaSchema(db);
initializePlacesSchema(db);

export const authDb = db;
