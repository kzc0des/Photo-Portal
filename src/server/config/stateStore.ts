import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  TransferBatchStatus,
  TransferReceipt,
  TransferReceiptItem
} from "../../shared/domain.js";

export interface PersistedState {
  pairingToken: string;
  destinationRoot: string;
  preferredInterfaceAddress: string | null;
  receipts: TransferReceipt[];
}

const MAX_RECEIPTS = 200;

function resolveDefaultStateDir(): string {
  if (process.env.PHOTOPORTAL_STATE_DIR) {
    return process.env.PHOTOPORTAL_STATE_DIR;
  }
  const localAppData =
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "PhotoPortal");
}

function resolveDefaultDestinationRoot(): string {
  if (process.env.PHOTOPORTAL_DESTINATION_ROOT) {
    return process.env.PHOTOPORTAL_DESTINATION_ROOT;
  }
  return path.join(os.homedir(), "Pictures", "PhotoPortal");
}

export function generatePairingToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export class StateStore {
  private readonly stateDir: string;
  private readonly statePath: string;
  private state: PersistedState;
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(stateDir: string, state: PersistedState) {
    this.stateDir = stateDir;
    this.statePath = path.join(stateDir, "state.json");
    this.state = state;
  }

  static async create(options?: {
    stateDir?: string;
    defaultDestinationRoot?: string;
  }): Promise<StateStore> {
    const stateDir = options?.stateDir ?? resolveDefaultStateDir();
    const defaultDest =
      options?.defaultDestinationRoot ?? resolveDefaultDestinationRoot();
    await fs.mkdir(stateDir, { recursive: true });
    const statePath = path.join(stateDir, "state.json");

    let parsed: Partial<PersistedState> | null = null;
    try {
      const raw = await fs.readFile(statePath, "utf8");
      parsed = JSON.parse(raw) as Partial<PersistedState>;
    } catch {
      parsed = null;
    }

    const state: PersistedState = {
      pairingToken:
        typeof parsed?.pairingToken === "string" && parsed.pairingToken.length >= 16
          ? parsed.pairingToken
          : generatePairingToken(),
      destinationRoot:
        typeof parsed?.destinationRoot === "string" &&
        parsed.destinationRoot.trim().length > 0
          ? path.resolve(parsed.destinationRoot)
          : path.resolve(defaultDest),
      preferredInterfaceAddress:
        typeof parsed?.preferredInterfaceAddress === "string"
          ? parsed.preferredInterfaceAddress
          : null,
      receipts: Array.isArray(parsed?.receipts)
        ? parsed.receipts.slice(0, MAX_RECEIPTS)
        : []
    };

    await fs.mkdir(state.destinationRoot, { recursive: true });
    const store = new StateStore(stateDir, state);
    await store.persist();
    return store;
  }

  getPairingToken(): string {
    return this.state.pairingToken;
  }

  async rotatePairingToken(): Promise<string> {
    this.state.pairingToken = generatePairingToken();
    await this.persist();
    return this.state.pairingToken;
  }

  getDestinationRoot(): string {
    return this.state.destinationRoot;
  }

  async setDestinationRoot(nextPath: string): Promise<string> {
    const resolved = path.resolve(nextPath.trim());
    await fs.mkdir(resolved, { recursive: true });
    await fs.access(resolved, fs.constants.W_OK);
    this.state.destinationRoot = resolved;
    await this.persist();
    return resolved;
  }

  getPreferredInterfaceAddress(): string | null {
    return this.state.preferredInterfaceAddress;
  }

  async setPreferredInterfaceAddress(address: string | null): Promise<void> {
    this.state.preferredInterfaceAddress = address;
    await this.persist();
  }

  getReceipts(): TransferReceipt[] {
    return this.state.receipts;
  }

  async ensureBatchReceipt(params: {
    batchId: string;
    senderId: string;
    senderLabel: string;
    totalItems: number;
    totalBytes: number;
  }): Promise<TransferReceipt> {
    const existing = this.state.receipts.find(
      (receipt) => receipt.batchId === params.batchId
    );
    if (existing) {
      return existing;
    }

    const created: TransferReceipt = {
      batchId: params.batchId,
      senderId: params.senderId,
      senderLabel: params.senderLabel,
      status: "active",
      startedAt: new Date().toISOString(),
      totalItems: params.totalItems,
      totalBytes: params.totalBytes,
      items: []
    };

    this.state.receipts = [created, ...this.state.receipts].slice(0, MAX_RECEIPTS);
    await this.persist();
    return created;
  }

  async upsertReceiptItem(
    batchId: string,
    senderId: string,
    senderLabel: string,
    item: TransferReceiptItem
  ): Promise<TransferReceipt> {
    let receipt = this.state.receipts.find((entry) => entry.batchId === batchId);
    if (!receipt) {
      receipt = await this.ensureBatchReceipt({
        batchId,
        senderId,
        senderLabel,
        totalItems: 1,
        totalBytes: item.sizeBytes
      });
    }

    const idx = receipt.items.findIndex(
      (existing) => existing.transferId === item.transferId
    );
    if (idx >= 0) {
      receipt.items[idx] = item;
    } else {
      receipt.items.push(item);
    }

    await this.persist();
    return receipt;
  }

  async completeBatchReceipt(batchId: string): Promise<TransferReceipt | null> {
    const receipt = this.state.receipts.find((entry) => entry.batchId === batchId);
    if (!receipt) {
      return null;
    }

    const hasSuccess = receipt.items.some(
      (item) => item.status === "completed" || item.status === "skipped_duplicate"
    );
    const hasFailure = receipt.items.some(
      (item) => item.status === "failed" || item.status === "rejected"
    );

    let nextStatus: TransferBatchStatus = "completed";
    if (hasFailure && hasSuccess) {
      nextStatus = "partial";
    } else if (hasFailure && !hasSuccess) {
      nextStatus = "failed";
    }

    receipt.status = nextStatus;
    receipt.completedAt = new Date().toISOString();
    await this.persist();
    return receipt;
  }

  async clearReceipts(): Promise<void> {
    this.state.receipts = this.state.receipts.filter(
      (receipt) => receipt.status === "active"
    );
    await this.persist();
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    const tmpPath = `${this.statePath}.tmp`;
    this.writeChain = this.writeChain
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(this.stateDir, { recursive: true });
        await fs.writeFile(tmpPath, snapshot, "utf8");
        await fs.rename(tmpPath, this.statePath);
      });
    return this.writeChain;
  }
}
