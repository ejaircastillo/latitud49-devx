import { existsSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { genesisMagic, PreprodCardanoAdapter, TreasuryPaymentAdapter } from "./cardano-adapter.js";
import { runAdapterE2E } from "./cardano-adapter-e2e.js";
import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";
import { actorFrom } from "./treasury-e2e.js";

// The Cardano adapter's payment flow on a real local devnet (Yaci DevKit):
// advance and settlement as 2-of-3 treasury payouts, two wallets signing one
// body each time, submitted and confirmed on chain; and the Preprod adapter
// refusing this devnet because its network magic is not 1. Gated like the
// other integration tests: skipped unless a devnet is up (INDEXER_URL).
//
// This is devnet evidence, not Preprod evidence (spec/latitud49-sur.md §12).
// Set ADAPTER_EVIDENCE_FILE to write the result as JSON.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
/** Yaci DevKit's default network magic. */
const YACI_MAGIC = 42;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

(canRun ? describe : describe.skip)("Cardano adapter on a Yaci devnet", () => {
  it("pays advance and settlement with two signatures each, then closes", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const fresh = async () => {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
      await wallet.init();
      return actorFrom(wallet);
    };
    const [admin, producer, reviewer, consignee, carrier] = [
      await fresh(),
      await fresh(),
      await fresh(),
      await fresh(),
      await fresh(),
    ];
    for (const [who, ada] of [
      [admin, "10"],
      [admin, "100"],
      [producer, "10"],
      [producer, "200"],
    ] as const) {
      await provider.addressTopup(who.address, ada);
    }
    for (const who of [admin, producer]) {
      for (let i = 0; (await provider.fetchAddressUTxOs(who.address)).length < 2; i++) {
        if (i > 60) throw new Error("the faucet did not fund the test wallets");
        await wait(1000);
      }
    }
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: [] },
      provider,
    );

    const signers = {
      advance: [producer.keyHash, reviewer.keyHash],
      settlement: [producer.keyHash, consignee.keyHash],
    };
    let preprodRefusal: unknown;

    const result = await runAdapterE2E({
      provider,
      network,
      actors: { admin, producer, reviewer, consignee, carrier },
      adapterFor: (deployment) => {
        // Same deployment, Preprod adapter: must refuse this devnet.
        preprodRefusal = new PreprodCardanoAdapter({ provider, deployment, wallet: producer.wallet, signers })
          .connect()
          .then(
            () => undefined,
            (err: unknown) => err,
          );
        return new TreasuryPaymentAdapter({
          provider,
          network,
          expected: { networkName: "yaci-devnet", networkMagic: YACI_MAGIC },
          fetchNetworkMagic: () => genesisMagic(provider),
          deployment,
          wallet: producer.wallet,
          signers,
        });
      },
      log: (line) => console.log(line),
    });

    const evidencePath = (process.env.ADAPTER_EVIDENCE_FILE ?? "").trim();
    if (evidencePath) {
      writeFileSync(evidencePath, `${JSON.stringify({ network: "yaci-devnet", ...result }, null, 2)}\n`);
    }

    expect(await preprodRefusal).toMatchObject({ code: "WRONG_NETWORK", details: { expected: 1, observed: YACI_MAGIC } });
    expect(result.connected).toMatchObject({ networkName: "yaci-devnet", networkMagic: YACI_MAGIC });
    expect(result.payments.map((p) => [p.kind, p.status])).toEqual([
      ["advance", "confirmed"],
      ["settlement", "confirmed"],
    ]);
    for (const p of result.payments) {
      expect(p.txRef).toMatch(/^[0-9a-f]{64}$/);
      expect(p.blockHeight).toBeGreaterThan(0);
    }
    expect(result.carrierReceivedLovelace).toBe((100n * 1_000_000n).toString());
    for (const kind of ["advance", "settlement"]) {
      const half = result.steps.find((s) => s.step === `${kind}: producer only`);
      expect(half?.rejectedBy).toBe("client");
      const submitted = result.steps.find((s) => s.step === `${kind}: submitted`);
      expect(submitted?.txHash).toBe(submitted?.bodyHash); // same body, both signatures
      const retry = result.steps.find((s) => s.step.startsWith(`${kind}: retry`));
      expect(retry?.txHash).toBe(submitted?.txHash); // no second payout
    }
    expect(result.steps.find((s) => s.step === "close wallet (admin)")?.outcome).toBe("confirmed");
    expect(result.steps.find((s) => s.step === "close config (admin)")?.outcome).toBe("confirmed");
  }, 900_000);
});
