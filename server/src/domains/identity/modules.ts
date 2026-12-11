import { postgresConnection } from "../../shared/postgres.js";

// Keep the retired Atlas flag in stored grants and existing API payloads.
export const moduleNames = [
  "files",
  "atlas",
  "boostcamp",
  "nutrition",
  "weight",
  "places",
  "digital_activity",
  "journal",
] as const;
export type ModuleName = (typeof moduleNames)[number];
export type ModuleGrants = Record<ModuleName, boolean>;
export const noModules: ModuleGrants = {
  files: false,
  atlas: false,
  boostcamp: false,
  nutrition: false,
  weight: false,
  places: false,
  digital_activity: false,
  journal: false,
};

export function isModule(value: unknown): value is ModuleName {
  return moduleNames.some((module) => module === value);
}

export async function modulesFor(userId: string): Promise<ModuleGrants> {
  const {
    rows: [row],
  } = await postgresConnection().query<
    Record<ModuleName, boolean | null> & { role: string | null }
  >(
    `
    SELECT u.role,m.files,m.atlas,m.boostcamp,m.nutrition,m.weight,m.places,m.digital_activity,m.journal
    FROM identity."user" u LEFT JOIN identity.user_modules m ON m.user_id=u.id WHERE u.id=$1
  `,
    [userId],
  );
  const grants = { ...noModules };
  for (const module of moduleNames)
    grants[module] = row?.role === "admin" || row?.[module] === true;
  return grants;
}

export async function setModules(
  userId: string,
  grants: Partial<ModuleGrants>,
) {
  await postgresConnection().query(
    `
    INSERT INTO identity.user_modules AS current (user_id,files,atlas,boostcamp,nutrition,weight,places,digital_activity,journal)
    VALUES ($1,coalesce($2,false),coalesce($3,false),coalesce($4,false),coalesce($5,false),coalesce($6,false),coalesce($7,false),coalesce($8,false),coalesce($9,false))
    ON CONFLICT (user_id) DO UPDATE SET files=coalesce($2,current.files),atlas=coalesce($3,current.atlas),
      boostcamp=coalesce($4,current.boostcamp),nutrition=coalesce($5,current.nutrition),
      weight=coalesce($6,current.weight),places=coalesce($7,current.places),digital_activity=coalesce($8,current.digital_activity),journal=coalesce($9,current.journal)
  `,
    [userId, ...moduleNames.map((module) => grants[module] ?? null)],
  );
}

export function parseModules(
  value: unknown,
  defaults: ModuleGrants,
): ModuleGrants | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (
    !entries.length ||
    entries.some(
      ([name, granted]) => !isModule(name) || typeof granted !== "boolean",
    )
  )
    return null;
  return { ...defaults, ...Object.fromEntries(entries) };
}
