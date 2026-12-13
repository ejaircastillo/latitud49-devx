import { fixture } from "../data/fixture";
import type {
  CustodyEvent,
  Incident,
  PaymentIntent,
  PaymentStatus,
  Receipt,
  ScenarioState,
  SemaphoreState,
  TimelineStep,
  TripState,
} from "./types";

export const NEGATIVE_RECEIPT_DIGEST =
  "sha256:ae4598b9c061c58af90e6d4f6378b60a080c0227a82d00810dbbbbe5abb4b3f7" as const;

const withoutReceipt = fixture.custody.filter((event) => event.type !== "receipt");

export function createInitialState(): ScenarioState {
  const settlement: PaymentIntent = {
    ...fixture.payments.settlement,
    status: "pending",
    txRef: undefined,
  };

  return {
    trip: {
      ...fixture.trip,
      state: "in_custody",
      custodyEventIds: withoutReceipt.map((event) => event.eventId),
      incidentId: null,
    },
    document: fixture.documentRequirement,
    payments: {
      advance: fixture.payments.advance,
      settlement,
    },
    custody: withoutReceipt,
    receipt: null,
    incident: null,
    settlementPhase: "idle",
    confirmationError: null,
  };
}

function receiptFor(
  receivedBoxes: number,
  condition: Receipt["condition"],
): Receipt {
  const conforming = receivedBoxes === 100 && condition === "intact";
  const template = conforming ? fixture.receipt : fixture.negativeReceipt;

  return {
    receiptId: template.receiptId,
    version: "latitud49.receipt.v1",
    tripId: fixture.trip.tripId,
    lotId: fixture.trip.lotId,
    actorId: fixture.actors.consignee.actorId,
    declaredBoxes: 100,
    receivedBoxes,
    damagedBoxes: conforming ? 0 : Math.max(0, 100 - receivedBoxes),
    condition,
    occurredAt: template.occurredAt,
    evidenceDigest: conforming
      ? fixture.receipt.evidenceDigest
      : NEGATIVE_RECEIPT_DIGEST,
    signatureMode: "synthetic",
    signature: conforming
      ? fixture.receipt.signature
      : "SYNTHETIC_NOT_A_REAL_SIGNATURE",
  };
}

export function applyReceipt(
  state: ScenarioState,
  receivedBoxes: number,
  condition: Receipt["condition"],
): ScenarioState {
  if (state.trip.state !== "in_custody") {
    return state;
  }

  const conforming = receivedBoxes === 100 && condition === "intact";
  const receipt = receiptFor(receivedBoxes, condition);
  const receiptEvent: CustodyEvent = conforming
    ? {
        ...fixture.custody[2],
        boxes: receivedBoxes,
        condition,
        evidenceDigest: receipt.evidenceDigest,
      }
    : {
        eventId: "CUST-DEMO-004",
        tripId: fixture.trip.tripId,
        type: "receipt",
        actorId: fixture.actors.consignee.actorId,
        boxes: receivedBoxes,
        condition,
        occurredAt: fixture.negativeReceipt.occurredAt,
        evidenceDigest: receipt.evidenceDigest,
        note: "Recepción final declarada con faltante/daño; cierre pendiente.",
      };

  const incident: Incident | null = conforming
    ? null
    : {
        incidentId: fixture.negativeReceipt.incidentId,
        tripId: fixture.trip.tripId,
        reason: "receipt_mismatch",
        openedAt: fixture.negativeReceipt.occurredAt,
        status: "open",
        receivedBoxes,
        declaredBoxes: 100,
        damagedBoxes: Math.max(0, 100 - receivedBoxes),
      };

  return {
    ...state,
    trip: {
      ...state.trip,
      state: conforming ? "received_conforming" : "incident",
      custodyEventIds: [...state.trip.custodyEventIds, receiptEvent.eventId],
      incidentId: incident?.incidentId ?? null,
    },
    custody: [...state.custody, receiptEvent],
    receipt,
    incident,
  };
}

export function setSettlementStatus(
  state: ScenarioState,
  status: PaymentStatus,
  txRef?: string,
): ScenarioState {
  const settlement: PaymentIntent = {
    ...state.payments.settlement,
    status,
    txRef: txRef ?? state.payments.settlement.txRef,
  };

  return {
    ...state,
    trip: {
      ...state.trip,
      state:
        status === "confirmed"
          ? ("settled" as TripState)
          : state.trip.state,
    },
    payments: {
      ...state.payments,
      settlement,
    },
    settlementPhase:
      status === "signed"
        ? "signing"
        : status === "submitted"
          ? "submitting"
          : status === "confirmed"
            ? "idle"
            : state.settlementPhase,
  };
}

export function setSettlementPhase(
  state: ScenarioState,
  phase: ScenarioState["settlementPhase"],
): ScenarioState {
  return { ...state, settlementPhase: phase };
}

export function resetScenario(): ScenarioState {
  return createInitialState();
}

export function selectSemaphore(state: ScenarioState): SemaphoreState {
  if (state.trip.state === "incident" || state.incident) {
    return {
      light: "red",
      label: "Bloqueado",
      detail:
        "Recepción 98/100: incidencia abierta. La liquidación queda pendiente y el cierre no es conforme.",
    };
  }

  if (
    state.document.status === "rejected" ||
    state.payments.advance.status === "failed" ||
    state.payments.settlement.status === "failed"
  ) {
    return {
      light: "red",
      label: "Bloqueado",
      detail: "Hay un requisito o pago rechazado.",
    };
  }

  if (
    state.trip.state === "settled" &&
    state.receipt?.receivedBoxes === 100 &&
    state.receipt.condition === "intact" &&
    state.payments.settlement.status === "confirmed"
  ) {
    return {
      light: "green",
      label: "Conforme",
      detail:
        "Recepción 100/100 intacta y liquidación confirmada. En modo mock: no es evidencia Preprod.",
    };
  }

  return {
    light: "yellow",
    label: "En curso",
    detail:
      "El lote está en custodia o la liquidación aún no fue confirmada. Falta la recepción final.",
  };
}

export function selectTimeline(state: ScenarioState): TimelineStep[] {
  const has = (type: CustodyEvent["type"]) =>
    state.custody.some((event) => event.type === type);
  const settled = state.trip.state === "settled";
  const incident = state.trip.state === "incident";

  return [
    {
      id: "return",
      label: "Retorno",
      detail: "Capacidad publicada",
      status: "done",
    },
    {
      id: "load",
      label: "Carga",
      detail: "TR-DEMO-001 compatible",
      status: "done",
    },
    {
      id: "document",
      label: "Documento",
      detail: "Revisión humana",
      status: state.document.status === "approved" ? "done" : "current",
    },
    {
      id: "advance",
      label: "Adelanto",
      detail: "30 tADA",
      status:
        state.payments.advance.status === "confirmed" ? "done" : "current",
    },
    {
      id: "dispatch",
      label: "Despacho",
      detail: "100 cajas",
      status: has("dispatch") ? "done" : "pending",
    },
    {
      id: "handover",
      label: "Traspaso",
      detail: "Bahía Blanca",
      status: has("handover") ? "done" : "pending",
    },
    {
      id: "receipt",
      label: "Recepción",
      detail: incident ? "98/100" : state.receipt ? "100/100" : "Pendiente",
      status: incident ? "incident" : state.receipt ? "done" : "current",
    },
    {
      id: "settlement",
      label: "Liquidación",
      detail: settled ? "Confirmada" : incident ? "Pendiente" : "Pendiente",
      status: incident ? "incident" : settled ? "done" : "pending",
    },
  ];
}

export function selectStatusLabel(status: PaymentStatus): string {
  const labels: Record<PaymentStatus, string> = {
    pending: "Pendiente",
    signed: "Firmado",
    submitted: "Enviado",
    confirmed: "Confirmado",
    failed: "Fallido",
  };
  return labels[status];
}
