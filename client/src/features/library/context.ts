import type {
  CollectionRecord,
  FileRecord,
  ShortLinkRecord,
} from "../../shared/types";
import { bindLibraryElements } from "./elements";
export interface LibraryRecords {
  files: FileRecord[];
  bundles: CollectionRecord[];
  links: ShortLinkRecord[];
}
export interface LibraryContext {
  $: ReturnType<typeof bindLibraryElements>;
  state: LibraryRecords;
  toast: (message: string) => void;
  copy: (text: string) => Promise<void>;
  showQr: (
    kind: "file" | "collection" | "link",
    item: { id: string; name: string; url: string },
  ) => void;
  signal: AbortSignal;
}
export const required = <T>(value: T | undefined | null): T => {
  if (value == null)
    throw new Error("This item is no longer available. Refresh Files.");
  return value;
};
export const failure = (error: unknown) =>
  error instanceof Error ? error.message : "Could not update Files.";
