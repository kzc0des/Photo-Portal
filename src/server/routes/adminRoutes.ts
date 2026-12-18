import { spawn } from "node:child_process";
import express, { type Request, type Response } from "express";
import {
  MDNS_HOST,
  type ReceiverStatusSnapshot
} from "../../shared/domain.js";
import type { StateStore } from "../config/stateStore.js";
import { requireLocalhost } from "../middleware/boundaryGuard.js";
import {
  buildPairingUrl,
  discoverLanInterfaces,
  renderQrSvg
} from "../network/interfaces.js";
import type { StagingManager } from "../storage/stagingManager.js";

function pickWindowsFolderViaDialog(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;",
      "$dialog.Description = 'Select PhotoPortal Destination Root';",
      "$dialog.UseDescriptionForTitle = $true;",
      "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }"
    ].join(" ");

    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-STA", "-Command", script],
      { windowsHide: false }
    );

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && stderr.trim().length > 0) {
        reject(new Error(stderr.trim()));
        return;
      }
      const selected = stdout.trim();
      resolve(selected.length > 0 ? selected : null);
    });
  });
}

export async function buildReceiverSnapshot(params: {
  port: number;
  stateStore: StateStore;
  stagingManager: StagingManager;
}): Promise<ReceiverStatusSnapshot> {
  const { interfaces, selectedIp } = discoverLanInterfaces(
    params.stateStore.getPreferredInterfaceAddress()
  );
  const pairingToken = params.stateStore.getPairingToken();
  const pairingUrl = selectedIp
    ? buildPairingUrl(selectedIp, params.port, pairingToken)
    : null;
  const qrSvg = pairingUrl ? await renderQrSvg(pairingUrl) : null;

  return {
    port: params.port,
    mdnsHost: MDNS_HOST,
    selectedIp,
    pairingUrl,
    qrSvg,
    interfaces,
    pairingToken,
    destinationRoot: params.stateStore.getDestinationRoot(),
    activeTransfers: params.stagingManager.getActiveTransfers(),
    receipts: params.stateStore.getReceipts()
  };
}

export function createAdminRouter(params: {
  port: number;
  stateStore: StateStore;
  stagingManager: StagingManager;
  subscribeSse: (res: Response) => void;
  broadcastSse: () => void;
}) {
  const router = express.Router();
  router.use(requireLocalhost);
  router.use(express.json());

  router.get("/status", async (_req: Request, res: Response) => {
    const snapshot = await buildReceiverSnapshot({
      port: params.port,
      stateStore: params.stateStore,
      stagingManager: params.stagingManager
    });
    res.json(snapshot);
  });

  router.get("/events", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    params.subscribeSse(res);
    req.on("close", () => {
      res.end();
    });
  });

  router.post("/destination", async (req: Request, res: Response) => {
    if (params.stagingManager.hasActiveTransfers()) {
      res.status(409).json({
        error: "Destination Root is locked while a Transfer Batch is active"
      });
      return;
    }

    const rawPath = (req.body as { destinationRoot?: unknown })?.destinationRoot;
    if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
      res.status(400).json({ error: "destinationRoot path is required" });
      return;
    }

    try {
      const updated = await params.stateStore.setDestinationRoot(rawPath);
      await params.stagingManager.ensureStagingDirectory();
      params.broadcastSse();
      res.json({ destinationRoot: updated });
    } catch (error) {
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : "Unable to access Destination Root"
      });
    }
  });

  router.post("/pick-folder", async (_req: Request, res: Response) => {
    if (params.stagingManager.hasActiveTransfers()) {
      res.status(409).json({
        error: "Destination Root is locked while a Transfer Batch is active"
      });
      return;
    }

    try {
      const selectedPath = await pickWindowsFolderViaDialog();
      res.json({ selectedPath });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error ? error.message : "Folder picker unavailable"
      });
    }
  });

  router.post("/token/rotate", async (_req: Request, res: Response) => {
    await params.stateStore.rotatePairingToken();
    params.broadcastSse();
    const snapshot = await buildReceiverSnapshot({
      port: params.port,
      stateStore: params.stateStore,
      stagingManager: params.stagingManager
    });
    res.json(snapshot);
  });

  router.post("/interface", async (req: Request, res: Response) => {
    const address = (req.body as { address?: unknown })?.address;
    if (address !== null && typeof address !== "string") {
      res.status(400).json({ error: "Invalid interface address" });
      return;
    }
    await params.stateStore.setPreferredInterfaceAddress(address);
    params.broadcastSse();
    const snapshot = await buildReceiverSnapshot({
      port: params.port,
      stateStore: params.stateStore,
      stagingManager: params.stagingManager
    });
    res.json(snapshot);
  });

  router.delete("/receipts", async (_req: Request, res: Response) => {
    await params.stateStore.clearReceipts();
    params.broadcastSse();
    res.json({ ok: true });
  });

  return router;
}
