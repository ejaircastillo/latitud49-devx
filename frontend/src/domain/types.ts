export type Iso8601 = string;
export type Sha256Digest = `sha256:${string}`;

export type ActorRole =
  | "producer"
  | "carrier"
  | "document_reviewer"
  | "handover_operator"
  | "consignee";

export type TripState =
  | "published"
  | "agreed"
  | "dispatched"
  | "in_custody"
  | "received_conforming"
  | "settled"
  | "incident";

export type DocumentStatus = "missing" | "under_review" | "approved" | "rejected";
export type PaymentStatus = "pending" | "signed" | "submitted" | "confirmed" | "failed";
export type CompatibilityStatus = "compatible" | "incompatible";
export type Light = "green" | "yellow" | "red";
export type RuntimeMode = "mock" | "preprod";
export type ScenarioMode = "mock" | "preprod";

export interface ActorRef {
  actorId: string;
  role: ActorRole;
  displayName: string;
}

export interface Place {
  name: string;
  province?: string | null;
  country: "AR" | null;
  synthetic: boolean;
}

export interface Window {
  from: Iso8601;
  to: Iso8601;
}

export interface CapacityOffer {
  offerId: string;
  carrierId: string;
  from: Place;
  to: Place;
  pickupWindow: Window;
  weightKg: number;
  volumeM3: number;
  status: "published" | "withdrawn" | "matched";
}

export interface LoadOffer {
  loadId: string;
  lotId: string;
  producerId: string;
  from: Place;
  to: Place;
  pickupWindow: Window;
  boxes: number;
  weightKg: number;
  volumeM3: number;
  freightTAda: string;
  status: "candidate" | "accepted" | "rejected";
}

export interface CompatibilityCheck {
  code: "route" | "weight" | "volume" | "pickup_window";
  ok: boolean;
  detail: string;
}

export interface CompatibilityResult {
  loadId: string;
  status: CompatibilityStatus;
  checks: CompatibilityCheck[];
  reasons: string[];
}

export interface DocumentHistoryEntry {
  status: DocumentStatus;
  at: Iso8601;
  evidenceDigest?: Sha256Digest;
  reviewerId?: string;
  note: string;
}

export interface DocumentRequirement {
  requirementId: string;
  tripId: string;
  kind: string;
  status: DocumentStatus;
  evidenceDigest?: Sha256Digest;
  reviewerId?: string;
  reviewedAt?: Iso8601;
  history: DocumentHistoryEntry[];
}

export interface CustodyEvent {
  eventId: string;
  tripId: string;
  type: "dispatch" | "handover" | "receipt";
  actorId: string;
  boxes: number;
  condition: "intact" | "damaged" | "short";
  occurredAt: Iso8601;
  evidenceDigest?: Sha256Digest;
  note: string;
}

export interface Receipt {
  receiptId: string;
  version: "latitud49.receipt.v1";
  tripId: string;
  lotId: string;
  actorId: string;
  declaredBoxes: number;
  receivedBoxes: number;
  damagedBoxes?: number;
  condition: "intact" | "damaged" | "short";
  occurredAt: Iso8601;
  evidenceDigest: Sha256Digest;
  signatureMode: "synthetic" | "wallet";
  signature?: string;
}

export interface NegativeReceipt extends Receipt {
  resultingTripState: "incident";
  incidentId: string;
  settlementStatus: "pending";
  close: "pending";
  note: string;
}

export interface PaymentIntent {
  paymentId: string;
  tripId: string;
  kind: "advance" | "settlement";
  amountTAda: string;
  asset: "tADA";
  status: PaymentStatus;
  mode: RuntimeMode;
  networkName: RuntimeMode;
  networkMagic: 1 | null;
  txRef?: string;
  label?: string;
}

export interface Trip {
  tripId: string;
  lotId: string;
  capacityOfferId: string;
  acceptedLoadId: string;
  state: TripState;
  documentRequirementId: string;
  custodyEventIds: string[];
  advancePaymentId: string;
  settlementPaymentId: string;
  incidentId: string | null;
}

export interface Incident {
  incidentId: string;
  tripId: string;
  reason: "receipt_mismatch";
  openedAt: Iso8601;
  status: "open";
  receivedBoxes: number;
  declaredBoxes: number;
  damagedBoxes: number;
}

export interface RouteLeg {
  legId: string;
  from: Place;
  to: Place;
  road: string | null;
  synthetic: boolean;
  note: string;
}

export interface FixtureRoute {
  tripId: string;
  lotId: string;
  pickupWindow: Window;
  departAt: Iso8601;
  handoverAt: Iso8601;
  receiptAt: Iso8601;
  legs: RouteLeg[];
}

export interface Fixture {
  fixture: string;
  version: string;
  synthetic: boolean;
  runtime: {
    mode: RuntimeMode;
    networkName: RuntimeMode;
    networkMagic: 1 | null;
    preprodEvidence: boolean;
    label: string;
  };
  actors: {
    producer: ActorRef;
    carrier: ActorRef;
    documentReviewer: ActorRef;
    handoverOperator: ActorRef;
    consignee: ActorRef;
  };
  route: FixtureRoute;
  capacityOffer: CapacityOffer;
  loads: LoadOffer[];
  compatibility: {
    accepted: CompatibilityResult;
    rejected: CompatibilityResult;
  };
  trip: Trip;
  documentRequirement: DocumentRequirement;
  custody: CustodyEvent[];
  receipt: Receipt;
  payments: {
    advance: PaymentIntent;
    settlement: PaymentIntent;
  };
  negativeReceipt: NegativeReceipt;
  notes: string[];
}

export interface PaymentRequest {
  tripId: string;
  paymentId: string;
  kind: "advance" | "settlement";
  amountTAda: string;
  asset: "tADA";
  destination: string;
  evidenceDigest: Sha256Digest;
  counterpartyId: string;
}

export interface UnsignedTx {
  txId: string;
  cbor: string;
}

export interface SignedTx {
  txId: string;
  cbor: string;
}

export interface CardanoAdapter {
  readonly mode: RuntimeMode;
  readonly networkName: RuntimeMode;
  readonly networkMagic: 1 | null;
  connect(): Promise<{
    address: string;
    networkName: RuntimeMode;
    networkMagic: 1 | null;
  }>;
  buildAdvance(input: PaymentRequest): Promise<UnsignedTx>;
  buildSettlement(input: PaymentRequest): Promise<UnsignedTx>;
  submit(tx: SignedTx): Promise<{ txRef: string; status: "submitted" }>;
  confirm(txRef: string): Promise<{
    txRef: string;
    status: "confirmed" | "failed";
    blockHeight?: number;
  }>;
}

export interface ScenarioState {
  trip: Trip;
  document: DocumentRequirement;
  payments: {
    advance: PaymentIntent;
    settlement: PaymentIntent;
  };
  custody: CustodyEvent[];
  receipt: Receipt | null;
  incident: Incident | null;
  settlementPhase: "idle" | "signing" | "submitting" | "confirming" | "awaiting_confirmation" | "confirmation_error";
  confirmationError: string | null;
}

export interface SemaphoreState {
  light: Light;
  label: string;
  detail: string;
}

export interface TimelineStep {
  id: string;
  label: string;
  detail: string;
  status: "done" | "current" | "pending" | "incident";
}
