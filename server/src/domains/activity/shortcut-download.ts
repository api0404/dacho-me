import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
import { HttpError } from "../../shared/errors.js";
import { sleepSignalKinds, type SleepSignalKind } from "./sleep-model.js";

// Temporary, credential-free artifact requested for the Activity migration.
export const shortcutDownloadPath =
  "/activity-shortcut/3c5b00845ea6e3a3a0e0c7558ce7f9a1";
export const shortcutDownloadExpires = 1796678496666;
const shortcutFile = (name: string) =>
  readFile(new URL("../../../templates/shortcuts/" + name, import.meta.url));
export async function registerShortcutDownload(app: FastifyInstance) {
  // Public files without an address or key; the setup code is pasted on import.
  app.get<{ Params: { event: string } }>(
    "/activity-shortcuts/sleep/:event",
    async (request, reply) => {
      const event = request.params.event as SleepSignalKind;
      if (!sleepSignalKinds.includes(event))
        throw new HttpError(404, "Shortcut not found.");
      return reply
        .header("X-Robots-Tag", "noindex, nofollow")
        .type("application/x-apple-shortcut")
        .header(
          "Content-Disposition",
          `attachment; filename="Sleep ${event}.shortcut"`,
        )
        .send(await shortcutFile(`Sleep-${event}.shortcut`));
    },
  );
  app.get(shortcutDownloadPath, async (_request, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Robots-Tag", "noindex, nofollow");
    if (Date.now() >= shortcutDownloadExpires)
      return reply.code(410).send({ error: "This download has expired." });
    const artifact = await shortcutFile("Sync-Activity.shortcut");
    return reply
      .type("application/x-apple-shortcut")
      .header(
        "Content-Disposition",
        'attachment; filename="Sync Activity.shortcut"',
      )
      .send(artifact);
  });
}
