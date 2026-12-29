import {
  paletteEntries,
  type PaletteEntry,
  type PaletteModule,
} from "../../shared/palette.ts";
import { adminPalette } from "../account/palette.ts";
import { analyticsPalette } from "../analytics/palette.ts";
import { changelogPalette } from "../changelog/palette.ts";
import { digitalActivityPalette } from "../digital-activity/palette.ts";
import { goalsPalette } from "../goals/palette.ts";
import { homePalette } from "../home/palette.ts";
import { journalPalette } from "../journal/palette.ts";
import { libraryPalette } from "../library/palette.ts";
import { nutritionPalette } from "../nutrition/palette.ts";
import { placesPalette } from "../places/palette.ts";
import { settingsPalette } from "../settings/palette.ts";
import { pagesPalette } from "../site/palette.ts";
import { timelinePalette } from "../timeline/palette.ts";
import { trainingPalette } from "../training/palette.ts";
import { weightPalette } from "../weight/palette.ts";

// A new module adds one file and one line here. Equal matches keep this order.
const modules: readonly PaletteModule[] = [
  homePalette,
  nutritionPalette,
  trainingPalette,
  weightPalette,
  placesPalette,
  goalsPalette,
  timelinePalette,
  analyticsPalette,
  journalPalette,
  digitalActivityPalette,
  libraryPalette,
  pagesPalette,
  changelogPalette,
  adminPalette,
];
export const paletteRegister: readonly PaletteEntry[] = [
  ...modules.flatMap(paletteEntries),
  ...settingsPalette,
];
