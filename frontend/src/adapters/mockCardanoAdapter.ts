import type {
  CardanoAdapter,
  PaymentRequest,
  SignedTx,
  UnsignedTx,
} from "../domain/types";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Development-only adapter. It is deliberately loud: every reference starts
 * with `mock:` and the network name is `mock`, never `preprod`.
 */
export class MockCardanoAdapter implements CardanoAdapter {
  readonly mode = "mock" as const;
  readonly networkName = "mock" as const;
  readonly networkMagic = null;

  async connect() {
    await wait(80);
    return {
      address: "addr_test1_mock_latitud49_demo_only",
      networkName: this.networkName,
      networkMagic: this.networkMagic,
    };
  }

  async buildAdvance(input: PaymentRequest): Promise<UnsignedTx> {
    await wait(120);
    return {
      txId: `mock-tx-${input.kind}-${input.paymentId}`,
      cbor: `mock-cbor:${input.paymentId}`,
    };
  }

  async buildSettlement(input: PaymentRequest): Promise<UnsignedTx> {
    await wait(120);
    return {
      txId: `mock-tx-${input.kind}-${input.paymentId}`,
      cbor: `mock-cbor:${input.paymentId}`,
    };
  }

  async submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }> {
    await wait(180);
    return {
      txRef: `mock:${tx.txId}`,
      status: "submitted",
    };
  }

  async confirm(txRef: string): Promise<{
    txRef: string;
    status: "confirmed";
    blockHeight: number;
  }> {
    await wait(220);
    return {
      txRef,
      status: "confirmed",
      blockHeight: 0,
    };
  }
}

export const mockCardanoAdapter = new MockCardanoAdapter();
