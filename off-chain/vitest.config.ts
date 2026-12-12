import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { config as loadDotenv } from "dotenv";
import { defineConfig } from "vitest/config";

// The integration tests (*.integration.test.ts) share one devnet and its
// single faucet: concurrent top-ups fail ("Topup failed"). With a devnet
// configured (INDEXER_URL), run test files one at a time; without one they
// self-skip and the unit tests keep running in parallel.
//
// INDEXER_URL may be exported by the caller (devnet-test.sh) or written into
// the root .env by `just -f devnet/Justfile dev`. Read the same files the
// integration tests read, in the same order, without overriding the shell.
const here = fileURLToPath(new URL(".", import.meta.url));
for (const path of ["../.env", ".env.local", ".env"]) {
  const file = `${here}${path}`;
  if (existsSync(file)) loadDotenv({ path: file, override: false });
}
const devnet = (process.env.INDEXER_URL ?? "").trim() !== "";

export default defineConfig({
  test: {
    fileParallelism: !devnet,
  },
});
