/** Copies text. If the browser refuses, selects the given field for manual copying. */
export async function copyText(
  text: string,
  field?: HTMLInputElement | HTMLTextAreaElement | null,
) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    field?.focus();
    field?.select();
    return false;
  }
}
