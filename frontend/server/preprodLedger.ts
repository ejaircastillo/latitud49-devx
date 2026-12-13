import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type PreprodRecordState =
  | "built"
  | "sending"
  | "sent"
  | "confirmed"
  | "failed";

/** Public payment metadata only. Never a witness, CBOR or mnemonic. */
export interface PreprodRecord {
  paymentId: string;
  kind: "settlement";
  txRef: string;
  state: PreprodRecordState;
  walletInput: { txHash: string; outputIndex: number };
  validUntil: number;
  blockHeight?: number;
  updatedAt?: string;
}

interface LedgerFile {
  version: 1;
  records: Record<string, PreprodRecord>;
}

/**
 * File-backed ledger for the local Preprod bridge. It stores only public
 * payment references and states; it never writes signed transactions,
 * witnesses or wallet secrets. The file lives outside Git.
 *
 * Reads share one in-flight load; writes are serialized so concurrent
 * state/API reads cannot observe a half-loaded file or lose a record.
 */
export class FilePreprodLedger {
  readonly path: string;
  private records = new Map<string, PreprodRecord>();
  private loadPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private corrupt = false;
  private writes = 0;

  constructor(path: string) {
    this.path = path;
  }

  get loadError(): boolean {
    return this.corrupt;
  }

  async load(): Promise<void> {
    this.loadPromise ??= this.readFromDisk();
    return this.loadPromise;
  }

  async get(paymentId: string): Promise<PreprodRecord | undefined> {
    await this.load();
    const record = this.records.get(paymentId);
    return record ? { ...record } : undefined;
  }

  async set(record: PreprodRecord): Promise<void> {
    await this.load();
    if (this.corrupt) {
      throw new Error(
        "the local ledger is unreadable; reconcile before writing again",
      );
    }

    const write = this.writeQueue.then(() => this.writeRecord(record));
    this.writeQueue = write.catch(() => {});
    await write;
  }

  private async readFromDisk(): Promise<void> {
    try {
      const raw = await readFile(this.path, "utf8");
      const parsed = JSON.parse(raw) as Partial<LedgerFile>;
      if (
        parsed.version !== 1 ||
        typeof parsed.records !== "object" ||
        parsed.records === null
      ) {
        throw new Error("ledger file has an unknown shape");
      }

      const next = new Map<string, PreprodRecord>();
      for (const [paymentId, record] of Object.entries(parsed.records)) {
        if (!isRecord(record)) {
          throw new Error(`invalid ledger record for ${paymentId}`);
        }
        next.set(paymentId, { ...record });
      }
      this.records = next;
      this.corrupt = false;
    } catch (error) {
      if (isNotFound(error)) {
        this.corrupt = false;
        return;
      }
      this.corrupt = true;
    }
  }

  private async writeRecord(record: PreprodRecord): Promise<void> {
    const normalized: PreprodRecord = {
      ...record,
      updatedAt: record.updatedAt ?? new Date().toISOString(),
    };
    this.records.set(normalized.paymentId, normalized);
    const payload: LedgerFile = {
      version: 1,
      records: Object.fromEntries(this.records),
    };
    await mkdir(dirname(this.path), { recursive: true });
    this.writes += 1;
    const tmp = `${this.path}.${process.pid}.${this.writes}.tmp`;
    await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await rename(tmp, this.path);
  }
}

function isRecord(value: unknown): value is PreprodRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<PreprodRecord>;
  return (
    typeof record.paymentId === "string" &&
    record.kind === "settlement" &&
    typeof record.txRef === "string" &&
    ["built", "sending", "sent", "confirmed", "failed"].includes(
      String(record.state),
    ) &&
    typeof record.walletInput === "object" &&
    record.walletInput !== null &&
    typeof record.walletInput.txHash === "string" &&
    typeof record.walletInput.outputIndex === "number" &&
    typeof record.validUntil === "number" &&
    (record.updatedAt === undefined || typeof record.updatedAt === "string")
  );
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
