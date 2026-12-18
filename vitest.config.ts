import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "server",
          environment: "node",
          include: [
            "src/shared/__tests__/**/*.test.ts",
            "src/server/__tests__/**/*.test.ts"
          ]
        }
      },
      {
        plugins: [react()],
        test: {
          name: "client",
          environment: "jsdom",
          include: ["src/client/__tests__/**/*.test.tsx"],
          setupFiles: [path.resolve(import.meta.dirname, "src/client/__tests__/setup.ts")]
        }
      }
    ]
  }
});
