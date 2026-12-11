import { existsSync, readFileSync } from "node:fs";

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
import { SETTINGS_TOKEN_NAME, settingsDatumToData, walletConfigToData, walletDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  type CardanoAdapter,
  collectSignatures,
  MockCardanoAdapter,
  type PaymentRequest,
  paymentMemo,
  PreprodCardanoAdapter,
  readPaymentMemo,
  tAdaToLovelace,
  TreasuryPaymentAdapter,
} from "./cardano-adapter.js";
import { paymentKeyHashOf, Treasury, type TreasuryDeployment, treasuryScripts, TREASURY_TOKEN_NAME } from "./treasury.js";

// Offline tests of the Cardano adapter (spec/latitud49-sur.md §8).
//
//   • Mock: the fixture's txRefs and the built → submitted → confirmed flow.
//   • Preprod: the real treasury payouts, built and evaluated locally against
//     the contracts-library validators with fixed protocol parameters; the
//     provider is in memory and "submitting" only records the bytes. These
//     tests are NOT Preprod evidence: that needs the network (evidence/).

const FIXTURE = new URL("../../spec/fixtures/tr-demo-001.v1.json", import.meta.url);
const H = (n: number) => n.toString(16).padStart(64, "0");
const ADA = 1_000_000n;
const DIGEST = `sha256:${"ab".repeat(32)}` as const;

function request(kind: PaymentRequest["kind"], overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    tripId: "TRIP-DEMO-001",
    paymentId: kind === "advance" ? "PAY-ADV-DEMO-001" : "PAY-SET-DEMO-001",
    kind,
    amountTAda: kind === "advance" ? "30.000000" : "70.000000",
    asset: "tADA",
    destination: "mock:carrier",
    evidenceDigest: DIGEST,
    counterpartyId: "CARRIER-DEMO-001",
    ...overrides,
  };
}

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

describe("amounts", () => {
  it("parses decimal tADA strings exactly", () => {
    expect(tAdaToLovelace("30.000000")).toBe(30n * ADA);
    expect(tAdaToLovelace("70")).toBe(70n * ADA);
    expect(tAdaToLovelace("0.000001")).toBe(1n);
    expect(tAdaToLovelace("1.5")).toBe(1_500_000n);
  });

  it("refuses anything else", () => {
    for (const bad of ["", "-1", "1e3", "1.0000001", "01", "1,5", " 1", "30.000000 "]) {
      expect(() => tAdaToLovelace(bad), bad).toThrow(/INVALID_REQUEST/);
    }
  });
});

describe("MockCardanoAdapter", () => {
  it("never claims Preprod", async () => {
    const mock: CardanoAdapter = new MockCardanoAdapter();
    expect([mock.mode, mock.networkName, mock.networkMagic]).toEqual(["mock", "mock", null]);
    expect(await mock.connect()).toMatchObject({ networkName: "mock", networkMagic: null });
  });

  it.skipIf(!existsSync(FIXTURE))("produces the shared fixture's txRefs and statuses", async () => {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf-8"));
    const mock = new MockCardanoAdapter();
    for (const kind of ["advance", "settlement"] as const) {
      const p = fixture.payments[kind];
      const req = request(kind, { tripId: p.tripId, paymentId: p.paymentId, amountTAda: p.amountTAda, asset: p.asset });
      const unsigned = kind === "advance" ? await mock.buildAdvance(req) : await mock.buildSettlement(req);
      expect(unsigned.txId).toBe(p.txRef);
      const sent = await mock.submit(unsigned);
      expect(sent).toEqual({ txRef: p.txRef, status: "submitted" });
      expect((await mock.confirm(sent.txRef)).status).toBe(p.status);
      expect(p.mode).toBe(mock.mode);
      expect(p.networkMagic).toBe(mock.networkMagic);
    }
  });

  it("validates requests like the real adapter", async () => {
    const mock = new MockCardanoAdapter();
    await expectCode(mock.buildAdvance(request("settlement")), "WRONG_KIND");
    await expectCode(mock.buildAdvance(request("advance", { amountTAda: "30.5.0" })), "INVALID_REQUEST");
    await expectCode(mock.buildAdvance(request("advance", { amountTAda: "0" })), "INVALID_REQUEST");
    await expectCode(mock.buildAdvance(request("advance", { evidenceDigest: "sha256:XYZ" as never })), "INVALID_REQUEST");
    await expectCode(mock.buildAdvance(request("advance", { asset: "ADA" as never })), "INVALID_REQUEST");
  });

  it("keeps submitted apart from confirmed, and refuses what it did not build", async () => {
    const mock = new MockCardanoAdapter({ failPaymentIds: ["PAY-SET-DEMO-001"] });
    const adv = await mock.buildAdvance(request("advance"));
    expect((await mock.confirm(adv.txId)).status).toBe("failed"); // built, never submitted
    await expectCode(mock.submit({ txId: "mock:advance:X:Y", cbor: "" }), "UNKNOWN_TX");
    await expectCode(mock.submit({ ...adv, cbor: "tampered" }), "BODY_CHANGED");
    const set = await mock.buildSettlement(request("settlement"));
    await mock.submit(set);
    expect((await mock.confirm(set.txId)).status).toBe("failed");
  });
});

// ───────────────────────────── treasury-backed ─────────────────────────────

type Actor = { wallet: MeshWallet; address: string; keyHash: string };

async function actor(fetcher: OfflineFetcher): Promise<Actor> {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({ networkId: 0, fetcher, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { wallet, address, keyHash: paymentKeyHashOf(address) };
}

/**
 * Treasury 2-of-3 {producer, reviewer, consignee} holding 150 tADA. Advance
 * needs producer + reviewer, settlement producer + consignee (the app's
 * policy; the validator only counts 2 of the 3). The producer's wallet is
 * the connected one: it pays fees and is a signer of both.
 */
async function setup(options: { magic?: number | (() => Promise<number>) } = {}) {
  const fetcher = new OfflineFetcher("preprod");
  const [producer, reviewer, consignee, carrier, admin] = [
    await actor(fetcher),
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
  const members = [producer.keyHash, reviewer.keyHash, consignee.keyHash];
  const utxos: UTxO[] = [
    {
      input: { txHash: H(3), outputIndex: 0 },
      output: {
        address: scripts.configAddress,
        amount: [
          { unit: "lovelace", quantity: "3000000" },
          { unit: scripts.configPolicyId + SETTINGS_TOKEN_NAME, quantity: "1" },
        ],
        plutusData: serializeData(
          settingsDatumToData({ current: walletConfigToData({ members, threshold: 2 }), next: null, nextApply: null }),
          "Mesh",
        ),
      },
    },
    {
      input: { txHash: H(4), outputIndex: 0 },
      output: {
        address: scripts.walletAddress,
        amount: [
          { unit: "lovelace", quantity: (150n * ADA).toString() },
          { unit: scripts.walletUnit, quantity: "1" },
        ],
        plutusData: serializeData(walletDatumToData({ spenders: [], depositors: [] }), "Mesh"),
      },
    },
    {
      input: { txHash: H(10), outputIndex: 0 },
      output: { address: producer.address, amount: [{ unit: "lovelace", quantity: (100n * ADA).toString() }] },
    },
  ];
  fetcher.addUTxOs(utxos);
  const sent: string[] = [];
  const chain = Object.assign(fetcher, {
    submitTx: async (tx: string) => (sent.push(tx), resolveTxHash(tx)),
  });
  const builder = new TxBuilder({
    network: "preprod",
    provider: chain,
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  });
  const treasury = new Treasury({ provider: chain, network: "preprod", deployment, builder });
  const magic = options.magic ?? 1;
  const adapter = new PreprodCardanoAdapter({
    provider: chain,
    deployment,
    wallet: producer.wallet,
    signers: {
      advance: [producer.keyHash, reviewer.keyHash],
      settlement: [producer.keyHash, consignee.keyHash],
    },
    treasury,
    confirmTimeoutMs: 0,
    fetchNetworkMagic: typeof magic === "function" ? magic : async () => magic,
  });
  const req = (kind: PaymentRequest["kind"], o: Partial<PaymentRequest> = {}) =>
    request(kind, { destination: carrier.address, ...o });
  return { adapter, producer, reviewer, consignee, carrier, admin, deployment, scripts, sent, req, chain, treasury };
}

/** What a CIP-30 wallet returns for `signTx(cbor, true)`: a witness set. */
const witnessOf = (a: Actor, cbor: string) => a.wallet.signTx(cbor, true, false);

describe("PreprodCardanoAdapter: network", () => {
  it("is Preprod by type, and verifies it before doing anything", async () => {
    const f = await setup();
    expect([f.adapter.mode, f.adapter.networkName, f.adapter.networkMagic]).toEqual(["preprod", "preprod", 1]);
    await expectCode(f.adapter.buildAdvance(f.req("advance")), "NOT_CONNECTED");
    expect(await f.adapter.connect()).toEqual({ address: f.producer.address, networkName: "preprod", networkMagic: 1 });
  });

  it("refuses another testnet even though its network id is 0 too", async () => {
    for (const magic of [2, 42]) {
      const f = await setup({ magic }); // Preview, a Yaci devnet
      await expectCode(f.adapter.connect(), "WRONG_NETWORK");
      await expectCode(f.adapter.buildAdvance(f.req("advance")), "NOT_CONNECTED");
    }
    const unknown = await setup({ magic: async () => Promise.reject(new Error("no /genesis")) });
    await expectCode(unknown.adapter.connect(), "WRONG_NETWORK");
  });
});

describe("PreprodCardanoAdapter: payments", () => {
  it("builds the advance as a treasury payout bound to the trip and evidence", async () => {
    const f = await setup();
    await f.adapter.connect();
    const unsigned = await f.adapter.buildAdvance(f.req("advance"));
    expect(resolveTxHash(unsigned.cbor)).toBe(unsigned.txId);
    expect(readPaymentMemo(unsigned.cbor)).toEqual(paymentMemo(f.req("advance")));

    const built = await f.treasury.reviewSpend(unsigned.cbor, {
      payoutAddress: f.carrier.address,
      payoutLovelace: 30n * ADA,
      signers: [f.producer.keyHash, f.reviewer.keyHash],
    });
    expect(built.txHash).toBe(unsigned.txId);
    expect(f.adapter.engine.requestOf(unsigned.txId)).toEqual(f.req("advance"));
    expect(new Set(f.adapter.engine.requiredSignersOf(unsigned.txId))).toEqual(
      new Set([f.producer.keyHash, f.reviewer.keyHash]),
    );
  });

  it("collects two signatures over the same body and submits it once", async () => {
    const f = await setup();
    await f.adapter.connect();
    const unsigned = await f.adapter.buildSettlement(f.req("settlement"));
    const signed = await collectSignatures(
      unsigned,
      await witnessOf(f.producer, unsigned.cbor),
      await witnessOf(f.consignee, unsigned.cbor),
    );
    expect(signed.txId).toBe(unsigned.txId);
    expect(resolveTxHash(signed.cbor)).toBe(unsigned.txId); // signing did not touch the body

    expect(await f.adapter.submit(signed)).toEqual({ txRef: unsigned.txId, status: "submitted" });
    expect(f.sent).toHaveLength(1);
    expect(resolveTxHash(f.sent[0]!)).toBe(unsigned.txId);
  });

  it("refuses a submission with one of two signatures, sending nothing", async () => {
    const f = await setup();
    await f.adapter.connect();
    const unsigned = await f.adapter.buildAdvance(f.req("advance"));
    const onlyProducer = await collectSignatures(unsigned, await witnessOf(f.producer, unsigned.cbor));
    await expect(f.adapter.submit(onlyProducer)).rejects.toMatchObject({
      code: "MISSING_SIGNATURES",
      details: { missing: [f.reviewer.keyHash] },
    });
    expect(f.sent).toHaveLength(0);
  });

  it("refuses the wrong pair at the app (consignee cannot co-sign an advance)", async () => {
    const f = await setup();
    await f.adapter.connect();
    const unsigned = await f.adapter.buildAdvance(f.req("advance"));
    const wrongPair = await collectSignatures(
      unsigned,
      await witnessOf(f.producer, unsigned.cbor),
      await witnessOf(f.consignee, unsigned.cbor),
    );
    await expectCode(f.adapter.submit(wrongPair), "MISSING_SIGNATURES");
    expect(f.sent).toHaveLength(0);
  });

  it("renews both signatures when the body changes", async () => {
    const f = await setup();
    await f.adapter.connect();
    const first = await f.adapter.buildAdvance(f.req("advance"));
    const producerOld = await witnessOf(f.producer, first.cbor);
    const reviewerOld = await witnessOf(f.reviewer, first.cbor);

    // The amount is corrected: a new body, a new txId.
    const second = await f.adapter.buildAdvance(f.req("advance", { amountTAda: "29.500000" }));
    expect(second.txId).not.toBe(first.txId);

    // Old signatures do not verify against the new body.
    await expectCode(collectSignatures(second, producerOld, reviewerOld), "BODY_CHANGED");
    // The old body signed, submitted under the new txId: refused.
    const oldSigned = await collectSignatures(first, producerOld, reviewerOld);
    await expectCode(f.adapter.submit({ txId: second.txId, cbor: oldSigned.cbor }), "BODY_CHANGED");
    expect(f.sent).toHaveLength(0);

    // Both sign the new body: accepted.
    const renewed = await collectSignatures(
      second,
      await witnessOf(f.producer, second.cbor),
      await witnessOf(f.reviewer, second.cbor),
    );
    expect((await f.adapter.submit(renewed)).txRef).toBe(second.txId);
    expect(f.sent).toHaveLength(1);
  });

  it("refuses mock transactions and transactions it did not build", async () => {
    const f = await setup();
    await f.adapter.connect();
    await expectCode(f.adapter.submit({ txId: "mock:advance:TRIP-DEMO-001:PAY-ADV-DEMO-001", cbor: "" }), "MOCK_TX_REJECTED");
    await expectCode(f.adapter.submit({ txId: H(9), cbor: "00" }), "UNKNOWN_TX");
    expect((await f.adapter.confirm("mock:advance:TRIP-DEMO-001:PAY-ADV-DEMO-001")).status).toBe("failed");
  });

  it("applies the treasury pre-flight (a 1-signer policy never builds)", async () => {
    const f = await setup();
    const engine = new TreasuryPaymentAdapter({
      provider: f.chain,
      network: "preprod",
      expected: { networkName: "preprod", networkMagic: 1 },
      fetchNetworkMagic: async () => 1,
      deployment: f.deployment,
      wallet: f.producer.wallet,
      signers: { advance: [f.producer.keyHash], settlement: [f.producer.keyHash] },
      treasury: f.treasury,
    });
    await engine.connect();
    await expectCode(engine.buildAdvance(f.req("advance")), "THRESHOLD_NOT_MET");
  });

  it("reports confirmed only when the provider shows the transaction in a block", async () => {
    const f = await setup();
    const infos: Record<string, unknown> = {
      [H(20)]: { hash: H(20), blockHeight: 1234 },
      [H(21)]: { hash: H(21), blockHeight: 1235, validContract: false },
    };
    Object.assign(f.chain, {
      fetchTxInfo: async (hash: string) => {
        if (!(hash in infos)) throw new Error("not found");
        return infos[hash];
      },
    });
    expect(await f.adapter.confirm(H(20))).toEqual({ txRef: H(20), status: "confirmed", blockHeight: 1234 });
    expect((await f.adapter.confirm(H(21))).status).toBe("failed");
    expect((await f.adapter.confirm(H(22))).status).toBe("failed");
  });
});
