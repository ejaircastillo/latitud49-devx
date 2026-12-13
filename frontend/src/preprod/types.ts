export type PreprodSigner = "producer" | "consignee";

export type PreprodLedgerState =
  | "none"
  | "built"
  | "sending"
  | "sent"
  | "confirmed"
  | "failed";

export interface PreprodNetworkStatus {
  name: "preprod" | null;
  magic: 1 | null;
  valid: boolean;
}

export interface PreprodTreasuryStatus {
  active: boolean;
  address: string | null;
  balanceTAda: string | null;
  threshold: number | null;
  members: string[];
}

export interface PreprodStatus {
  configured: boolean;
  ready: boolean;
  network: PreprodNetworkStatus;
  treasury: PreprodTreasuryStatus | null;
  recipient: string | null;
  missing: string[];
  reconciliationRequired: boolean;
  message: string;
}

export interface PreprodPrepared {
  paymentId: string;
  txId: string;
  destination: string;
  amountTAda: string;
  signedBy: PreprodSigner[];
  status: "awaiting_signatures";
}

export interface PreprodState {
  paymentId: string;
  txRef: string | null;
  state: PreprodLedgerState;
  blockHeight?: number;
  validUntil?: number;
  reconciliationRequired: boolean;
  message: string;
  prepared: PreprodPrepared | null;
}

export interface PreprodSignResult {
  bodyHash: string;
  signer: PreprodSigner;
  keyHash: string;
  signedBy: PreprodSigner[];
}

export interface PreprodSubmitResult {
  txRef: string;
  status: "submitted";
}

export interface PreprodConfirmResult {
  txRef: string;
  status: "pending" | "confirmed" | "failed";
  blockHeight?: number;
}

export interface PreprodApiError {
  error: string;
  missing?: string[];
  reconciliationRequired?: boolean;
  txRef?: string;
}
