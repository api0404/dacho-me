export function downloadFile(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const downloadJson = (data: unknown, filename: string) =>
  downloadFile(
    JSON.stringify(data, null, 2) + "\n",
    filename,
    "application/json",
  );
