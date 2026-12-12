import type {
  PreprodConfirmResult,
  PreprodLedgerState as PublicLedgerState,
  PreprodPrepared,
  PreprodSignResult,
  PreprodSigner,
  PreprodState,
  PreprodStatus,
  PreprodSubmitResult,
  PreprodTreasuryStatus,
} from "../src/preprod/types.js";
import { FilePreprodLedger } from "./preprodLedger.js";

export interface PreprodPaymentRequest {
  tripId: string;
  paymentId: string;
  kind: "settlement";
  amountTAda: string;
  asset: "tADA";
  destination: string;
  evidenceDigest: `sha256:${string}`;
  counterpartyId: string;
}

export interface PreprodUnsigned {
  txId: string;
  cbor: string;
}

export interface PreprodRuntimeStatus {
  missing: string[];
  network: PreprodStatus["network"];
  treasury: PreprodTreasuryStatus | null;
  recipient: string | null;
  message: string;
}

export interface PreprodRuntime {
  verifyNetwork(): Promise<{
    network: PreprodStatus["network"];
    message: string;
  }>;
  status(): Promise<PreprodRuntimeStatus>;
  buildSettlement(request: PreprodPaymentRequest): Promise<PreprodUnsigned>;
  sign(
    signer: PreprodSigner,
    cbor: string,
  ): Promise<{ keyHash: string; witness: string }>;
  submit(
    unsigned: PreprodUnsigned,
    witnesses: string[],
  ): Promise<{ txRef: string; status: "submitted" }>;
  confirm(txRef: string): Promise<{
    txRef: string;
    status: "pending" | "confirmed" | "failed";
    blockHeight?: number;
  }>;
}

export type LoadRuntime = () => Promise<{
  runtime: PreprodRuntime | null;
  missing: string[];
  message?: string;
}>;

export class PreprodServiceError extends Error {
  readonly statusCode: number;
  readonly missing?: string[];
  readonly reconciliationRequired?: boolean;
  readonly txRef?: string;

  constructor(
    message: string,
    statusCode = 409,
    options: {
      missing?: string[];
      reconciliationRequired?: boolean;
      txRef?: string;
    } = {},
  ) {
    super(message);
    this.name = "PreprodServiceError";
    this.statusCode = statusCode;
    this.missing = options.missing;
    this.reconciliationRequired = options.reconciliationRequired;
    this.txRef = options.txRef;
  }
}

export class PreprodService {
  private readonly loadRuntime: LoadRuntime;
  private readonly ledger: FilePreprodLedger;
  private readonly paymentId: string;
  private readonly request: PreprodPaymentRequest;
  private runtimePromise: ReturnType<LoadRuntime> | null = null;
  private prepared: {
    unsigned: PreprodUnsigned;
    witnesses: Map<PreprodSigner, string>;
    keyHashes: Map<PreprodSigner, string>;
  } | null = null;
  private reconciliation = false;
  private prepareGeneration = 0;
  private preparePromise: Promise<PreprodPrepared> | null = null;
  private submitPromise: Promise<PreprodSubmitResult> | null = null;

  constructor(input: {
    loadRuntime: LoadRuntime;
    ledger: FilePreprodLedger;
    paymentId: string;
    request: PreprodPaymentRequest;
  }) {
    this.loadRuntime = input.loadRuntime;
    this.ledger = input.ledger;
    this.paymentId = input.paymentId;
    this.request = input.request;
  }

  async status(): Promise<PreprodStatus> {
    const loaded = await this.getRuntime();
    const record = await this.ledger.get(this.paymentId);
    const reconciliationRequired =
      this.reconciliation || this.ledger.loadError || record?.state === "sending";

    if (!loaded.runtime) {
      return {
        configured: false,
        ready: false,
        network: { name: null, magic: null, valid: false },
        treasury: null,
        recipient: null,
        missing: loaded.missing,
        reconciliationRequired,
        message:
          loaded.message ??
          "Preprod no está configurado. Revisá las variables y la tesorería.",
      };
    }

    let runtimeStatus: PreprodRuntimeStatus;
    try {
      runtimeStatus = await loaded.runtime.status();
    } catch (error) {
      return {
        configured: loaded.missing.length === 0,
        ready: false,
        network: { name: null, magic: null, valid: false },
        treasury: null,
        recipient: null,
        missing: loaded.missing,
        reconciliationRequired,
        message: errorMessage(error),
      };
    }

    const missing = [...loaded.missing, ...runtimeStatus.missing];
    const ready =
      missing.length === 0 &&
      runtimeStatus.network.valid &&
      runtimeStatus.treasury?.active === true &&
      !reconciliationRequired;

    return {
      configured: missing.length === 0,
      ready,
      network: runtimeStatus.network,
      treasury: runtimeStatus.treasury,
      recipient: runtimeStatus.recipient,
      missing,
      reconciliationRequired,
      message: ready
        ? "Preprod validada: red magic 1 y tesorería activa."
        : runtimeStatus.message ||
          (reconciliationRequired
            ? "El estado local es incierto; requiere conciliación."
            : "Preprod todavía no está listo."),
    };
  }

  async state(): Promise<PreprodState> {
    const record = await this.ledger.get(this.paymentId);
    const state: PublicLedgerState = record?.state ?? "none";
    const reconciliationRequired =
      this.reconciliation || this.ledger.loadError || state === "sending";

    return {
      paymentId: this.paymentId,
      txRef: record?.txRef ?? null,
      state,
      ...(record?.blockHeight !== undefined
        ? { blockHeight: record.blockHeight }
        : {}),
      ...(record?.validUntil !== undefined
        ? { validUntil: record.validUntil }
        : {}),
      reconciliationRequired,
      message: this.stateMessage(state, reconciliationRequired),
      prepared: this.prepared ? this.preparedView() : null,
    };
  }

  async prepare(): Promise<PreprodPrepared> {
    if (this.preparePromise) {
      return this.preparePromise;
    }

    const generation = this.prepareGeneration;
    const operation = this.doPrepare(generation);
    let wrapped: Promise<PreprodPrepared>;
    wrapped = operation.finally(() => {
      if (this.preparePromise === wrapped) {
        this.preparePromise = null;
      }
    });
    this.preparePromise = wrapped;
    return wrapped;
  }

  private async doPrepare(generation: number): Promise<PreprodPrepared> {
    const record = await this.ledger.get(this.paymentId);
    if (this.ledger.loadError) {
      throw new PreprodServiceError(
        "El ledger local es ilegible; requiere conciliación antes de reconstruir.",
        409,
        { reconciliationRequired: true },
      );
    }

    if (record && ["sending", "sent", "confirmed"].includes(record.state)) {
      throw new PreprodServiceError(
        record.state === "confirmed"
          ? "Este pago ya está confirmado."
          : "Este pago ya fue enviado. Consultá el mismo txRef; no se reconstruye.",
        409,
        {
          reconciliationRequired: record.state === "sending",
        },
      );
    }

    const status = await this.status();
    if (!status.ready) {
      throw new PreprodServiceError(
        status.message,
        409,
        {
          missing: status.missing,
          reconciliationRequired: status.reconciliationRequired,
        },
      );
    }

    const loaded = await this.getRuntime();
    if (!loaded.runtime) {
      throw new PreprodServiceError("Preprod no está configurado.", 409, {
        missing: loaded.missing,
      });
    }

    if (this.prepared) {
      return this.preparedView();
    }

    const unsigned = await loaded.runtime.buildSettlement(this.request);
    if (generation !== this.prepareGeneration) {
      throw new PreprodServiceError(
        "La preparación fue invalidada por un cambio de recepción; no se puede firmar.",
        409,
      );
    }
    this.prepared = {
      unsigned,
      witnesses: new Map(),
      keyHashes: new Map(),
    };
    this.reconciliation = false;
    return this.preparedView();
  }

  async sign(signer: PreprodSigner): Promise<PreprodSignResult> {
    const prepared = this.prepared;
    if (!prepared) {
      throw new PreprodServiceError(
        "No hay una liquidación preparada para firmar.",
        409,
      );
    }

    const loaded = await this.getRuntime();
    if (!loaded.runtime) {
      throw new PreprodServiceError("Preprod no está configurado.", 409, {
        missing: loaded.missing,
      });
    }

    if (prepared.witnesses.has(signer)) {
      return {
        bodyHash: prepared.unsigned.txId,
        signer,
        keyHash: prepared.keyHashes.get(signer) ?? "",
        signedBy: [...prepared.witnesses.keys()],
      };
    }

    const signature = await loaded.runtime.sign(signer, prepared.unsigned.cbor);
    if (this.prepared !== prepared) {
      throw new PreprodServiceError(
        "La preparación fue invalidada mientras se firmaba; la firma se descarta.",
        409,
      );
    }
    prepared.witnesses.set(signer, signature.witness);
    prepared.keyHashes.set(signer, signature.keyHash);

    return {
      bodyHash: prepared.unsigned.txId,
      signer,
      keyHash: signature.keyHash,
      signedBy: [...prepared.witnesses.keys()],
    };
  }

  async invalidatePrepared(): Promise<PreprodState> {
    // A prepared body has not been sent. Bump the generation so an in-flight
    // prepare cannot publish a body after this invalidation.
    this.prepareGeneration += 1;
    this.prepared = null;
    return this.state();
  }

  async submit(): Promise<PreprodSubmitResult> {
    if (this.submitPromise) {
      return this.submitPromise;
    }

    const operation = this.doSubmit();
    let wrapped: Promise<PreprodSubmitResult>;
    wrapped = operation.finally(() => {
      if (this.submitPromise === wrapped) {
        this.submitPromise = null;
      }
    });
    this.submitPromise = wrapped;
    return wrapped;
  }

  private async doSubmit(): Promise<PreprodSubmitResult> {
    if (this.reconciliation) {
      throw new PreprodServiceError(
        "El pago requiere conciliación; el reenvío está bloqueado.",
        409,
        { reconciliationRequired: true },
      );
    }

    if (!this.prepared) {
      throw new PreprodServiceError(
        "No hay una liquidación preparada para enviar.",
        409,
      );
    }

    if (this.prepared.witnesses.size < 2) {
      throw new PreprodServiceError(
        "Faltan firmas: se requieren las dos billeteras de prueba.",
        409,
      );
    }

    const loaded = await this.getRuntime();
    if (!loaded.runtime) {
      throw new PreprodServiceError("Preprod no está configurado.", 409, {
        missing: loaded.missing,
      });
    }

    const { unsigned, witnesses } = this.prepared;
    try {
      const result = await loaded.runtime.submit(unsigned, [...witnesses.values()]);
      // The runtime/adapter persists the public record before sending. Never
      // keep witnesses or signed bytes after submission.
      this.prepared = null;
      return result;
    } catch (error) {
      this.reconciliation = true;
      const record = await this.ledger.get(this.paymentId);
      if (record && record.state !== "sent" && record.state !== "confirmed") {
        try {
          await this.ledger.set({
            ...record,
            state: "sending",
            updatedAt: new Date().toISOString(),
          });
        } catch {
          // Keep the in-memory reconciliation flag; no retry is offered.
        }
      }
      this.prepared = null;
      throw new PreprodServiceError(
        `No se pudo confirmar el envío: ${errorMessage(error)}. No se reconstruye; consultá el mismo hash o requiere conciliación.`,
        409,
        {
          reconciliationRequired: true,
          txRef: unsigned.txId,
        },
      );
    }
  }

  async confirm(): Promise<PreprodConfirmResult> {
    const record = await this.ledger.get(this.paymentId);
    if (!record?.txRef) {
      throw new PreprodServiceError(
        "No hay un txRef guardado para consultar.",
        404,
      );
    }

    const loaded = await this.getRuntime();
    if (!loaded.runtime) {
      throw new PreprodServiceError(
        "Preprod no está configurado; no se puede consultar el txRef.",
        409,
        { missing: loaded.missing },
      );
    }

    try {
      const network = await loaded.runtime.verifyNetwork();
      if (!network.network.valid) {
        throw new PreprodServiceError(
          network.message || "La red no es Preprod; no se consulta el txRef.",
          409,
          { reconciliationRequired: true },
        );
      }
    } catch (error) {
      if (error instanceof PreprodServiceError) throw error;
      this.reconciliation = true;
      throw new PreprodServiceError(
        `No se pudo verificar Preprod al conciliar: ${errorMessage(error)}.`,
        409,
        { reconciliationRequired: true },
      );
    }

    let result: Awaited<ReturnType<PreprodRuntime["confirm"]>>;
    try {
      result = await loaded.runtime.confirm(record.txRef);
    } catch (error) {
      this.reconciliation = true;
      throw new PreprodServiceError(
        `No se pudo consultar la confirmación: ${errorMessage(error)}. Requiere conciliación.`,
        409,
        { reconciliationRequired: true, txRef: record.txRef },
      );
    }

    if (result.status === "confirmed" || result.status === "failed") {
      await this.ledger.set({
        ...record,
        state: result.status,
        ...(result.blockHeight !== undefined
          ? { blockHeight: result.blockHeight }
          : {}),
        updatedAt: new Date().toISOString(),
      });
      this.reconciliation = false;
    } else {
      await this.ledger.set({
        ...record,
        state: "sent",
        updatedAt: new Date().toISOString(),
      });
    }

    return result;
  }

  private async getRuntime(): ReturnType<LoadRuntime> {
    this.runtimePromise ??= this.loadRuntime();
    return this.runtimePromise;
  }

  private preparedView(): PreprodPrepared {
    if (!this.prepared) {
      throw new PreprodServiceError("No hay una liquidación preparada.", 409);
    }
    return {
      paymentId: this.paymentId,
      txId: this.prepared.unsigned.txId,
      destination: this.request.destination,
      amountTAda: this.request.amountTAda,
      signedBy: [...this.prepared.witnesses.keys()],
      status: "awaiting_signatures",
    };
  }

  private stateMessage(
    state: PublicLedgerState,
    reconciliationRequired: boolean,
  ): string {
    if (this.ledger.loadError) {
      return "El ledger local es ilegible; requiere conciliación y no se habilita el reenvío.";
    }
    if (reconciliationRequired) {
      return "El envío no tiene un acuse cierto; requiere conciliación. Se conserva el txRef para consultar, pero no se reconstruye.";
    }
    switch (state) {
      case "none":
        return "No hay un pago Preprod preparado.";
      case "built":
        return "Hay un cuerpo construido sin enviar; se puede reconstruir de forma segura.";
      case "sent":
        return "Pago enviado y pendiente de confirmación; se consulta el mismo txRef.";
      case "confirmed":
        return "Pago confirmado en Preprod.";
      case "failed":
        return "Pago fallido de forma concluyente; no se reenvía automáticamente.";
      default:
        return "Estado de pago desconocido.";
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Error de Preprod desconocido.";
}
