const PAIRING_TOKEN_KEY = "photoportal.pairingToken";
const SENDER_ID_KEY = "photoportal.senderId";
const SENDER_LABEL_KEY = "photoportal.senderLabel";

export function createClientId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`;
}

export function detectDefaultSenderLabel(): string {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIphone = /iPhone/i.test(ua);
  const isIpad = /iPad/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|Edg/i.test(ua);
  const isChrome = /Chrome|CriOS/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);

  const device = isIphone
    ? "iPhone"
    : isIpad
      ? "iPad"
      : isAndroid
        ? "Android"
        : "Device";
  const browser = isSafari
    ? "Safari"
    : isChrome
      ? "Chrome"
      : isFirefox
        ? "Firefox"
        : "Browser";

  return `${device} · ${browser}`;
}

export function consumePairingTokenFromUrlHash(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const hash = window.location.hash;
  if (!hash || !hash.includes("token=")) {
    return null;
  }

  const rawParams = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(rawParams);
  const token = params.get("token")?.trim() ?? "";

  const cleanUrl = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(null, "", cleanUrl);

  if (token.length > 0) {
    window.localStorage.setItem(PAIRING_TOKEN_KEY, token);
    return token;
  }
  return null;
}

export function loadStoredPairingToken(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.localStorage.getItem(PAIRING_TOKEN_KEY) ?? "";
}

export function savePairingToken(token: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const trimmed = token.trim();
  if (trimmed.length === 0) {
    window.localStorage.removeItem(PAIRING_TOKEN_KEY);
  } else {
    window.localStorage.setItem(PAIRING_TOKEN_KEY, trimmed);
  }
}

export function getOrCreateSenderIdentity(): {
  senderId: string;
  senderLabel: string;
} {
  if (typeof window === "undefined") {
    return { senderId: "ssr", senderLabel: "Sender" };
  }
  let senderId = window.localStorage.getItem(SENDER_ID_KEY);
  if (!senderId) {
    senderId = createClientId();
    window.localStorage.setItem(SENDER_ID_KEY, senderId);
  }
  let senderLabel = window.localStorage.getItem(SENDER_LABEL_KEY);
  if (!senderLabel) {
    senderLabel = detectDefaultSenderLabel();
    window.localStorage.setItem(SENDER_LABEL_KEY, senderLabel);
  }
  return { senderId, senderLabel };
}

export function saveSenderLabel(label: string): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(SENDER_LABEL_KEY, label.trim() || "Sender");
}
