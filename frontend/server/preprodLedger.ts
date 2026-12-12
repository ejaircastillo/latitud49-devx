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
  updatedAt: string;
}

interface LedgerFile {
  version: 1;
  records: Record<string, PreprodRecord>;
}

/**
 * File-backed ledger for the local Preprod bridge. It stores only public
 * payment references and states; it never writes signed transactions,
 * witnesses or wallet secrets. The file lives outside Git.
 */
export class FilePreprodLedger {
  readonly path: string;
  private records = new Map<string, PreprodRecord>();
  private loaded = false;
  private corrupt = false;

  constructor(path: string) {
    this.path = path;
  }

  get loadError(): boolean {
    return this.corrupt;
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;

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

      for (const [paymentId, record] of Object.entries(parsed.records)) {
        if (!isRecord(record)) {
          throw new Error(`invalid ledger record for ${paymentId}`);
        }
        this.records.set(paymentId, record);
      }
    } catch (error) {
      if (isNotFound(error)) {
        this.corrupt = false;
        return;
      }
      this.corrupt = true;
    }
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

    this.records.set(record.paymentId, { ...record });
    const payload: LedgerFile = {
      version: 1,
      records: Object.fromEntries(this.records),
    };
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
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
    typeof record.updatedAt === "string"
  );
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
