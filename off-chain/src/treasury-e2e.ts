import {
  type BuiltTx,
  guard,
  MeshWallet,
  type NetworkInput,
  output,
  referenceInput,
  spend,
  TxBuilder,
} from "@meshsdk/core";
import { walletDatumToData, walletSpendRedeemer } from "@contracts-library/meshjs";

import { type ChainProvider, waitForTx, waitUntil } from "./node.js";
import {
  CoSignSession,
  launchTreasuryConfig,
  mintTreasury,
  paymentKeyHashOf,
  Treasury,
  type TreasuryDeployment,
  TreasuryError,
} from "./treasury.js";

// The treasury end-to-end scenario, run against a live chain: the Yaci devnet
// (src/treasury.integration.test.ts) or Preprod (`npx tsx src/cli.ts
// treasury-e2e`). Every step is recorded as evidence: confirmed steps with
// their tx hash, refused ones with WHO refused them:
//
//   app        — this project's off-chain pre-flight; nothing was built
//   validator  — the script failed when the body was evaluated locally
//   ledger     — the node refused the submitted bytes
//   client     — Mesh refused to send bytes missing a signature
//
// The scenario spends only the funds it is given; run it on test networks
// only (the CLI refuses mainnet).

export type Actor = { wallet: MeshWallet; address: string; keyHash: string };
export type Actors = { admin: Actor; a: Actor; b: Actor; c: Actor };

export type EvidenceStep = {
  step: string;
  outcome: "confirmed" | "rejected";
  rejectedBy?: "app" | "validator" | "ledger" | "client";
  txHash?: string;
  /** Body hash at build time; equals txHash for confirmed multi-signature spends. */
  bodyHash?: string;
  /** For ledger refusals: the ledger failure(s) named in the node's answer. */
  ledgerErrors?: string[];
  detail?: string;
};

export type E2EResult = { deployment: TreasuryDeployment; steps: EvidenceStep[] };

const ADA = 1_000_000n;

export async function actorFrom(wallet: MeshWallet): Promise<Actor> {
  const address = await wallet.getChangeAddress();
  return { wallet, address, keyHash: paymentKeyHashOf(address) };
}

function short(err: unknown, max = 600): string {
  const text =
    err instanceof Error
      ? `${(err as { code?: string }).code ?? err.name}: ${err.message}`
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Ledger failure names found in a node's refusal (Conway era). */
const LEDGER_FAILURES = [
  "MissingVKeyWitnessesUTXOW",
  "InvalidWitnessesUTXOW",
  "ValidationTagMismatch",
  "PlutusFailure",
  "MissingRequiredSigners",
  "ValueNotConservedUTxO",
  "BadInputsUTxO",
];

export function ledgerErrorsOf(err: unknown): string[] {
  const text =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? `${err.message} ${JSON.stringify(err)} ${String((err as { cause?: unknown }).cause ?? "")}`
        : JSON.stringify(err);
  return LEDGER_FAILURES.filter((name) => text.includes(name));
}

/** Await a promise that MUST reject; return the error. */
async function mustReject(p: Promise<unknown>, what: string): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error(`expected a rejection: ${what}`);
}

export async function runTreasuryE2E(input: {
  provider: ChainProvider;
  network: NetworkInput;
  actors: Actors;
  /** Apply delay of the config instance, ms (0 on a devnet). */
  applyDelay?: number;
  log?: (line: string) => void;
}): Promise<E2EResult> {
  const { provider, network, actors } = input;
  const { admin, a, b, c } = actors;
  const log = input.log ?? (() => {});
  const steps: EvidenceStep[] = [];
  const record = (s: EvidenceStep) => {
    steps.push(s);
    log(
      `${s.outcome === "confirmed" ? "✓" : "✗"} ${s.step}` +
        (s.txHash ? ` tx=${s.txHash}` : "") +
        (s.rejectedBy ? ` [rejected by ${s.rejectedBy}]` : ""),
    );
  };
  // Sign with the build's payer, submit, and wait until the payer's address
  // lists the change, so the payer's next build sees fresh UTxOs.
  const confirm = async (step: string, built: BuiltTx, payer: Actor) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, payer.address);
    record({ step, outcome: "confirmed", txHash: built.txHash });
  };

  // 1. Config: 2 of {A, B, C}, owned by the admin.
  const launch = await launchTreasuryConfig({
    provider,
    network,
    admin: admin.wallet,
    config: { members: [a.keyHash, b.keyHash, c.keyHash], threshold: 2 },
    applyDelay: input.applyDelay ?? 0,
  });
  await confirm("launch config Settings (2-of-3)", launch.built, admin);

  // 2. Wallet, bound to that config.
  const mint = await mintTreasury({ provider, network, admin: admin.wallet, config: launch.config });
  await confirm("mint treasury wallet (admin)", mint.built, admin);
  const treasury = new Treasury({ provider, network, deployment: mint.deployment });

  // 3. Anyone may deposit (no depositor scripts).
  await confirm("deposit 20 ADA (member C)", await treasury.buildDeposit(c.wallet, 20n * ADA), c);

  const payout = { payoutAddress: c.address, payoutLovelace: 5n * ADA };

  // 4. Threshold, refused by the app: nothing is built.
  const appErr = await mustReject(
    treasury.buildSpend({ payer: a.wallet, signers: [a.keyHash], ...payout }),
    "1-of-3 at the app",
  );
  if (!(appErr instanceof TreasuryError) || appErr.code !== "THRESHOLD_NOT_MET") throw appErr;
  record({ step: "spend 1-of-3: app pre-flight", outcome: "rejected", rejectedBy: "app", detail: short(appErr) });

  // 5. Threshold, refused by the validator in local evaluation (app bypassed).
  const evalErr = await mustReject(
    treasury.builder.build(await treasury.spendPartsUnchecked({ signers: [a.keyHash], ...payout }), {
      payer: a.wallet,
    }),
    "1-of-3 at evaluation",
  );
  if ((evalErr as { code?: string }).code !== "EVALUATION_FAILED") throw evalErr;
  record({ step: "spend 1-of-3: validator (local evaluation)", outcome: "rejected", rejectedBy: "validator", detail: short(evalErr) });

  // 6. Threshold, refused by the NODE running the validator: the body is built
  //    without evaluation (fixed budgets), fully signed (A is the only
  //    required signer), and submitted. The ledger runs the script (phase 2)
  //    and refuses it; nothing is included, no collateral is taken.
  {
    const forced = new TxBuilder({ network, provider, evaluator: null });
    const walletUtxo = await treasury.fetchWallet();
    const { utxo: configUtxo } = await treasury.fetchConfig();
    const change = walletUtxo.output.amount.map((x) =>
      x.unit === "lovelace" ? { unit: x.unit, quantity: (BigInt(x.quantity) - payout.payoutLovelace).toString() } : x,
    );
    const built = await forced.build(
      [
        guard.pubKey({ keyHash: a.keyHash }),
        spend.plutus({
          utxo: walletUtxo,
          script: treasury.scripts.walletScript,
          redeemer: { data: walletSpendRedeemer(), exUnits: { mem: 4_000_000, steps: 2_000_000_000 } },
        }),
        referenceInput({ utxo: configUtxo }),
        output({ address: payout.payoutAddress, value: [{ unit: "lovelace", quantity: payout.payoutLovelace.toString() }] }),
        output({
          address: walletUtxo.output.address,
          value: change,
          datum: { type: "inline", data: walletDatumToData({ spenders: [], depositors: [] }) },
        }),
      ],
      { payer: a.wallet },
    );
    await built.sign({ signers: a.wallet as never });
    const ledgerErr = await mustReject(provider.submitTx(built.signedTx!), "1-of-3 at the node");
    record({
      step: "spend 1-of-3: validator run by the node",
      outcome: "rejected",
      rejectedBy: "ledger",
      bodyHash: built.txHash,
      ledgerErrors: ledgerErrorsOf(ledgerErr),
      detail: short(ledgerErr),
    });
  }

  // 7. 2-of-3 over ONE body: A signs, submission is refused while B has not
  //    (by Mesh, then by the ledger), B reviews and signs the same bytes.
  {
    const intent = { ...payout, signers: [a.keyHash, b.keyHash] };
    const session = await treasury.buildSpend({ payer: a.wallet, ...intent });
    const bodyHash = session.bodyHash;
    await session.signWith(a.wallet);

    const clientErr = await mustReject(session.submit(), "submit with B missing");
    if ((clientErr as { code?: string }).code !== "MISSING_SIGNATURES") throw clientErr;
    record({ step: "spend 2-of-3 signed by A only: client", outcome: "rejected", rejectedBy: "client", bodyHash, detail: short(clientErr) });

    const ledgerErr = await mustReject(provider.submitTx(session.partialTx), "raw submit with B missing");
    record({
      step: "spend 2-of-3 signed by A only: ledger (missing witness)",
      outcome: "rejected",
      rejectedBy: "ledger",
      bodyHash,
      ledgerErrors: ledgerErrorsOf(ledgerErr),
      detail: short(ledgerErr),
    });

    // B, as a separate party: re-reads the bytes through its own provider.
    const forB = session.partialTx;
    await treasury.reviewSpend(forB, intent);
    await session.addSigned(await b.wallet.signTx(forB, true));
    await session.submit();
    await waitForTx(provider, bodyHash);
    if (session.built.txHash !== bodyHash) throw new Error("the body changed between signatures");
    record({ step: "spend 2-of-3, A+B over the same body", outcome: "confirmed", txHash: bodyHash, bodyHash });
    await waitForTx(provider, bodyHash, a.address);
  }

  // 8. The body changes after A signed: both signatures are renewed.
  {
    const first = await treasury.buildSpend({ payer: a.wallet, signers: [a.keyHash, c.keyHash], ...payout, payoutLovelace: 3n * ADA });
    await first.signWith(a.wallet);
    const aOnFirst = first.partialTx;
    const second = await treasury.buildSpend({ payer: a.wallet, signers: [a.keyHash, c.keyHash], ...payout, payoutLovelace: 4n * ADA });
    const staleErr = await mustReject(second.addSigned(aOnFirst), "stale signature");
    if (!(staleErr instanceof TreasuryError) || staleErr.code !== "BODY_CHANGED") throw staleErr;
    record({ step: "renewal: A's signature on the old body refused", outcome: "rejected", rejectedBy: "app", bodyHash: second.bodyHash, detail: short(staleErr) });
    await second.signWith(a.wallet);
    await second.addSigned(await c.wallet.signTx(second.partialTx, true));
    const txHash = await second.submit();
    await waitForTx(provider, txHash);
    record({ step: "renewal: A+C re-signed the new body", outcome: "confirmed", txHash, bodyHash: second.bodyHash });
    await waitForTx(provider, txHash, a.address);
  }

  // 9. Reconfigure without redeploying: 3-of-3 from now on.
  {
    const proposal = await treasury.buildProposeConfig(admin.wallet, {
      members: [a.keyHash, b.keyHash, c.keyHash],
      threshold: 3,
    });
    await confirm("propose config 3-of-3 (admin)", proposal.built, admin);
    await waitUntil(provider, proposal.applyAfter);
    await confirm("apply config 3-of-3 (admin)", await treasury.buildApplyConfig(admin.wallet), admin);
    const err = await mustReject(
      treasury.builder.build(
        await treasury.spendPartsUnchecked({ signers: [a.keyHash, b.keyHash], ...payout }),
        { payer: a.wallet },
      ),
      "2 signers under 3-of-3",
    );
    if ((err as { code?: string }).code !== "EVALUATION_FAILED") throw err;
    record({ step: "spend 2 signers under 3-of-3: validator", outcome: "rejected", rejectedBy: "validator", detail: short(err) });
  }

  // 10. Close: the admin alone, no member, no config read.
  {
    const before = await treasury.balance();
    const built = await treasury.buildCloseWallet(admin.wallet);
    await confirm(`close wallet (admin; released ${before} lovelace)`, built, admin);
    const gone = await mustReject(treasury.fetchWallet(), "wallet after close");
    if (!(gone instanceof TreasuryError) || gone.code !== "WALLET_NOT_FOUND") throw gone;
  }

  // 11. Then its config.
  await confirm("close config Settings (admin)", await treasury.buildCloseConfig(admin.wallet), admin);

  return { deployment: mint.deployment, steps };
}
