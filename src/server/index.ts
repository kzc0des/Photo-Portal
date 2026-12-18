import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT, MDNS_HOST } from "../shared/domain.js";
import { createReceiverApp } from "./app.js";
import { StateStore } from "./config/stateStore.js";
import {
  discoverLanInterfaces
} from "./network/interfaces.js";
import { startMdnsAdvertiser } from "./network/mdns.js";

function parseCliFlags(argv: string[]): { port: number; openBrowser: boolean } {
  let port = Number(process.env.PORT || DEFAULT_PORT);
  let openBrowser = !argv.includes("--no-open");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    }
    if (arg === "--no-open") {
      openBrowser = false;
    }
  }

  return { port, openBrowser };
}

function openLocalhostBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd.exe", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      }).unref();
      return;
    }
    const opener = process.platform === "darwin" ? "open" : "xdg-open";
    spawn(opener, [url], {
      detached: true,
      stdio: "ignore"
    }).unref();
  } catch {
    undefined;
  }
}

async function main(): Promise<void> {
  const { port, openBrowser } = parseCliFlags(process.argv.slice(2));
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(currentDir, "../..");
  const builtClientDir = path.join(repoRoot, "dist", "client");
  const isProdBundle =
    process.env.NODE_ENV === "production" ||
    fs.existsSync(path.join(builtClientDir, "index.html"));

  const stateStore = await StateStore.create();
  const { app, stagingManager, closeSseClients } = createReceiverApp({
    port,
    stateStore,
    clientDistDir: isProdBundle ? builtClientDir : undefined
  });

  if (!isProdBundle) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      configFile: path.join(repoRoot, "vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: true
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  }

  await stagingManager.ensureStagingDirectory();
  await stagingManager.cleanupStaleStaging();

  const cleanupInterval = setInterval(() => {
    void stagingManager.cleanupStaleStaging();
  }, 60 * 60 * 1000);
  cleanupInterval.unref();

  const server = app.listen(port, "0.0.0.0", () => {
    const { selectedIp } = discoverLanInterfaces(
      stateStore.getPreferredInterfaceAddress()
    );
    const localUrl = `http://localhost:${port}`;
    console.log(`PhotoPortal Receiver listening on ${localUrl}`);
    if (selectedIp) {
      console.log(`LAN Sender URL: http://${selectedIp}:${port}`);
    }
    console.log(`mDNS Sender URL: http://${MDNS_HOST}:${port}`);
    if (openBrowser) {
      openLocalhostBrowser(localUrl);
    }
  });

  const mdns = startMdnsAdvertiser(port);

  const shutdown = (): void => {
    clearInterval(cleanupInterval);
    mdns.stop();
    closeSseClients();
    server.close(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
