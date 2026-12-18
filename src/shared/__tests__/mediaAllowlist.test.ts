import { describe, expect, it } from "vitest";
import {
  isAllowedMediaExtension,
  sanitizeMediaFilename
} from "../mediaAllowlist.js";

describe("mediaAllowlist", () => {
  it("accepts supported camera photo and video extensions case-insensitively", () => {
    expect(isAllowedMediaExtension("IMG_001.JPG")).toBe(true);
    expect(isAllowedMediaExtension("live_clip.heic")).toBe(true);
    expect(isAllowedMediaExtension("cinema.MOV")).toBe(true);
    expect(isAllowedMediaExtension("raw_frame.CR3")).toBe(true);
    expect(isAllowedMediaExtension("sensor.dng")).toBe(true);
    expect(isAllowedMediaExtension("clip.mp4")).toBe(true);
    expect(isAllowedMediaExtension("anim.webp")).toBe(true);
  });

  it("rejects executables, scripts, archives, and extensionless files", () => {
    expect(isAllowedMediaExtension("payload.exe")).toBe(false);
    expect(isAllowedMediaExtension("script.ps1")).toBe(false);
    expect(isAllowedMediaExtension("archive.zip")).toBe(false);
    expect(isAllowedMediaExtension("page.html")).toBe(false);
    expect(isAllowedMediaExtension("README")).toBe(false);
  });

  it("sanitizes path traversal and reserved Windows filenames", () => {
    expect(sanitizeMediaFilename("../../evil/dir/photo.jpg")).toBe("photo.jpg");
    expect(sanitizeMediaFilename("bad:name*?.png")).toBe("bad_name__.png");
    const reserved = sanitizeMediaFilename("CON.jpg");
    expect(reserved).toMatch(/^media_\d+\.jpg$/);
    expect(sanitizeMediaFilename("evil.exe")).toBeNull();
  });
});
