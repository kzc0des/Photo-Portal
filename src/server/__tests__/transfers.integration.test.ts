import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAGING_DIR_NAME } from "../../shared/domain.js";
import { createReceiverApp } from "../app.js";
import { StateStore } from "../config/stateStore.js";

function makeFakeJpeg(seed: string, length: number): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const fill = Buffer.from(
    crypto.createHash("sha256").update(seed).digest("hex").repeat(200)
  );
  return Buffer.concat([header, fill]).subarray(0, length);
}

describe("Receiver transfer & security integration", () => {
  let tmpRoot: string;
  let stateDir: string;
  let destRoot: string;
  let stateStore: StateStore;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "photoportal-test-"));
    stateDir = path.join(tmpRoot, "state");
    destRoot = path.join(tmpRoot, "dest");
    stateStore = await StateStore.create({
      stateDir,
      defaultDestinationRoot: destRoot
    });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("enforces localhost-only admin boundary and pairing token guard", async () => {
    const ctx = createReceiverApp({ port: 48321, stateStore });

    const localRes = await request(ctx.app)
      .get("/api/admin/status")
      .set("Host", "localhost:48321");
    expect(localRes.status).toBe(200);
    expect(localRes.body.qrSvg).toContain("<svg");

    const lanBlocked = await request(ctx.app)
      .get("/api/admin/status")
      .set("Host", "192.168.1.50:48321");
    expect(lanBlocked.status).toBe(403);

    const noTokenPing = await request(ctx.app).get("/api/transfers/ping");
    expect(noTokenPing.status).toBe(401);

    const validPing = await request(ctx.app)
      .get("/api/transfers/ping")
      .set("X-Pairing-Token", stateStore.getPairingToken());
    expect(validPing.status).toBe(200);
    expect(validPing.body.ok).toBe(true);
  });

  it("resumes chunked uploads, locks destination during active batch, and deduplicates or suffixes collisions", async () => {
    const ctx = createReceiverApp({ port: 48321, stateStore });
    const token = stateStore.getPairingToken();
    const payload = makeFakeJpeg("photo-a", 4096);
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");

    const init1 = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-1",
        senderId: "sender-1",
        senderLabel: "iPhone",
        filename: "IMG_1001.JPG",
        sizeBytes: payload.length,
        lastModified: 1700000000000
      });
    expect(init1.status).toBe(200);
    expect(init1.body.receivedBytes).toBe(0);
    const transferId = init1.body.transferId as string;

    const chunk0 = await request(ctx.app)
      .put(`/api/transfers/${transferId}/chunks`)
      .set("X-Pairing-Token", token)
      .set("X-Chunk-Offset", "0")
      .set("Content-Type", "application/octet-stream")
      .send(payload.subarray(0, 1500));
    expect(chunk0.status).toBe(200);
    expect(chunk0.body.receivedBytes).toBe(1500);

    const lockedDestRes = await request(ctx.app)
      .post("/api/admin/destination")
      .set("Host", "localhost:48321")
      .send({ destinationRoot: path.join(tmpRoot, "other-dest") });
    expect(lockedDestRes.status).toBe(409);

    const resumeInit = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-1",
        senderId: "sender-1",
        senderLabel: "iPhone",
        filename: "IMG_1001.JPG",
        sizeBytes: payload.length,
        lastModified: 1700000000000
      });
    expect(resumeInit.status).toBe(200);
    expect(resumeInit.body.transferId).toBe(transferId);
    expect(resumeInit.body.receivedBytes).toBe(1500);

    const chunk1 = await request(ctx.app)
      .put(`/api/transfers/${transferId}/chunks`)
      .set("X-Pairing-Token", token)
      .set("X-Chunk-Offset", "1500")
      .set("Content-Type", "application/octet-stream")
      .send(payload.subarray(1500));
    expect(chunk1.status).toBe(200);
    expect(chunk1.body.receivedBytes).toBe(payload.length);

    const complete1 = await request(ctx.app)
      .post(`/api/transfers/${transferId}/complete`)
      .set("X-Pairing-Token", token)
      .send({ expectedSha256: sha256 });
    expect(complete1.status).toBe(200);
    expect(complete1.body.status).toBe("completed");
    expect(complete1.body.deduplicated).toBe(false);

    const savedBytes = await fs.readFile(
      path.join(destRoot, complete1.body.savedRelativePath as string)
    );
    expect(savedBytes.equals(payload)).toBe(true);

    const unlockedDestRes = await request(ctx.app)
      .post("/api/admin/destination")
      .set("Host", "localhost:48321")
      .send({ destinationRoot: destRoot });
    expect(unlockedDestRes.status).toBe(200);

    const dupInit = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-2",
        senderId: "sender-1",
        senderLabel: "iPhone",
        filename: "IMG_1001.JPG",
        sizeBytes: payload.length,
        lastModified: 1700000000001,
        precomputedSha256: sha256
      });
    expect(dupInit.status).toBe(200);
    expect(dupInit.body.status).toBe("skipped_duplicate");

    const differentPayload = makeFakeJpeg("photo-b", 4096);
    const diffInit = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-3",
        senderId: "sender-1",
        senderLabel: "iPhone",
        filename: "IMG_1001.JPG",
        sizeBytes: differentPayload.length,
        lastModified: 1700000000002
      });
    await request(ctx.app)
      .put(`/api/transfers/${diffInit.body.transferId}/chunks`)
      .set("X-Pairing-Token", token)
      .set("X-Chunk-Offset", "0")
      .set("Content-Type", "application/octet-stream")
      .send(differentPayload);
    const diffComplete = await request(ctx.app)
      .post(`/api/transfers/${diffInit.body.transferId}/complete`)
      .set("X-Pairing-Token", token)
      .send({});
    expect(diffComplete.status).toBe(200);
    expect(diffComplete.body.status).toBe("completed");
    expect(diffComplete.body.savedRelativePath).toMatch(/IMG_1001 \(1\)\.JPG$/);
  });

  it("rejects disguised executables and revokes chunks immediately on token rotation", async () => {
    const ctx = createReceiverApp({ port: 48321, stateStore });
    const token = stateStore.getPairingToken();

    const peBytes = Buffer.from("MZ\x90\x00\x03\x00\x00\x00disguised-exe");
    const initExe = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-sec",
        senderId: "sender-1",
        senderLabel: "Phone",
        filename: "fake.jpg",
        sizeBytes: peBytes.length,
        lastModified: 1700000000010
      });
    expect(initExe.status).toBe(200);

    const chunkExe = await request(ctx.app)
      .put(`/api/transfers/${initExe.body.transferId}/chunks`)
      .set("X-Pairing-Token", token)
      .set("X-Chunk-Offset", "0")
      .set("Content-Type", "application/octet-stream")
      .send(peBytes);
    expect(chunkExe.status).toBe(415);

    const validJpg = makeFakeJpeg("rotate-test", 2048);
    const initValid = await request(ctx.app)
      .post("/api/transfers/init")
      .set("X-Pairing-Token", token)
      .send({
        batchId: "batch-rot",
        senderId: "sender-1",
        senderLabel: "Phone",
        filename: "valid.jpg",
        sizeBytes: validJpg.length,
        lastModified: 1700000000020
      });
    expect(initValid.status).toBe(200);

    await request(ctx.app)
      .post("/api/admin/token/rotate")
      .set("Host", "localhost:48321");

    const rejectedAfterRotate = await request(ctx.app)
      .put(`/api/transfers/${initValid.body.transferId}/chunks`)
      .set("X-Pairing-Token", token)
      .set("X-Chunk-Offset", "0")
      .set("Content-Type", "application/octet-stream")
      .send(validJpg);
    expect(rejectedAfterRotate.status).toBe(401);
  });

  it("cleans up expired staging files past TTL while preserving fresh ones", async () => {
    const ctx = createReceiverApp({ port: 48321, stateStore });
    await ctx.stagingManager.ensureStagingDirectory();
    const stagingDir = path.join(destRoot, STAGING_DIR_NAME);
    const staleFile = path.join(stagingDir, "stale-1.part");
    const freshFile = path.join(stagingDir, "fresh-1.part");
    await fs.writeFile(staleFile, "old");
    await fs.writeFile(freshFile, "new");
    const pastTime = new Date(Date.now() - 10_000);
    await fs.utimes(staleFile, pastTime, pastTime);

    const removed = await ctx.stagingManager.cleanupStaleStaging(2000);
    expect(removed).toBe(1);
    await expect(fs.access(staleFile)).rejects.toThrow();
    await expect(fs.access(freshFile)).resolves.toBeUndefined();
  });
});
