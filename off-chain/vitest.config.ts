import { defineConfig } from "vitest/config";

// The integration tests (*.integration.test.ts) share one devnet and its
// single faucet: concurrent top-ups fail ("Topup failed"). With a devnet
// configured (INDEXER_URL), run test files one at a time; without one they
// self-skip and the unit tests keep running in parallel.
const devnet = (process.env.INDEXER_URL ?? "").trim() !== "";

export default defineConfig({
  test: {
    fileParallelism: !devnet,
  },
});
