import path from "node:path";
import express, { type Request, type Response } from "express";
import {
  type BatchCreateRequest,
  CHUNK_SIZE_BYTES,
  MDNS_HOST,
  type MediaCompleteRequest,
  type MediaInitRequest
} from "../../shared/domain.js";
import type { StateStore } from "../config/stateStore.js";
import { createPairingTokenGuard } from "../middleware/boundaryGuard.js";
import {
  type StagingManager,
  TransferProtocolError
} from "../storage/stagingManager.js";

const MAX_CHUNK_BODY_BYTES = CHUNK_SIZE_BYTES + 64 * 1024;

export function createTransferRouter(params: {
  stateStore: StateStore;
  stagingManager: StagingManager;
  broadcastSse: () => void;
}) {
  const router = express.Router();
  router.use(createPairingTokenGuard(params.stateStore));

  router.get("/ping", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      mdnsHost: MDNS_HOST,
      destinationFolderName:
        path.basename(params.stateStore.getDestinationRoot()) ||
        params.stateStore.getDestinationRoot()
    });
  });

  router.post(
    "/batches",
    express.json(),
    async (req: Request, res: Response) => {
      const body = req.body as Partial<BatchCreateRequest>;
      if (
        typeof body.batchId !== "string" ||
        typeof body.senderId !== "string" ||
        typeof body.senderLabel !== "string" ||
        typeof body.totalItems !== "number" ||
        typeof body.totalBytes !== "number"
      ) {
        res.status(400).json({ error: "Invalid Transfer Batch payload" });
        return;
      }

      const receipt = await params.stateStore.ensureBatchReceipt({
        batchId: body.batchId,
        senderId: body.senderId,
        senderLabel: body.senderLabel.slice(0, 64),
        totalItems: body.totalItems,
        totalBytes: body.totalBytes
      });
      params.broadcastSse();
      res.json(receipt);
    }
  );

  router.post(
    "/init",
    express.json(),
    async (req: Request, res: Response) => {
      const body = req.body as Partial<MediaInitRequest>;
      if (
        typeof body.batchId !== "string" ||
        typeof body.senderId !== "string" ||
        typeof body.senderLabel !== "string" ||
        typeof body.filename !== "string" ||
        typeof body.sizeBytes !== "number" ||
        typeof body.lastModified !== "number"
      ) {
        res.status(400).json({ error: "Invalid Media init payload" });
        return;
      }

      try {
        const result = await params.stagingManager.initTransfer({
          batchId: body.batchId,
          senderId: body.senderId,
          senderLabel: body.senderLabel.slice(0, 64),
          filename: body.filename,
          sizeBytes: body.sizeBytes,
          lastModified: body.lastModified,
          precomputedSha256:
            typeof body.precomputedSha256 === "string"
              ? body.precomputedSha256
              : undefined
        });
        res.json(result);
      } catch (error) {
        if (error instanceof TransferProtocolError) {
          res.status(error.statusCode).json({
            error: error.message,
            ...error.details
          });
          return;
        }
        throw error;
      }
    }
  );

  router.put(
    "/:transferId/chunks",
    express.raw({
      type: "application/octet-stream",
      limit: MAX_CHUNK_BODY_BYTES
    }),
    async (req: Request, res: Response) => {
      const transferId = String(req.params.transferId ?? "");
      const offsetHeader = req.header("x-chunk-offset");
      const offset = offsetHeader !== undefined ? Number(offsetHeader) : NaN;
      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      try {
        const result = await params.stagingManager.appendChunk(
          transferId,
          offset,
          chunk
        );
        res.json(result);
      } catch (error) {
        if (error instanceof TransferProtocolError) {
          res.status(error.statusCode).json({
            error: error.message,
            ...error.details
          });
          return;
        }
        throw error;
      }
    }
  );

  router.post(
    "/:transferId/complete",
    express.json(),
    async (req: Request, res: Response) => {
      const transferId = String(req.params.transferId ?? "");
      const body = (req.body ?? {}) as Partial<MediaCompleteRequest>;

      try {
        const result = await params.stagingManager.completeTransfer(
          transferId,
          typeof body.expectedSha256 === "string"
            ? body.expectedSha256
            : undefined
        );
        res.json(result);
      } catch (error) {
        if (error instanceof TransferProtocolError) {
          res.status(error.statusCode).json({
            error: error.message,
            ...error.details
          });
          return;
        }
        throw error;
      }
    }
  );

  router.post(
    "/batches/:batchId/complete",
    async (req: Request, res: Response) => {
      const batchId = String(req.params.batchId ?? "");
      const receipt = await params.stateStore.completeBatchReceipt(batchId);
      if (!receipt) {
        res.status(404).json({ error: "Transfer Batch not found" });
        return;
      }
      params.broadcastSse();
      res.json(receipt);
    }
  );

  return router;
}
