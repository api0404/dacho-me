import { ApiError, apiJson } from "../../shared/api";
import { toast } from "../../shared/mobile/toast";

type Logged = { id: string; revision: string };

/** Removes an entry that was just logged. `path` is its collection. */
export const undoEntry = (path: string, entry: Logged, name: string) =>
  undoEntries(path, [entry], name);

/** Removes entries that were logged together. A retry continues with the rest. */
export async function undoEntries(
  path: string,
  entries: readonly Logged[],
  name: string,
) {
  for (const [index, entry] of entries.entries())
    try {
      await apiJson(
        path +
          "/" +
          entry.id +
          "?revision=" +
          encodeURIComponent(entry.revision),
        { method: "DELETE" },
      );
    } catch (cause) {
      // It is already gone when only the answer of an earlier attempt got lost.
      if (!(cause instanceof ApiError && cause.status === 404)) {
        toast(
          cause instanceof ApiError
            ? cause.message
            : "Could not remove " + name + ". Check your connection.",
          "error",
          {
            label: "Retry",
            run: () => undoEntries(path, entries.slice(index), name),
          },
        );
        return;
      }
    }
  toast("Removed " + name + ".");
}
