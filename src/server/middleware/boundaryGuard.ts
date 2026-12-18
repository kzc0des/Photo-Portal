import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { StateStore } from "../config/stateStore.js";

function extractHostname(hostHeader: string | undefined): string {
  if (!hostHeader) {
    return "";
  }
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    return closeIdx > 1 ? trimmed.slice(1, closeIdx) : "";
  }
  const colonIdx = trimmed.indexOf(":");
  return colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed;
}

export function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) {
    return false;
  }
  return (
    remoteAddress === "127.0.0.1" ||
    remoteAddress === "::1" ||
    remoteAddress === "::ffff:127.0.0.1"
  );
}

export function isLocalhostRequest(req: Request): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    return false;
  }
  const hostname = extractHostname(req.header("host"));
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1"
  );
}

export function requireLocalhost(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!isLocalhostRequest(req)) {
    res.status(403).json({
      error: "Admin endpoints are restricted to localhost"
    });
    return;
  }
  next();
}

export function createPairingTokenGuard(stateStore: StateStore) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const provided = req.header("x-pairing-token") ?? "";
    const expected = stateStore.getPairingToken();

    const providedBuf = Buffer.from(provided, "utf8");
    const expectedBuf = Buffer.from(expected, "utf8");

    if (
      providedBuf.length === 0 ||
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      res.status(401).json({
        error: "Invalid or expired Pairing Token"
      });
      return;
    }

    next();
  };
}
