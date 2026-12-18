import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import {
  type ActiveTransferProgress,
  type MediaCompleteResponse,
  type MediaInitRequest,
  type MediaInitResponse,
  STAGING_DIR_NAME,
  STALE_STAGING_TTL_MS
} from "../../shared/domain.js";
import {
  extractMediaExtension,
  sanitizeMediaFilename
} from "../../shared/mediaAllowlist.js";
import type { StateStore } from "../config/stateStore.js";
import { validateMediaMagicBytes } from "./magicBytes.js";

interface StagingMeta {
  transferId: string;
  batchId: string;
  senderId: string;
  senderLabel: string;
  sanitizedFilename: string;
  expectedSize: number;
  receivedBytes: number;
  lastModified: number;
  targetDateDir: string;
  createdAt: string;
  updatedAt: string;
}

export class TransferProtocolError extends Error {
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

function formatDateFolder(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function computeDeterministicTransferId(params: {
  senderId: string;
  sanitizedFilename: string;
  sizeBytes: number;
  lastModified: number;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      `${params.senderId}\0${params.sanitizedFilename}\0${params.sizeBytes}\0${params.lastModified}`
    )
    .digest("hex")
    .slice(0, 24);
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

const ACTIVE_LOCK_TIMEOUT_MS = 30_000;

export class StagingManager {
  private readonly stateStore: StateStore;
  private readonly activeTransfers = new Map<string, ActiveTransferProgress>();
  private readonly onActivity: () => void;

  constructor(stateStore: StateStore, onActivity: () => void) {
    this.stateStore = stateStore;
    this.onActivity = onActivity;
  }

  private pruneIdleActiveTransfers(): void {
    const cutoff = Date.now() - ACTIVE_LOCK_TIMEOUT_MS;
    for (const [transferId, entry] of this.activeTransfers.entries()) {
      const updatedMs = Date.parse(entry.updatedAt);
      if (Number.isFinite(updatedMs) && updatedMs < cutoff) {
        this.activeTransfers.delete(transferId);
      }
    }
  }

  private getStagingRoot(): string {
    return path.join(this.stateStore.getDestinationRoot(), STAGING_DIR_NAME);
  }

  private getPartPath(transferId: string): string {
    return path.join(this.getStagingRoot(), `${transferId}.part`);
  }

  private getMetaPath(transferId: string): string {
    return path.join(this.getStagingRoot(), `${transferId}.meta.json`);
  }

  getActiveTransfers(): ActiveTransferProgress[] {
    this.pruneIdleActiveTransfers();
    return Array.from(this.activeTransfers.values());
  }

  hasActiveTransfers(): boolean {
    this.pruneIdleActiveTransfers();
    return this.activeTransfers.size > 0;
  }

  async ensureStagingDirectory(): Promise<void> {
    await fs.mkdir(this.getStagingRoot(), { recursive: true });
  }

  private async findDuplicateInDestination(
    sizeBytes: number,
    sha256Hex: string
  ): Promise<string | null> {
    const destRoot = this.stateStore.getDestinationRoot();
    const entries = await fs.readdir(destRoot, { withFileTypes: true });
    const normalizedHash = sha256Hex.toLowerCase();

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === STAGING_DIR_NAME) {
        continue;
      }
      const folderPath = path.join(destRoot, entry.name);
      const files = await fs.readdir(folderPath, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile()) {
          continue;
        }
        const candidatePath = path.join(folderPath, file.name);
        try {
          const stat = await fs.stat(candidatePath);
          if (stat.size !== sizeBytes) {
            continue;
          }
          const candidateHash = await computeFileSha256(candidatePath);
          if (candidateHash === normalizedHash) {
            return path.posix.join(entry.name, file.name);
          }
        } catch {
          continue;
        }
      }
    }

    return null;
  }

  private async allocateCollisionSafeTarget(
    dateFolder: string,
    sanitizedFilename: string
  ): Promise<{ absolutePath: string; relativePath: string }> {
    const destRoot = this.stateStore.getDestinationRoot();
    const folderPath = path.join(destRoot, dateFolder);
    await fs.mkdir(folderPath, { recursive: true });

    const ext = extractMediaExtension(sanitizedFilename);
    const rawExt = sanitizedFilename.slice(sanitizedFilename.length - ext.length);
    const stem = sanitizedFilename.slice(0, sanitizedFilename.length - rawExt.length);

    let counter = 0;
    while (true) {
      const candidateName =
        counter === 0 ? sanitizedFilename : `${stem} (${counter})${rawExt}`;
      const absolutePath = path.join(folderPath, candidateName);
      if (!(await pathExists(absolutePath))) {
        return {
          absolutePath,
          relativePath: path.posix.join(dateFolder, candidateName)
        };
      }
      counter += 1;
    }
  }

  private async readMeta(transferId: string): Promise<StagingMeta | null> {
    try {
      const raw = await fs.readFile(this.getMetaPath(transferId), "utf8");
      return JSON.parse(raw) as StagingMeta;
    } catch {
      return null;
    }
  }

  private async writeMeta(meta: StagingMeta): Promise<void> {
    await this.ensureStagingDirectory();
    await fs.writeFile(
      this.getMetaPath(meta.transferId),
      JSON.stringify(meta, null, 2),
      "utf8"
    );
  }

  async initTransfer(req: MediaInitRequest): Promise<MediaInitResponse> {
    if (!Number.isFinite(req.sizeBytes) || req.sizeBytes <= 0) {
      throw new TransferProtocolError(400, "Media sizeBytes must be positive");
    }

    const sanitizedFilename = sanitizeMediaFilename(req.filename);
    if (!sanitizedFilename) {
      await this.stateStore.upsertReceiptItem(
        req.batchId,
        req.senderId,
        req.senderLabel,
        {
          transferId: `rejected-${Date.now()}`,
          filename: req.filename,
          sizeBytes: req.sizeBytes,
          status: "rejected",
          errorMessage: "Disallowed Media extension or filename",
          updatedAt: new Date().toISOString()
        }
      );
      this.onActivity();
      throw new TransferProtocolError(
        415,
        "Media file extension is not in the allowlist"
      );
    }

    if (req.precomputedSha256) {
      const duplicateRelativePath = await this.findDuplicateInDestination(
        req.sizeBytes,
        req.precomputedSha256
      );
      if (duplicateRelativePath) {
        const transferId = computeDeterministicTransferId({
          senderId: req.senderId,
          sanitizedFilename,
          sizeBytes: req.sizeBytes,
          lastModified: req.lastModified
        });
        await this.stateStore.upsertReceiptItem(
          req.batchId,
          req.senderId,
          req.senderLabel,
          {
            transferId,
            filename: sanitizedFilename,
            sizeBytes: req.sizeBytes,
            status: "skipped_duplicate",
            savedRelativePath: duplicateRelativePath,
            sha256: req.precomputedSha256.toLowerCase(),
            updatedAt: new Date().toISOString()
          }
        );
        this.onActivity();
        return {
          transferId,
          sanitizedFilename,
          receivedBytes: req.sizeBytes,
          status: "skipped_duplicate",
          savedRelativePath: duplicateRelativePath,
          sha256: req.precomputedSha256.toLowerCase()
        };
      }
    }

    const transferId = computeDeterministicTransferId({
      senderId: req.senderId,
      sanitizedFilename,
      sizeBytes: req.sizeBytes,
      lastModified: req.lastModified
    });

    await this.ensureStagingDirectory();
    const existingMeta = await this.readMeta(transferId);
    const partPath = this.getPartPath(transferId);

    let receivedBytes = 0;
    if (
      existingMeta &&
      existingMeta.expectedSize === req.sizeBytes &&
      (await pathExists(partPath))
    ) {
      const stat = await fs.stat(partPath);
      if (stat.size <= req.sizeBytes) {
        receivedBytes = stat.size;
      } else {
        await fs.rm(partPath, { force: true });
      }
    } else {
      await fs.rm(partPath, { force: true });
    }

    const nowIso = new Date().toISOString();
    const meta: StagingMeta = {
      transferId,
      batchId: req.batchId,
      senderId: req.senderId,
      senderLabel: req.senderLabel,
      sanitizedFilename,
      expectedSize: req.sizeBytes,
      receivedBytes,
      lastModified: req.lastModified,
      targetDateDir: existingMeta?.targetDateDir ?? formatDateFolder(new Date()),
      createdAt: existingMeta?.createdAt ?? nowIso,
      updatedAt: nowIso
    };

    await this.writeMeta(meta);
    this.activeTransfers.set(transferId, {
      transferId,
      batchId: req.batchId,
      senderId: req.senderId,
      senderLabel: req.senderLabel,
      filename: sanitizedFilename,
      expectedSize: req.sizeBytes,
      receivedBytes,
      updatedAt: nowIso
    });
    this.onActivity();

    return {
      transferId,
      sanitizedFilename,
      receivedBytes,
      status: "ready"
    };
  }

  async appendChunk(
    transferId: string,
    offset: number,
    chunk: Buffer
  ): Promise<{ receivedBytes: number }> {
    const meta = await this.readMeta(transferId);
    if (!meta) {
      throw new TransferProtocolError(404, "Transfer session not found");
    }

    if (!Number.isInteger(offset) || offset < 0) {
      throw new TransferProtocolError(400, "Invalid X-Chunk-Offset header");
    }

    if (offset !== meta.receivedBytes) {
      throw new TransferProtocolError(409, "Chunk offset mismatch", {
        expectedOffset: meta.receivedBytes
      });
    }

    if (offset + chunk.length > meta.expectedSize) {
      throw new TransferProtocolError(
        400,
        "Chunk exceeds declared Media sizeBytes"
      );
    }

    if (offset === 0) {
      const magicCheck = validateMediaMagicBytes(
        chunk.subarray(0, 64),
        meta.sanitizedFilename
      );
      if (!magicCheck.valid) {
        await this.abortTransfer(transferId, magicCheck.reason ?? "Rejected Media");
        throw new TransferProtocolError(
          415,
          magicCheck.reason ?? "Media failed header inspection"
        );
      }
    }

    const partPath = this.getPartPath(transferId);
    const handle = await fs.open(partPath, offset === 0 ? "w" : "r+");
    try {
      if (offset > 0) {
        await handle.truncate(offset);
      }
      let written = 0;
      while (written < chunk.length) {
        const result = await handle.write(
          chunk,
          written,
          chunk.length - written,
          offset + written
        );
        written += result.bytesWritten;
      }
    } finally {
      await handle.close();
    }

    const nextBytes = offset + chunk.length;
    meta.receivedBytes = nextBytes;
    meta.updatedAt = new Date().toISOString();
    await this.writeMeta(meta);

    this.activeTransfers.set(transferId, {
      transferId,
      batchId: meta.batchId,
      senderId: meta.senderId,
      senderLabel: meta.senderLabel,
      filename: meta.sanitizedFilename,
      expectedSize: meta.expectedSize,
      receivedBytes: nextBytes,
      updatedAt: meta.updatedAt
    });
    this.onActivity();

    return { receivedBytes: nextBytes };
  }

  async completeTransfer(
    transferId: string,
    expectedSha256?: string
  ): Promise<MediaCompleteResponse> {
    const meta = await this.readMeta(transferId);
    if (!meta) {
      throw new TransferProtocolError(404, "Transfer session not found");
    }

    const partPath = this.getPartPath(transferId);
    if (!(await pathExists(partPath))) {
      throw new TransferProtocolError(404, "Staging payload missing");
    }

    const stat = await fs.stat(partPath);
    if (stat.size !== meta.expectedSize) {
      throw new TransferProtocolError(409, "Transfer is incomplete", {
        expectedSize: meta.expectedSize,
        receivedBytes: stat.size
      });
    }

    const actualSha256 = await computeFileSha256(partPath);
    if (
      expectedSha256 &&
      expectedSha256.toLowerCase() !== actualSha256.toLowerCase()
    ) {
      await this.abortTransfer(transferId, "SHA-256 verification failed");
      throw new TransferProtocolError(422, "SHA-256 verification failed");
    }

    const duplicateRelativePath = await this.findDuplicateInDestination(
      meta.expectedSize,
      actualSha256
    );
    if (duplicateRelativePath) {
      await fs.rm(partPath, { force: true });
      await fs.rm(this.getMetaPath(transferId), { force: true });
      this.activeTransfers.delete(transferId);

      await this.stateStore.upsertReceiptItem(
        meta.batchId,
        meta.senderId,
        meta.senderLabel,
        {
          transferId,
          filename: meta.sanitizedFilename,
          sizeBytes: meta.expectedSize,
          status: "skipped_duplicate",
          savedRelativePath: duplicateRelativePath,
          sha256: actualSha256,
          updatedAt: new Date().toISOString()
        }
      );
      this.onActivity();

      return {
        status: "skipped_duplicate",
        savedRelativePath: duplicateRelativePath,
        sha256: actualSha256,
        deduplicated: true
      };
    }

    const target = await this.allocateCollisionSafeTarget(
      meta.targetDateDir,
      meta.sanitizedFilename
    );
    await fs.rename(partPath, target.absolutePath);
    await fs.rm(this.getMetaPath(transferId), { force: true });
    this.activeTransfers.delete(transferId);

    await this.stateStore.upsertReceiptItem(
      meta.batchId,
      meta.senderId,
      meta.senderLabel,
      {
        transferId,
        filename: meta.sanitizedFilename,
        sizeBytes: meta.expectedSize,
        status: "completed",
        savedRelativePath: target.relativePath,
        sha256: actualSha256,
        updatedAt: new Date().toISOString()
      }
    );
    this.onActivity();

    return {
      status: "completed",
      savedRelativePath: target.relativePath,
      sha256: actualSha256,
      deduplicated: false
    };
  }

  private async abortTransfer(transferId: string, reason: string): Promise<void> {
    const meta = await this.readMeta(transferId);
    await fs.rm(this.getPartPath(transferId), { force: true });
    await fs.rm(this.getMetaPath(transferId), { force: true });
    this.activeTransfers.delete(transferId);

    if (meta) {
      await this.stateStore.upsertReceiptItem(
        meta.batchId,
        meta.senderId,
        meta.senderLabel,
        {
          transferId,
          filename: meta.sanitizedFilename,
          sizeBytes: meta.expectedSize,
          status: "rejected",
          errorMessage: reason,
          updatedAt: new Date().toISOString()
        }
      );
    }
    this.onActivity();
  }

  async cleanupStaleStaging(ttlMs: number = STALE_STAGING_TTL_MS): Promise<number> {
    const stagingRoot = this.getStagingRoot();
    if (!(await pathExists(stagingRoot))) {
      return 0;
    }

    const now = Date.now();
    let removedCount = 0;
    const entries = await fs.readdir(stagingRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const transferId = entry.name
        .replace(/\.meta\.json$/, "")
        .replace(/\.part$/, "");
      if (this.activeTransfers.has(transferId)) {
        continue;
      }
      const fullPath = path.join(stagingRoot, entry.name);
      try {
        const stat = await fs.stat(fullPath);
        if (now - stat.mtimeMs >= ttlMs) {
          await fs.rm(fullPath, { force: true });
          removedCount += 1;
        }
      } catch {
        continue;
      }
    }
    return removedCount;
  }
}
