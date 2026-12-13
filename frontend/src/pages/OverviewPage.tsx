import { useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/Icons";
import { JourneyHistory, JourneyMap } from "../components/JourneyDetails";
import { formatDate } from "../components/Page";
import { ReceiptActions } from "../components/ReceiptActions";
import { TripSheet } from "../components/TripSheet";
import { fixture } from "../data/fixture";
import { selectSemaphore } from "../domain/trip";
import type { ScenarioState } from "../domain/types";
import { useScenario } from "../state/ScenarioContext";

const load = fixture.loads.find(item => item.loadId === fixture.trip.acceptedLoadId)!;
const destination = fixture.route.legs.at(-1)!.to;
const tripPath = `/viajes/${fixture.trip.tripId}`;
const titles = {
  receipt: "¿Cómo llegó la carga?",
  map: "Mapa del viaje",
  history: "Historial de custodia",
};

function headline(scenario: ScenarioState, closed: boolean) {
  const { incident, confirmationError, receipt, payments: { settlement } } = scenario;
  if (incident) return "Incidencia abierta";
  if (closed) return "Viaje cerrado · Pago confirmado";
  if (confirmationError) return "No se pudo consultar la confirmación";
  if (settlement.status === "submitted") return "Enviado, esperando confirmación";
  if (settlement.status === "failed") return "Falló la liquidación";
  if (settlement.status === "confirmed") return "Pago confirmado";
  if (settlement.txRef) return "Pago pendiente de confirmación";
  return receipt ? "Liquidación pendiente" : "Falta confirmar la entrega";
}

function NextAction({ onReceive }: { onReceive: () => void }) {
  const { scenario, mode, isProcessing, isCheckingConfirmation, refreshConfirmation } = useScenario();
  const { incident, trip, payments: { settlement } } = scenario;
  const arrow = <Icon name="arrow" size={20} />;

  if (incident) {
    return <Link className="trip-primary" to={tripPath + "/incidencia"}>Ver incidencia {arrow}</Link>;
  }
  if (trip.state === "in_custody" && settlement.status === "pending" && !settlement.txRef) {
    return (
      <button className="trip-primary" type="button" onClick={onReceive}
        disabled={isProcessing} aria-haspopup="dialog">
        Registrar recepción {arrow}
      </button>
    );
  }
  // Only the mock adapter can be queried here. Preprod reconciles in Liquidación.
  if (mode === "mock" && settlement.status === "submitted" && settlement.txRef) {
    return (
      <button className="trip-primary" type="button" disabled={isProcessing || isCheckingConfirmation}
        onClick={() => void refreshConfirmation()}>
        {isProcessing || isCheckingConfirmation ? "Consultando pago…" :
          scenario.confirmationError ? "Reintentar consulta" : "Consultar pago"}
      </button>
    );
  }
  if (isProcessing) {
    return <button className="trip-primary" type="button" disabled>Procesando pago…</button>;
  }
  return (
    <Link className="trip-primary" to={tripPath + "/liquidacion"}>
      {settlement.status === "confirmed" ? "Ver comprobante" : "Ver liquidación"} {arrow}
    </Link>
  );
}

export function OverviewPage() {
  const { scenario, mode, reset } = useScenario();
  const { receipt, incident, payments: { settlement } } = scenario;
  const [sheet, setSheet] = useState<keyof typeof titles | null>(null);
  const dismiss = () => setSheet(null);
  const { light } = selectSemaphore(scenario);
  const recipient = fixture.actors.consignee.displayName;
  const paymentMode = mode === "mock" ? "Simulado" : "Preprod · red de prueba";
  const expected = receipt?.declaredBoxes ?? load.boxes;
  const date = receipt?.occurredAt ?? fixture.route.receiptAt;

  return (
    <>
      <article className={`trip-card trip-${light}`}>
        <div className="trip-body">
          <div className="trip-state">
            <strong>
              {incident ? "Pago pendiente" : receipt ? "Recibida" : "En custodia"}
            </strong>
            <span>{mode === "mock" ? "Simulado" : "Recepción simulada"}</span>
          </div>
          <h1 aria-live="polite">{headline(scenario, light === "green")}</h1>
          <div className="trip-route">
            {load.from.name} <Icon name="arrow" /> {destination.synthetic ? "Destino ficticio" : destination.name}
          </div>
          <section className="trip-count">
            <strong>{receipt ? <>{receipt.receivedBoxes}<small>/{expected}</small></> : expected}</strong>
            <div>
              <b>{receipt ? "cajas recibidas" : "cajas esperadas"}</b>
              <span>
                {incident ? `Faltan ${expected - incident.receivedBoxes} · Con daños` :
                  receipt ? "Todas intactas" : `Fruta · ${load.weightKg} kg · ${load.volumeM3} m³`}
              </span>
            </div>
          </section>
          <dl className="trip-facts">
            <div><dt>{receipt ? "Recibió" : "Recibe"}</dt><dd>{recipient}</dd></div>
            <div>
              <dt>{receipt ? "Recepción" : "Entrega prevista"}</dt>
              <dd><time dateTime={date}>{formatDate(date)} h</time></dd>
            </div>
          </dl>
          {(receipt || settlement.txRef || mode === "preprod") && (
            <div className="trip-amount">
              <span>Liquidación <small>{paymentMode}</small></span>
              <strong>{incident ? "Sin envío" : `${Number(settlement.amountTAda)} ${settlement.asset}`}</strong>
            </div>
          )}
          <NextAction onReceive={() => setSheet("receipt")} />
        </div>
        <footer>
          <button type="button" onClick={() => setSheet("map")} aria-haspopup="dialog">
            <Icon name="map" /> Mapa
          </button>
          <button type="button" onClick={() => setSheet("history")} aria-haspopup="dialog">
            <Icon name="history" /> Historial
          </button>
        </footer>
      </article>
      {receipt && mode === "mock" && (
        <button type="button" className="trip-reset" onClick={reset}>
          <Icon name="refresh" size={16} /> Reiniciar escenario
        </button>
      )}
      {sheet && (
        <TripSheet title={titles[sheet]} onDismiss={dismiss}>
          {sheet === "map" && <JourneyMap />}
          {sheet === "history" && <JourneyHistory />}
          {sheet === "receipt" && (
            <>
              <p>Recepción final · Simulado</p>
              <strong>{recipient}</strong>
              <p>{destination.name} · {formatDate(date)} h</p>
              <ReceiptActions onSelect={dismiss} />
              <p>{mode === "mock" ? "100/100 inicia el pago simulado." :
                "100/100 habilita la liquidación en Preprod · red de prueba."} 98/100 abre una incidencia sin envío.</p>
            </>
          )}
        </TripSheet>
      )}
    </>
  );
}
