import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { loadEnvFile } from "node:process";

import { MeshWallet } from "@meshsdk/core";

import { createProvider, waitForTx } from "./node.js";
import { actorFrom } from "./treasury-e2e.js";
import {
  launchTreasuryConfig,
  mintTreasury,
  paymentKeyHashOf,
  Treasury,
  type TreasuryDeployment,
} from "./treasury.js";

// One-shot local setup for the UI's Preprod bridge. It launches a 2-of-3
// treasury, mints its wallet, deposits 102 tADA and writes the public
// deployment JSON. Unlike `treasury-e2e`, it does NOT close the wallet/config:
// the treasury is left active for the UI. Public metadata only; never a secret.

const ADA = 1_000_000n;
const ADMIN_MIN = 140n * ADA;
const DEPOSIT = 102n * ADA;

async function main() {
  loadLocalEnv();
  const network = (process.env.CARDANO_NETWORK ?? "preprod").toLowerCase();
  if (network !== "preprod") {
    throw new Error(
      "treasury-init runs on Preprod only. Set CARDANO_NETWORK=preprod.",
    );
  }

  const providerUrl =
    process.env.PREPROD_PROVIDER_URL?.trim() ||
    (process.env.DEMETER_API_KEY?.trim()
      ? `https://${process.env.DEMETER_API_KEY.trim()}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`
      : "");
  if (!providerUrl) {
    throw new Error(
      "Missing PREPROD_PROVIDER_URL or DEMETER_API_KEY (Preprod provider).",
    );
  }

  const producerWords = envWords("PREPROD_WALLET_PRODUCER_MNEMONIC");
  const reviewerWords = envWords("PREPROD_WALLET_REVIEWER_MNEMONIC");
  const consigneeWords = envWords("PREPROD_WALLET_CONSIGNEE_MNEMONIC");

  const provider = createProvider({ kind: "blockfrost", url: providerUrl });
  const actor = async (words: string[]) => {
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    return actorFrom(wallet);
  };

  const producer = await actor(producerWords);
  const reviewer = await actor(reviewerWords);
  const consignee = await actor(consigneeWords);

  const balance = async (address: string) =>
    (await provider.fetchAddressUTxOs(address)).reduce(
      (sum, utxo) =>
        sum +
        BigInt(
          utxo.output.amount.find((asset) => asset.unit === "lovelace")
            ?.quantity ?? "0",
        ),
      0n,
    );

  const adminLovelace = await balance(producer.address);
  if (adminLovelace < ADMIN_MIN) {
    throw new Error(
      `The producer/admin wallet holds ${adminLovelace / ADA} tADA; ` +
        `at least ${ADMIN_MIN / ADA} tADA are required. Fund ${producer.address} ` +
        `from the Preprod faucet and run again.`,
    );
  }

  const outputPath = resolve(
    process.env.TREASURY_INIT_OUT?.trim() ||
      resolve("..", "frontend", "preprod-treasury.json"),
  );
  if (existsSync(outputPath) && process.env.TREASURY_INIT_FORCE !== "1") {
    throw new Error(
      `${outputPath} already exists. Set TREASURY_INIT_FORCE=1 to overwrite.`,
    );
  }

  const ensureConfirmed = async (
    label: string,
    built: { txHash: string; sign(): Promise<unknown>; submit(): Promise<unknown> },
    payerAddress: string,
  ) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, payerAddress);
    console.log(`✓ ${label}: ${built.txHash}`);
  };

  const launch = await launchTreasuryConfig({
    provider,
    network: "preprod",
    admin: producer.wallet,
    config: {
      members: [producer.keyHash, reviewer.keyHash, consignee.keyHash],
      threshold: 2,
    },
    applyDelay: 0,
  });
  await ensureConfirmed("launch treasury config (2-of-3)", launch.built, producer.address);

  const mint = await mintTreasury({
    provider,
    network: "preprod",
    admin: producer.wallet,
    config: launch.config,
  });
  await ensureConfirmed("mint treasury wallet", mint.built, producer.address);

  const treasury = new Treasury({
    provider,
    network: "preprod",
    deployment: mint.deployment,
  });
  const deposit = await treasury.buildDeposit(producer.wallet, DEPOSIT);
  await ensureConfirmed("deposit 102 tADA", deposit, producer.address);

  const deployment: TreasuryDeployment = mint.deployment;
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(deployment, null, 2)}\n`, "utf8");

  const active = await treasury.balance();
  console.log("");
  console.log("Treasury left ACTIVE (wallet and config were not closed).");
  console.log(`  deployment: ${outputPath}`);
  console.log(`  treasury address: ${treasury.scripts.walletAddress}`);
  console.log(`  balance: ${Number(active) / 1_000_000} tADA`);
  console.log(`  producer: ${producer.address}`);
  console.log(`  reviewer: ${reviewer.address}`);
  console.log(`  consignee: ${consignee.address}`);
  console.log("");
  console.log("Now set PREPROD_TREASURY_DEPLOYMENT=./preprod-treasury.json in frontend/.env.local.");
}

function envWords(name: string): string[] {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing ${name}. Use a throwaway test mnemonic in frontend/.env.local.`);
  }
  return value.split(/\s+/);
}

function loadLocalEnv(): void {
  for (const path of [
    process.env.PREPROD_ENV_FILE?.trim(),
    resolve("..", "frontend", ".env.local"),
    resolve(".env.local"),
  ]) {
    if (!path || !existsSync(path)) continue;
    try {
      loadEnvFile(path);
    } catch {
      // Missing/malformed optional env files are reported by the required
      // variable checks; no secret is printed.
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
