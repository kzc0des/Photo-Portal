import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import {
  CHUNK_SIZE_BYTES,
  type MediaCompleteResponse,
  type MediaInitResponse,
  type MediaItemStatus,
  PREHASH_THRESHOLD_BYTES,
  type TransferReceipt
} from "../../shared/domain";
import { isAllowedMediaExtension } from "../../shared/mediaAllowlist";
import { createClientId } from "./pairing";

export interface QueuedMediaItem {
  localId: string;
  file: File;
  status: MediaItemStatus;
  bytesSent: number;
  savedRelativePath?: string;
  errorMessage?: string;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read slice as ArrayBuffer"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsArrayBuffer(blob);
  });
}

export async function computeFileSha256Incremental(
  file: File,
  chunkSize: number = CHUNK_SIZE_BYTES
): Promise<string> {
  const hasher = sha256.create();
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + chunkSize, file.size);
    const sliceBuffer = await readBlobAsArrayBuffer(file.slice(offset, end));
    hasher.update(new Uint8Array(sliceBuffer));
    offset = end;
  }
  return bytesToHex(hasher.digest());
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export class UnauthorizedTokenError extends Error {
  constructor() {
    super("Pairing Token rejected");
  }
}

async function uploadChunkWithRetry(params: {
  transferId: string;
  offset: number;
  bytes: Uint8Array;
  pairingToken: string;
}): Promise<number> {
  const delays = [500, 1000, 2000, 4000, 8000];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const response = await fetch(
        `/api/transfers/${encodeURIComponent(params.transferId)}/chunks`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-Pairing-Token": params.pairingToken,
            "X-Chunk-Offset": String(params.offset)
          },
          body: params.bytes.buffer.slice(
            params.bytes.byteOffset,
            params.bytes.byteOffset + params.bytes.byteLength
          ) as ArrayBuffer
        }
      );

      if (response.status === 401) {
        throw new UnauthorizedTokenError();
      }

      if (response.status === 409) {
        const body = (await response.json()) as { expectedOffset?: number };
        if (typeof body.expectedOffset === "number") {
          return body.expectedOffset;
        }
      }

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        const msg = errBody.error ?? `Chunk rejected (${response.status})`;
        if (response.status >= 400 && response.status < 500) {
          throw new Error(msg);
        }
        throw new Error(msg);
      }

      const data = (await response.json()) as { receivedBytes: number };
      return data.receivedBytes;
    } catch (error) {
      if (error instanceof UnauthorizedTokenError) {
        throw error;
      }
      if (attempt === delays.length) {
        throw error;
      }
      await sleep(delays[attempt] ?? 2000);
    }
  }
  throw new Error("Chunk retry exhausted");
}

export async function runTransferBatch(params: {
  items: QueuedMediaItem[];
  pairingToken: string;
  senderId: string;
  senderLabel: string;
  onItemUpdate: (
    localId: string,
    patch: Partial<Omit<QueuedMediaItem, "localId" | "file">>
  ) => void;
}): Promise<TransferReceipt | null> {
  const batchId = `batch-${createClientId().slice(0, 12)}`;
  const totalBytes = params.items.reduce((sum, item) => sum + item.file.size, 0);

  const batchResponse = await fetch("/api/transfers/batches", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Pairing-Token": params.pairingToken
    },
    body: JSON.stringify({
      batchId,
      senderId: params.senderId,
      senderLabel: params.senderLabel,
      totalItems: params.items.length,
      totalBytes
    })
  });

  if (batchResponse.status === 401) {
    throw new UnauthorizedTokenError();
  }
  if (!batchResponse.ok) {
    throw new Error("Failed to open Transfer Batch");
  }

  for (const item of params.items) {
    if (!isAllowedMediaExtension(item.file.name)) {
      params.onItemUpdate(item.localId, {
        status: "rejected",
        errorMessage: "Extension not allowed"
      });
      continue;
    }

    try {
      let precomputedSha256: string | undefined;
      if (item.file.size <= PREHASH_THRESHOLD_BYTES) {
        params.onItemUpdate(item.localId, { status: "hashing" });
        precomputedSha256 = await computeFileSha256Incremental(item.file);
      }

      const initRes = await fetch("/api/transfers/init", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Pairing-Token": params.pairingToken
        },
        body: JSON.stringify({
          batchId,
          senderId: params.senderId,
          senderLabel: params.senderLabel,
          filename: item.file.name,
          sizeBytes: item.file.size,
          lastModified: item.file.lastModified,
          precomputedSha256
        })
      });

      if (initRes.status === 401) {
        throw new UnauthorizedTokenError();
      }

      if (!initRes.ok) {
        const body = (await initRes.json().catch(() => ({}))) as {
          error?: string;
        };
        params.onItemUpdate(item.localId, {
          status: initRes.status === 415 ? "rejected" : "failed",
          errorMessage: body.error ?? "Initialization failed"
        });
        continue;
      }

      const initData = (await initRes.json()) as MediaInitResponse;
      if (initData.status === "skipped_duplicate") {
        params.onItemUpdate(item.localId, {
          status: "skipped_duplicate",
          bytesSent: item.file.size,
          savedRelativePath: initData.savedRelativePath
        });
        continue;
      }

      let offset = initData.receivedBytes;
      const startedFresh = offset === 0;
      const streamHasher =
        !precomputedSha256 && startedFresh ? sha256.create() : null;

      params.onItemUpdate(item.localId, {
        status: "transferring",
        bytesSent: offset
      });

      while (offset < item.file.size) {
        const end = Math.min(offset + CHUNK_SIZE_BYTES, item.file.size);
        const sliceBuffer = await readBlobAsArrayBuffer(item.file.slice(offset, end));
        const bytes = new Uint8Array(sliceBuffer);

        const nextOffset = await uploadChunkWithRetry({
          transferId: initData.transferId,
          offset,
          bytes,
          pairingToken: params.pairingToken
        });

        if (streamHasher && nextOffset === end) {
          streamHasher.update(bytes);
        }
        offset = nextOffset;
        params.onItemUpdate(item.localId, { bytesSent: offset });
      }

      const expectedSha256 =
        precomputedSha256 ??
        (streamHasher ? bytesToHex(streamHasher.digest()) : undefined);

      const completeRes = await fetch(
        `/api/transfers/${encodeURIComponent(initData.transferId)}/complete`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Pairing-Token": params.pairingToken
          },
          body: JSON.stringify({ expectedSha256 })
        }
      );

      if (completeRes.status === 401) {
        throw new UnauthorizedTokenError();
      }
      if (!completeRes.ok) {
        const err = (await completeRes.json().catch(() => ({}))) as {
          error?: string;
        };
        params.onItemUpdate(item.localId, {
          status: "failed",
          errorMessage: err.error ?? "Completion failed"
        });
        continue;
      }

      const completeData = (await completeRes.json()) as MediaCompleteResponse;
      params.onItemUpdate(item.localId, {
        status: completeData.status,
        bytesSent: item.file.size,
        savedRelativePath: completeData.savedRelativePath
      });
    } catch (error) {
      if (error instanceof UnauthorizedTokenError) {
        throw error;
      }
      params.onItemUpdate(item.localId, {
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "Transfer error"
      });
    }
  }

  const finalRes = await fetch(
    `/api/transfers/batches/${encodeURIComponent(batchId)}/complete`,
    {
      method: "POST",
      headers: {
        "X-Pairing-Token": params.pairingToken
      }
    }
  );
  if (!finalRes.ok) {
    return null;
  }
  return (await finalRes.json()) as TransferReceipt;
}
