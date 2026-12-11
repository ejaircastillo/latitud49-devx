import { Link } from "react-router-dom";
import { Badge } from "../components/Badges";
import { Card, CardHeader, DataList, Money, PageHeader } from "../components/Page";
import { PaymentPanel } from "../components/PaymentPanel";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";
import { useScenario } from "../state/ScenarioContext";

export function SettlementPage() {
  const { scenario } = useScenario();
  const settlement = scenario.payments.settlement;
  const incident = scenario.incident;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Liquidación"
        title="El cierre se muestra solo con confirmación observada"
        description="La liquidación es el 70 tADA restante. Si la recepción es 98/100 o hay daño, queda pendiente y el cierre no se declara conforme."
        actions={
          incident ? (
            <Badge tone="red" icon="alert">
              Cierre pendiente
            </Badge>
          ) : settlement.status === "confirmed" ? (
            <Badge tone="green" icon="check">
              Confirmada
            </Badge>
          ) : (
            <Badge tone="amber">Pendiente</Badge>
          )
        }
      />

      <div className="two-column">
        <PaymentPanel
          payment={settlement}
          title="Liquidación del flete"
          description="Se habilita después de la recepción conforme 100/100 y la verificación del productor."
          evidenceDigest={scenario.receipt?.evidenceDigest ?? scenario.document.evidenceDigest}
        />

        <Card>
          <CardHeader title="Estado del cierre" />
          {incident ? (
            <div className="incident-summary">
              <div className="incident-icon">
                <Icon name="alert" size={22} />
              </div>
              <div>
                <h2>Incidencia abierta</h2>
                <p>
                  Se declararon {incident.receivedBoxes}/100 cajas. La liquidación
                  permanece pendiente; no hay cierre conforme ni arbitraje en esta
                  versión.
                </p>
                <Link className="button button-danger" to={`/viajes/${fixture.trip.tripId}/incidencia`}>
                  Ver incidencia
                  <Icon name="arrow" size={15} />
                </Link>
              </div>
            </div>
          ) : settlement.status === "confirmed" ? (
            <div className="success-summary">
              <div className="success-icon">
                <Icon name="check" size={22} />
              </div>
              <div>
                <h2>Liquidación confirmada</h2>
                <p>
                  Recepción 100/100 intacta. El pago quedó confirmado en el adaptador
                  mock; no es evidencia Preprod.
                </p>
                <Money amount={settlement.amountTAda} size="sm" />
              </div>
            </div>
          ) : (
            <>
              <p className="card-lead">
                La recepción final todavía no está confirmada. La UI mantiene el
                semáforo en amarillo y no declara liquidación.
              </p>
              <Link className="button button-secondary" to={`/viajes/${fixture.trip.tripId}/custodia`}>
                Ir a recepción
                <Icon name="arrow" size={15} />
              </Link>
            </>
          )}
          <DataList
            items={[
              {
                label: "Adelanto",
                value: <Money amount={scenario.payments.advance.amountTAda} size="sm" />,
              },
              {
                label: "Liquidación",
                value: <Money amount={settlement.amountTAda} size="sm" />,
              },
              {
                label: "Estado del pago",
                value: settlement.status,
                hint: "Separado del estado del viaje.",
              },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
