import { createHash } from "node:crypto";

export function notionCommandTiming(
  stage: string,
  start: number,
  page?: string,
  details?: Record<string, number | boolean>,
) {
  if (process.env.DACHO_NOTION_COMMAND_TIMING !== "true") return;
  const trace = page
    ? createHash("sha256").update(page).digest("hex").slice(0, 12)
    : undefined;
  console.info(
    JSON.stringify({
      component: "notion-command",
      stage,
      at: Date.now(),
      ms: Math.round(performance.now() - start),
      trace,
      ...details,
    }),
  );
}
