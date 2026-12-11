import {
  addWitnesses,
  core,
  type NetworkInput,
  resolveTxHash,
  signedKeyHashes,
  type TxWallet,
} from "@meshsdk/core";

import type { GiftCardProvider } from "./contract.js";
import { type CoSignSession, Treasury, TreasuryError, type TreasuryDeployment } from "./treasury.js";

// Cardano adapter for Latitud 49 Sur, as specified in
// spec/latitud49-sur.md §8 (spec v1.0.0). The types below are that
// interface, copied without change: the UI (OpenCode) builds against them.
// Do not change them here without agreeing a new spec version.
//
// Two implementations:
//
//   • MockCardanoAdapter — `mode: "mock"`. No chain. txRefs are
//     `mock:<kind>:<tripId>:<paymentId>`, the shape the shared fixture uses.
//     Never evidence of anything on Preprod.
//   • PreprodCardanoAdapter — `mode: "preprod"`. Advance and settlement are
//     payouts from the M-of-N treasury (contracts-library Smart Wallet +
//     Settings, see ./treasury.ts and spec/treasury.md). It refuses to work
//     until it has observed network magic 1 from the chain provider:
//     `getNetworkId() === 0` alone does not tell Preprod from Preview or a
//     devnet (spec §8, decision D-002).
//
// The engine behind PreprodCardanoAdapter, TreasuryPaymentAdapter, is the
// same code bound to any test network: the devnet E2E runs it against Yaci.
// It is not a CardanoAdapter, because the interface only admits "preprod"
// and "mock" as network names.

// ───────────────────────── spec §7–§8 types (verbatim) ─────────────────────────

export type Sha256Digest = `sha256:${string}`;

export type PaymentStatus = "pending" | "signed" | "submitted" | "confirmed" | "failed";

export interface PaymentRequest {
  tripId: string;
  paymentId: string;
  kind: "advance" | "settlement";
  amountTAda: string;
  asset: "tADA";
  destination: string;
  evidenceDigest: Sha256Digest;
  counterpartyId: string;
}

export interface UnsignedTx {
  txId: string;
  cbor: string;
}

export interface SignedTx {
  txId: string;
  cbor: string;
}

export interface CardanoAdapter {
  readonly mode: "preprod" | "mock";
  readonly networkName: "preprod" | "mock";
  readonly networkMagic: 1 | null;

  connect(): Promise<{
    address: string;
    networkName: "preprod" | "mock";
    networkMagic: 1 | null;
  }>;

  buildAdvance(input: PaymentRequest): Promise<UnsignedTx>;
  buildSettlement(input: PaymentRequest): Promise<UnsignedTx>;

  submit(tx: SignedTx): Promise<{
    txRef: string;
    status: "submitted";
  }>;

  confirm(txRef: string): Promise<{
    txRef: string;
    status: "confirmed" | "failed";
    blockHeight?: number;
  }>;
}

// ───────────────────────────── shared validation ─────────────────────────────

export type AdapterErrorCode =
  | "INVALID_REQUEST"
  | "WRONG_KIND"
  | "NOT_CONNECTED"
  | "WRONG_NETWORK"
  | "UNKNOWN_TX"
  | "BODY_CHANGED"
  | "MISSING_SIGNATURES"
  | "MOCK_TX_REJECTED"
  | "SUBMIT_FAILED"
  | "PENDING"
  | "PAYMENT_PENDING"
  | "ALREADY_PAID"
  | "SUPERSEDED";

/**
 * A refusal by the adapter itself: nothing was sent to any chain. Except
 * `PENDING` (from `confirm`): the transaction was sent and is not observed
 * yet; it is neither confirmed nor failed, so keep the payment `submitted`.
 */
export class AdapterError extends Error {
  readonly code: AdapterErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: AdapterErrorCode, message: string, details?: Record<string, unknown>) {
    super(`${code}: ${message}`);
    this.name = "AdapterError";
    this.code = code;
    this.details = details;
  }
}

const LOVELACE_PER_TADA = 1_000_000n;
const AMOUNT_RE = /^(0|[1-9]\d*)(\.\d{1,6})?$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

/** "30.000000" → 30_000_000n. Decimal strings only (spec §7): no floats. */
export function tAdaToLovelace(amountTAda: string): bigint {
  const m = AMOUNT_RE.exec(amountTAda);
  if (m === null) {
    throw new AdapterError("INVALID_REQUEST", "amountTAda must be a decimal string with at most 6 decimals", {
      amountTAda,
    });
  }
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? ".").slice(1).padEnd(6, "0"));
  return whole * LOVELACE_PER_TADA + frac;
}

/** The checks every implementation runs before building anything. */
export function validatePaymentRequest(
  input: PaymentRequest,
  kind: PaymentRequest["kind"],
): { lovelace: bigint } {
  if (input.kind !== kind) {
    throw new AdapterError("WRONG_KIND", `build${kind === "advance" ? "Advance" : "Settlement"} got kind "${input.kind}"`);
  }
  if (input.asset !== "tADA") {
    throw new AdapterError("INVALID_REQUEST", `asset must be "tADA"`, { asset: input.asset });
  }
  for (const field of ["tripId", "paymentId", "counterpartyId"] as const) {
    if (!ID_RE.test(input[field])) {
      throw new AdapterError("INVALID_REQUEST", `${field} must be a short identifier`, { [field]: input[field] });
    }
  }
  if (!DIGEST_RE.test(input.evidenceDigest)) {
    throw new AdapterError("INVALID_REQUEST", "evidenceDigest must be sha256:<64 lowercase hex>");
  }
  if (typeof input.destination !== "string" || input.destination.length === 0) {
    throw new AdapterError("INVALID_REQUEST", "destination is required");
  }
  const lovelace = tAdaToLovelace(input.amountTAda);
  if (lovelace <= 0n) throw new AdapterError("INVALID_REQUEST", "amountTAda must be positive");
  return { lovelace };
}

/**
 * The CIP-20 message (label 674) a payment carries. It binds the transaction
 * to the trip, the payment and the evidence digest; its hash is in the body,
 * so every signature covers it. Synthetic identifiers and a digest only:
 * public chain data, never personal data.
 */
export function paymentMemo(input: PaymentRequest): string[] {
  // One field per line: CIP-20 lines are at most 64 bytes, identifiers at
  // most 48 characters (validatePaymentRequest), the digest is 64 hex.
  return [
    "latitud49.payment.v1",
    `kind ${input.kind}`,
    `trip ${input.tripId}`,
    `payment ${input.paymentId}`,
    `to ${input.counterpartyId}`,
    "evidence sha256",
    input.evidenceDigest.slice("sha256:".length),
  ];
}

/** The CIP-20 message lines of a transaction (CBOR hex), if any. */
export function readPaymentMemo(txCbor: string): string[] | undefined {
  const tx = core.deserializeTx(txCbor);
  const entry = tx.auxiliaryData()?.metadata()?.metadata()?.get(674n);
  if (entry === undefined) return undefined;
  const value = core.fromCardanoMetadatum(entry) as unknown;
  const msg = value instanceof Map ? value.get("msg") : (value as { msg?: unknown } | undefined)?.msg;
  return Array.isArray(msg) && msg.every((l) => typeof l === "string") ? (msg as string[]) : undefined;
}

// ───────────────────────────────── mock ─────────────────────────────────

/**
 * `mode: "mock"`: the same state machine as the real adapter
 * (built → submitted → confirmed) with nothing on any chain. Its txRefs are
 * `mock:<kind>:<tripId>:<paymentId>`, matching the shared fixture
 * (spec/fixtures/tr-demo-001.v1.json). It refuses a "signed" transaction that
 * is not one it built, so the UI's flow is exercised, not bypassed.
 */
export class MockCardanoAdapter implements CardanoAdapter {
  readonly mode = "mock" as const;
  readonly networkName = "mock" as const;
  readonly networkMagic = null;

  private readonly built = new Map<string, PaymentRequest>();
  private readonly submitted = new Set<string>();
  private readonly confirmed = new Set<string>();
  private readonly failing: ReadonlySet<string>;
  private readonly pending: ReadonlySet<string>;
  private readonly address: string;
  /** How many times each txRef reached the (mock) network: never more than once. */
  readonly sends = new Map<string, number>();

  constructor(
    options: {
      address?: string;
      /** These payments confirm as `failed`. */
      failPaymentIds?: readonly string[];
      /** These payments stay pending: `confirm` throws `PENDING`. */
      pendingPaymentIds?: readonly string[];
    } = {},
  ) {
    this.address = options.address ?? "mock:wallet:demo";
    this.failing = new Set(options.failPaymentIds ?? []);
    this.pending = new Set(options.pendingPaymentIds ?? []);
  }

  async connect() {
    return { address: this.address, networkName: this.networkName, networkMagic: this.networkMagic };
  }

  async buildAdvance(input: PaymentRequest): Promise<UnsignedTx> {
    return this.build(input, "advance");
  }

  async buildSettlement(input: PaymentRequest): Promise<UnsignedTx> {
    return this.build(input, "settlement");
  }

  /** Idempotent, like the real adapter: a retry of a sent txRef sends nothing again. */
  async submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    if (!tx.txId.startsWith("mock:") || !this.built.has(tx.txId)) {
      throw new AdapterError("UNKNOWN_TX", "the mock adapter only submits transactions it built", { txId: tx.txId });
    }
    if (tx.cbor !== MockCardanoAdapter.cborOf(tx.txId)) {
      throw new AdapterError("BODY_CHANGED", "signed mock transaction differs from the one built", { txId: tx.txId });
    }
    if (!this.submitted.has(tx.txId)) {
      this.submitted.add(tx.txId);
      this.sends.set(tx.txId, (this.sends.get(tx.txId) ?? 0) + 1);
    }
    return { txRef: tx.txId, status: "submitted" };
  }

  async confirm(txRef: string): Promise<{ txRef: string; status: "confirmed" | "failed" }> {
    const request = this.built.get(txRef);
    if (!this.submitted.has(txRef) || request === undefined) return { txRef, status: "failed" };
    if (this.pending.has(request.paymentId)) {
      throw new AdapterError("PENDING", "mock: sent and not observed yet", { txRef });
    }
    if (this.failing.has(request.paymentId)) return { txRef, status: "failed" };
    this.confirmed.add(txRef);
    return { txRef, status: "confirmed" };
  }

  /** `mock:<kind>:<tripId>:<paymentId>`: the fixture's txRef shape. */
  static txRefOf(input: Pick<PaymentRequest, "kind" | "tripId" | "paymentId">): string {
    return `mock:${input.kind}:${input.tripId}:${input.paymentId}`;
  }

  /** Not CBOR, on purpose: a mock body can never be mistaken for a transaction. */
  static cborOf(txId: string): string {
    return `${txId}:unsigned`;
  }

  private build(input: PaymentRequest, kind: PaymentRequest["kind"]): UnsignedTx {
    validatePaymentRequest(input, kind);
    const txId = MockCardanoAdapter.txRefOf(input);
    if (this.confirmed.has(txId)) {
      throw new AdapterError("ALREADY_PAID", "mock: this payment is confirmed", { paymentId: input.paymentId, txRef: txId });
    }
    if (this.submitted.has(txId) && !this.failing.has(input.paymentId)) {
      throw new AdapterError("PAYMENT_PENDING", "mock: this payment was sent; confirm it first", {
        paymentId: input.paymentId,
        txRef: txId,
      });
    }
    this.built.set(txId, { ...input });
    return { txId, cbor: MockCardanoAdapter.cborOf(txId) };
  }
}

// ──────────────────────────────── treasury ────────────────────────────────

/** Who must sign each kind of payment: payment key hashes of treasury members. */
export type PaymentSignerPolicy = {
  advance: readonly string[];
  settlement: readonly string[];
};

/**
 * What the adapter remembers about each payment (by `paymentId`), so that a
 * retry never pays twice. Plain JSON: persist it (e.g. localStorage) by
 * giving the adapter a `ledger`; the default lives in memory.
 */
export type PaymentRecord = {
  paymentId: string;
  kind: PaymentRequest["kind"];
  /** The body hash of the payment's current transaction. */
  txRef: string;
  /**
   * built: not handed to the provider yet · sending: handed to the provider,
   * no acknowledgement (the answer may have been lost) · sent: the provider
   * acknowledged it · confirmed: observed in a block · failed: conclusively
   * never lands (observed with failed scripts, or expired by the chain's own
   * clock with the hash still absent). Nothing else makes it failed.
   */
  state: "built" | "sending" | "sent" | "confirmed" | "failed";
  /** The treasury UTxO it spends (diagnostics; its absence proves nothing). */
  walletInput: { txHash: string; outputIndex: number };
  /** POSIX ms: the ledger refuses the body after this. */
  validUntil: number;
  blockHeight?: number;
};

export interface PaymentLedger {
  get(paymentId: string): PaymentRecord | undefined | Promise<PaymentRecord | undefined>;
  set(record: PaymentRecord): void | Promise<void>;
}

/** In-memory PaymentLedger (the default). */
export class MemoryPaymentLedger implements PaymentLedger {
  private readonly records = new Map<string, PaymentRecord>();
  get(paymentId: string) {
    const r = this.records.get(paymentId);
    return r === undefined ? undefined : { ...r };
  }
  set(record: PaymentRecord) {
    this.records.set(record.paymentId, { ...record });
  }
}

export type TreasuryPaymentAdapterInput = {
  provider: GiftCardProvider;
  network: NetworkInput;
  /** Network name and magic this adapter must observe before it builds. */
  expected: { networkName: string; networkMagic: number };
  /** Reads the chain's network magic (e.g. Blockfrost/Demeter `/genesis`). */
  fetchNetworkMagic: () => Promise<number>;
  deployment: TreasuryDeployment;
  /** The connected wallet: pays fees and collateral; a member that signs. */
  wallet: TxWallet;
  signers: PaymentSignerPolicy;
  /** How long `confirm` waits for the transaction to appear (default 120 s). */
  confirmTimeoutMs?: number;
  /**
   * How long a built payment stays valid (default 2 h, capped at half the
   * chain's forecast horizon): the time the signers have to sign and send
   * it. Past it, a payment never observed is `failed` for good and may be
   * built again.
   */
  paymentTtlMs?: number;
  /** Where payments are remembered (default: in memory). */
  ledger?: PaymentLedger;
  /** The chain's current POSIX time in ms (default: latest block, else the local clock). */
  chainTime?: () => Promise<number>;
  /** Inject a builder with fixed params to build offline (tests). */
  treasury?: Treasury;
};

/** Default validity of a payment: time for the signers to sign and send it. */
const DEFAULT_PAYMENT_TTL_MS = 2 * 60 * 60 * 1000;

/** Slack past a payment's validity before calling it expired (indexer lag). */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

type TxSeen = { seen: "confirmed"; blockHeight?: number } | { seen: "invalid" } | { seen: "no" };

/**
 * Advance and settlement as treasury payouts. The engine behind
 * PreprodCardanoAdapter; also run against a devnet in the E2E test.
 *
 * Signatures: `buildX` returns the body with the payer's needs (`cbor` is
 * unsigned). Each signer signs that exact `cbor` (CIP-30
 * `signTx(cbor, true)`), `collectSignatures` puts the witnesses together, and
 * `submit` takes the result. If anything about the payment changes, build
 * again: the new body has a new txId and every signer signs again.
 *
 * No double payment on retry: every payment is remembered by `paymentId`.
 * Before sending a transaction again, and before building a payment again,
 * the adapter looks up the SAME hash on chain. A payment sent but not yet
 * observed is pending: it cannot be built again until it is confirmed
 * (`ALREADY_PAID`) or can never land (expired past its validity, or its
 * treasury input spent by another transaction).
 */
export class TreasuryPaymentAdapter {
  readonly networkName: string;
  readonly networkMagic: number;
  readonly treasury: Treasury;

  private readonly input: TreasuryPaymentAdapterInput;
  private readonly ledger: PaymentLedger;
  private readonly sessions = new Map<string, { session: CoSignSession; request: PaymentRequest }>();
  private connected?: string;

  constructor(input: TreasuryPaymentAdapterInput) {
    this.input = input;
    this.networkName = input.expected.networkName;
    this.networkMagic = input.expected.networkMagic;
    this.ledger = input.ledger ?? new MemoryPaymentLedger();
    this.treasury =
      input.treasury ??
      new Treasury({ provider: input.provider, network: input.network, deployment: input.deployment });
  }

  /** Checks the chain's magic (and the wallet's network id), then returns the wallet's address. */
  async connect(): Promise<{ address: string; networkName: string; networkMagic: number }> {
    let magic: number;
    try {
      magic = await this.input.fetchNetworkMagic();
    } catch (err) {
      throw new AdapterError("WRONG_NETWORK", "could not read the network magic from the provider", {
        cause: String(err),
      });
    }
    if (magic !== this.networkMagic) {
      throw new AdapterError("WRONG_NETWORK", `expected ${this.networkName} (magic ${this.networkMagic}), provider reports magic ${magic}`, {
        expected: this.networkMagic,
        observed: magic,
      });
    }
    const wallet = this.input.wallet as {
      getNetworkId?: () => Promise<number>;
      getChangeAddress: () => Promise<string>;
    };
    if (wallet.getNetworkId !== undefined && (await wallet.getNetworkId()) !== 0) {
      throw new AdapterError("WRONG_NETWORK", "the wallet is not on a test network");
    }
    const address = toBech32(await wallet.getChangeAddress());
    this.connected = address;
    return { address, networkName: this.networkName, networkMagic: this.networkMagic };
  }

  async buildAdvance(input: PaymentRequest): Promise<UnsignedTx> {
    return this.build(input, "advance");
  }

  async buildSettlement(input: PaymentRequest): Promise<UnsignedTx> {
    return this.build(input, "settlement");
  }

  /** The payment a built txId stands for (for a co-signer's screen). */
  requestOf(txId: string): PaymentRequest | undefined {
    const entry = this.sessions.get(txId);
    return entry === undefined ? undefined : { ...entry.request };
  }

  /** What the adapter remembers about a payment. */
  async paymentRecord(paymentId: string): Promise<PaymentRecord | undefined> {
    return this.ledger.get(paymentId);
  }

  /**
   * Every key that must sign `txId`: the policy's signers (required signers
   * the validator counts) and the payer's input keys.
   */
  requiredSignersOf(txId: string): string[] {
    return this.sessionOf(txId).session.built.signers.keys.map((k) => k.keyHash);
  }

  /**
   * Submit after checking, without sending anything otherwise: the body is
   * the one built for `txId` (`BODY_CHANGED`), is the payment's current
   * transaction (`SUPERSEDED`), and every required signer's witness verifies
   * against it (`MISSING_SIGNATURES`). The node still runs the validator:
   * this is a pre-flight, not the guarantee.
   *
   * Retries never reach the provider twice for an acknowledged payment:
   * - the provider already acknowledged a transaction for this `paymentId`
   *   (`sent`/`confirmed`): the stored txRef is returned, nothing is sent and
   *   the provider is not called;
   * - an earlier attempt got no acknowledgement (`sending`): the same hash is
   *   looked up first; if absent, the SAME signed bytes are sent again (the
   *   same transaction cannot pay twice).
   */
  async submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    this.assertConnected();
    if (tx.txId.startsWith("mock:")) {
      throw new AdapterError("MOCK_TX_REJECTED", "a mock transaction cannot be submitted to a real network");
    }
    const { session, request } = this.sessionOf(tx.txId);
    const acked = await this.ledger.get(request.paymentId);
    if (acked !== undefined && (acked.state === "sent" || acked.state === "confirmed")) {
      return { txRef: acked.txRef, status: "submitted" };
    }
    let hash: string;
    try {
      hash = resolveTxHash(tx.cbor);
    } catch {
      throw new AdapterError("INVALID_REQUEST", "cbor is not a transaction");
    }
    if (hash !== tx.txId || hash !== session.bodyHash) {
      throw new AdapterError("BODY_CHANGED", "this transaction is not the body that was built; build again and collect every signature again", {
        expected: session.bodyHash,
        got: hash,
      });
    }
    const record = await this.ledger.get(request.paymentId);
    if (record === undefined || record.txRef !== tx.txId) {
      throw new AdapterError("SUPERSEDED", "the payment was built again; sign and send its current transaction", {
        paymentId: request.paymentId,
        current: record?.txRef,
      });
    }
    if (record.state === "failed") {
      throw new AdapterError("SUBMIT_FAILED", "this transaction can never land; build the payment again", {
        txRef: record.txRef,
      });
    }
    const signed = new Set(await signedKeyHashes(tx.cbor));
    const missing = this.requiredSignersOf(tx.txId).filter((k) => !signed.has(k));
    if (missing.length > 0) {
      throw new AdapterError("MISSING_SIGNATURES", "required signers have not signed; nothing was sent", { missing });
    }

    if (record.state === "sending") {
      // No acknowledgement last time: look the same hash up before sending again.
      const seen = await this.lookup(record.txRef);
      if (seen.seen === "confirmed") {
        await this.settle(record, seen);
        return { txRef: record.txRef, status: "submitted" };
      }
      if (seen.seen === "invalid") {
        await this.settle(record, seen);
        throw new AdapterError("SUBMIT_FAILED", "this transaction failed on chain; build the payment again", {
          txRef: record.txRef,
        });
      }
    }

    if (session.built.missing.length > 0) await session.addSigned(tx.cbor);
    // Recorded BEFORE sending: an error may hide a delivery.
    const sending: PaymentRecord = { ...record, state: "sending" };
    await this.ledger.set(sending);
    try {
      await session.submit();
    } catch (err) {
      const seen = await this.lookup(record.txRef);
      if (seen.seen === "confirmed") {
        await this.settle(sending, seen);
        return { txRef: record.txRef, status: "submitted" };
      }
      if (seen.seen === "invalid") await this.settle(sending, seen);
      throw new AdapterError("SUBMIT_FAILED", "the network did not take the transaction; retry submit (same hash is checked first)", {
        txRef: record.txRef,
        cause: causeText(err),
      });
    }
    await this.ledger.set({ ...sending, state: "sent" });
    return { txRef: session.bodyHash, status: "submitted" };
  }

  /**
   * Wait for the chain, up to `confirmTimeoutMs`:
   * - `confirmed` once the transaction is observed in a block, scripts valid;
   * - `failed` only on conclusive evidence: observed with
   *   `validContract: false`, or expired by the chain's own clock (validity
   *   plus margin) with the hash still absent. A treasury UTxO that is gone
   *   while the hash is not indexed yet is NOT evidence: it stays pending;
   * - otherwise it throws `AdapterError("PENDING")`: sent and not observed
   *   yet. The payment stays `submitted` (spec §8: no settlement before
   *   `confirmed`); call `confirm` again later. A pending payment cannot be
   *   built again, so a retry never pays twice.
   *
   * (The interface's `status` has no "pending" value; adding it is proposed
   * for spec 1.1.0 and not applied: see off-chain/API.md §7.)
   */
  async confirm(txRef: string): Promise<{ txRef: string; status: "confirmed" | "failed"; blockHeight?: number }> {
    if (txRef.startsWith("mock:")) return { txRef, status: "failed" };
    const record = await this.recordOf(txRef);
    const deadline = Date.now() + (this.input.confirmTimeoutMs ?? 120_000);
    for (;;) {
      const seen = await this.lookup(txRef);
      if (seen.seen === "confirmed") {
        if (record) await this.settle(record, seen);
        return { txRef, status: "confirmed", ...(seen.blockHeight !== undefined ? { blockHeight: seen.blockHeight } : {}) };
      }
      if (seen.seen === "invalid") {
        if (record) await this.settle(record, seen);
        return { txRef, status: "failed" };
      }
      if (record && (await this.expiredConclusively(record))) {
        await this.ledger.set({ ...record, state: "failed" });
        return { txRef, status: "failed" };
      }
      if (Date.now() >= deadline) {
        throw new AdapterError("PENDING", "sent and not observed on chain yet; keep it submitted and confirm again later", {
          txRef,
          validUntil: record?.validUntil,
        });
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  private async build(input: PaymentRequest, kind: PaymentRequest["kind"]): Promise<UnsignedTx> {
    this.assertConnected();
    const { lovelace } = validatePaymentRequest(input, kind);
    await this.assertNotPaid(input.paymentId);
    const signers = [...this.input.signers[kind]];
    const validUntil = (await this.now()) + (await this.ttlMs());
    let session: CoSignSession;
    try {
      session = await this.treasury.buildSpend({
        payer: this.input.wallet,
        signers,
        payoutAddress: input.destination,
        payoutLovelace: lovelace,
        memo: paymentMemo(input),
        validUntil,
      });
    } catch (err) {
      if (err instanceof TreasuryError) throw err;
      throw new AdapterError("INVALID_REQUEST", "the payment could not be built", { cause: String(err) });
    }
    const walletIn = session.built.inputs.find((u) =>
      Object.keys(u.value).some((unit) => unit === this.treasury.scripts.walletUnit),
    )!;
    this.sessions.set(session.bodyHash, { session, request: { ...input } });
    await this.ledger.set({
      paymentId: input.paymentId,
      kind,
      txRef: session.bodyHash,
      state: "built",
      walletInput: { txHash: walletIn.txHash, outputIndex: walletIn.outputIndex },
      validUntil,
    });
    return { txId: session.bodyHash, cbor: session.partialTx };
  }

  /**
   * Refuses to build a payment that is paid or may still be paid. A payment
   * sent before is looked up by its hash first, and is built again only on
   * conclusive evidence that it never lands.
   */
  private async assertNotPaid(paymentId: string): Promise<void> {
    const record = await this.ledger.get(paymentId);
    if (record === undefined || record.state === "built" || record.state === "failed") return;
    if (record.state === "sending" || record.state === "sent") {
      const seen = await this.lookup(record.txRef);
      if (seen.seen !== "no") {
        await this.settle(record, seen);
        if (seen.seen === "invalid") return;
      } else if (await this.expiredConclusively(record)) {
        await this.ledger.set({ ...record, state: "failed" });
        return;
      } else {
        throw new AdapterError("PAYMENT_PENDING", "this payment was sent and is not observed yet; confirm it before building it again", {
          paymentId,
          txRef: record.txRef,
          validUntil: record.validUntil,
        });
      }
    }
    const now = await this.ledger.get(paymentId);
    throw new AdapterError("ALREADY_PAID", "this payment is confirmed on chain", {
      paymentId,
      txRef: now?.txRef ?? record.txRef,
    });
  }

  /** The same hash, looked up on chain. */
  private async lookup(txRef: string): Promise<TxSeen> {
    try {
      const info = await this.input.provider.fetchTxInfo(txRef);
      if ((info as { validContract?: boolean }).validContract === false) return { seen: "invalid" };
      return { seen: "confirmed", ...(info.blockHeight !== undefined ? { blockHeight: info.blockHeight } : {}) };
    } catch {
      return { seen: "no" };
    }
  }

  private async settle(record: PaymentRecord, seen: TxSeen): Promise<void> {
    if (seen.seen === "confirmed") {
      await this.ledger.set({
        ...record,
        state: "confirmed",
        ...(seen.blockHeight !== undefined ? { blockHeight: seen.blockHeight } : {}),
      });
    } else if (seen.seen === "invalid") {
      await this.ledger.set({ ...record, state: "failed" });
    }
  }

  /**
   * Conclusive evidence that a transaction not on chain never will be: the
   * chain's own clock (injected `chainTime`, or the indexer's latest block)
   * is past its validity plus a margin, and the same hash is still absent.
   * Without a chain clock there is no conclusion. A spent treasury UTxO is
   * not evidence: the spender may be this very transaction, not indexed yet.
   */
  private async expiredConclusively(record: PaymentRecord): Promise<boolean> {
    const now = await this.chainNow();
    if (now === undefined || now <= record.validUntil + EXPIRY_MARGIN_MS) return false;
    return (await this.lookup(record.txRef)).seen === "no";
  }

  private async recordOf(txRef: string): Promise<PaymentRecord | undefined> {
    const entry = this.sessions.get(txRef);
    if (entry === undefined) return undefined;
    const record = await this.ledger.get(entry.request.paymentId);
    return record?.txRef === txRef ? record : undefined;
  }

  /**
   * How long a new payment stays valid: `paymentTtlMs` if given, else 2 h,
   * capped at half the chain's forecast horizon (3k/f slots, from
   * `/genesis`). A Plutus transaction whose upper bound lies past that
   * horizon is refused by the node (`PastHorizon`): ~36 h on Preprod, only
   * ~5 min on a Yaci devnet (k = 100, f = 1).
   */
  private async ttlMs(): Promise<number> {
    if (this.input.paymentTtlMs !== undefined) return this.input.paymentTtlMs;
    const preferred = DEFAULT_PAYMENT_TTL_MS;
    const get = (this.input.provider as { get?: (path: string) => Promise<Record<string, unknown>> }).get;
    if (typeof get !== "function") return preferred;
    try {
      const g = await get.call(this.input.provider, "genesis");
      const k = Number(g?.security_param);
      const f = Number(g?.active_slots_coefficient);
      const slotSeconds = Number(g?.slot_length ?? 1);
      if (!(k > 0 && f > 0 && slotSeconds > 0)) return preferred;
      const horizonMs = ((3 * k) / f) * slotSeconds * 1000;
      return Math.min(preferred, Math.floor(horizonMs / 2));
    } catch {
      return preferred;
    }
  }

  /** The chain's time, or undefined when no chain clock is available. */
  private async chainNow(): Promise<number | undefined> {
    if (this.input.chainTime) return this.input.chainTime();
    const get = (this.input.provider as { get?: (path: string) => Promise<{ time?: unknown }> }).get;
    if (typeof get !== "function") return undefined;
    try {
      const t = Number((await get.call(this.input.provider, "blocks/latest"))?.time);
      return Number.isFinite(t) && t > 0 ? t * 1000 : undefined;
    } catch {
      return undefined;
    }
  }

  /** Chain time if available, else the local clock (for setting validity only). */
  private async now(): Promise<number> {
    if (this.input.chainTime) return this.input.chainTime();
    const get = (this.input.provider as { get?: (path: string) => Promise<{ time?: unknown }> }).get;
    if (typeof get === "function") {
      try {
        const block = await get.call(this.input.provider, "blocks/latest");
        const t = Number(block?.time);
        if (Number.isFinite(t) && t > 0) return t * 1000;
      } catch {
        // fall back to the local clock
      }
    }
    return Date.now();
  }

  private sessionOf(txId: string) {
    const entry = this.sessions.get(txId);
    if (entry === undefined) {
      throw new AdapterError("UNKNOWN_TX", "this adapter did not build that transaction", { txId });
    }
    return entry;
  }

  private assertConnected() {
    if (this.connected === undefined) {
      throw new AdapterError("NOT_CONNECTED", "call connect() first: the network has not been verified");
    }
  }
}

/**
 * `mode: "preprod"`: TreasuryPaymentAdapter pinned to Preprod (magic 1).
 * `connect()` must succeed before anything is built or submitted.
 */
export class PreprodCardanoAdapter implements CardanoAdapter {
  readonly mode = "preprod" as const;
  readonly networkName = "preprod" as const;
  readonly networkMagic = 1 as const;
  readonly engine: TreasuryPaymentAdapter;

  constructor(input: Omit<TreasuryPaymentAdapterInput, "network" | "expected" | "fetchNetworkMagic"> & {
    fetchNetworkMagic?: () => Promise<number>;
  }) {
    this.engine = new TreasuryPaymentAdapter({
      ...input,
      network: "preprod",
      expected: { networkName: "preprod", networkMagic: 1 },
      fetchNetworkMagic: input.fetchNetworkMagic ?? (() => genesisMagic(input.provider)),
    });
  }

  async connect() {
    const { address } = await this.engine.connect();
    return { address, networkName: this.networkName, networkMagic: this.networkMagic };
  }

  buildAdvance(input: PaymentRequest) {
    return this.engine.buildAdvance(input);
  }

  buildSettlement(input: PaymentRequest) {
    return this.engine.buildSettlement(input);
  }

  submit(tx: SignedTx) {
    return this.engine.submit(tx);
  }

  confirm(txRef: string) {
    return this.engine.confirm(txRef);
  }
}

/**
 * Put signatures over one body together. `witnesses` are what each signer's
 * wallet returned for `tx.cbor` (CIP-30 `signTx(cbor, true)` witness sets, or
 * full signed transactions). Each witness must verify against this body;
 * a signature over another body is refused, never carried over.
 */
export async function collectSignatures(
  tx: UnsignedTx | SignedTx,
  ...witnesses: string[]
): Promise<SignedTx> {
  if (resolveTxHash(tx.cbor) !== tx.txId) {
    throw new AdapterError("BODY_CHANGED", "cbor does not match txId");
  }
  try {
    const cbor = await addWitnesses(tx.cbor, ...witnesses);
    return { txId: tx.txId, cbor };
  } catch (err) {
    throw new AdapterError("BODY_CHANGED", "a signature does not verify against this body; sign the current body again", {
      cause: String(err),
    });
  }
}

/** Network magic from a Blockfrost-compatible `/genesis` (Blockfrost, Demeter). */
export async function genesisMagic(provider: unknown): Promise<number> {
  const get = (provider as { get?: (path: string) => Promise<{ network_magic?: unknown }> }).get;
  if (typeof get !== "function") throw new Error("the provider cannot report its network magic");
  const genesis = await get.call(provider, "genesis");
  const magic = Number(genesis?.network_magic);
  if (!Number.isSafeInteger(magic)) throw new Error("the provider's genesis has no network_magic");
  return magic;
}

/** An error and its causes (and their details), as one string for diagnostics. */
function causeText(err: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  for (let e: unknown = err, depth = 0; e !== undefined && e !== null && depth < 5 && !seen.has(e); depth++) {
    seen.add(e);
    const x = e as { message?: unknown; details?: unknown; cause?: unknown };
    parts.push(typeof x.message === "string" ? x.message : String(e));
    if (x.details !== undefined) {
      try {
        parts.push(JSON.stringify(x.details));
      } catch {
        // not serialisable
      }
    }
    e = x.cause;
  }
  return parts.join(" | ").slice(0, 4000);
}

function toBech32(address: string): string {
  if (/^[0-9a-fA-F]+$/.test(address)) {
    return core.Address.fromBytes(address as never).toBech32();
  }
  return address;
}
