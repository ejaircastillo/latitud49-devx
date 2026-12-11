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
