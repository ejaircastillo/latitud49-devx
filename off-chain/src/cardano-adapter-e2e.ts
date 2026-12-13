import type { BuiltTx, NetworkInput } from "@meshsdk/core";

import {
  AdapterError,
  collectSignatures,
  type PaymentRequest,
  type SignedTx,
  type UnsignedTx,
} from "./cardano-adapter.js";
import { type ChainProvider, waitForTx } from "./node.js";
import { launchTreasuryConfig, mintTreasury, Treasury, type TreasuryDeployment } from "./treasury.js";
import type { Actor, EvidenceStep } from "./treasury-e2e.js";

// The Latitud 49 Sur payment flow through the Cardano adapter, on a real
// chain: a treasury 2-of-3 {producer, document reviewer, consignee} funded
// with the freight, then the advance (producer + reviewer) and the settlement
// (producer + consignee) paid to the carrier, each signed by two wallets over
// one body and confirmed on chain. Then Close, as a separate admin step.
//
// Run by cardano-adapter.integration.test.ts on Yaci and by
// `npx tsx src/cli.ts adapter-e2e` on Preprod. Identifiers and the evidence
// digest are the shared fixture's (synthetic); nothing personal goes on chain.

export type PaymentActors = {
  admin: Actor;
  producer: Actor;
  reviewer: Actor;
  consignee: Actor;
  carrier: Actor;
};

/** The surface the flow needs: CardanoAdapter, or its engine on a devnet. */
export type PaymentAdapterLike = {
  connect(): Promise<{ address: string; networkName: string; networkMagic: number | null }>;
  buildAdvance(input: PaymentRequest): Promise<UnsignedTx>;
  buildSettlement(input: PaymentRequest): Promise<UnsignedTx>;
  submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }>;
  confirm(txRef: string): Promise<{ txRef: string; status: "confirmed" | "failed"; blockHeight?: number }>;
};

export type PaymentEvidence = {
  kind: PaymentRequest["kind"];
  paymentId: string;
  amountTAda: string;
  txRef: string;
  status: "confirmed" | "failed";
  blockHeight?: number;
  signers: string[];
};

export type AdapterE2EResult = {
  deployment: TreasuryDeployment;
  connected: { address: string; networkName: string; networkMagic: number | null };
  payments: PaymentEvidence[];
  steps: EvidenceStep[];
  carrierReceivedLovelace: string;
};

const ADA = 1_000_000n;
/** The freight (100 tADA) plus room for the wallet's minimum UTxO. */
const FUND_TREASURY = 102n * ADA;
/** A synthetic evidence digest: sha256 of the empty string. Not a document. */
const SYNTHETIC_DIGEST = "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" as const;

export async function runAdapterE2E(input: {
  provider: ChainProvider;
  network: NetworkInput;
  actors: PaymentActors;
  /** The adapter to test, bound to the deployment and the producer's wallet. */
  adapterFor: (deployment: TreasuryDeployment) => PaymentAdapterLike;
  log?: (line: string) => void;
}): Promise<AdapterE2EResult> {
  const { provider, network, actors } = input;
  const { admin, producer, reviewer, consignee, carrier } = actors;
  const log = input.log ?? (() => {});
  const steps: EvidenceStep[] = [];
  const record = (s: EvidenceStep) => {
    steps.push(s);
    log(`${s.outcome === "confirmed" ? "✓" : "✗"} ${s.step}${s.txHash ? ` tx=${s.txHash}` : ""}${s.rejectedBy ? ` [rejected by ${s.rejectedBy}]` : ""}`);
  };
  const confirmBuilt = async (step: string, built: BuiltTx, payer: Actor) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, payer.address);
    record({ step, outcome: "confirmed", txHash: built.txHash });
  };

  // Treasury: 2 of {producer, reviewer, consignee}, funded by the producer.
  const launch = await launchTreasuryConfig({
    provider,
    network,
    admin: admin.wallet,
    config: { members: [producer.keyHash, reviewer.keyHash, consignee.keyHash], threshold: 2 },
    applyDelay: 0,
  });
  await confirmBuilt("launch config Settings (2-of-3)", launch.built, admin);
  const mint = await mintTreasury({ provider, network, admin: admin.wallet, config: launch.config });
  await confirmBuilt("mint treasury wallet", mint.built, admin);
  const treasury = new Treasury({ provider, network, deployment: mint.deployment });
  await confirmBuilt("deposit the freight (producer)", await treasury.buildDeposit(producer.wallet, FUND_TREASURY), producer);

  const adapter = input.adapterFor(mint.deployment);
  const connected = await adapter.connect();
  log(`connected: ${connected.networkName} (magic ${connected.networkMagic}) as ${connected.address}`);

  const request = (kind: PaymentRequest["kind"]): PaymentRequest => ({
    tripId: "TRIP-DEMO-001",
    paymentId: kind === "advance" ? "PAY-ADV-DEMO-001" : "PAY-SET-DEMO-001",
    kind,
    amountTAda: kind === "advance" ? "30.000000" : "70.000000",
    asset: "tADA",
    destination: carrier.address,
    evidenceDigest: SYNTHETIC_DIGEST,
    counterpartyId: "CARRIER-DEMO-001",
  });

  const awaitConfirmed = async (txRef: string) => {
    await waitForTx(provider, txRef, producer.address);
    for (let i = 0; ; i++) {
      const seen = await adapter.confirm(txRef);
      if (seen.status === "confirmed" || i >= 30) return seen;
      await new Promise((r) => setTimeout(r, 2000));
    }
  };

  const pay = async (kind: PaymentRequest["kind"], coSigner: Actor): Promise<PaymentEvidence> => {
    const req = request(kind);
    const unsigned = kind === "advance" ? await adapter.buildAdvance(req) : await adapter.buildSettlement(req);
    const producerWitness = await producer.wallet.signTx(unsigned.cbor, true, false);

    // One signature of two: the adapter refuses and sends nothing.
    const half = await collectSignatures(unsigned, producerWitness);
    try {
      await adapter.submit(half);
      throw new Error(`${kind}: a half-signed payment was accepted`);
    } catch (err) {
      if (!(err instanceof AdapterError) || err.code !== "MISSING_SIGNATURES") throw err;
      record({
        step: `${kind}: producer only`,
        outcome: "rejected",
        rejectedBy: "client",
        bodyHash: unsigned.txId,
        detail: `${err.code} missing ${JSON.stringify(err.details?.missing)}`,
      });
    }

    // The co-signer signs the SAME cbor; the body hash does not move.
    const coWitness = await coSigner.wallet.signTx(unsigned.cbor, true, false);
    const signed = await collectSignatures(unsigned, producerWitness, coWitness);
    const sent = await adapter.submit(signed);
    record({ step: `${kind}: submitted`, outcome: "confirmed", txHash: sent.txRef, bodyHash: unsigned.txId });
    const seen = await awaitConfirmed(sent.txRef);
    record({
      step: `${kind}: ${seen.status}`,
      outcome: seen.status === "confirmed" ? "confirmed" : "rejected",
      txHash: sent.txRef,
      detail: seen.blockHeight !== undefined ? `block ${seen.blockHeight}` : undefined,
    });

    // Retries after confirmation: the same hash is found, nothing is paid again.
    const again = await adapter.submit(signed);
    if (again.txRef !== sent.txRef) throw new Error(`${kind}: a retry produced another transaction`);
    try {
      kind === "advance" ? await adapter.buildAdvance(req) : await adapter.buildSettlement(req);
      throw new Error(`${kind}: a paid payment was built again`);
    } catch (err) {
      if (!(err instanceof AdapterError) || err.code !== "ALREADY_PAID") throw err;
    }
    record({
      step: `${kind}: retry (submit again + build again)`,
      outcome: "rejected",
      rejectedBy: "client",
      txHash: sent.txRef,
      detail: "same hash found on chain; build refused ALREADY_PAID; nothing sent",
    });

    return {
      kind,
      paymentId: req.paymentId,
      amountTAda: req.amountTAda,
      txRef: sent.txRef,
      status: seen.status,
      ...(seen.blockHeight !== undefined ? { blockHeight: seen.blockHeight } : {}),
      signers: [producer.keyHash, coSigner.keyHash],
    };
  };

  const payments = [await pay("advance", reviewer), await pay("settlement", consignee)];

  const carrierReceived = (await provider.fetchAddressUTxOs(carrier.address))
    .filter((u) => payments.some((p) => p.txRef === u.input.txHash))
    .reduce((sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);

  // Close (spec/close.md): admin only, not a payment, no M-of-N.
  await confirmBuilt("close wallet (admin)", await treasury.buildCloseWallet(admin.wallet), admin);
  await confirmBuilt("close config (admin)", await treasury.buildCloseConfig(admin.wallet), admin);

  return {
    deployment: mint.deployment,
    connected,
    payments,
    steps,
    carrierReceivedLovelace: carrierReceived.toString(),
  };
}
