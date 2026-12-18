import { extractMediaExtension } from "../../shared/mediaAllowlist.js";

function startsWithBytes(buffer: Buffer, signature: number[]): boolean {
  if (buffer.length < signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (buffer[i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function hasBlockedExecutableOrArchiveSignature(header: Buffer): boolean {
  if (startsWithBytes(header, [0x4d, 0x5a])) {
    return true;
  }
  if (startsWithBytes(header, [0x7f, 0x45, 0x4c, 0x46])) {
    return true;
  }
  if (startsWithBytes(header, [0x23, 0x21])) {
    return true;
  }
  if (
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(header, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(header, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(header, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(header, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return true;
  }
  if (startsWithBytes(header, [0x50, 0x4b, 0x03, 0x04])) {
    return true;
  }
  return false;
}

function hasIsoBmffBox(header: Buffer): boolean {
  if (header.length < 8) {
    return false;
  }
  const boxType = header.subarray(4, 8).toString("ascii");
  return (
    boxType === "ftyp" ||
    boxType === "moov" ||
    boxType === "mdat" ||
    boxType === "wide" ||
    boxType === "free"
  );
}

function hasTiffHeader(header: Buffer): boolean {
  return (
    startsWithBytes(header, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(header, [0x4d, 0x4d, 0x00, 0x2a])
  );
}

export function validateMediaMagicBytes(
  header: Buffer,
  filename: string
): { valid: boolean; reason?: string } {
  if (header.length === 0) {
    return { valid: false, reason: "Empty media payload" };
  }

  if (hasBlockedExecutableOrArchiveSignature(header)) {
    return { valid: false, reason: "Disguised executable or archive signature" };
  }

  const ext = extractMediaExtension(filename);
  if (header.length < 4) {
    return { valid: false, reason: "Header too short to validate media" };
  }

  switch (ext) {
    case ".jpg":
    case ".jpeg":
      return startsWithBytes(header, [0xff, 0xd8, 0xff])
        ? { valid: true }
        : { valid: false, reason: "Invalid JPEG signature" };

    case ".png":
      return startsWithBytes(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? { valid: true }
        : { valid: false, reason: "Invalid PNG signature" };

    case ".gif": {
      const prefix = header.subarray(0, 6).toString("ascii");
      return prefix === "GIF87a" || prefix === "GIF89a"
        ? { valid: true }
        : { valid: false, reason: "Invalid GIF signature" };
    }

    case ".webp":
      return header.subarray(0, 4).toString("ascii") === "RIFF" &&
        header.subarray(8, 12).toString("ascii") === "WEBP"
        ? { valid: true }
        : { valid: false, reason: "Invalid WebP signature" };

    case ".avi":
      return header.subarray(0, 4).toString("ascii") === "RIFF" &&
        header.subarray(8, 12).toString("ascii") === "AVI "
        ? { valid: true }
        : { valid: false, reason: "Invalid AVI signature" };

    case ".heic":
    case ".heif":
    case ".mp4":
    case ".mov":
    case ".m4v":
    case ".3gp":
    case ".cr3":
      return hasIsoBmffBox(header)
        ? { valid: true }
        : { valid: false, reason: `Invalid container signature for ${ext}` };

    case ".mkv":
    case ".webm":
      return startsWithBytes(header, [0x1a, 0x45, 0xdf, 0xa3])
        ? { valid: true }
        : { valid: false, reason: `Invalid EBML signature for ${ext}` };

    case ".dng":
    case ".cr2":
    case ".nef":
    case ".arw":
      return hasTiffHeader(header)
        ? { valid: true }
        : { valid: false, reason: `Invalid TIFF/RAW header for ${ext}` };

    case ".raf":
      return header.subarray(0, 15).toString("ascii") === "FUJIFILMCCD-RAW"
        ? { valid: true }
        : { valid: false, reason: "Invalid RAF signature" };

    case ".orf":
      return startsWithBytes(header, [0x49, 0x49, 0x52, 0x4f]) ||
        startsWithBytes(header, [0x49, 0x49, 0x52, 0x53]) ||
        hasTiffHeader(header)
        ? { valid: true }
        : { valid: false, reason: "Invalid ORF signature" };

    case ".rw2":
      return startsWithBytes(header, [0x49, 0x49, 0x55, 0x00]) ||
        hasTiffHeader(header)
        ? { valid: true }
        : { valid: false, reason: "Invalid RW2 signature" };

    case ".raw":
      return { valid: true };

    default:
      return { valid: false, reason: "Unsupported media extension" };
  }
}
