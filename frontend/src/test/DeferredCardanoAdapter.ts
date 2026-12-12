import type {
  CardanoAdapter,
  PaymentRequest,
  SignedTx,
  UnsignedTx,
} from "../domain/types";

type SubmitResult = { txRef: string; status: "submitted" };
type ConfirmResult = {
  txRef: string;
  status: "confirmed" | "failed";
  blockHeight?: number;
};

/**
 * Test-only adapter that lets a test hold the settlement at each async step.
 * It is deliberately not a Preprod adapter.
 */
export class DeferredCardanoAdapter implements CardanoAdapter {
  readonly mode = "mock" as const;
  readonly networkName = "mock" as const;
  readonly networkMagic = null;

  buildCalls = 0;
  submitCalls = 0;
  confirmCalls = 0;

  private buildResolve: ((value: UnsignedTx) => void) | null = null;
  private submitResolve: ((value: SubmitResult) => void) | null = null;
  private confirmResolve: ((value: ConfirmResult) => void) | null = null;
  private buildValue: UnsignedTx | null = null;
  private submitValue: SubmitResult | null = null;
  private confirmValue: ConfirmResult | null = null;

  async connect() {
    return {
      address: "addr_test1_mock_deferred_test_only",
      networkName: this.networkName,
      networkMagic: this.networkMagic,
    };
  }

  async buildAdvance(input: PaymentRequest): Promise<UnsignedTx> {
    return {
      txId: `mock-tx-advance-${input.paymentId}`,
      cbor: `mock-cbor:${input.paymentId}`,
    };
  }

  buildSettlement(_input: PaymentRequest): Promise<UnsignedTx> {
    this.buildCalls += 1;
    return new Promise((resolve) => {
      this.buildResolve = resolve;
      if (this.buildValue) {
        resolve(this.buildValue);
      }
    });
  }

  submit(_tx: SignedTx): Promise<SubmitResult> {
    this.submitCalls += 1;
    return new Promise((resolve) => {
      this.submitResolve = resolve;
      if (this.submitValue) {
        resolve(this.submitValue);
      }
    });
  }

  confirm(_txRef: string): Promise<ConfirmResult> {
    this.confirmCalls += 1;
    return new Promise((resolve) => {
      this.confirmResolve = resolve;
      if (this.confirmValue) {
        resolve(this.confirmValue);
      }
    });
  }

  resolveBuild(value: UnsignedTx) {
    this.buildValue = value;
    this.buildResolve?.(value);
  }

  resolveSubmit(value: SubmitResult) {
    this.submitValue = value;
    this.submitResolve?.(value);
  }

  resolveConfirm(value: ConfirmResult) {
    this.confirmValue = value;
    this.confirmResolve?.(value);
  }
}

/**
 * Test-only adapter that returns PENDING on the first confirmation check and
 * confirmed on the next one. It never rebuilds or resubmits on refresh.
 */
export class PendingThenConfirmedAdapter implements CardanoAdapter {
  readonly mode = "mock" as const;
  readonly networkName = "mock" as const;
  readonly networkMagic = null;

  buildCalls = 0;
  submitCalls = 0;
  confirmCalls = 0;
  confirmRefs: string[] = [];

  async connect() {
    return {
      address: "addr_test1_mock_pending_test_only",
      networkName: this.networkName,
      networkMagic: this.networkMagic,
    };
  }

  async buildAdvance(input: PaymentRequest): Promise<UnsignedTx> {
    return {
      txId: `mock-tx-advance-${input.paymentId}`,
      cbor: `mock-cbor:${input.paymentId}`,
    };
  }

  async buildSettlement(_input: PaymentRequest): Promise<UnsignedTx> {
    this.buildCalls += 1;
    return {
      txId: "mock-tx-settlement-PAY-SET-DEMO-001",
      cbor: "mock-cbor:PAY-SET-DEMO-001",
    };
  }

  async submit(_tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    this.submitCalls += 1;
    return {
      txRef: "mock:mock-tx-settlement-PAY-SET-DEMO-001",
      status: "submitted",
    };
  }

  async confirm(txRef: string) {
    this.confirmCalls += 1;
    this.confirmRefs.push(txRef);

    if (this.confirmCalls === 1) {
      const error = new Error("PENDING: sent and not observed yet") as Error & {
        code: string;
      };
      error.name = "AdapterError";
      error.code = "PENDING";
      throw error;
    }

    return {
      txRef,
      status: "confirmed" as const,
      blockHeight: 1,
    };
  }
}

/**
 * Test-only adapter: the first confirmation query fails with a non-PENDING
 * error; the next one succeeds. The UI must not turn that first error into a
 * pending payment.
 */
export class NonPendingConfirmErrorAdapter extends PendingThenConfirmedAdapter {
  override async confirm(txRef: string) {
    this.confirmCalls += 1;
    this.confirmRefs.push(txRef);

    if (this.confirmCalls === 1) {
      throw new Error("network unavailable");
    }

    return {
      txRef,
      status: "confirmed" as const,
      blockHeight: 1,
    };
  }
}
