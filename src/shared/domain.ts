export const DEFAULT_PORT = 48321;
export const CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
export const PREHASH_THRESHOLD_BYTES = 100 * 1024 * 1024;
export const STAGING_DIR_NAME = ".photoportal-staging";
export const STALE_STAGING_TTL_MS = 24 * 60 * 60 * 1000;
export const MDNS_HOST = "photoportal.local";

export type MediaItemStatus =
  | "pending"
  | "hashing"
  | "transferring"
  | "completed"
  | "skipped_duplicate"
  | "failed"
  | "rejected";

export type TransferBatchStatus = "active" | "completed" | "partial" | "failed";

export type NetworkAdapterKind = "wifi" | "hotspot" | "ethernet" | "other";

export interface NetworkInterfaceInfo {
  name: string;
  address: string;
  kind: NetworkAdapterKind;
  isPreferred: boolean;
}

export interface TransferReceiptItem {
  transferId: string;
  filename: string;
  sizeBytes: number;
  status: MediaItemStatus;
  savedRelativePath?: string;
  sha256?: string;
  errorMessage?: string;
  updatedAt: string;
}

export interface TransferReceipt {
  batchId: string;
  senderId: string;
  senderLabel: string;
  status: TransferBatchStatus;
  startedAt: string;
  completedAt?: string;
  totalItems: number;
  totalBytes: number;
  items: TransferReceiptItem[];
}

export interface ActiveTransferProgress {
  transferId: string;
  batchId: string;
  senderId: string;
  senderLabel: string;
  filename: string;
  expectedSize: number;
  receivedBytes: number;
  updatedAt: string;
}

export interface ReceiverStatusSnapshot {
  port: number;
  mdnsHost: string;
  selectedIp: string | null;
  pairingUrl: string | null;
  qrSvg: string | null;
  interfaces: NetworkInterfaceInfo[];
  pairingToken: string;
  destinationRoot: string;
  activeTransfers: ActiveTransferProgress[];
  receipts: TransferReceipt[];
}

export interface BatchCreateRequest {
  batchId: string;
  senderId: string;
  senderLabel: string;
  totalItems: number;
  totalBytes: number;
}

export interface MediaInitRequest {
  batchId: string;
  senderId: string;
  senderLabel: string;
  filename: string;
  sizeBytes: number;
  lastModified: number;
  precomputedSha256?: string;
}

export interface MediaInitResponse {
  transferId: string;
  sanitizedFilename: string;
  receivedBytes: number;
  status: "ready" | "skipped_duplicate";
  savedRelativePath?: string;
  sha256?: string;
}

export interface MediaCompleteRequest {
  expectedSha256?: string;
}

export interface MediaCompleteResponse {
  status: "completed" | "skipped_duplicate";
  savedRelativePath: string;
  sha256: string;
  deduplicated: boolean;
}

export interface PingResponse {
  ok: true;
  mdnsHost: string;
  destinationFolderName: string;
}
