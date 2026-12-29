import { ApiError, apiJson } from "../../shared/api";
import { toast } from "../../shared/mobile/toast";

/** Removes an entry that was just logged. `path` is its collection. */
export async function undoEntry(
  path: string,
  entry: { id: string; revision: string },
  name: string,
) {
  try {
    await apiJson(
      path + "/" + entry.id + "?revision=" + encodeURIComponent(entry.revision),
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
        { label: "Retry", run: () => undoEntry(path, entry, name) },
      );
      return;
    }
  }
  toast("Removed " + name + ".");
}
