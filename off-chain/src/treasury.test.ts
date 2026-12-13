import { createRequire } from "node:module";

import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  MeshWallet,
  OfflineFetcher,
  resolveTxHash,
  serializeData,
  TxBuilder,
  type UTxO,
} from "@meshsdk/core";
import {
  SETTINGS_TOKEN_NAME,
  settingsDatumToData,
  walletCloseParts,
  walletConfigToData,
  walletDatumToData,
} from "@contracts-library/meshjs";
import { beforeAll, describe, expect, it } from "vitest";

import {
  checkSignerQuorum,
  CoSignSession,
  decodeTreasuryConfig,
  paymentKeyHashOf,
  PINNED_CONTRACTS_LIBRARY,
  requiredSignersOf,
  Treasury,
  type TreasuryConfig,
  type TreasuryDeployment,
  TreasuryError,
  treasuryScripts,
  TREASURY_TOKEN_NAME,
  validateTreasuryConfig,
} from "./treasury.js";

// Offline tests of the treasury off-chain code. The validator cases build
// real transactions against the contracts-library reference validators (the
// exact compiled code @contracts-library/meshjs ships) and run them through
// Mesh's local Plutus evaluator, with protocol parameters and cost models
// given and every UTxO supplied in memory: no network, no devnet.
//
// Three different refusals are kept apart on purpose (spec/treasury.md §5):
//   1. APP pre-flight    — TreasuryError, nothing is built.
//   2. VALIDATOR (phase 2) — the script evaluates to an error: an under-signed
//      body cannot even be built (EVALUATION_FAILED).
//   3. SUBMISSION (phase 1) — the body is valid but a required key has not
//      signed: Mesh refuses to send it (MISSING_SIGNATURES). The ledger's own
//      refusal of such bytes is shown on the devnet (treasury.integration.test).

const H = (n: number) => n.toString(16).padStart(64, "0");
const ADA = 1_000_000n;

const require = createRequire(import.meta.url);

type Actor = { wallet: MeshWallet; address: string; keyHash: string };

async function actor(fetcher: OfflineFetcher): Promise<Actor> {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({ networkId: 0, fetcher, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { wallet, address, keyHash: paymentKeyHashOf(address) };
}

function adaUtxo(txHash: string, address: string, lovelace: bigint): UTxO {
  return {
    input: { txHash, outputIndex: 0 },
    output: { address, amount: [{ unit: "lovelace", quantity: lovelace.toString() }] },
  };
}

/** A self-contained chain: config 2-of-3, a funded treasury, funded actors. */
async function fixture(config?: Partial<TreasuryConfig>) {
  const fetcher = new OfflineFetcher("preprod");
  const [a, b, c, admin] = [
    await actor(fetcher),
    await actor(fetcher),
    await actor(fetcher),
    await actor(fetcher),
  ];
  const deployment: TreasuryDeployment = {
    config: { seedUtxo: { txHash: H(1), outputIndex: 0 }, authKeyHash: admin.keyHash, applyDelay: 0 },
    walletSeed: { txHash: H(2), outputIndex: 0 },
    adminKeyHash: admin.keyHash,
    walletTokenName: TREASURY_TOKEN_NAME,
  };
  const scripts = treasuryScripts(deployment, 0);
  const current: TreasuryConfig = {
    members: [a.keyHash, b.keyHash, c.keyHash],
    threshold: 2,
    ...config,
  };
  const configUtxo: UTxO = {
    input: { txHash: H(3), outputIndex: 0 },
    output: {
      address: scripts.configAddress,
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: scripts.configPolicyId + SETTINGS_TOKEN_NAME, quantity: "1" },
      ],
      plutusData: serializeData(
        settingsDatumToData({ current: walletConfigToData(current), next: null, nextApply: null }),
        "Mesh",
      ),
    },
  };
  const walletUtxo: UTxO = {
    input: { txHash: H(4), outputIndex: 0 },
    output: {
      address: scripts.walletAddress,
      amount: [
        { unit: "lovelace", quantity: (50n * ADA).toString() },
        { unit: scripts.walletUnit, quantity: "1" },
      ],
      plutusData: serializeData(walletDatumToData({ spenders: [], depositors: [] }), "Mesh"),
    },
  };
  fetcher.addUTxOs([
    configUtxo,
    walletUtxo,
    adaUtxo(H(10), a.address, 100n * ADA),
    adaUtxo(H(11), b.address, 100n * ADA),
    adaUtxo(H(12), admin.address, 100n * ADA),
  ]);
  const builder = new TxBuilder({
    network: "preprod",
    provider: fetcher,
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  });
  const treasury = new Treasury({ provider: fetcher, network: "preprod", deployment, builder });
  return { a, b, c, admin, deployment, scripts, treasury, builder, configUtxo, walletUtxo };
}

/** A submitter that records what it is handed. */
function recorder() {
  const sent: string[] = [];
  return { sent, submitTx: async (tx: string) => (sent.push(tx), resolveTxHash(tx)) };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

/** The build fails because THIS script (by hash) evaluated to an error. */
async function expectScriptRejects(p: Promise<unknown>, scriptHash: string) {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e as { code?: string; message?: string },
  );
  expect(err?.code).toBe("EVALUATION_FAILED");
  expect(err?.message).toContain(scriptHash);
}

describe("pinned contracts-library release", () => {
  it("is the reviewed version with the reviewed validator hashes", () => {
    const pkg = require("@contracts-library/meshjs/package.json") as {
      version: string;
      blueprint: Record<string, string>;
    };
    expect(pkg.version).toBe(PINNED_CONTRACTS_LIBRARY.version);
    expect(pkg.blueprint.settings).toBe(PINNED_CONTRACTS_LIBRARY.settings);
    expect(pkg.blueprint.smart_wallet).toBe(PINNED_CONTRACTS_LIBRARY.smartWallet);
  });
});

describe("app pre-flight (no transaction is built)", () => {
  const m = (n: number) => n.toString(16).padStart(56, "0");

  it("accepts 2-of-3 and refuses what the validator would allow", () => {
    expect(() => validateTreasuryConfig({ members: [m(1), m(2), m(3)], threshold: 2 })).not.toThrow();
    // The validator accepts 1-of-N and silently de-duplicates; the app does not.
    expect(() => validateTreasuryConfig({ members: [m(1), m(2)], threshold: 1 })).toThrow(/INVALID_CONFIG/);
    expect(() => validateTreasuryConfig({ members: [m(1), m(1), m(2)], threshold: 2 })).toThrow(/distinct/);
    expect(() => validateTreasuryConfig({ members: [m(1), m(2)], threshold: 3 })).toThrow(/INVALID_CONFIG/);
    expect(() => validateTreasuryConfig({ members: ["zz", m(2)], threshold: 2 })).toThrow(/key hashes/);
  });

  it("checks the signer set against the config", () => {
    const config = { members: [m(1), m(2), m(3)], threshold: 2 };
    expect(() => checkSignerQuorum(config, [m(1), m(3)])).not.toThrow();
    expect(() => checkSignerQuorum(config, [m(1)])).toThrow(/THRESHOLD_NOT_MET/);
    expect(() => checkSignerQuorum(config, [m(1), m(1)])).toThrow(/DUPLICATE_SIGNER/);
    expect(() => checkSignerQuorum(config, [m(1), m(9)])).toThrow(/NOT_A_MEMBER/);
  });

  it("refuses an under-signed spend before building it", async () => {
    const f = await fixture();
    await expectCode(
      f.treasury.buildSpend({ payer: f.a.wallet, signers: [f.a.keyHash], payoutAddress: f.c.address, payoutLovelace: 5n * ADA }),
      "THRESHOLD_NOT_MET",
    );
  });
});

describe("derivation", () => {
  it("binds the wallet to its config instance, admin and seed", async () => {
    const f = await fixture();
    expect(f.scripts.walletAddress.startsWith("addr_test")).toBe(true);
    expect(f.scripts.walletUnit).toBe(f.scripts.walletHash + TREASURY_TOKEN_NAME);
    const otherSeed = treasuryScripts({ ...f.deployment, walletSeed: { txHash: H(5), outputIndex: 0 } }, 0);
    const otherConfig = treasuryScripts(
      { ...f.deployment, config: { ...f.deployment.config, seedUtxo: { txHash: H(6), outputIndex: 0 } } },
      0,
    );
    expect(otherSeed.walletHash).not.toBe(f.scripts.walletHash);
    expect(otherConfig.configPolicyId).not.toBe(f.scripts.configPolicyId);
    expect(otherConfig.walletHash).not.toBe(f.scripts.walletHash);
  });

  it("decodes the config datum, pending proposal included", async () => {
    const f = await fixture();
    const { state } = decodeTreasuryConfig(f.configUtxo.output.plutusData!);
    expect(state).toEqual({ current: { members: [f.a.keyHash, f.b.keyHash, f.c.keyHash], threshold: 2 }, pending: null });
    const next = { members: [f.a.keyHash, f.b.keyHash, f.c.keyHash], threshold: 3 };
    const cbor = serializeData(
      settingsDatumToData({ current: walletConfigToData(state.current), next: walletConfigToData(next), nextApply: 42 }),
      "Mesh",
    );
    expect(decodeTreasuryConfig(cbor).state.pending).toEqual({ config: next, applyAfter: 42 });
  });
});

describe("threshold rejection by the validator (phase 2)", () => {
  it("rejects 1-of-3 when the app checks are bypassed", async () => {
    const f = await fixture();
    const parts = await f.treasury.spendPartsUnchecked({
      signers: [f.a.keyHash],
      payoutAddress: f.c.address,
      payoutLovelace: 5n * ADA,
    });
    await expectScriptRejects(f.builder.build(parts, { payer: f.a.wallet }), f.scripts.walletHash);
  });

  it("rejects two signers when one is not a member", async () => {
    const f = await fixture();
    const parts = await f.treasury.spendPartsUnchecked({
      signers: [f.a.keyHash, f.admin.keyHash],
      payoutAddress: f.c.address,
      payoutLovelace: 5n * ADA,
    });
    await expectScriptRejects(f.builder.build(parts, { payer: f.a.wallet }), f.scripts.walletHash);
  });

  it("follows the config on chain: 2 signers fail a 3-of-3 config", async () => {
    const f = await fixture({ threshold: 3 });
    const parts = await f.treasury.spendPartsUnchecked({
      signers: [f.a.keyHash, f.b.keyHash],
      payoutAddress: f.c.address,
      payoutLovelace: 5n * ADA,
    });
    await expectScriptRejects(f.builder.build(parts, { payer: f.a.wallet }), f.scripts.walletHash);
  });

  it("accepts 2-of-3: the body names exactly the two signers", async () => {
    const f = await fixture();
    const session = await f.treasury.buildSpend({
      payer: f.a.wallet,
      signers: [f.a.keyHash, f.b.keyHash],
      payoutAddress: f.c.address,
      payoutLovelace: 5n * ADA,
    });
    expect(requiredSignersOf(session.built).sort()).toEqual([f.a.keyHash, f.b.keyHash].sort());
    expect(session.missing.sort()).toEqual([f.a.keyHash, f.b.keyHash].sort());
  });
});

describe("two signatures over one body", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });

  const intent = () => ({ payoutAddress: f.c.address, payoutLovelace: 5n * ADA, signers: [f.a.keyHash, f.b.keyHash] });

  it("a valid body with one witness is refused at submission (phase 1)", async () => {
    const session = await f.treasury.buildSpend({ payer: f.a.wallet, ...intent() });
    await session.signWith(f.a.wallet);
    expect(session.missing).toEqual([f.b.keyHash]);
    const sink = recorder();
    await expectCode(session.built.submit({ submitter: sink }), "MISSING_SIGNATURES");
    expect(sink.sent).toHaveLength(0); // nothing left the process
  });

  it("A signs, B reviews and signs the same bytes; the hash never changes", async () => {
    const session = await f.treasury.buildSpend({ payer: f.a.wallet, ...intent() });
    const bodyHash = session.bodyHash;
    await session.signWith(f.a.wallet);
    expect(resolveTxHash(session.partialTx)).toBe(bodyHash);

    // B, elsewhere: re-reads the body from its own provider and checks it.
    const forB = session.partialTx;
    const view = await f.treasury.reviewSpend(forB, intent());
    expect(view.txHash).toBe(bodyHash);
    const signedByB = await f.b.wallet.signTx(forB, true);
    expect(resolveTxHash(signedByB)).toBe(bodyHash);

    await session.addSigned(signedByB);
    expect(session.complete).toBe(true);
    const sink = recorder();
    await session.built.submit({ submitter: sink });
    expect(sink.sent).toHaveLength(1);
    expect(resolveTxHash(sink.sent[0]!)).toBe(bodyHash);
  });

  it("B refuses a body that pays something else", async () => {
    const session = await f.treasury.buildSpend({ payer: f.a.wallet, ...intent() });
    await expectCode(
      f.treasury.reviewSpend(session.partialTx, { ...intent(), payoutLovelace: 4n * ADA }),
      "INTENT_MISMATCH",
    );
    await expectCode(
      f.treasury.reviewSpend(session.partialTx, { ...intent(), payoutAddress: f.b.address }),
      "INTENT_MISMATCH",
    );
    await expectCode(
      f.treasury.reviewSpend(session.partialTx, { ...intent(), signers: [f.a.keyHash, f.c.keyHash] }),
      "INTENT_MISMATCH",
    );
  });

  it("if the body changes, both signatures are renewed", async () => {
    const first = await f.treasury.buildSpend({ payer: f.a.wallet, ...intent() });
    await first.signWith(f.a.wallet);
    const bOnFirst = await f.b.wallet.signTx(first.partialTx, true);

    // The spend changes (any change: amount, fee, inputs, validity, signers).
    const second = await f.treasury.buildSpend({ payer: f.a.wallet, ...intent(), payoutLovelace: 6n * ADA });
    expect(second.bodyHash).not.toBe(first.bodyHash);
    // Nothing carries over: both keys are missing on the new body ...
    expect(second.missing.sort()).toEqual([f.a.keyHash, f.b.keyHash].sort());
    // ... and the old signatures are refused, by the session and by Mesh.
    await expectCode(second.addSigned(bOnFirst), "BODY_CHANGED");
    await expect(second.built.addWitnesses(bOnFirst)).rejects.toMatchObject({
      code: "INVALID_WITNESS",
      details: { reason: "wrongBody" },
    });
    expect(second.missing).toHaveLength(2);

    await second.signWith(f.a.wallet);
    await second.addSigned(await f.b.wallet.signTx(second.partialTx, true));
    expect(second.complete).toBe(true);
    expect(resolveTxHash(second.built.signedTx!)).toBe(second.bodyHash);
  });
});

describe("Close (admin only, no quorum, no config read)", () => {
  it("builds with the admin alone and without the config reference input", async () => {
    const f = await fixture();
    const built = await f.treasury.buildCloseWallet(f.admin.wallet);
    expect(requiredSignersOf(built)).toEqual([f.admin.keyHash]);
    expect(built.referenceInputs).toHaveLength(0);
    // The NFT is burned: no output carries it any more.
    expect(built.outputs.some((o) => (o.value[f.scripts.walletUnit] ?? 0n) > 0n)).toBe(false);
  });

  it("the validator rejects a close authorized by a member instead of the admin", async () => {
    const f = await fixture();
    const parts = walletCloseParts({
      script: f.scripts.walletScript,
      walletTokenName: f.deployment.walletTokenName,
      walletUtxo: f.walletUtxo,
      admin: { kind: "key", hash: f.a.keyHash }, // not the parameterised admin
    });
    await expectScriptRejects(f.builder.build(parts, { payer: f.a.wallet }), f.scripts.walletHash);
  });

  it("the config cannot be closed while the wallet exists", async () => {
    const f = await fixture();
    await expect(f.treasury.buildCloseConfig(f.admin.wallet)).rejects.toBeInstanceOf(TreasuryError);
    await expectCode(f.treasury.buildCloseConfig(f.admin.wallet), "WALLET_STILL_OPEN");
  });
});

describe("CoSignSession", () => {
  it("is bound to the body hash it was created with", async () => {
    const f = await fixture();
    const session = await f.treasury.buildSpend({
      payer: f.a.wallet,
      signers: [f.a.keyHash, f.c.keyHash],
      payoutAddress: f.b.address,
      payoutLovelace: 3n * ADA,
    });
    expect(session).toBeInstanceOf(CoSignSession);
    expect(session.bodyHash).toBe(session.built.txHash);
    expect(session.complete).toBe(false);
  });
});
