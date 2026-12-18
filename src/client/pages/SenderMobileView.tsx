import { useEffect, useRef, useState } from "react";
import { Upload, CheckCircle2, XCircle } from "lucide-react";
import {
  MEDIA_FILE_INPUT_ACCEPT
} from "../../shared/mediaAllowlist";
import type { PingResponse, TransferReceipt } from "../../shared/domain";
import {
  consumePairingTokenFromUrlHash,
  createClientId,
  getOrCreateSenderIdentity,
  loadStoredPairingToken,
  savePairingToken,
  saveSenderLabel
} from "../utils/pairing";
import {
  formatBytes,
  type QueuedMediaItem,
  runTransferBatch,
  UnauthorizedTokenError
} from "../utils/hashAndQueue";
import { GridRippleCanvas } from "../components/GridRippleCanvas";

export function SenderMobileView() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initialIdentity = getOrCreateSenderIdentity();

  const [pairingToken, setPairingToken] = useState<string>(() => {
    const fromHash = consumePairingTokenFromUrlHash();
    return fromHash ?? loadStoredPairingToken();
  });
  const [tokenDraft, setTokenDraft] = useState("");
  const [senderId] = useState(initialIdentity.senderId);
  const [senderLabel, setSenderLabel] = useState(initialIdentity.senderLabel);
  const [connectionState, setConnectionState] = useState<
    "checking" | "paired" | "unpaired" | "invalid"
  >("checking");
  const [destinationFolderName, setDestinationFolderName] = useState("");
  const [queue, setQueue] = useState<QueuedMediaItem[]>([]);
  const [isTransferring, setIsTransferring] = useState(false);
  const [latestReceipt, setLatestReceipt] = useState<TransferReceipt | null>(
    null
  );

  const verifyConnection = async (token: string): Promise<void> => {
    if (!token) {
      setConnectionState("unpaired");
      return;
    }
    setConnectionState("checking");
    try {
      const res = await fetch("/api/transfers/ping", {
        headers: { "X-Pairing-Token": token }
      });
      if (res.status === 401) {
        setConnectionState("invalid");
        return;
      }
      if (!res.ok) {
        setConnectionState("unpaired");
        return;
      }
      const data = (await res.json()) as PingResponse;
      setDestinationFolderName(data.destinationFolderName);
      setConnectionState("paired");
    } catch {
      setConnectionState("unpaired");
    }
  };

  useEffect(() => {
    void verifyConnection(pairingToken);
  }, [pairingToken]);

  const handleSelectFiles = (files: FileList | null): void => {
    if (!files || files.length === 0) {
      return;
    }
    const nextItems: QueuedMediaItem[] = Array.from(files).map((file) => ({
      localId: createClientId(),
      file,
      status: "pending",
      bytesSent: 0
    }));
    setQueue((prev) => [...prev, ...nextItems]);
    setLatestReceipt(null);
  };

  const handleManualPair = (): void => {
    const trimmed = tokenDraft.trim();
    if (!trimmed) {
      return;
    }
    savePairingToken(trimmed);
    setPairingToken(trimmed);
    setTokenDraft("");
  };

  const handleStartBatch = async (): Promise<void> => {
    const pendingItems = queue.filter(
      (item) => item.status === "pending" || item.status === "failed"
    );
    if (pendingItems.length === 0 || !pairingToken) {
      return;
    }

    setIsTransferring(true);
    setLatestReceipt(null);
    try {
      const receipt = await runTransferBatch({
        items: pendingItems,
        pairingToken,
        senderId,
        senderLabel,
        onItemUpdate: (localId, patch) => {
          setQueue((prev) =>
            prev.map((item) =>
              item.localId === localId ? { ...item, ...patch } : item
            )
          );
        }
      });
      if (receipt) {
        setLatestReceipt(receipt);
      }
    } catch (error) {
      if (error instanceof UnauthorizedTokenError) {
        setConnectionState("invalid");
      }
    } finally {
      setIsTransferring(false);
    }
  };

  const totalBytes = queue.reduce((sum, item) => sum + item.file.size, 0);
  const sentBytes = queue.reduce(
    (sum, item) =>
      sum +
      (item.status === "completed" || item.status === "skipped_duplicate"
        ? item.file.size
        : item.bytesSent),
    0
  );
  const totalProgress =
    totalBytes > 0 ? Math.min(100, Math.round((sentBytes / totalBytes) * 100)) : 0;

  return (
    <div className="min-h-screen bg-(--paper) text-(--ink)">
      <div className="mx-auto max-w-2xl border-x border-(--ink) bg-(--surface)">
        <header className="flex items-center justify-between border-b border-(--ink) px-4 py-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-(--muted)">
              LAN // SENDER
            </p>
            <h1 className="text-lg font-bold uppercase tracking-tight">
              PHOTOPORTAL
            </h1>
          </div>

          <div
            className={
              connectionState === "paired"
                ? "flex items-center gap-1.5 border border-(--ink) bg-(--surface) px-2.5 py-1 font-mono text-xs font-semibold uppercase"
                : connectionState === "invalid"
                  ? "flex items-center gap-1.5 bg-(--accent) px-2.5 py-1 font-mono text-xs font-semibold uppercase text-(--surface)"
                  : "border border-(--grid-hairline) px-2.5 py-1 font-mono text-xs uppercase text-(--muted)"
            }
          >
            {connectionState === "paired" ? (
              <CheckCircle2 className="size-3.5" />
            ) : connectionState === "invalid" ? (
              <XCircle className="size-3.5" />
            ) : null}
            <span>{connectionState.toUpperCase()}</span>
          </div>
        </header>

        <section className="grid grid-cols-1 border-b border-(--ink) sm:grid-cols-2">
          <div className="border-b border-(--ink) p-4 sm:border-r sm:border-b-0">
            <label
              htmlFor="sender-label"
              className="mb-1 block font-mono text-xs uppercase text-(--muted)"
            >
              DEVICE LABEL
            </label>
            <input
              id="sender-label"
              type="text"
              value={senderLabel}
              disabled={isTransferring}
              onChange={(e) => {
                setSenderLabel(e.target.value);
                saveSenderLabel(e.target.value);
              }}
              className="w-full border border-(--ink) bg-(--paper) px-3 py-2 font-mono text-xs outline-hidden focus:border-(--accent)"
            />
          </div>

          <div className="flex flex-col justify-between p-4">
            <span className="font-mono text-xs uppercase text-(--muted)">
              DESTINATION ROOT
            </span>
            <span className="mt-1 font-mono text-xs font-semibold uppercase">
              {destinationFolderName || "PENDING PAIRING"}
            </span>
          </div>
        </section>

        {(connectionState === "unpaired" || connectionState === "invalid") && (
          <section className="border-b border-(--ink) bg-(--paper) p-4">
            <p className="mb-2 font-mono text-xs font-semibold uppercase">
              {connectionState === "invalid"
                ? "PAIRING TOKEN EXPIRED OR ROTATED // SCAN NEW QR"
                : "ENTER PAIRING TOKEN OR SCAN RECEIVER QR"}
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder="PASTE PAIRING TOKEN"
                className="grow border border-(--ink) bg-(--surface) px-3 py-2 font-mono text-xs outline-hidden"
              />
              <button
                type="button"
                onClick={handleManualPair}
                className="border border-(--ink) bg-(--ink) px-4 py-2 font-mono text-xs font-semibold uppercase text-(--surface)"
              >
                PAIR
              </button>
            </div>
          </section>
        )}

        <section className="border-b border-(--ink) p-4">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={MEDIA_FILE_INPUT_ACCEPT}
            onChange={(e) => {
              handleSelectFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              disabled={isTransferring}
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 border border-(--ink) bg-(--surface) px-4 py-3 font-mono text-xs font-semibold uppercase hover:bg-(--ink) hover:text-(--surface) disabled:opacity-40 sm:col-span-2"
            >
              <Upload className="size-4" />
              <span>SELECT MEDIA</span>
            </button>

            <button
              type="button"
              disabled={
                isTransferring ||
                connectionState !== "paired" ||
                !queue.some(
                  (item) =>
                    item.status === "pending" || item.status === "failed"
                )
              }
              onClick={() => void handleStartBatch()}
              className="border border-(--ink) bg-(--accent) px-4 py-3 font-mono text-xs font-semibold uppercase text-(--surface) disabled:opacity-40"
            >
              {isTransferring ? "SENDING..." : "SEND BATCH"}
            </button>
          </div>
        </section>

        {queue.length > 0 && (
          <section className="border-b border-(--ink) bg-(--paper) px-4 py-3">
            <div className="mb-1.5 flex items-center justify-between font-mono text-xs tabular-nums">
              <span className="uppercase">
                {`BATCH // ${queue.length} MEDIA (${formatBytes(totalBytes)})`}
              </span>
              <div className="flex items-center gap-3">
                <span>{`${totalProgress}%`}</span>
                {!isTransferring && (
                  <button
                    type="button"
                    onClick={() => {
                      setQueue([]);
                      setLatestReceipt(null);
                    }}
                    className="uppercase text-(--muted) hover:text-(--ink)"
                  >
                    CLEAR
                  </button>
                )}
              </div>
            </div>
            <div className="h-2 w-full border border-(--ink) bg-(--surface)">
              <div
                className="h-full bg-(--accent) transition-all"
                style={{ width: `${totalProgress}%` }}
              />
            </div>
          </section>
        )}

        {queue.length === 0 ? (
          <GridRippleCanvas
            columns={6}
            rows={4}
            label="NO MEDIA QUEUED // TAP GRID"
          />
        ) : (
          <section className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-(--ink) bg-(--paper) font-mono text-xs uppercase text-(--muted)">
                  <th className="px-3 py-2 font-medium">MEDIA</th>
                  <th className="px-3 py-2 font-medium">SIZE</th>
                  <th className="px-3 py-2 font-medium">%</th>
                  <th className="px-3 py-2 font-medium">STATUS</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((item) => {
                  const pct =
                    item.file.size > 0
                      ? Math.min(
                          100,
                          Math.round((item.bytesSent / item.file.size) * 100)
                        )
                      : 0;
                  return (
                    <tr
                      key={item.localId}
                      className="border-b border-(--grid-hairline) font-mono text-xs"
                    >
                      <td className="max-w-44 wrap-break-word px-3 py-2.5 font-medium">
                        {item.file.name}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-(--muted)">
                        {formatBytes(item.file.size)}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">
                        {item.status === "completed" ||
                        item.status === "skipped_duplicate"
                          ? "100"
                          : pct}
                      </td>
                      <td className="px-3 py-2.5 uppercase">
                        <span
                          className={
                            item.status === "transferring"
                              ? "font-semibold text-(--accent)"
                              : item.status === "failed" ||
                                  item.status === "rejected"
                                ? "font-semibold text-(--accent)"
                                : "font-medium"
                          }
                        >
                          {item.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {latestReceipt && (
          <footer className="border-t border-(--ink) bg-(--paper) px-4 py-3 font-mono text-xs uppercase">
            <div className="flex items-center justify-between">
              <span>{`TRANSFER RECEIPT // ${latestReceipt.batchId}`}</span>
              <span className="font-semibold">{latestReceipt.status}</span>
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}
