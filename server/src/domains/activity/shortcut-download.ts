// Temporary, credential-free artifact requested for the Activity migration.
import type { FastifyInstance } from "fastify";
import { readFile } from "node:fs/promises";
export const shortcutDownloadPath =
  "/activity-shortcut/3c5b00845ea6e3a3a0e0c7558ce7f9a1";
export const shortcutDownloadExpires = 1796678496666;
export async function registerShortcutDownload(app: FastifyInstance) {
  app.get(shortcutDownloadPath, async (_request, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Robots-Tag", "noindex, nofollow");
    if (Date.now() >= shortcutDownloadExpires)
      return reply.code(410).send({ error: "This download has expired." });
    const artifact = await readFile(
      new URL(
        "../../../templates/shortcuts/Sync-Activity.shortcut",
        import.meta.url,
      ),
    );
    return reply
      .type("application/x-apple-shortcut")
      .header(
        "Content-Disposition",
        'attachment; filename="Sync Activity.shortcut"',
      )
      .send(artifact);
  });
}
