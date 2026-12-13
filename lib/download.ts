// Saves a Blob as a file download, and turns a workspace name into a safe file name.
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export const downloadText = (text: string, filename: string, type = "text/plain") =>
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename);

export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "").trim() || "workspace";
