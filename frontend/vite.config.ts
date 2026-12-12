import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { createPreprodMiddleware } from "./server/preprodApi.js";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "preprod-bridge",
      configureServer(server) {
        server.middlewares.use(
          "/api/preprod",
          createPreprodMiddleware(undefined, {
            port: server.config.server.port ?? 5173,
          }),
        );
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    fs: {
      allow: [".."],
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: true,
    globals: true,
  },
});
