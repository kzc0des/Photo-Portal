import os from "node:os";
import QRCode from "qrcode";
import type {
  NetworkAdapterKind,
  NetworkInterfaceInfo
} from "../../shared/domain.js";

const VIRTUAL_NAME_PATTERNS = [
  "vethernet",
  "wsl",
  "hyper-v",
  "docker",
  "vmware",
  "virtualbox",
  "vbox",
  "tailscale",
  "zerotier",
  "loopback",
  "npcap",
  "bluetooth",
  "tun",
  "tap"
];

function classifyInterface(name: string, address: string): NetworkAdapterKind {
  const lower = name.toLowerCase();
  if (
    lower.includes("local area connection*") ||
    address.startsWith("192.168.137.")
  ) {
    return "hotspot";
  }
  if (
    lower.includes("wi-fi") ||
    lower.includes("wifi") ||
    lower.includes("wlan") ||
    lower.includes("wireless")
  ) {
    return "wifi";
  }
  if (lower.includes("ethernet") || lower.includes("eth")) {
    return "ethernet";
  }
  return "other";
}

function isVirtualAdapter(name: string): boolean {
  const lower = name.toLowerCase();
  return VIRTUAL_NAME_PATTERNS.some((pattern) => lower.includes(pattern));
}

function interfaceRank(info: {
  name: string;
  address: string;
  kind: NetworkAdapterKind;
}): number {
  if (isVirtualAdapter(info.name)) {
    return 100;
  }
  if (info.kind === "wifi") {
    return 1;
  }
  if (info.kind === "hotspot") {
    return 2;
  }
  if (info.kind === "ethernet") {
    return 3;
  }
  if (info.address.startsWith("192.168.") || info.address.startsWith("10.")) {
    return 4;
  }
  return 10;
}

export function discoverLanInterfaces(
  preferredAddress: string | null
): {
  interfaces: NetworkInterfaceInfo[];
  selectedIp: string | null;
} {
  const raw = os.networkInterfaces();
  const candidates: Array<{
    name: string;
    address: string;
    kind: NetworkAdapterKind;
    rank: number;
  }> = [];

  for (const [name, entries] of Object.entries(raw)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) {
        continue;
      }
      if (entry.address.startsWith("169.254.")) {
        continue;
      }
      const kind = classifyInterface(name, entry.address);
      candidates.push({
        name,
        address: entry.address,
        kind,
        rank: interfaceRank({ name, address: entry.address, kind })
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.name.localeCompare(b.name);
  });

  const preferredMatch = preferredAddress
    ? candidates.find((item) => item.address === preferredAddress)
    : undefined;
  const selectedIp = preferredMatch?.address ?? candidates[0]?.address ?? null;

  const interfaces: NetworkInterfaceInfo[] = candidates.map((item) => ({
    name: item.name,
    address: item.address,
    kind: item.kind,
    isPreferred: item.address === selectedIp
  }));

  return { interfaces, selectedIp };
}

export function buildPairingUrl(
  ipAddress: string,
  port: number,
  pairingToken: string
): string {
  return `http://${ipAddress}:${port}/#token=${encodeURIComponent(pairingToken)}`;
}

export async function renderQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    margin: 1,
    width: 240,
    color: {
      dark: "#000000",
      light: "#FFFFFF"
    }
  });
}
