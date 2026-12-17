import { requestUrl } from "obsidian";

/** Decodes any image and re-encodes it as a JPEG no larger than maxSide. Returns null if it isn't an image. */
export async function normalizeImage(buf: ArrayBuffer, maxSide = 1000): Promise<ArrayBuffer | null> {
  try {
    const bmp = await createImageBitmap(new Blob([buf]));
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff"; // flatten transparency
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.9));
    return blob ? await blob.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/** Downloads an image URL. Tiny responses are treated as placeholders and ignored. */
export async function fetchImage(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await requestUrl({ url, throw: false });
    if (res.status !== 200 || res.arrayBuffer.byteLength < 1500) return null;
    return res.arrayBuffer;
  } catch {
    return null;
  }
}

/** Opens the system file picker (photos and camera on mobile). */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

/** Reads an image from a drag-and-drop: a dropped file, or an image dragged from a web page. */
export async function imageFromDrop(dt: DataTransfer | null): Promise<ArrayBuffer | null> {
  if (!dt) return null;
  const file = Array.from(dt.files).find((f) => f.type.startsWith("image/"));
  if (file) return normalizeImage(await file.arrayBuffer());
  const url = dt.getData("text/uri-list").split("\n").find((l) => /^https?:\/\//.test(l.trim()));
  if (url) {
    const raw = await fetchImage(url.trim());
    return raw ? normalizeImage(raw) : null;
  }
  return null;
}

export function dragHasImage(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.items).some((i) => i.kind === "file" && i.type.startsWith("image/")) || dt.types.includes("text/uri-list");
}
