import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { genesisMagic, PreprodCardanoAdapter, TreasuryPaymentAdapter } from "./cardano-adapter.js";
import { runAdapterE2E } from "./cardano-adapter-e2e.js";
import { createProvider, loadEnv, resolveNetwork, topupOnDevnet, waitForTx } from "./node.js";
import { type Actor, actorFrom, runTreasuryE2E } from "./treasury-e2e.js";

// `npx tsx src/cli.ts treasury-e2e [applyDelayMs]`: the treasury scenario of
// ./treasury-e2e.ts on whatever chain ../.env selects (a local devnet when
// INDEXER_URL is set, else Demeter for CARDANO_NETWORK). It is the Preprod
// evidence run:
//
//   CARDANO_NETWORK=preprod npx tsx src/cli.ts treasury-e2e
//
// with DEMETER_API_KEY (preprod) and MNEMONIC (a TEST wallet) in .env.local.
// The four actors are accounts 0..3 of that one mnemonic: admin = 0, members
// A, B, C = 1, 2, 3. Only the admin needs funds (Preprod faucet); it funds A
// and C. It REFUSES mainnet. Secrets are never printed or written: the
// evidence file holds tx hashes, addresses and key hashes only.

const ADA = 1_000_000n;
/** What the admin needs up front on a public testnet, fees included. */
const ADMIN_MIN = 80n * ADA;
const FUND_A = 25n * ADA;
const FUND_C = 35n * ADA;

const explorer: Record<string, string> = {
  preprod: "https://preprod.cardanoscan.io/transaction/",
  preview: "https://preview.cardanoscan.io/transaction/",
};

export async function runTreasuryE2ECommand(applyDelay: number): Promise<void> {
  const loaded = loadEnv();
  if (!loaded.ok) {
    throw new Error(`Missing required configuration: ${loaded.missing.join(", ")}. See .env.example.`);
  }
  const env = loaded.env;
  if (env.network === "mainnet" || env.networkId !== 0) {
    throw new Error("treasury-e2e runs on test networks only (preview, preprod or a local devnet).");
  }
  const provider = createProvider(env.provider);
  const network = await resolveNetwork(env, provider);
  const label = env.provider.kind === "yaci" ? "yaci-devnet" : env.network;

  const account = async (accountIndex: number): Promise<Actor> => {
    const wallet = new MeshWallet({
      networkId: env.networkId,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: env.mnemonic },
      accountIndex,
    });
    await wallet.init();
    return actorFrom(wallet);
  };
  const [admin, a, b, c] = [await account(0), await account(1), await account(2), await account(3)];
  console.log(`network: ${label}`);
  for (const [name, who] of Object.entries({ admin, a, b, c })) {
    console.log(`  ${name.padEnd(5)} ${who.address}  key ${who.keyHash}`);
  }

  const lovelaceAt = async (address: string) =>
    (await provider.fetchAddressUTxOs(address)).reduce(
      (sum, u) => sum + BigInt(u.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0"),
      0n,
    );

  if (await topupOnDevnet(provider, admin.address, "500")) {
    console.log("Funded the admin from the devnet faucet.");
    for (let i = 0; (await lovelaceAt(admin.address)) < ADMIN_MIN; i++) {
      if (i > 60) throw new Error("the devnet faucet did not fund the admin");
      await new Promise((r) => setTimeout(r, 1000));
    }
  } else if ((await lovelaceAt(admin.address)) < ADMIN_MIN) {
    throw new Error(
      `The admin account holds less than ${ADMIN_MIN / ADA} test ADA. ` +
        `Fund ${admin.address} from the ${env.network} faucet, then run again.`,
    );
  }

  // The admin funds A (payer of the spends) and C (the depositor).
  const needs: [Actor, bigint][] = [];
  if ((await lovelaceAt(a.address)) < FUND_A) needs.push([a, FUND_A]);
  if ((await lovelaceAt(c.address)) < FUND_C) needs.push([c, FUND_C]);
  if (needs.length > 0) {
    const builder = new TxBuilder({ network, provider });
    const built = await builder.build(
      needs.map(([who, amount]) =>
        output({ address: who.address, value: [{ unit: "lovelace", quantity: amount.toString() }] }),
      ),
      { payer: admin.wallet },
    );
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, admin.address);
    for (const [who] of needs) await waitForTx(provider, built.txHash, who.address);
    console.log(`Funded the members from the admin: ${built.txHash}`);
  }

  const result = await runTreasuryE2E({
    provider,
    network,
    actors: { admin, a, b, c },
    applyDelay,
    log: (line) => console.log(line),
  });

  const dir = resolve("..", "evidence");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = resolve(dir, `treasury-${label}-${stamp}.json`);
  const base = explorer[env.network];
  const steps = result.steps.map((s) =>
    s.txHash && base && label !== "yaci-devnet" ? { ...s, explorer: base + s.txHash } : s,
  );
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        network: label,
        applyDelay,
        actors: Object.fromEntries(
          Object.entries({ admin, a, b, c }).map(([k, v]) => [k, { address: v.address, keyHash: v.keyHash }]),
        ),
        deployment: result.deployment,
        steps,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Evidence written to ${file}`);
}

// `npx tsx src/cli.ts adapter-e2e`: the payment flow of the Cardano adapter
// (./cardano-adapter-e2e.ts). On Preprod it runs PreprodCardanoAdapter, which
// first checks the chain's network magic is 1; on a local devnet its engine,
// bound to the devnet. Accounts of MNEMONIC: admin 0, producer 1, reviewer 2,
// consignee 3, carrier 4. Only the admin needs faucet funds; it funds the
// producer. Writes ../evidence/adapter-<network>-<stamp>.json (no secrets).

const ADAPTER_ADMIN_MIN = 140n * ADA;
const FUND_PRODUCER = 115n * ADA;

export async function runAdapterE2ECommand(): Promise<void> {
  const loaded = loadEnv();
  if (!loaded.ok) {
    throw new Error(`Missing required configuration: ${loaded.missing.join(", ")}. See .env.example.`);
  }
  const env = loaded.env;
  if (env.network === "mainnet" || env.networkId !== 0) {
    throw new Error("adapter-e2e runs on test networks only (preprod or a local devnet).");
  }
  const devnet = env.provider.kind === "yaci";
  if (!devnet && env.network !== "preprod") {
    throw new Error("adapter-e2e on a public network is Preprod only: set CARDANO_NETWORK=preprod.");
  }
  const provider = createProvider(env.provider);
  const network = await resolveNetwork(env, provider);
  const label = devnet ? "yaci-devnet" : env.network;

  const account = async (accountIndex: number): Promise<Actor> => {
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words: env.mnemonic },
      accountIndex,
    });
    await wallet.init();
    return actorFrom(wallet);
  };
  const [admin, producer, reviewer, consignee, carrier] = await Promise.all([0, 1, 2, 3, 4].map(account));
  const actors = { admin: admin!, producer: producer!, reviewer: reviewer!, consignee: consignee!, carrier: carrier! };
  console.log(`network: ${label}`);
  for (const [name, who] of Object.entries(actors)) {
    console.log(`  ${name.padEnd(9)} ${who.address}  key ${who.keyHash}`);
  }

  const lovelaceAt = async (address: string) =>
    (await provider.fetchAddressUTxOs(address)).reduce(
      (sum, u) => sum + BigInt(u.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0"),
      0n,
    );
  if (await topupOnDevnet(provider, actors.admin.address, "500")) {
    for (let i = 0; (await lovelaceAt(actors.admin.address)) < ADAPTER_ADMIN_MIN; i++) {
      if (i > 60) throw new Error("the devnet faucet did not fund the admin");
      await new Promise((r) => setTimeout(r, 1000));
    }
  } else if ((await lovelaceAt(actors.admin.address)) < ADAPTER_ADMIN_MIN) {
    throw new Error(
      `The admin account holds less than ${ADAPTER_ADMIN_MIN / ADA} test ADA. ` +
        `Fund ${actors.admin.address} from the ${env.network} faucet, then run again.`,
    );
  }
  if ((await lovelaceAt(actors.producer.address)) < FUND_PRODUCER) {
    const builder = new TxBuilder({ network, provider });
    const built = await builder.build(
      output({ address: actors.producer.address, value: [{ unit: "lovelace", quantity: FUND_PRODUCER.toString() }] }),
      { payer: actors.admin.wallet },
    );
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, actors.producer.address);
    console.log(`Funded the producer from the admin: ${built.txHash}`);
  }

  const signers = {
    advance: [actors.producer.keyHash, actors.reviewer.keyHash],
    settlement: [actors.producer.keyHash, actors.consignee.keyHash],
  };
  const devnetMagic = devnet ? await genesisMagic(provider) : undefined;
  const result = await runAdapterE2E({
    provider,
    network,
    actors,
    adapterFor: (deployment) =>
      devnet
        ? new TreasuryPaymentAdapter({
            provider,
            network,
            expected: { networkName: "yaci-devnet", networkMagic: devnetMagic! },
            fetchNetworkMagic: () => genesisMagic(provider),
            deployment,
            wallet: actors.producer.wallet,
            signers,
          })
        : new PreprodCardanoAdapter({ provider, deployment, wallet: actors.producer.wallet, signers }),
    log: (line) => console.log(line),
  });

  const dir = resolve("..", "evidence");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = resolve(dir, `adapter-${label}-${stamp}.json`);
  const base = devnet ? undefined : explorer[env.network];
  const link = <T extends { txHash?: string; txRef?: string }>(s: T) => {
    const hash = s.txRef ?? s.txHash;
    return hash && base ? { ...s, explorer: base + hash } : s;
  };
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        network: label,
        adapter: devnet ? "TreasuryPaymentAdapter (devnet)" : "PreprodCardanoAdapter",
        actors: Object.fromEntries(
          Object.entries(actors).map(([k, v]) => [k, { address: v.address, keyHash: v.keyHash }]),
        ),
        ...result,
        payments: result.payments.map(link),
        steps: result.steps.map(link),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Evidence written to ${file}`);
}
