import { db } from "../../shared/database.js";
import { notionFor } from "../integrations/notion/connection.js";
import { ownerIdentity } from "../nutrition/settings.js";
import { uuid } from "../integrations/notion/client.js";
import { saveSource, settingsFor, validateSource } from "./settings.js";

try {
  const owner = ownerIdentity();
  const source = settingsFor(owner).source ?? uuid(process.argv[2]);
  const notion = notionFor(owner);
  if (!notion) throw new Error("The verified owner account has no saved Notion integration.");
  await validateSource(notion, source);
  saveSource(owner, source, true);
  console.log("Weight data source verified and assigned to the existing owner account.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Weight setup failed.");
  process.exitCode = 1;
} finally {
  db.close();
}
