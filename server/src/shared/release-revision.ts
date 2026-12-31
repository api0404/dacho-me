import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

function resolveRevision() {
  // The production release switch uses /srv/dacho-releases/<commit>-<suffix>/server.
  // Local and test builds must not invent a revision.
  try {
    return (
      /\/srv\/dacho-releases\/([a-f0-9]{40})-[a-z0-9_]{8}\//.exec(
        realpathSync(fileURLToPath(import.meta.url)),
      )?.[1] ?? null
    );
  } catch {
    return null;
  }
}
/** The commit of this running process, not of a later filesystem switch. */
export const releaseRevision = resolveRevision();
