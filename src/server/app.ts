import path from "node:path";
import express, { type Request, type Response } from "express";
import type { StateStore } from "./config/stateStore.js";
import { isLocalhostRequest } from "./middleware/boundaryGuard.js";
import {
  buildReceiverSnapshot,
  createAdminRouter
} from "./routes/adminRoutes.js";
import { createTransferRouter } from "./routes/transferRoutes.js";
import { StagingManager } from "./storage/stagingManager.js";

export interface ReceiverAppContext {
  app: express.Express;
  stagingManager: StagingManager;
  broadcastSse: () => void;
  closeSseClients: () => void;
}

export function createReceiverApp(params: {
  port: number;
  stateStore: StateStore;
  clientDistDir?: string;
}): ReceiverAppContext {
  const app = express();
  app.disable("x-powered-by");

  const sseClients = new Set<Response>();
  let broadcastTimer: NodeJS.Timeout | null = null;
  let stagingManager!: StagingManager;

  const pushSnapshot = async (): Promise<void> => {
    if (sseClients.size === 0) {
      return;
    }
    const snapshot = await buildReceiverSnapshot({
      port: params.port,
      stateStore: params.stateStore,
      stagingManager
    });
    const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const broadcastSse = (): void => {
    if (broadcastTimer) {
      return;
    }
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      void pushSnapshot();
    }, 80);
  };

  stagingManager = new StagingManager(params.stateStore, broadcastSse);

  app.get("/api/client-mode", (req: Request, res: Response) => {
    const isLocal = isLocalhostRequest(req);
    const mode = isLocal && req.query.preview !== "sender" ? "receiver" : "sender";
    res.json({ mode });
  });

  app.use(
    "/api/admin",
    createAdminRouter({
      port: params.port,
      stateStore: params.stateStore,
      stagingManager,
      subscribeSse: (res) => {
        sseClients.add(res);
        res.on("close", () => {
          sseClients.delete(res);
        });
        void pushSnapshot();
      },
      broadcastSse
    })
  );

  app.use(
    "/api/transfers",
    createTransferRouter({
      stateStore: params.stateStore,
      stagingManager,
      broadcastSse
    })
  );

  if (params.clientDistDir) {
    const distDir = params.clientDistDir;
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  return {
    app,
    stagingManager,
    broadcastSse,
    closeSseClients: () => {
      if (broadcastTimer) {
        clearTimeout(broadcastTimer);
        broadcastTimer = null;
      }
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          undefined;
        }
      }
      sseClients.clear();
    }
  };
}
