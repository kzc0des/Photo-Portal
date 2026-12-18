import crypto from "node:crypto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReceiverAdminView } from "../pages/ReceiverAdminView";
import { SenderMobileView } from "../pages/SenderMobileView";
import { computeFileSha256Incremental } from "../utils/hashAndQueue";
import { consumePairingTokenFromUrlHash } from "../utils/pairing";

describe("Client hashing, pairing hygiene, and Swiss grid views", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes incremental SHA-256 matching Node crypto across slice boundaries", async () => {
    const bytes = new Uint8Array(5000);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = (i * 31) % 256;
    }
    const file = new File([bytes], "sample.jpg", { type: "image/jpeg" });
    const actual = await computeFileSha256Incremental(file, 1024);
    const expected = crypto.createHash("sha256").update(bytes).digest("hex");
    expect(actual).toBe(expected);
  });

  it("consumes #token= from URL hash into localStorage and strips it via history.replaceState", () => {
    window.history.replaceState(null, "", "/#token=secret-token-99");
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    const extracted = consumePairingTokenFromUrlHash();
    expect(extracted).toBe("secret-token-99");
    expect(window.localStorage.getItem("photoportal.pairingToken")).toBe(
      "secret-token-99"
    );
    expect(replaceSpy).toHaveBeenCalled();
    expect(window.location.hash).toBe("");
  });

  it("renders thumbnail-free tabular manifest in SenderMobileView when media is selected", async () => {
    window.localStorage.setItem("photoportal.pairingToken", "valid-token");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          mdnsHost: "photoportal.local",
          destinationFolderName: "PhotoPortal"
        })
      })
    );

    const { container } = render(<SenderMobileView />);
    await waitFor(() => {
      expect(screen.getByText("PAIRED")).toBeInTheDocument();
    });

    const input = container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["abc"], "IMG_4420.HEIC", { type: "image/heic" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(screen.getByText("IMG_4420.HEIC")).toBeInTheDocument();
    expect(container.querySelectorAll("img")).toHaveLength(0);
  });

  it("locks Destination Root controls in ReceiverAdminView when activeTransfers is non-empty", async () => {
    class MockEventSource {
      onmessage: ((event: MessageEvent) => void) | null = null;
      close(): void {}
    }
    vi.stubGlobal("EventSource", MockEventSource);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          port: 48321,
          mdnsHost: "photoportal.local",
          selectedIp: "192.168.1.25",
          pairingUrl: "http://192.168.1.25:48321/#token=abc",
          qrSvg: "<svg></svg>",
          interfaces: [
            {
              name: "Wi-Fi",
              address: "192.168.1.25",
              kind: "wifi",
              isPreferred: true
            }
          ],
          pairingToken: "abc",
          destinationRoot: "C:\\Users\\test\\Pictures\\PhotoPortal",
          activeTransfers: [
            {
              transferId: "t1",
              batchId: "b1",
              senderId: "s1",
              senderLabel: "iPhone · Safari",
              filename: "VID_9001.MOV",
              expectedSize: 10000,
              receivedBytes: 4000,
              updatedAt: new Date().toISOString()
            }
          ],
          receipts: []
        })
      })
    );

    render(<ReceiverAdminView />);
    await waitFor(() => {
      expect(
        screen.getByText("LOCKED DURING ACTIVE TRANSFER BATCH")
      ).toBeInTheDocument();
    });

    expect(screen.getByLabelText("Destination Root")).toBeDisabled();
    expect(screen.getByRole("button", { name: /BROWSE/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^SAVE$/i })).toBeDisabled();
  });
});
