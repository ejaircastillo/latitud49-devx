import {
  type BuiltTx,
  deserializeAddress,
  message,
  validity,
  deserializeDatum,
  type NetworkInput,
  networkConfig,
  resolveScriptHash,
  resolveTxHash,
  stringToHex,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  applyParts,
  closeParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  walletCloseParts,
  walletConfigToData,
  walletDepositParts,
  walletMintParts,
  walletSpendParts,
} from "@contracts-library/meshjs";

import type { GiftCardProvider } from "./contract.js";
import { chainTime, PROPOSE_TTL_MS, type SettingsDeployment, settingsParams } from "./settings.js";

// Treasury: an M-of-N custody wallet built from two contracts-library
// contracts, both used as shipped (precompiled in @contracts-library/meshjs,
// NOT in this project's blueprint):
//
//   • Settings (`settings`, the untyped variant): holds the M-of-N
//     `WalletConfig { members, threshold }`. Its admin proposes and applies a
//     new config after `applyDelay`; the wallet reads it on every spend.
//   • Smart Wallet (`smart_wallet`): one NFT-identified UTxO. `Spend` needs
//     `threshold` of `members` as required signers; `Deposit` is open (no
//     depositor scripts); `Close` is the admin's alone.
//
// What the scripts enforce and what this module (the app) enforces is listed
// in ../../spec/treasury.md §4. In short, every check here is a PRE-FLIGHT:
// it refuses to build a transaction the chain would reject or that the
// signers did not agree to, but it protects nothing on its own. The chain's
// guarantees come only from the validators.
//
// Like ./contract.ts and ./settings.ts, this module has no Node-only
// dependencies.

/** Asset name (hex) of the treasury wallet's identifying NFT: "TREASURY". */
export const TREASURY_TOKEN_NAME = stringToHex("TREASURY");

/**
 * The app's minimum threshold. The validator accepts any `0 < threshold <=
 * members`; this project's policy is that no single key may move funds.
 */
export const MIN_TREASURY_THRESHOLD = 2;

/**
 * The contracts-library release this module was reviewed against, and the
 * hashes (unparameterised) of the two validators it uses, as that release's
 * package.json lists them. A test fails if the installed package differs.
 */
export const PINNED_CONTRACTS_LIBRARY = {
  version: "0.2.0",
  settings: "53144f7ba6c636513744648c13e9b737dba21c7b9a1045bbbeb9e12b",
  smartWallet: "7e9de60c16a77d08242052266ce1b71c3a2a6187a2f2841fc6d800d9",
} as const;

/**
 * Lovelace locked with the config Settings NFT. The library's default (1.5
 * ADA) is below the min-UTxO of a 3-member config, and a pending proposal
 * doubles the datum; the Settings validator never lets this amount decrease.
 */
export const CONFIG_UTXO_LOVELACE = 3_000_000n;

/** Lovelace the wallet UTxO keeps after a spend (NFT + inline datum). */
export const MIN_WALLET_LOVELACE = 2_000_000n;

export type TreasuryErrorCode =
  | "INVALID_CONFIG"
  | "NOT_A_MEMBER"
  | "DUPLICATE_SIGNER"
  | "THRESHOLD_NOT_MET"
  | "INVALID_AMOUNT"
  | "INSUFFICIENT_FUNDS"
  | "CONFIG_NOT_FOUND"
  | "WALLET_NOT_FOUND"
  | "BODY_CHANGED"
  | "INTENT_MISMATCH"
  | "SEED_REUSED"
  | "WALLET_STILL_OPEN";

/** An app-level refusal: nothing was built, signed or sent. */
export class TreasuryError extends Error {
  readonly code: TreasuryErrorCode;
  readonly details?: Record<string, unknown>;
  constructor(code: TreasuryErrorCode, message: string, details?: Record<string, unknown>) {
    super(`${code}: ${message}`);
    this.name = "TreasuryError";
    this.code = code;
    this.details = details;
  }
}

/** The M-of-N floor, as stored in the config Settings UTxO's `current`. */
export type TreasuryConfig = {
  /** Payment key hashes (56 hex chars) of the members. */
  members: string[];
  /** How many distinct members must sign a spend. */
  threshold: number;
};

/** Everything needed to re-derive a treasury. All of it is public chain data. */
export type TreasuryDeployment = {
  /** The Settings instance holding the `TreasuryConfig` (seed, admin key, delay). */
  config: SettingsDeployment;
  /** The smart wallet's one-shot seed. */
  walletSeed: { txHash: string; outputIndex: number };
  /** Payment key hash of the admin: mints, closes (and owns the config instance). */
  adminKeyHash: string;
  /** Asset name (hex) of the wallet NFT. */
  walletTokenName: string;
};

/** Scripts, hashes and addresses derived from a deployment (pure). */
export type TreasuryScripts = {
  configScript: ReturnType<typeof settingsScript>;
  configPolicyId: string;
  configAddress: string;
  walletScript: ReturnType<typeof smartWalletScript>;
  /** The wallet script hash: its NFT policy id and payment credential. */
  walletHash: string;
  walletAddress: string;
  /** Unit (policy id + asset name) of the wallet NFT. */
  walletUnit: string;
};

const KEY_HASH = /^[0-9a-f]{56}$/;

/**
 * App policy for a config: well-formed, DISTINCT member key hashes and
 * `minThreshold <= threshold <= members`. Stricter than the validator, which
 * silently collapses duplicates and accepts a threshold of 1.
 */
export function validateTreasuryConfig(
  config: TreasuryConfig,
  minThreshold = MIN_TREASURY_THRESHOLD,
): void {
  const { members, threshold } = config;
  const bad = members.filter((m) => !KEY_HASH.test(m));
  if (bad.length > 0) {
    throw new TreasuryError("INVALID_CONFIG", "members must be 28-byte key hashes in lower-case hex", { bad });
  }
  if (new Set(members).size !== members.length) {
    throw new TreasuryError("INVALID_CONFIG", "members must be distinct", { members });
  }
  if (!Number.isSafeInteger(threshold) || threshold < minThreshold || threshold > members.length) {
    throw new TreasuryError(
      "INVALID_CONFIG",
      `threshold must be an integer in [${minThreshold}, ${members.length}]`,
      { threshold },
    );
  }
}

/** The payment key hash behind an address (a member's or the admin's). */
export function paymentKeyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new TreasuryError("INVALID_CONFIG", `${address} has no payment key`);
  return pubKeyHash;
}

/** Derive every script, hash and address of a treasury (pure, offline). */
export function treasuryScripts(deployment: TreasuryDeployment, networkId: 0 | 1): TreasuryScripts {
  const configScript = settingsScript(settingsParams(deployment.config));
  const configPolicyId = resolveScriptHash(configScript.code, configScript.version);
  const walletScript = smartWalletScript({
    seedUtxo: deployment.walletSeed,
    settingsPolicy: configPolicyId,
    settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: deployment.walletTokenName,
    admin: { kind: "key", hash: deployment.adminKeyHash },
  });
  const walletHash = resolveScriptHash(walletScript.code, walletScript.version);
  return {
    configScript,
    configPolicyId,
    configAddress: settingsScriptAddress(configScript, networkId),
    walletScript,
    walletHash,
    walletAddress: smartWalletScriptAddress(walletScript, networkId),
    walletUnit: walletHash + deployment.walletTokenName,
  };
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  list?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function decodeConfig(value: PlutusJson | undefined): TreasuryConfig {
  const [members, threshold] = value?.fields ?? [];
  if (constrIndex(value) !== 0 || !Array.isArray(members?.list) || threshold?.int === undefined) {
    throw new TreasuryError("CONFIG_NOT_FOUND", "Settings value is not a WalletConfig");
  }
  return {
    members: members.list.map((m) => {
      if (typeof m.bytes !== "string") throw new TreasuryError("CONFIG_NOT_FOUND", "member is not bytes");
      return m.bytes;
    }),
    threshold: Number(threshold.int),
  };
}

export type TreasuryConfigState = {
  current: TreasuryConfig;
  pending: { config: TreasuryConfig; applyAfter: number } | null;
};

/** Decode the config Settings UTxO's inline datum. */
export function decodeTreasuryConfig(datumCbor: string): {
  state: TreasuryConfigState;
  datum: SettingsDatum;
} {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [current, next, nextApply] = json.fields ?? [];
  const some = (v: PlutusJson | undefined) => (constrIndex(v) === 0 ? (v?.fields?.[0] ?? null) : null);
  const nextValue = some(next);
  const nextApplyValue = some(nextApply);
  const state: TreasuryConfigState = {
    current: decodeConfig(current),
    pending:
      nextValue && nextApplyValue?.int !== undefined
        ? { config: decodeConfig(nextValue), applyAfter: Number(nextApplyValue.int) }
        : null,
  };
  return {
    state,
    datum: {
      current: walletConfigToData(state.current),
      next: state.pending ? walletConfigToData(state.pending.config) : null,
      nextApply: state.pending ? state.pending.applyAfter : null,
    },
  };
}

/** The signers a spend's body names as required signers (`extra_signatories`). */
export function requiredSignersOf(built: BuiltTx): string[] {
  return built.signers.keys.filter((k) => k.roles.includes("guard")).map((k) => k.keyHash);
}

/**
 * App pre-flight for a spend's signer set: distinct members, at least
 * `threshold` of them. The validator re-checks the count; it cannot check
 * that the signers are the people who agreed to THIS payout.
 */
export function checkSignerQuorum(config: TreasuryConfig, signers: string[]): void {
  if (new Set(signers).size !== signers.length) {
    throw new TreasuryError("DUPLICATE_SIGNER", "a signer is listed twice", { signers });
  }
  const outsiders = signers.filter((s) => !config.members.includes(s));
  if (outsiders.length > 0) {
    throw new TreasuryError("NOT_A_MEMBER", "every signer must be a member", { outsiders });
  }
  if (signers.length < config.threshold) {
    throw new TreasuryError(
      "THRESHOLD_NOT_MET",
      `${signers.length} signer(s) named, ${config.threshold} required`,
      { signers, threshold: config.threshold },
    );
  }
}

/** What a member agreed to pay: checked against a body before signing it. */
export type SpendIntent = {
  walletAddress: string;
  walletUnit: string;
  payoutAddress: string;
  payoutLovelace: bigint;
  signers: string[];
};

/**
 * A co-signer's check of the body it is asked to sign (built by someone else,
 * read with `TxBuilder.fromCbor`): it pays exactly `payoutLovelace` to
 * `payoutAddress`, keeps the NFT in the wallet, names exactly `signers` as
 * required signers, and sends wallet value nowhere else. The validator only
 * checks the count of signers and the continuation; WHAT is paid and to WHOM
 * is something only the signers can check.
 */
export function assertSpendMatches(built: BuiltTx, intent: SpendIntent): void {
  const fail = (why: string, details?: Record<string, unknown>) => {
    throw new TreasuryError("INTENT_MISMATCH", why, { txHash: built.txHash, ...details });
  };
  const walletIn = built.inputs.filter((u) => u.address === intent.walletAddress);
  if (walletIn.length !== 1 || (walletIn[0]!.value[intent.walletUnit] ?? 0n) !== 1n) {
    fail("the body must spend exactly the treasury UTxO");
  }
  const walletInLovelace = walletIn[0]!.value.lovelace ?? 0n;
  const continuation = built.outputs.filter((o) => o.address === intent.walletAddress);
  if (continuation.length !== 1 || (continuation[0]!.value[intent.walletUnit] ?? 0n) !== 1n) {
    fail("the NFT must stay in a single wallet continuation");
  }
  const payouts = built.outputs.filter((o) => o.address === intent.payoutAddress);
  const paid = payouts.reduce((sum, o) => sum + (o.value.lovelace ?? 0n), 0n);
  if (paid !== intent.payoutLovelace) {
    fail("payout amount differs", { expected: intent.payoutLovelace.toString(), found: paid.toString() });
  }
  const leaving = walletInLovelace - (continuation[0]!.value.lovelace ?? 0n);
  if (leaving !== intent.payoutLovelace) {
    fail("wallet value leaves beyond the agreed payout", {
      leaving: leaving.toString(),
      agreed: intent.payoutLovelace.toString(),
    });
  }
  const named = [...requiredSignersOf(built)].sort();
  const agreed = [...intent.signers].sort();
  if (named.length !== agreed.length || named.some((k, i) => k !== agreed[i])) {
    fail("required signers differ", { named, agreed });
  }
}

/**
 * Two (or more) signatures over ONE body. The body, and so its hash, is fixed
 * when the session is created; each witness is checked against it, and a
 * signed transaction whose body differs is refused (`BODY_CHANGED`). If the
 * spend has to change in any way (amount, fee, inputs, validity, signers),
 * build a new transaction and open a NEW session: every signature is then
 * collected again. Signatures never carry over between bodies.
 */
export class CoSignSession {
  readonly built: BuiltTx;
  /** blake2b-256 of the body: the hash the spend will have on chain. */
  readonly bodyHash: string;

  constructor(built: BuiltTx) {
    this.built = built;
    this.bodyHash = built.txHash;
  }

  /** The body plus the witnesses held so far: what the next signer receives. */
  get partialTx(): string {
    return this.built.partialTx;
  }

  /** Required keys that have not signed yet. */
  get missing(): string[] {
    return this.built.missing.map((k) => k.keyHash);
  }

  /** Every key the body needs has signed. */
  get complete(): boolean {
    return this.built.missing.length === 0;
  }

  /** Sign locally with a wallet that holds one of the required keys. */
  async signWith(wallet: TxWallet): Promise<this> {
    await this.built.sign({ signers: wallet as never });
    return this;
  }

  /**
   * Take a transaction signed elsewhere (`wallet.signTx(partialTx, true)`).
   * Refused unless its body is this session's body.
   */
  async addSigned(signedTx: string): Promise<this> {
    const hash = resolveTxHash(signedTx);
    if (hash !== this.bodyHash) {
      throw new TreasuryError(
        "BODY_CHANGED",
        "this signature is over another body; both signers must sign the new one",
        { expected: this.bodyHash, got: hash },
      );
    }
    await this.built.addWitnesses(signedTx);
    return this;
  }

  /** Submit; Mesh refuses (MISSING_SIGNATURES) while a key is missing. */
  async submit(): Promise<string> {
    await this.built.submit();
    return this.bodyHash;
  }
}

export type TreasuryInput = {
  /** Reads chain state and submits; give every wallet the same object. */
  provider: GiftCardProvider;
  network: NetworkInput;
  deployment: TreasuryDeployment;
  /**
   * The builder to use (default: one over `provider`). Inject one with fixed
   * `params`/`costModels` to build and evaluate offline.
   */
  builder?: TxBuilder;
};

/** Launch the config Settings instance (step 1 of a new treasury). */
export async function launchTreasuryConfig(input: {
  provider: GiftCardProvider;
  network: NetworkInput;
  /** Pays, and becomes the config admin (its payment key). */
  admin: TxWallet;
  config: TreasuryConfig;
  /** Minimum ms between a config proposal's validity window and its apply. */
  applyDelay: number;
  minThreshold?: number;
}): Promise<{ built: BuiltTx; config: SettingsDeployment }> {
  validateTreasuryConfig(input.config, input.minThreshold);
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.admin);
  const seed = utxos[0];
  if (seed === undefined) throw new TreasuryError("INSUFFICIENT_FUNDS", "the admin wallet has no UTxO");
  const adminKeyHash = paymentKeyHashOf(changeAddress);
  const config: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash: adminKeyHash,
    applyDelay: input.applyDelay,
  };
  const parts = launchParts({
    script: settingsScript(settingsParams(config)),
    seedUtxo: toMeshUtxo(seed),
    datum: { current: walletConfigToData(input.config), next: null, nextApply: null },
    applyAuth: { kind: "key", hash: adminKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
    minUtxoLovelace: CONFIG_UTXO_LOVELACE,
  });
  return { built: await builder.build(parts, { payer: input.admin }), config };
}

/**
 * Mint the treasury wallet (step 2), bound to a launched config instance. The
 * admin pays and signs; the wallet starts with no delegated scripts.
 */
export async function mintTreasury(input: {
  provider: GiftCardProvider;
  network: NetworkInput;
  admin: TxWallet;
  config: SettingsDeployment;
  walletTokenName?: string;
}): Promise<{ built: BuiltTx; deployment: TreasuryDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.admin);
  const adminKeyHash = paymentKeyHashOf(changeAddress);
  if (adminKeyHash !== input.config.authKeyHash) {
    throw new TreasuryError("INVALID_CONFIG", "the wallet admin must be the config admin");
  }
  const seed = utxos.find(
    (u) => !(u.txHash === input.config.seedUtxo.txHash && u.outputIndex === input.config.seedUtxo.outputIndex),
  );
  if (seed === undefined) {
    throw new TreasuryError("SEED_REUSED", "no admin UTxO other than the config seed; wait for the launch");
  }
  const deployment: TreasuryDeployment = {
    config: input.config,
    walletSeed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    adminKeyHash,
    walletTokenName: input.walletTokenName ?? TREASURY_TOKEN_NAME,
  };
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const { walletScript } = treasuryScripts(deployment, networkId);
  const parts = walletMintParts({
    script: walletScript,
    walletTokenName: deployment.walletTokenName,
    seedUtxo: toMeshUtxo(seed),
    datum: { spenders: [], depositors: [] },
    admin: { kind: "key", hash: adminKeyHash },
    networkId,
  });
  return { built: await builder.build(parts, { payer: input.admin }), deployment };
}

/** A launched treasury: read it, deposit, spend (M-of-N), reconfigure, close. */
export class Treasury {
  readonly scripts: TreasuryScripts;
  readonly deployment: TreasuryDeployment;
  readonly builder: TxBuilder;
  private readonly provider: GiftCardProvider;

  constructor(input: TreasuryInput) {
    this.provider = input.provider;
    this.deployment = input.deployment;
    const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.scripts = treasuryScripts(input.deployment, networkId);
    this.builder =
      input.builder ?? new TxBuilder({ network: input.network, provider: input.provider });
  }

  /** The config Settings UTxO (holds its NFT) and its decoded value. */
  async fetchConfig(): Promise<{ utxo: UTxO; state: TreasuryConfigState; datum: SettingsDatum }> {
    const utxos = await this.provider.fetchAddressUTxOs(
      this.scripts.configAddress,
      this.scripts.configPolicyId + SETTINGS_TOKEN_NAME,
    );
    const utxo = utxos.find((u) => u.output.plutusData !== undefined);
    if (utxo === undefined) {
      throw new TreasuryError("CONFIG_NOT_FOUND", `no config UTxO at ${this.scripts.configAddress}`);
    }
    return { utxo, ...decodeTreasuryConfig(utxo.output.plutusData!) };
  }

  /** The wallet UTxO: the one NFT-bearing output at the wallet address. */
  async fetchWallet(): Promise<UTxO> {
    const utxos = (await this.provider.fetchAddressUTxOs(this.scripts.walletAddress)).filter((u) =>
      u.output.amount.some((a) => a.unit === this.scripts.walletUnit && a.quantity === "1"),
    );
    if (utxos.length !== 1) {
      throw new TreasuryError("WALLET_NOT_FOUND", `${utxos.length} wallet UTxO(s) at ${this.scripts.walletAddress}`);
    }
    return utxos[0]!;
  }

  /** Lovelace held by the wallet UTxO. */
  async balance(): Promise<bigint> {
    const wallet = await this.fetchWallet();
    return BigInt(wallet.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
  }

  /** Add lovelace (open deposits: the wallet has no depositor scripts). */
  async buildDeposit(payer: TxWallet, lovelace: bigint): Promise<BuiltTx> {
    if (lovelace <= 0n) throw new TreasuryError("INVALID_AMOUNT", "deposit must be positive");
    const walletUtxo = await this.fetchWallet();
    return this.builder.build(
      walletDepositParts({
        script: this.scripts.walletScript,
        walletUtxo,
        datum: { spenders: [], depositors: [] },
        deposit: [{ unit: "lovelace", quantity: lovelace.toString() }],
      }),
      { payer },
    );
  }

  /**
   * The raw spend parts, with NO app checks: the validator is the only judge.
   * Used by the tests that prove the validator rejects an under-signed spend.
   */
  async spendPartsUnchecked(args: {
    signers: string[];
    payoutAddress: string;
    payoutLovelace: bigint;
    walletUtxo?: UTxO;
    configUtxo?: UTxO;
  }) {
    const walletUtxo = args.walletUtxo ?? (await this.fetchWallet());
    const configUtxo = args.configUtxo ?? (await this.fetchConfig()).utxo;
    const change = walletUtxo.output.amount
      .map((a) =>
        a.unit === "lovelace"
          ? { unit: a.unit, quantity: (BigInt(a.quantity) - args.payoutLovelace).toString() }
          : a,
      );
    return walletSpendParts({
      script: this.scripts.walletScript,
      walletUtxo,
      settingsUtxo: configUtxo,
      datum: { spenders: [], depositors: [] },
      payoutAddress: args.payoutAddress,
      payoutAmount: [{ unit: "lovelace", quantity: args.payoutLovelace.toString() }],
      changeAmount: change,
      signers: args.signers,
    });
  }

  /**
   * Build a payout that `signers` must all sign, after the app pre-flight:
   * the signers are distinct members meeting the CURRENT on-chain threshold,
   * and the wallet keeps at least `MIN_WALLET_LOVELACE`. Returns a session
   * bound to the one body every signer signs. `payer` pays the fee and the
   * collateral; it should be one of the signers.
   */
  async buildSpend(args: {
    payer: TxWallet;
    signers: string[];
    payoutAddress: string;
    payoutLovelace: bigint;
    /**
     * A CIP-20 message (metadata label 674) carried in the auxiliary data.
     * Its hash is in the body, so every signature also covers it. Public
     * chain data: never put personal data or secrets in it.
     */
    memo?: readonly string[];
    /**
     * Latest POSIX time (ms) the payout is valid at. Past it the ledger
     * refuses the body, so a payout not seen on chain by then never will be.
     */
    validUntil?: number;
  }): Promise<CoSignSession> {
    const [{ utxo: configUtxo, state }, walletUtxo] = await Promise.all([
      this.fetchConfig(),
      this.fetchWallet(),
    ]);
    checkSignerQuorum(state.current, args.signers);
    if (args.payoutLovelace <= 0n) throw new TreasuryError("INVALID_AMOUNT", "payout must be positive");
    const held = BigInt(walletUtxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    if (held - args.payoutLovelace < MIN_WALLET_LOVELACE) {
      throw new TreasuryError("INSUFFICIENT_FUNDS", "the wallet would fall below its minimum", {
        held: held.toString(),
        payout: args.payoutLovelace.toString(),
      });
    }
    const parts = await this.spendPartsUnchecked({ ...args, walletUtxo, configUtxo });
    const extra = [
      ...(args.memo === undefined ? [] : [message({ text: args.memo })]),
      ...(args.validUntil === undefined ? [] : [validity({ until: args.validUntil })]),
    ];
    const built = await this.builder.build([...parts, ...extra], { payer: args.payer });
    assertSpendMatches(built, {
      walletAddress: this.scripts.walletAddress,
      walletUnit: this.scripts.walletUnit,
      payoutAddress: args.payoutAddress,
      payoutLovelace: args.payoutLovelace,
      signers: args.signers,
    });
    return new CoSignSession(built);
  }

  /**
   * A co-signer's view of a body received as CBOR: re-read with this
   * builder's provider (never with UTxOs supplied by the sender) and checked
   * against what the co-signer agreed to. Sign `partialTx` only if this
   * returns.
   */
  async reviewSpend(partialTx: string, intent: Omit<SpendIntent, "walletAddress" | "walletUnit">): Promise<BuiltTx> {
    const built = await this.builder.fromCbor(partialTx);
    assertSpendMatches(built, {
      ...intent,
      walletAddress: this.scripts.walletAddress,
      walletUnit: this.scripts.walletUnit,
    });
    return built;
  }

  /**
   * Propose a new M-of-N config (admin). It applies after the proposal's
   * window plus `applyDelay`; until then spends use the current one.
   */
  async buildProposeConfig(
    admin: TxWallet,
    config: TreasuryConfig,
    minThreshold?: number,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    validateTreasuryConfig(config, minThreshold);
    const validFrom = await chainTime(this.provider);
    const { utxo, datum } = await this.fetchConfig();
    const timing = { validFrom, applyDelay: this.deployment.config.applyDelay, ttlMs: PROPOSE_TTL_MS };
    const built = await this.builder.build(
      proposeParts({
        ...timing,
        script: this.scripts.configScript,
        settingsUtxo: utxo,
        datum,
        newValue: walletConfigToData(config),
        proposeAuth: { kind: "key", hash: this.deployment.config.authKeyHash },
      }),
      { payer: admin },
    );
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /** Apply the pending config (admin), once its `applyAfter` has passed. */
  async buildApplyConfig(admin: TxWallet): Promise<BuiltTx> {
    const validFrom = await chainTime(this.provider);
    const { utxo, datum } = await this.fetchConfig();
    return this.builder.build(
      applyParts({
        script: this.scripts.configScript,
        settingsUtxo: utxo,
        datum,
        validFrom,
        applyAuth: { kind: "key", hash: this.deployment.config.authKeyHash },
      }),
      { payer: admin },
    );
  }

  /**
   * Close the WALLET (admin only; see ../../spec/close.md): burn the NFT and
   * release everything to the admin's change address. No member signs and the
   * config is not read: Close does not go through the M-of-N floor.
   */
  async buildCloseWallet(admin: TxWallet): Promise<BuiltTx> {
    const walletUtxo = await this.fetchWallet();
    return this.builder.build(
      walletCloseParts({
        script: this.scripts.walletScript,
        walletTokenName: this.deployment.walletTokenName,
        walletUtxo,
        admin: { kind: "key", hash: this.deployment.adminKeyHash },
      }),
      { payer: admin },
    );
  }

  /**
   * Close the CONFIG Settings instance (admin): burn its NFT. Do this only
   * after the wallet is closed: while the wallet exists, a missing config
   * halts every spend for good (see ../../spec/close.md).
   */
  async buildCloseConfig(admin: TxWallet): Promise<BuiltTx> {
    const open = await this.fetchWallet().then(
      () => true,
      (err) => {
        if (err instanceof TreasuryError && err.code === "WALLET_NOT_FOUND") return false;
        throw err;
      },
    );
    if (open) {
      throw new TreasuryError("WALLET_STILL_OPEN", "close the wallet before its config");
    }
    const { utxo } = await this.fetchConfig();
    return this.builder.build(
      closeParts({
        script: this.scripts.configScript,
        settingsUtxo: utxo,
        applyAuth: { kind: "key", hash: this.deployment.config.authKeyHash },
      }),
      { payer: admin },
    );
  }
}
