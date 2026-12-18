export const ALLOWED_PHOTO_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".heic",
  ".heif",
  ".webp",
  ".dng",
  ".raw",
  ".cr2",
  ".cr3",
  ".nef",
  ".arw",
  ".raf",
  ".rw2",
  ".orf",
  ".gif"
] as const;

export const ALLOWED_VIDEO_EXTENSIONS = [
  ".mp4",
  ".mov",
  ".m4v",
  ".3gp",
  ".mkv",
  ".avi",
  ".webm"
] as const;

export const ALLOWED_MEDIA_EXTENSIONS = new Set<string>([
  ...ALLOWED_PHOTO_EXTENSIONS,
  ...ALLOWED_VIDEO_EXTENSIONS
]);

export const MEDIA_FILE_INPUT_ACCEPT = [
  "image/*",
  "video/*",
  ...ALLOWED_PHOTO_EXTENSIONS,
  ...ALLOWED_VIDEO_EXTENSIONS
].join(",");

const WINDOWS_RESERVED_BASENAMES = new Set<string>([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9"
]);

export function extractMediaExtension(filename: string): string {
  const normalized = filename.trim();
  const lastDot = normalized.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === normalized.length - 1) {
    return "";
  }
  return normalized.slice(lastDot).toLowerCase();
}

export function isAllowedMediaExtension(filename: string): boolean {
  const ext = extractMediaExtension(filename);
  return ALLOWED_MEDIA_EXTENSIONS.has(ext);
}

export function sanitizeMediaFilename(rawFilename: string): string | null {
  const leaf = rawFilename.split(/[/\\]/).pop() ?? "";
  const cleaned = leaf
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "");

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return null;
  }

  const extLower = extractMediaExtension(cleaned);
  if (!ALLOWED_MEDIA_EXTENSIONS.has(extLower)) {
    return null;
  }

  const rawExt = cleaned.slice(cleaned.length - extLower.length);
  const stem = cleaned.slice(0, cleaned.length - rawExt.length).trim();
  if (!stem || WINDOWS_RESERVED_BASENAMES.has(stem.toLowerCase())) {
    return `media_${Date.now()}${rawExt}`;
  }

  return `${stem}${rawExt}`;
}
