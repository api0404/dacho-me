import { inlineTypes, mediaTypes } from "../../shared/config.js";
import { HttpError } from "../../shared/errors.js";
import { modulesFor } from "../identity/modules.js";
import type { Area, Category } from "./contracts.js";

export function permitsFitnessMime(mime: string, category: Category, transcode = false) {
  return (inlineTypes.has(mime) && mime.startsWith("image/")) ||
    (category === "recording" && mime.startsWith("video/") && (inlineTypes.has(mime) || (transcode && mediaTypes.has(mime)))) ||
    (category === "analysis" && mime === "application/pdf");
}

export function authorizeMedia(user: string, area: Area) {
  const grants = modulesFor(user);
  if (!grants.files || !grants[area === "body" ? "weight" : "boostcamp"])
    throw new HttpError(403, "Fitness media requires Library and the corresponding tracker access.");
}
