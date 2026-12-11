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
  | "SUBMIT_FAILED";

/** A refusal by the adapter itself: nothing was sent to any chain. */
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
  private readonly failing: ReadonlySet<string>;
  private readonly address: string;

  constructor(options: { address?: string; failPaymentIds?: readonly string[] } = {}) {
    this.address = options.address ?? "mock:wallet:demo";
    this.failing = new Set(options.failPaymentIds ?? []);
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

  async submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    if (!tx.txId.startsWith("mock:") || !this.built.has(tx.txId)) {
      throw new AdapterError("UNKNOWN_TX", "the mock adapter only submits transactions it built", { txId: tx.txId });
    }
    if (tx.cbor !== MockCardanoAdapter.cborOf(tx.txId)) {
      throw new AdapterError("BODY_CHANGED", "signed mock transaction differs from the one built", { txId: tx.txId });
    }
    this.submitted.add(tx.txId);
    return { txRef: tx.txId, status: "submitted" };
  }

  async confirm(txRef: string): Promise<{ txRef: string; status: "confirmed" | "failed" }> {
    const request = this.built.get(txRef);
    if (!this.submitted.has(txRef) || request === undefined) return { txRef, status: "failed" };
    return { txRef, status: this.failing.has(request.paymentId) ? "failed" : "confirmed" };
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
  /** Inject a builder with fixed params to build offline (tests). */
  treasury?: Treasury;
};

/**
 * Advance and settlement as treasury payouts. The engine behind
 * PreprodCardanoAdapter; also run against a devnet in the E2E test.
 *
 * Signatures: `buildX` returns the body with the payer's needs (`cbor` is
 * unsigned). Each signer signs that exact `cbor` (CIP-30
 * `signTx(cbor, true)`), `collectSignatures` puts the witnesses together, and
 * `submit` takes the result. If anything about the payment changes, build
 * again: the new body has a new txId and every signer signs again.
 */
export class TreasuryPaymentAdapter {
  readonly networkName: string;
  readonly networkMagic: number;
  readonly treasury: Treasury;

  private readonly input: TreasuryPaymentAdapterInput;
  private readonly sessions = new Map<string, { session: CoSignSession; request: PaymentRequest }>();
  private connected?: string;

  constructor(input: TreasuryPaymentAdapterInput) {
    this.input = input;
    this.networkName = input.expected.networkName;
    this.networkMagic = input.expected.networkMagic;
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

  /**
   * Every key that must sign `txId`: the policy's signers (required signers
   * the validator counts) and the payer's input keys.
   */
  requiredSignersOf(txId: string): string[] {
    return this.sessionOf(txId).session.built.signers.keys.map((k) => k.keyHash);
  }

  /**
   * Submit after checking, without sending anything otherwise: the body is
   * the one built for `txId` (`BODY_CHANGED`), and every required signer's
   * witness verifies against it (`MISSING_SIGNATURES`). The node still runs
   * the validator: this is a pre-flight, not the guarantee.
   */
  async submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    this.assertConnected();
    if (tx.txId.startsWith("mock:")) {
      throw new AdapterError("MOCK_TX_REJECTED", "a mock transaction cannot be submitted to a real network");
    }
    const { session } = this.sessionOf(tx.txId);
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
    const signed = new Set(await signedKeyHashes(tx.cbor));
    const missing = this.requiredSignersOf(tx.txId).filter((k) => !signed.has(k));
    if (missing.length > 0) {
      throw new AdapterError("MISSING_SIGNATURES", "required signers have not signed; nothing was sent", { missing });
    }
    await session.addSigned(tx.cbor);
    try {
      await session.submit();
    } catch (err) {
      throw new AdapterError("SUBMIT_FAILED", "the network refused the transaction", { cause: String(err) });
    }
    return { txRef: session.bodyHash, status: "submitted" };
  }

  /**
   * Wait for the chain: `confirmed` once the provider reports the transaction
   * in a block with its scripts valid; `failed` if it reports it with
   * `validContract: false` (collateral taken) or has not seen it within
   * `confirmTimeoutMs`. A `failed` after the timeout means "not observed",
   * not "rejected": the UI keeps the payment `submitted` and may call again.
   * Spec §8: no settlement is declared before `confirmed`.
   */
  async confirm(txRef: string): Promise<{ txRef: string; status: "confirmed" | "failed"; blockHeight?: number }> {
    if (txRef.startsWith("mock:")) return { txRef, status: "failed" };
    const deadline = Date.now() + (this.input.confirmTimeoutMs ?? 120_000);
    for (;;) {
      try {
        const info = await this.input.provider.fetchTxInfo(txRef);
        if ((info as { validContract?: boolean }).validContract === false) return { txRef, status: "failed" };
        return { txRef, status: "confirmed", ...(info.blockHeight !== undefined ? { blockHeight: info.blockHeight } : {}) };
      } catch {
        // not seen yet
      }
      if (Date.now() >= deadline) return { txRef, status: "failed" };
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  private async build(input: PaymentRequest, kind: PaymentRequest["kind"]): Promise<UnsignedTx> {
    this.assertConnected();
    const { lovelace } = validatePaymentRequest(input, kind);
    const signers = [...this.input.signers[kind]];
    try {
      const session = await this.treasury.buildSpend({
        payer: this.input.wallet,
        signers,
        payoutAddress: input.destination,
        payoutLovelace: lovelace,
        memo: paymentMemo(input),
      });
      this.sessions.set(session.bodyHash, { session, request: { ...input } });
      return { txId: session.bodyHash, cbor: session.partialTx };
    } catch (err) {
      if (err instanceof TreasuryError) throw err;
      throw new AdapterError("INVALID_REQUEST", "the payment could not be built", { cause: String(err) });
    }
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

function toBech32(address: string): string {
  if (/^[0-9a-fA-F]+$/.test(address)) {
    return core.Address.fromBytes(address as never).toBech32();
  }
  return address;
}
