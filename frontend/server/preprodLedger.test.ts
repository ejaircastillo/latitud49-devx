import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FilePreprodLedger, type PreprodRecord } from "./preprodLedger";

const tempDirs: string[] = [];

async function tempLedger(): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "latitud49-ledger-"));
  tempDirs.push(dir);
  return { dir, path: join(dir, "ledger.json") };
}

function record(paymentId: string, txRef = `tx-${paymentId}`): PreprodRecord {
  return {
    paymentId,
    kind: "settlement",
    txRef,
    state: "sent",
    walletInput: { txHash: "a".repeat(64), outputIndex: 0 },
    validUntil: 1_800_000_000_000,
    updatedAt: new Date().toISOString(),
  };
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("FilePreprodLedger", () => {
  it("shares one load across concurrent reads", async () => {
    const { path } = await tempLedger();
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        records: { "PAY-SET-DEMO-001": record("PAY-SET-DEMO-001") },
      }),
      "utf8",
    );
    const ledger = new FilePreprodLedger(path);

    const [first, second] = await Promise.all([
      ledger.get("PAY-SET-DEMO-001"),
      ledger.get("PAY-SET-DEMO-001"),
    ]);

    expect(first?.txRef).toBe("tx-PAY-SET-DEMO-001");
    expect(second?.txRef).toBe("tx-PAY-SET-DEMO-001");
  });

  it("serializes concurrent writes without losing records", async () => {
    const { path } = await tempLedger();
    const ledger = new FilePreprodLedger(path);
    const ids = Array.from({ length: 20 }, (_, index) => `PAY-${index}`);

    await Promise.all(ids.map((id) => ledger.set(record(id))));

    const reader = new FilePreprodLedger(path);
    for (const id of ids) {
      expect((await reader.get(id))?.txRef).toBe(`tx-${id}`);
    }
  });

  it("recovers a valid record that has no updatedAt", async () => {
    const { path } = await tempLedger();
    const legacy = record("PAY-SET-DEMO-001");
    delete (legacy as { updatedAt?: string }).updatedAt;
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        records: { "PAY-SET-DEMO-001": legacy },
      }),
      "utf8",
    );
    const ledger = new FilePreprodLedger(path);

    const recovered = await ledger.get("PAY-SET-DEMO-001");
    expect(recovered?.txRef).toBe("tx-PAY-SET-DEMO-001");
    expect(recovered?.updatedAt).toBeUndefined();
    expect(ledger.loadError).toBe(false);
  });

  it("surfaces a corrupt ledger and refuses to overwrite it", async () => {
    const { path } = await tempLedger();
    await writeFile(path, "{not json", "utf8");
    const ledger = new FilePreprodLedger(path);

    expect(await ledger.load());
    expect(ledger.loadError).toBe(true);
    await expect(ledger.set(record("PAY-1"))).rejects.toThrow(
      /unreadable|reconcile/i,
    );
  });
});
