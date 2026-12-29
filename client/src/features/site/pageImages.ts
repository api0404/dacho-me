import type { LibraryChoice } from "../library/presentation";

export const libraryEndpoint = "/account/public-pages/library";

export const readDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That image could not be opened."));
    reader.readAsDataURL(file);
  });

/** Read an image from Files. The page stores its own copy when it is saved. */
export async function readLibraryImage(file: LibraryChoice) {
  const response = await fetch(
    "/api" + libraryEndpoint + "/" + encodeURIComponent(file.id),
  );
  if (!response.ok) {
    const { error } = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(error || "That image could not be opened.");
  }
  return readDataUrl(await response.blob());
}
