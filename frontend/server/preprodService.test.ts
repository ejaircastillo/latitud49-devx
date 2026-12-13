import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FilePreprodLedger } from "./preprodLedger";
import {
  PreprodService,
  type PreprodPaymentRequest,
  type PreprodRuntime,
  type PreprodRuntimeStatus,
} from "./preprodService";

const request: PreprodPaymentRequest = {
  tripId: "TRIP-DEMO-001",
  paymentId: "PAY-SET-DEMO-001",
  kind: "settlement",
  amountTAda: "70.000000",
  asset: "tADA",
  destination: "addr_test1_test_recipient",
  evidenceDigest:
    "sha256:7f620a113bf2a78d5823ef87bf6a20078e0b53d3d54ca05637d04339abbb1997",
  counterpartyId: "CARRIER-DEMO-001",
};

const tempDirs: string[] = [];

async function ledgerAtTempPath(): Promise<{ ledger: FilePreprodLedger; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "latitud49-preprod-"));
  tempDirs.push(dir);
  return { ledger: new FilePreprodLedger(join(dir, "ledger.json")), dir };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class FakeRuntime implements PreprodRuntime {
  buildCalls = 0;
  signCalls = 0;
  submitCalls = 0;
  confirmCalls = 0;
  confirmMode: "pending" | "confirmed" | "failed" | "error" = "confirmed";
  failSubmit = false;
  lowTreasury = false;
  holdBuild = false;
  holdSubmit = false;
  private releaseBuildFn: (() => void) | null = null;
  private releaseSubmitFn: (() => void) | null = null;
  readonly ledger: FilePreprodLedger;

  constructor(ledger: FilePreprodLedger) {
    this.ledger = ledger;
  }

  releaseBuild() {
    this.holdBuild = false;
    this.releaseBuildFn?.();
    this.releaseBuildFn = null;
  }

  releaseSubmit() {
    this.holdSubmit = false;
    this.releaseSubmitFn?.();
    this.releaseSubmitFn = null;
  }

  async verifyNetwork() {
    return {
      network: { name: "preprod" as const, magic: 1 as const, valid: true },
      message: "Red Preprod verificada (magic 1).",
    };
  }

  async status(): Promise<PreprodRuntimeStatus> {
    return {
      missing: [],
      network: { name: "preprod", magic: 1, valid: true },
      treasury: {
        active: !this.lowTreasury,
        address: "addr_test1_treasury",
        balanceTAda: this.lowTreasury ? "1.000000" : "102.000000",
        threshold: 2,
        members: ["producer-key", "consignee-key"],
      },
      recipient: request.destination,
      message: this.lowTreasury
        ? "La tesorería no tiene al menos 72 tADA para la liquidación de 70 tADA."
        : "Preprod validada: red magic 1 y tesorería activa.",
    };
  }

  async buildSettlement(_request: PreprodPaymentRequest) {
    this.buildCalls += 1;
    if (this.holdBuild) {
      await new Promise<void>((resolve) => {
        this.releaseBuildFn = resolve;
      });
    }
    const txId = "tx-body-hash";
    await this.ledger.set({
      paymentId: request.paymentId,
      kind: "settlement",
      txRef: txId,
      state: "built",
      walletInput: { txHash: "a".repeat(64), outputIndex: 0 },
      validUntil: Date.now() + 7_200_000,
      updatedAt: new Date().toISOString(),
    });
    return { txId, cbor: "unsigned-cbor" };
  }

  async sign(signer: "producer" | "consignee", _cbor: string) {
    this.signCalls += 1;
    return {
      keyHash: `${signer}-key`,
      witness: `witness-${signer}`,
    };
  }

  async submit(unsigned: { txId: string; cbor: string }, _witnesses: string[]) {
    this.submitCalls += 1;
    if (this.holdSubmit) {
      await new Promise<void>((resolve) => {
        this.releaseSubmitFn = resolve;
      });
    }
    if (this.failSubmit) {
      throw new Error("socket hang up after send");
    }
    await this.ledger.set({
      paymentId: request.paymentId,
      kind: "settlement",
      txRef: unsigned.txId,
      state: "sent",
      walletInput: { txHash: "a".repeat(64), outputIndex: 0 },
      validUntil: Date.now() + 7_200_000,
      updatedAt: new Date().toISOString(),
    });
    return { txRef: unsigned.txId, status: "submitted" as const };
  }

  async confirm(txRef: string) {
    this.confirmCalls += 1;
    if (this.confirmMode === "error") {
      throw new Error("indexer unavailable");
    }
    return { txRef, status: this.confirmMode };
  }
}

function serviceFor(ledger: FilePreprodLedger, runtime: FakeRuntime) {
  return new PreprodService({
    loadRuntime: async () => ({ runtime, missing: [] }),
    ledger,
    paymentId: request.paymentId,
    request,
  });
}

async function prepareAndSign(service: PreprodService) {
  const prepared = await service.prepare();
  await service.sign("producer");
  await service.sign("consignee");
  return prepared;
}

describe("PreprodService", () => {
  it("requires two signatures and a single submit", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);

    const prepared = await service.prepare();
    expect(prepared.txId).toBe("tx-body-hash");
    expect(prepared.signedBy).toEqual([]);

    const first = await service.sign("producer");
    expect(first.signedBy).toEqual(["producer"]);
    await expect(service.submit()).rejects.toMatchObject({
      message: expect.stringContaining("Faltan firmas"),
    });

    const second = await service.sign("consignee");
    expect(second.signedBy).toEqual(["producer", "consignee"]);

    const sent = await service.submit();
    expect(sent).toEqual({ txRef: "tx-body-hash", status: "submitted" });
    expect(runtime.buildCalls).toBe(1);
    expect(runtime.submitCalls).toBe(1);
    expect((await service.state()).state).toBe("sent");

    const confirmed = await service.confirm();
    expect(confirmed.status).toBe("confirmed");
    expect(runtime.confirmCalls).toBe(1);
    expect((await service.state()).state).toBe("confirmed");
  });

  it("recovers a sent payment after reload and only confirms the same hash", async () => {
    const { ledger } = await ledgerAtTempPath();
    const firstRuntime = new FakeRuntime(ledger);
    const first = serviceFor(ledger, firstRuntime);
    await prepareAndSign(first);
    await first.submit();

    const secondRuntime = new FakeRuntime(ledger);
    const second = serviceFor(ledger, secondRuntime);
    const state = await second.state();
    expect(state.state).toBe("sent");
    expect(state.txRef).toBe("tx-body-hash");
    expect(state.prepared).toBeNull();

    await expect(second.prepare()).rejects.toMatchObject({
      message: expect.stringContaining("ya fue enviado"),
    });

    const result = await second.confirm();
    expect(result).toEqual({ txRef: "tx-body-hash", status: "confirmed" });
    expect(secondRuntime.buildCalls).toBe(0);
    expect(secondRuntime.submitCalls).toBe(0);
    expect(secondRuntime.confirmCalls).toBe(1);
  });

  it("keeps a pending confirmation on the same txRef", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await prepareAndSign(service);
    await service.submit();
    runtime.confirmMode = "pending";

    const result = await service.confirm();
    expect(result.status).toBe("pending");
    const state = await service.state();
    expect(state.txRef).toBe("tx-body-hash");
    expect(state.state).toBe("sent");
    expect(state.reconciliationRequired).toBe(false);
  });

  it("allows confirming the same hash when the treasury balance is low", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await prepareAndSign(service);
    await service.submit();
    runtime.lowTreasury = true;

    const status = await service.status();
    expect(status.network.valid).toBe(true);
    expect(status.treasury?.active).toBe(false);
    expect(status.ready).toBe(false);

    const result = await service.confirm();
    expect(result.status).toBe("confirmed");
    expect(runtime.confirmCalls).toBe(1);
    expect(runtime.submitCalls).toBe(1);
  });

  it("offers same-hash recovery after a lost submit acknowledgement", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await prepareAndSign(service);
    runtime.failSubmit = true;

    await expect(service.submit()).rejects.toMatchObject({
      reconciliationRequired: true,
      txRef: "tx-body-hash",
    });
    const state = await service.state();
    expect(state.reconciliationRequired).toBe(true);
    expect(state.state).toBe("sending");
    expect(state.txRef).toBe("tx-body-hash");
    expect(state.prepared).toBeNull();

    const result = await service.confirm();
    expect(result).toEqual({ txRef: "tx-body-hash", status: "confirmed" });
    expect(runtime.buildCalls).toBe(1);
    expect(runtime.submitCalls).toBe(1);
    expect(runtime.confirmCalls).toBe(1);
  });

  it("invalidates a prepared payment and refuses to sign it", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await service.prepare();
    await service.sign("producer");

    const state = await service.invalidatePrepared();
    expect(state.prepared).toBeNull();
    await expect(service.sign("consignee")).rejects.toMatchObject({
      message: expect.stringContaining("No hay una liquidación preparada"),
    });
    await expect(service.submit()).rejects.toMatchObject({
      message: expect.stringContaining("No hay una liquidación preparada"),
    });
    expect(runtime.submitCalls).toBe(0);
  });

  it("does not resurrect a preparation invalidated while its build is in flight", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    runtime.holdBuild = true;

    const preparing = service.prepare();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.buildCalls).toBe(1);
    await service.invalidatePrepared();
    runtime.releaseBuild();

    await expect(preparing).rejects.toMatchObject({
      message: expect.stringContaining("invalidada"),
    });
    const state = await service.state();
    expect(state.prepared).toBeNull();
    await expect(service.sign("producer")).rejects.toMatchObject({
      message: expect.stringContaining("No hay una liquidación preparada"),
    });
  });

  it("coalesces concurrent prepare requests into one build", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    runtime.holdBuild = true;

    const first = service.prepare();
    const second = service.prepare();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.buildCalls).toBe(1);
    runtime.releaseBuild();

    const [a, b] = await Promise.all([first, second]);
    expect(a.txId).toBe(b.txId);
    expect(runtime.buildCalls).toBe(1);
  });

  it("coalesces concurrent submits into one provider send", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await prepareAndSign(service);
    runtime.holdSubmit = true;

    const first = service.submit();
    const second = service.submit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.submitCalls).toBe(1);
    runtime.releaseSubmit();

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual({ txRef: "tx-body-hash", status: "submitted" });
    expect(b).toEqual(a);
    expect(runtime.submitCalls).toBe(1);
  });

  it("shows reconciliation and blocks rebuild on a non-PENDING confirm error", async () => {
    const { ledger } = await ledgerAtTempPath();
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);
    await prepareAndSign(service);
    await service.submit();
    runtime.confirmMode = "error";

    await expect(service.confirm()).rejects.toMatchObject({
      reconciliationRequired: true,
    });
    const state = await service.state();
    expect(state.reconciliationRequired).toBe(true);
    expect(state.txRef).toBe("tx-body-hash");
    await expect(service.prepare()).rejects.toMatchObject({
      message: expect.any(String),
    });
    expect(runtime.buildCalls).toBe(1);
  });

  it("marks an unreadable ledger as reconciliation and blocks prepare", async () => {
    const { ledger, dir } = await ledgerAtTempPath();
    await writeFile(join(dir, "ledger.json"), "{not json", "utf8");
    const runtime = new FakeRuntime(ledger);
    const service = serviceFor(ledger, runtime);

    const state = await service.state();
    expect(state.reconciliationRequired).toBe(true);
    expect(state.state).toBe("none");
    await expect(service.prepare()).rejects.toMatchObject({
      reconciliationRequired: true,
    });
  });

  it("reports missing configuration without building", async () => {
    const { ledger } = await ledgerAtTempPath();
    const service = new PreprodService({
      loadRuntime: async () => ({
        runtime: null,
        missing: ["DEMETER_API_KEY", "PREPROD_WALLET_PRODUCER_MNEMONIC"],
      }),
      ledger,
      paymentId: request.paymentId,
      request,
    });

    const status = await service.status();
    expect(status.ready).toBe(false);
    expect(status.missing).toContain("DEMETER_API_KEY");
    await expect(service.prepare()).rejects.toMatchObject({
      missing: expect.arrayContaining(["DEMETER_API_KEY"]),
    });
  });
});
