import { db } from "../../shared/database.js";

// Keep the retired Atlas flag in stored grants and existing API payloads.
export const moduleNames = ["files", "atlas", "boostcamp", "nutrition", "weight", "places"] as const;
export type ModuleName = typeof moduleNames[number];
export type ModuleGrants = Record<ModuleName, boolean>;
export const noModules: ModuleGrants = { files: false, atlas: false, boostcamp: false, nutrition: false, weight: false, places: false };

export function isModule(value: unknown): value is ModuleName {
  return moduleNames.some(module => module === value);
}

export function modulesFor(userId: string): ModuleGrants {
  const row = db.prepare<[string], Record<ModuleName, number | null> & { role: string | null }>(
    "SELECT u.role,m.files,m.atlas,m.boostcamp,m.nutrition,m.weight,m.places FROM user u LEFT JOIN user_modules m ON m.user_id=u.id WHERE u.id=?",
  ).get(userId);
  return {
    files: row?.role === "admin" || row?.files === 1,
    atlas: row?.role === "admin" || row?.atlas === 1,
    boostcamp: row?.role === "admin" || row?.boostcamp === 1,
    nutrition: row?.role === "admin" || row?.nutrition === 1,
    places: row?.role === "admin" || row?.places === 1,
    weight: row?.role === "admin" || row?.weight === 1,
  };
}

export function setModules(userId: string, grants: Partial<ModuleGrants>) {
  const next = { ...modulesFor(userId), ...grants };
  db.prepare(`INSERT INTO user_modules (user_id,files,atlas,boostcamp,nutrition,weight,places) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET files=excluded.files,atlas=excluded.atlas,
    boostcamp=excluded.boostcamp,nutrition=excluded.nutrition,weight=excluded.weight,places=excluded.places`)
    .run(userId, Number(next.files), Number(next.atlas), Number(next.boostcamp), Number(next.nutrition), Number(next.weight), Number(next.places));
}

export function parseModules(value: unknown, defaults: ModuleGrants): ModuleGrants | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([name, granted]) => !isModule(name) || typeof granted !== "boolean"))
    return null;
  return { ...defaults, ...Object.fromEntries(entries) };
}
