import { existsSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import { resolveNetwork } from "./node.js";
import { actorFrom, runTreasuryE2E } from "./treasury-e2e.js";

// Treasury end-to-end on a real local devnet (Yaci DevKit): config Settings,
// wallet mint, deposit, the three kinds of refusal, a 2-of-3 spend signed
// over one body, signature renewal, a reconfiguration, then Close. Gated like
// contract.integration.test.ts: it runs only when a devnet is up (INDEXER_URL)
// and skips otherwise, so `just test` stays green without one. The blueprint
// gate is kept for parity: the scenario itself only uses contracts-library
// validators, which ship precompiled in @contracts-library/meshjs.
//
// Set TREASURY_EVIDENCE_FILE to write the recorded steps as JSON.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

(canRun ? describe : describe.skip)("Treasury (Settings + Smart Wallet) on a Yaci devnet", () => {
  it("runs the 2-of-3 scenario end to end", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const fresh = async () => {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      return actorFrom(wallet);
    };
    const [admin, a, b, c] = [await fresh(), await fresh(), await fresh(), await fresh()];

    // Faucet amounts are in ADA. B only signs; A pays the spends; C deposits.
    for (const [who, ada] of [
      [admin, "10"],
      [admin, "500"],
      [a, "10"],
      [a, "100"],
      [c, "10"],
      [c, "100"],
    ] as const) {
      await provider.addressTopup(who.address, ada);
    }
    for (const who of [admin, a, c]) {
      for (let i = 0; (await provider.fetchAddressUTxOs(who.address)).length < 2; i++) {
        if (i > 60) throw new Error("the faucet did not fund the test wallets");
        await wait(1000);
      }
    }

    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: [] },
      provider,
    );

    const result = await runTreasuryE2E({
      provider,
      network,
      actors: { admin, a, b, c },
      log: (line) => console.log(line),
    });

    const evidencePath = (process.env.TREASURY_EVIDENCE_FILE ?? "").trim();
    if (evidencePath) {
      writeFileSync(
        evidencePath,
        `${JSON.stringify({ network: "yaci-devnet", deployment: result.deployment, steps: result.steps }, null, 2)}\n`,
      );
    }

    const by = (step: string) => result.steps.find((s) => s.step.startsWith(step));
    expect(by("spend 1-of-3: app")?.rejectedBy).toBe("app");
    expect(by("spend 1-of-3: validator (local")?.rejectedBy).toBe("validator");
    const byNode = by("spend 1-of-3: validator run by the node");
    expect(byNode?.rejectedBy).toBe("ledger");
    // Phase 2: the node ran the script and it failed; no witness was missing.
    expect(byNode?.ledgerErrors).toEqual(expect.arrayContaining(["ValidationTagMismatch", "PlutusFailure"]));
    expect(byNode?.ledgerErrors).not.toContain("MissingVKeyWitnessesUTXOW");
    expect(by("spend 2-of-3 signed by A only: client")?.rejectedBy).toBe("client");
    const missing = by("spend 2-of-3 signed by A only: ledger");
    expect(missing?.rejectedBy).toBe("ledger");
    // Phase 1: a required signer's witness is missing; no script ran.
    expect(missing?.ledgerErrors).toEqual(["MissingVKeyWitnessesUTXOW"]);
    expect(missing?.detail).toContain(b.keyHash);
    const spent = by("spend 2-of-3, A+B");
    expect(spent?.outcome).toBe("confirmed");
    expect(spent?.txHash).toBe(spent?.bodyHash);
    expect(by("renewal: A+C")?.outcome).toBe("confirmed");
    expect(by("spend 2 signers under 3-of-3")?.rejectedBy).toBe("validator");
    expect(by("close wallet")?.outcome).toBe("confirmed");
    expect(by("close config")?.outcome).toBe("confirmed");
  }, 900_000);
});
