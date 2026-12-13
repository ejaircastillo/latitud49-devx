import { Link } from "react-router-dom";
import { Badge } from "../components/Badges";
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
import { fixture } from "../data/fixture";
import { useScenario } from "../state/ScenarioContext";

export function IncidentPage() {
  const { scenario, mode, reset } = useScenario();
  const incident = scenario.incident;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Incidencia"
        title={incident ? `Faltan ${incident.declaredBoxes - incident.receivedBoxes} cajas` : "Sin incidencia abierta"}
        description={
          incident
            ? `Recibió ${fixture.actors.consignee.displayName} · Recepción simulada`
            : "El recorrido actual no tiene una recepción disconforme. Podés simular 98/100 desde custodia."
        }
        actions={
          incident ? (
            <Badge tone="red" icon="alert">
              Pago pendiente · Sin envío
            </Badge>
          ) : (
            <Badge tone="green">Sin incidencia</Badge>
          )
        }
      />

      {incident ? (
        <div className="two-column">
          <Card className="incident-detail-card">
            <CardHeader
              title={incident.incidentId}
              meta={<span>Abierta {formatDateLong(incident.openedAt)}</span>}
              action={<Badge tone="red">Abierta</Badge>}
            />
            <div className="big-number">
              <strong>{incident.receivedBoxes}</strong>
              <span>/ 100 cajas declaradas</span>
            </div>
            <DataList
              items={[
                {
                  label: "Declaradas",
                  value: `${incident.declaredBoxes}`,
                },
                {
                  label: "Recibidas",
                  value: `${incident.receivedBoxes}`,
                },
                {
                  label: "Con daño",
                  value: `${incident.damagedBoxes} cajas`,
                },
                {
                  label: "Motivo",
                  value: "Faltante y daños",
                },
                {
                  label: "Liquidación",
                  value: <Badge tone="amber">Pendiente</Badge>,
                  hint: "No se liquida hasta resolver la incidencia.",
                },
                {
                  label: "Cierre",
                  value: <Badge tone="red">Pendiente</Badge>,
                },
              ]}
            />
            <div className="button-row">
              <Link className="button button-secondary" to={`/viajes/${fixture.trip.tripId}/custodia`}>
                Volver a custodia
                <Icon name="arrow" size={15} />
              </Link>
              <button type="button" className="button button-ghost" onClick={reset}>
                <Icon name="refresh" size={15} />
                Reiniciar escenario
              </button>
            </div>
          </Card>

          <Card>
            <CardHeader title="Recibo declarado" />
            <DataList
              items={[
                {
                  label: "Recibo",
                  value: <span className="mono">{scenario.receipt?.receiptId}</span>,
                },
                {
                  label: "Condición",
                  value: <Badge tone="red">Con daños</Badge>,
                },
                {
                  label: "Evidencia",
                  value: scenario.receipt ? (
                    <Digest value={scenario.receipt.evidenceDigest} />
                  ) : (
                    "Sin evidencia"
                  ),
                  hint: "Digest sintético, no certificación.",
                },
                {
                  label: mode === "mock" ? "Liquidación · Simulado" : "Liquidación · Preprod · red de prueba",
                  value: (
                    <Money amount={scenario.payments.settlement.amountTAda} size="sm" />
                  ),
                },
              ]}
            />
            <div className="notice-row compact-notice">
              <div className="notice-icon notice-icon-red">
                <Icon name="alert" size={17} />
              </div>
              <p>
                Un recibo firmado demuestra qué fue declarado, no que las cajas hayan
                sido verificadas físicamente. No hay reclamos ni arbitraje en esta
                versión.
              </p>
            </div>
          </Card>
        </div>
      ) : (
        <Card>
          <div className="empty-state empty-state-large">
            <span className="empty-icon">
              <Icon name="check" size={26} />
            </span>
            <strong>No hay incidencia en este escenario</strong>
            <p>
              El recorrido 100/100 no abre incidencia. Para ver el caso 98/100,
              volvé a custodia y usá “Registrar 98/100”.
            </p>
            <Link className="button button-primary" to={`/viajes/${fixture.trip.tripId}/custodia`}>
              Ir a custodia
              <Icon name="arrow" size={15} />
            </Link>
          </div>
        </Card>
      )}
    </div>
  );
}
