import { HttpError } from "../../shared/errors.js";
import { serialize } from "../../shared/serialize.js";
import { notionFor } from "../integrations/notion/connection.js";
import { assertSourcesOwned, sourcesFor } from "./settings.js";

export function nutritionIntegration(userId: string) {
  const notion = notionFor(userId);
  if (!notion) throw new HttpError(409, "Connect Notion in Account settings first.");
  return notion;
}

export function nutritionContext(userId: string) {
  const notion = nutritionIntegration(userId);
  const sources = sourcesFor(userId);
  if (!sources) throw new HttpError(409, "Configure the nutrition data sources in Nutrition settings first.");
  assertSourcesOwned(userId, sources);
  return { notion, sources };
}

export const changeNutrition = <T>(userId: string, action: () => Promise<T>) =>
  serialize("nutrition-user:" + userId, action);
