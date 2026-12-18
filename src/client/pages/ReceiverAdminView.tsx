import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  FolderOpen,
  Lock,
  RefreshCw,
  Trash2,
  ArrowUpRight
} from "lucide-react";
import type {
  ReceiverStatusSnapshot,
  TransferReceipt
} from "../../shared/domain";
import { formatBytes } from "../utils/hashAndQueue";
import { GridRippleCanvas } from "../components/GridRippleCanvas";

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function ReceiptRow({ receipt }: { receipt: TransferReceipt }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <>
      <tr
        onClick={() => setExpanded((prev) => !prev)}
        className="cursor-pointer border-b border-(--grid-hairline) bg-(--surface) hover:bg-(--paper)"
      >
        <td className="px-3 py-2.5 font-mono text-xs tabular-nums">
          {formatTime(receipt.startedAt)}
        </td>
        <td className="px-3 py-2.5 text-xs font-medium uppercase tracking-wide">
          {receipt.senderLabel}
        </td>
        <td className="px-3 py-2.5 font-mono text-xs tabular-nums">
          {receipt.items.length}/{receipt.totalItems}
        </td>
        <td className="px-3 py-2.5 font-mono text-xs tabular-nums">
          {formatBytes(receipt.totalBytes)}
        </td>
        <td className="px-3 py-2.5 font-mono text-xs uppercase">
          <span
            className={
              receipt.status === "completed"
                ? "font-semibold text-(--ink)"
                : receipt.status === "active"
                  ? "font-semibold text-(--accent)"
                  : "font-semibold text-(--muted)"
            }
          >
            {receipt.status}
          </span>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-(--ink) bg-(--paper)">
          <td colSpan={5} className="p-0">
            <div className="divide-y divide-(--grid-hairline)">
              {receipt.items.map((item) => (
                <div
                  key={item.transferId}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 font-mono text-xs"
                >
                  <span className="wrap-break-word font-medium">
                    {item.filename}
                  </span>
                  <div className="flex items-center gap-4 tabular-nums">
                    <span className="text-(--muted)">
                      {item.savedRelativePath ?? item.errorMessage ?? "-"}
                    </span>
                    <span className="uppercase">{item.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function ReceiverAdminView() {
  const [snapshot, setSnapshot] = useState<ReceiverStatusSnapshot | null>(null);
  const [destInput, setDestInput] = useState("");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [savingDest, setSavingDest] = useState(false);

  const fetchStatus = async (): Promise<void> => {
    const res = await fetch("/api/admin/status");
    if (!res.ok) {
      setStatusError("LOCALHOST ACCESS REQUIRED");
      return;
    }
    const data = (await res.json()) as ReceiverStatusSnapshot;
    setSnapshot(data);
    setDestInput(data.destinationRoot);
    setStatusError(null);
  };

  useEffect(() => {
    void fetchStatus();
    const events = new EventSource("/api/admin/events");
    events.onmessage = (event) => {
      try {
        const next = JSON.parse(event.data) as ReceiverStatusSnapshot;
        setSnapshot(next);
        setDestInput((prev) => (prev ? prev : next.destinationRoot));
      } catch {
        undefined;
      }
    };
    return () => {
      events.close();
    };
  }, []);

  const isLocked = (snapshot?.activeTransfers.length ?? 0) > 0;

  const handleSaveDestination = async (nextPath: string): Promise<void> => {
    setSavingDest(true);
    setStatusError(null);
    try {
      const res = await fetch("/api/admin/destination", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinationRoot: nextPath })
      });
      const body = (await res.json()) as {
        destinationRoot?: string;
        error?: string;
      };
      if (!res.ok) {
        setStatusError(body.error ?? "FAILED TO UPDATE DESTINATION ROOT");
        return;
      }
      if (body.destinationRoot) {
        setDestInput(body.destinationRoot);
      }
      await fetchStatus();
    } finally {
      setSavingDest(false);
    }
  };

  const handlePickFolder = async (): Promise<void> => {
    setStatusError(null);
    const res = await fetch("/api/admin/pick-folder", { method: "POST" });
    const body = (await res.json()) as {
      selectedPath?: string | null;
      error?: string;
    };
    if (!res.ok) {
      setStatusError(body.error ?? "FOLDER PICKER UNAVAILABLE");
      return;
    }
    if (body.selectedPath) {
      setDestInput(body.selectedPath);
      await handleSaveDestination(body.selectedPath);
    }
  };

  const handleRotateToken = async (): Promise<void> => {
    setStatusError(null);
    const res = await fetch("/api/admin/token/rotate", { method: "POST" });
    if (res.ok) {
      const next = (await res.json()) as ReceiverStatusSnapshot;
      setSnapshot(next);
    }
  };

  const handleSelectInterface = async (address: string): Promise<void> => {
    const res = await fetch("/api/admin/interface", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address })
    });
    if (res.ok) {
      const next = (await res.json()) as ReceiverStatusSnapshot;
      setSnapshot(next);
    }
  };

  const handleCopyPairingUrl = async (): Promise<void> => {
    if (!snapshot?.pairingUrl) {
      return;
    }
    await navigator.clipboard.writeText(snapshot.pairingUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1500);
  };

  const handleClearReceipts = async (): Promise<void> => {
    await fetch("/api/admin/receipts", { method: "DELETE" });
    await fetchStatus();
  };

  return (
    <div className="min-h-screen bg-(--paper) text-(--ink)">
      <div className="mx-auto max-w-6xl border-x border-(--ink) bg-(--surface)">
        <header className="grid grid-cols-1 border-b border-(--ink) md:grid-cols-12">
          <div className="flex items-center justify-between border-b border-(--ink) px-5 py-4 md:col-span-8 md:border-r md:border-b-0">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-(--muted)">
                LOCALHOST // ADMIN BOUNDARY
              </p>
              <h1 className="text-xl font-bold uppercase tracking-tight">
                PHOTOPORTAL RECEIVER
              </h1>
            </div>
            <div className="flex items-center gap-3">
              <a
                href="/sender?preview=sender"
                className="inline-flex items-center gap-1 border border-(--ink) px-3 py-1.5 font-mono text-xs uppercase hover:bg-(--ink) hover:text-(--surface)"
              >
                <span>SENDER PREVIEW</span>
                <ArrowUpRight className="size-3.5" />
              </a>
            </div>
          </div>

          <div className="flex items-center justify-between px-5 py-4 md:col-span-4">
            <div>
              <p className="font-mono text-xs uppercase text-(--muted)">
                MDNS ENDPOINT
              </p>
              <p className="font-mono text-xs font-medium">
                {snapshot
                  ? `${snapshot.mdnsHost}:${snapshot.port}`
                  : "CONNECTING"}
              </p>
            </div>
            <div
              className={
                isLocked
                  ? "flex items-center gap-1.5 bg-(--accent) px-3 py-1 font-mono text-xs font-semibold uppercase text-(--surface)"
                  : "border border-(--ink) px-3 py-1 font-mono text-xs font-semibold uppercase"
              }
            >
              {isLocked && <Lock className="size-3.5" />}
              <span>{isLocked ? "ACTIVE BATCH" : "READY"}</span>
            </div>
          </div>
        </header>

        {statusError && (
          <div className="border-b border-(--ink) bg-(--accent) px-5 py-2.5 font-mono text-xs font-semibold uppercase text-(--surface)">
            {statusError}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12">
          <section className="border-b border-(--ink) lg:col-span-4 lg:border-r lg:border-b-0">
            <div className="border-b border-(--ink) px-5 py-3">
              <span className="font-mono text-xs font-semibold uppercase tracking-wider">
                01 // SENDER PAIRING
              </span>
            </div>

            <div className="flex flex-col items-center border-b border-(--ink) bg-(--surface) p-6">
              {snapshot?.qrSvg ? (
                <div
                  className="pointer-events-none select-none border border-(--ink) bg-(--surface) p-2 [&_svg]:pointer-events-none [&_svg]:size-52 [&_svg]:select-none"
                  dangerouslySetInnerHTML={{ __html: snapshot.qrSvg }}
                />
              ) : (
                <div className="flex size-56 items-center justify-center border border-(--ink) font-mono text-xs uppercase text-(--muted)">
                  NO LAN ADAPTER
                </div>
              )}
            </div>

            <div className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="nic-select"
                  className="mb-1.5 block font-mono text-xs uppercase text-(--muted)"
                >
                  LAN INTERFACE
                </label>
                <select
                  id="nic-select"
                  value={snapshot?.selectedIp ?? ""}
                  onChange={(e) => void handleSelectInterface(e.target.value)}
                  className="w-full border border-(--ink) bg-(--surface) px-3 py-2 font-mono text-xs outline-hidden focus:border-(--accent)"
                >
                  {snapshot?.interfaces.length ? (
                    snapshot.interfaces.map((iface) => (
                      <option key={iface.address} value={iface.address}>
                        {`${iface.address} (${iface.kind.toUpperCase()} — ${iface.name})`}
                      </option>
                    ))
                  ) : (
                    <option value="">NO ACTIVE IPV4</option>
                  )}
                </select>
              </div>

              <div>
                <p className="mb-1.5 font-mono text-xs uppercase text-(--muted)">
                  PAIRING URL
                </p>
                <div className="flex border border-(--ink)">
                  <input
                    readOnly
                    value={snapshot?.pairingUrl ?? ""}
                    aria-label="Pairing URL"
                    className="w-full bg-(--paper) px-3 py-2 font-mono text-xs outline-hidden"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyPairingUrl()}
                    aria-label="Copy Pairing URL"
                    className="shrink-0 border-l border-(--ink) bg-(--surface) px-3 py-2 hover:bg-(--ink) hover:text-(--surface)"
                  >
                    {copiedUrl ? (
                      <Check className="size-4" />
                    ) : (
                      <Copy className="size-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleRotateToken()}
                className="flex w-full items-center justify-center gap-2 border border-(--ink) bg-(--surface) px-4 py-2.5 font-mono text-xs font-semibold uppercase hover:bg-(--accent) hover:text-(--surface)"
              >
                <RefreshCw className="size-3.5" />
                <span>ROTATE PAIRING TOKEN</span>
              </button>
            </div>
          </section>

          <section className="flex flex-col lg:col-span-8">
            <div className="border-b border-(--ink) p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-xs font-semibold uppercase tracking-wider">
                  02 // DESTINATION ROOT
                </span>
                {isLocked && (
                  <span className="font-mono text-xs font-semibold uppercase text-(--accent)">
                    LOCKED DURING ACTIVE TRANSFER BATCH
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={destInput}
                  disabled={isLocked || savingDest}
                  onChange={(e) => setDestInput(e.target.value)}
                  aria-label="Destination Root"
                  className="grow border border-(--ink) bg-(--paper) px-3 py-2 font-mono text-xs outline-hidden disabled:opacity-50"
                />
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    disabled={isLocked || savingDest}
                    onClick={() => void handlePickFolder()}
                    className="inline-flex items-center gap-1.5 border border-(--ink) bg-(--surface) px-3 py-2 font-mono text-xs font-semibold uppercase hover:bg-(--ink) hover:text-(--surface) disabled:opacity-40"
                  >
                    <FolderOpen className="size-3.5" />
                    <span>BROWSE</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      isLocked ||
                      savingDest ||
                      destInput.trim() === snapshot?.destinationRoot
                    }
                    onClick={() => void handleSaveDestination(destInput)}
                    className="border border-(--ink) bg-(--ink) px-4 py-2 font-mono text-xs font-semibold uppercase text-(--surface) hover:bg-(--accent) disabled:opacity-40"
                  >
                    SAVE
                  </button>
                </div>
              </div>
            </div>

            {snapshot && snapshot.activeTransfers.length > 0 ? (
              <div className="border-b border-(--ink) bg-(--paper) p-5">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-(--accent)">
                    03 // ACTIVE TRANSFERS
                  </span>
                  <span className="font-mono text-xs tabular-nums">
                    {snapshot.activeTransfers.length} ACTIVE
                  </span>
                </div>
                <div className="space-y-3">
                  {snapshot.activeTransfers.map((item) => {
                    const pct =
                      item.expectedSize > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (item.receivedBytes / item.expectedSize) * 100
                            )
                          )
                        : 0;
                    return (
                      <div
                        key={item.transferId}
                        className="border border-(--ink) bg-(--surface) p-3"
                      >
                        <div className="mb-2 flex items-center justify-between font-mono text-xs">
                          <span className="wrap-break-word font-medium">
                            {item.filename}
                          </span>
                          <span className="tabular-nums">
                            {`${formatBytes(item.receivedBytes)} / ${formatBytes(item.expectedSize)} (${pct}%)`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-(--paper)">
                          <div
                            className="h-full bg-(--accent) transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <GridRippleCanvas
                columns={8}
                rows={2}
                label="03 // RECEIVER IDLE // TAP GRID"
              />
            )}

            <div className="grow">
              <div className="flex items-center justify-between border-y border-(--ink) px-5 py-3">
                <span className="font-mono text-xs font-semibold uppercase tracking-wider">
                  04 // TRANSFER RECEIPTS
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearReceipts()}
                  className="inline-flex items-center gap-1 font-mono text-xs uppercase text-(--muted) hover:text-(--ink)"
                >
                  <Trash2 className="size-3.5" />
                  <span>CLEAR</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-(--ink) bg-(--paper) font-mono text-xs uppercase text-(--muted)">
                      <th className="px-3 py-2 font-medium">TIME</th>
                      <th className="px-3 py-2 font-medium">SENDER</th>
                      <th className="px-3 py-2 font-medium">MEDIA</th>
                      <th className="px-3 py-2 font-medium">BYTES</th>
                      <th className="px-3 py-2 font-medium">STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot?.receipts.length ? (
                      snapshot.receipts.map((receipt) => (
                        <ReceiptRow
                          key={receipt.batchId}
                          receipt={receipt}
                        />
                      ))
                    ) : (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-8 text-center font-mono text-xs uppercase text-(--muted)"
                        >
                          NO TRANSFER RECEIPTS YET
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
