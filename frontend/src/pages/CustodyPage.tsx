import { Link } from "react-router-dom";
import { Badge, MockBadge } from "../components/Badges";
import {
  Card,
  CardHeader,
  DataList,
  Digest,
  Money,
  PageHeader,
  formatDateLong,
} from "../components/Page";
import { Icon } from "../components/Icons";
import { ConfirmationErrorNotice } from "../components/ConfirmationErrorNotice";
import { PendingConfirmation } from "../components/PendingConfirmation";
import { Semaphore } from "../components/Semaphore";
import { fixture } from "../data/fixture";
import { selectSemaphore, selectStatusLabel } from "../domain/trip";
import { useScenario } from "../state/ScenarioContext";

export function CustodyPage() {
  const {
    scenario,
    isProcessing,
    isCheckingConfirmation,
    confirmReceipt,
    refreshConfirmation,
    reset,
  } = useScenario();
  const semaphore = selectSemaphore(scenario);
  const state = scenario.trip.state;
  const canReceive = state === "in_custody" && !isProcessing;
  const settlement = scenario.payments.settlement;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Custodia"
        title="Despacho, traspaso y recepción final"
        description="El transportista despacha; el operador intermedio da fe de la custodia; solo el destinatario autorizado confirma la entrega final."
        actions={
          <div className="header-badges">
            <MockBadge />
            <Badge tone={state === "incident" ? "red" : state === "settled" ? "green" : "amber"}>
              {state === "incident"
                ? "Incidencia"
                : state === "settled"
                  ? "Liquidado"
                  : state === "received_conforming"
                    ? "Recepción declarada"
                    : "En custodia"}
            </Badge>
          </div>
        }
      />

      <div className="custody-grid">
        <Card className="custody-timeline">
          <CardHeader
            title="Eventos de custodia"
            meta={<span>Secuencia dispatch → handover → receipt</span>}
          />
          <div className="custody-events">
            {scenario.custody.map((event) => (
              <div className="custody-event" key={event.eventId}>
                <span className={`event-icon event-${event.type}`}>
                  <Icon
                    name={
                      event.type === "dispatch"
                        ? "truck"
                        : event.type === "handover"
                          ? "package"
                          : "check"
                    }
                    size={17}
                  />
                </span>
                <div className="event-copy">
                  <div className="event-heading">
                    <strong>{labelForEvent(event.type)}</strong>
                    <span className="muted">{formatDateLong(event.occurredAt)}</span>
                  </div>
                  <p>{event.note}</p>
                  <div className="event-meta">
                    <span className="mono">{event.actorId}</span>
                    <span>{event.boxes} cajas</span>
                    <Badge tone={event.condition === "intact" ? "green" : "red"}>
                      {event.condition}
                    </Badge>
                  </div>
                </div>
              </div>
            ))}
            {state === "in_custody" ? (
              <div className="custody-event custody-pending">
                <span className="event-icon">
                  <Icon name="lock" size={17} />
                </span>
                <div className="event-copy">
                  <strong>Recepción final pendiente</strong>
                  <p>
                    El destinatario autorizado todavía no declaró la recepción.
                    No se puede liquidar ni cerrar el viaje.
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </Card>

        <div className="custody-side">
          <Card className={state === "incident" ? "action-card incident-card" : "action-card"}>
            <CardHeader
              title={actionTitle(state)}
              meta={<span>Acción del destinatario autorizado</span>}
            />
            <Semaphore
              light={semaphore.light}
              label={semaphore.label}
              detail={semaphore.detail}
            />

            {state === "in_custody" ? (
              <>
                <p className="card-lead">
                  Declará la recepción final del lote {fixture.trip.lotId}. Las dos
                  variantes usan el mismo fixture y el mismo adaptador mock.
                </p>
                <div className="receipt-actions">
                  <button
                    type="button"
                    className="button button-primary button-lg"
                    onClick={() => void confirmReceipt(100, "intact")}
                    disabled={!canReceive}
                  >
                    <Icon name="check" size={17} />
                    Confirmar 100/100
                  </button>
                  <button
                    type="button"
                    className="button button-danger-ghost"
                    onClick={() => void confirmReceipt(98, "damaged")}
                    disabled={!canReceive}
                  >
                    <Icon name="alert" size={16} />
                    Registrar 98/100
                  </button>
                </div>
                <p className="fine-print">
                  100/100 dispara la liquidación mock. 98/100 abre incidencia y deja
                  la liquidación pendiente.
                </p>
              </>
            ) : null}

            {state === "received_conforming" || state === "settled" ? (
              <div className="settlement-progress">
                <div className="progress-heading">
                  <span className="eyebrow">Liquidación</span>
                  <Badge
                    tone={
                      scenario.payments.settlement.status === "confirmed"
                        ? "green"
                        : "amber"
                    }
                  >
                    {selectStatusLabel(scenario.payments.settlement.status)}
                  </Badge>
                </div>
                <ol className="settlement-steps">
                  <SettlementStep
                    done={scenario.settlementPhase !== "signing" || scenario.payments.settlement.status !== "pending"}
                    active={scenario.settlementPhase === "signing"}
                    label="Firma autorizada"
                  />
                  <SettlementStep
                    done={["submitted", "confirmed"].includes(scenario.payments.settlement.status)}
                    active={scenario.settlementPhase === "submitting"}
                    label="Transacción enviada"
                  />
                  <SettlementStep
                    done={scenario.payments.settlement.status === "confirmed"}
                    active={scenario.settlementPhase === "confirming"}
                    label="Confirmación observada"
                  />
                </ol>
                {scenario.payments.settlement.status === "confirmed" ? (
                  <div className="success-box">
                    <Icon name="check" size={19} />
                    <div>
                      <strong>Liquidación confirmada</strong>
                      <span>
                        <Money amount={scenario.payments.settlement.amountTAda} size="sm" />{" "}
                        en modo mock. No es Preprod.
                      </span>
                    </div>
                  </div>
                ) : scenario.confirmationError ? (
                  <ConfirmationErrorNotice
                    message={scenario.confirmationError}
                    isChecking={isCheckingConfirmation || isProcessing}
                    onRetry={() => void refreshConfirmation()}
                  />
                ) : settlement.status === "submitted" &&
                  settlement.txRef &&
                  scenario.settlementPhase === "awaiting_confirmation" ? (
                  <PendingConfirmation
                    txRef={settlement.txRef}
                    isChecking={isCheckingConfirmation || isProcessing}
                    onRefresh={() => void refreshConfirmation()}
                  />
                ) : (
                  <p className="fine-print">
                    {isProcessing
                      ? "El adaptador mock está procesando el pago. Esperá la confirmación."
                      : "La recepción quedó declarada; falta confirmar la liquidación."}
                  </p>
                )}
                <Link className="button button-secondary" to={`/viajes/${fixture.trip.tripId}/liquidacion`}>
                  Ver liquidación
                  <Icon name="arrow" size={15} />
                </Link>
              </div>
            ) : null}

            {state === "incident" ? (
              <div className="incident-box">
                <div className="incident-heading">
                  <span className="incident-icon">
                    <Icon name="alert" size={21} />
                  </span>
                  <div>
                    <strong>{scenario.incident?.incidentId}</strong>
                    <span>Incidencia abierta · cierre pendiente</span>
                  </div>
                </div>
                <p>
                  Se declararon {scenario.incident?.receivedBoxes}/100 cajas. La
                  liquidación sigue pendiente y no se declara cierre conforme.
                </p>
                <div className="button-row">
                  <Link className="button button-danger" to={`/viajes/${fixture.trip.tripId}/incidencia`}>
                    Ver incidencia
                    <Icon name="arrow" size={15} />
                  </Link>
                  <button type="button" className="button button-ghost" onClick={reset}>
                    <Icon name="refresh" size={15} />
                    Reiniciar
                  </button>
                </div>
              </div>
            ) : null}

            {state === "in_custody" ? (
              <button type="button" className="text-button reset-link" onClick={reset}>
                <Icon name="refresh" size={14} />
                Reiniciar escenario
              </button>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Recibo canónico" meta={<span>latitud49.receipt.v1</span>} />
            {scenario.receipt ? (
              <DataList
                items={[
                  {
                    label: "Recibidas",
                    value: `${scenario.receipt.receivedBoxes}/100`,
                    hint:
                      scenario.receipt.condition === "intact"
                        ? "Sin daño declarado."
                        : `${scenario.receipt.damagedBoxes ?? 0} cajas con daño.`,
                  },
                  {
                    label: "Condición",
                    value: <Badge tone={scenario.receipt.condition === "intact" ? "green" : "red"}>{scenario.receipt.condition}</Badge>,
                  },
                  {
                    label: "Actor",
                    value: fixture.actors.consignee.displayName,
                    hint: "Destinatario autorizado.",
                  },
                  {
                    label: "Evidencia",
                    value: <Digest value={scenario.receipt.evidenceDigest} />,
                    hint: "Digest sintético; no verifica físicamente las cajas.",
                  },
                ]}
              />
            ) : (
              <div className="empty-state">
                <Icon name="file" size={22} />
                <strong>Sin recibo todavía</strong>
                <p>
                  El recibo aparece cuando el destinatario autorizado declara la
                  recepción.
                </p>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function SettlementStep({
  done,
  active,
  label,
}: {
  done: boolean;
  active: boolean;
  label: string;
}) {
  return (
    <li className={`settlement-step ${done ? "done" : ""} ${active ? "active" : ""}`}>
      <span className="settlement-dot">{done ? "✓" : active ? "•" : ""}</span>
      <span>{label}</span>
    </li>
  );
}

function actionTitle(state: string) {
  if (state === "in_custody") return "Recepción final";
  if (state === "incident") return "Incidencia abierta";
  if (state === "settled") return "Viaje liquidado";
  return "Recepción conforme";
}

function labelForEvent(type: string) {
  const labels: Record<string, string> = {
    dispatch: "Despacho",
    handover: "Traspaso",
    receipt: "Recepción final",
  };
  return labels[type] ?? type;
}
