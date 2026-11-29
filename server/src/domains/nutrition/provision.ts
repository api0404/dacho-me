import { db } from "../../shared/database.js";
import { uuid } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { ownerIdentity, saveSources, sourcesFor, validateSources } from "./settings.js";
import { defaultGoals, foodItem, range, setGoals, today } from "./data.js";

try {
  const [catalog, entries, daily] = process.argv.slice(2);
  const userId = ownerIdentity();
  const suggested = { catalog: uuid(catalog), entries: uuid(entries), daily: uuid(daily), goals: null };
  const settings = sourcesFor(userId) ?? suggested;
  // Keep an existing configuration if the owner has already edited it.
  saveSources(userId, settings, true);
  const notion = notionFor(userId);
  if (!notion) throw new Error("This account does not have a saved Notion integration.");
  await validateSources(notion, settings);
  const foods = (await notion.query(settings.catalog)).map(foodItem);
  const dayEntries = await range(notion, settings.entries, today(), today());
  console.log("Verified owner connection. Catalog contains " + foods.length + " foods. Active day has " + dayEntries.length + " entries.");
  if (!settings.goals) {
    const result = await setGoals(notion, userId, settings, defaultGoals, true);
    console.log("Goals data source:", result.source);
  } else console.log("Goals data source:", settings.goals);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Nutrition provisioning failed.");
  process.exitCode = 1;
} finally {
  db.close();
}
