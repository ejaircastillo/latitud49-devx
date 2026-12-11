import { Link } from "react-router-dom";
import { Badge, MockBadge, SyntheticBadge } from "../components/Badges";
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
import { Semaphore } from "../components/Semaphore";
import { Timeline } from "../components/Timeline";
import { fixture } from "../data/fixture";
import { selectSemaphore, selectTimeline } from "../domain/trip";
import { useScenario } from "../state/ScenarioContext";

export function OverviewPage() {
  const { scenario } = useScenario();
  const semaphore = selectSemaphore(scenario);
  const timeline = selectTimeline(scenario);
  const acceptedLoad = fixture.loads[0];
  const rejectedLoad = fixture.loads[1];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Viaje TRIP-DEMO-001"
        title="Un retorno, una carga parcial y una custodia trazable"
        description="El transportista vuelve vacío desde Río Gallegos. El productor ofrece 100 cajas de fruta; la compatibilidad, el documento y la recepción quedan a la vista."
        actions={
          <div className="header-badges">
            <MockBadge />
            <SyntheticBadge label="Datos sintéticos" />
          </div>
        }
      />

      <div className="overview-grid">
        <Card className="semaphore-card">
          <CardHeader
            title="Semáforo del viaje"
            meta={<span>Señal de UI, no prueba on-chain</span>}
          />
          <Semaphore
            light={semaphore.light}
            label={semaphore.label}
            detail={semaphore.detail}
          />
          <div className="semaphore-next">
            <span className="eyebrow">Siguiente paso</span>
            <strong>
              {scenario.trip.state === "in_custody"
                ? "Recepción final del destinatario"
                : scenario.trip.state === "incident"
                  ? "Cierre pendiente por incidencia"
                  : scenario.trip.state === "settled"
                    ? "Liquidación confirmada"
                    : "Confirmando liquidación"}
            </strong>
            <Link className="button button-secondary" to={`/viajes/${fixture.trip.tripId}/custodia`}>
              Ir a custodia
              <Icon name="arrow" size={15} />
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader title="Flete y lote" meta={<span>Fixture v1.0.0</span>} />
          <DataList
            items={[
              {
                label: "Lote",
                value: <span className="mono">{fixture.trip.lotId}</span>,
                hint: "100 cajas de fruta · 600 kg · 3 m³",
              },
              {
                label: "Ruta",
                value: "Río Gallegos → Bahía Blanca",
                hint: "Tramo final sintético fuera de Argentina",
              },
              {
                label: "Ventana de retiro",
                value: `${formatDateLong(fixture.route.pickupWindow.from)} → ${formatDateLong(
                  fixture.route.pickupWindow.to,
                )}`,
              },
              {
                label: "Flete total",
                value: <Money amount={acceptedLoad.freightTAda} size="sm" />,
                hint: "30 tADA de adelanto + 70 tADA de liquidación",
              },
            ]}
          />
        </Card>

        <Card className="timeline-card">
          <CardHeader
            title="Recorrido del lote"
            meta={<span>Retorno → carga → documento → adelanto → custodia → liquidación</span>}
          />
          <Timeline steps={timeline} />
        </Card>

        <Card>
          <CardHeader
            title="Cargas evaluadas"
            action={
              <Link className="link-action" to={`/viajes/${fixture.trip.tripId}/cargas`}>
                Ver detalle
                <Icon name="arrow" size={14} />
              </Link>
            }
          />
          <div className="mini-list">
            <div className="mini-row">
              <span className="mini-icon mini-icon-green">
                <Icon name="check" size={15} />
              </span>
              <div>
                <strong>{acceptedLoad.loadId}</strong>
                <span>
                  {acceptedLoad.weightKg} kg · {acceptedLoad.volumeM3} m³
                </span>
              </div>
              <Badge tone="green">Compatible</Badge>
            </div>
            <div className="mini-row">
              <span className="mini-icon mini-icon-red">
                <Icon name="cross" size={15} />
              </span>
              <div>
                <strong>{rejectedLoad.loadId}</strong>
                <span>
                  {rejectedLoad.weightKg} kg · excede 1.200 kg
                </span>
              </div>
              <Badge tone="red">Rechazada</Badge>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Documento y adelanto"
            action={
              <Link className="link-action" to={`/viajes/${fixture.trip.tripId}/documentos`}>
                Ver revisión
                <Icon name="arrow" size={14} />
              </Link>
            }
          />
          <div className="split-facts">
            <div>
              <span className="eyebrow">Requisito</span>
              <strong>{fixture.documentRequirement.kind}</strong>
              <Badge tone="green" icon="file">
                Aprobado
              </Badge>
              <span className="muted">
                Revisión humana · <Digest value={fixture.documentRequirement.evidenceDigest ?? ""} />
              </span>
            </div>
            <div>
              <span className="eyebrow">Adelanto</span>
              <Money amount={scenario.payments.advance.amountTAda} size="sm" />
              <Badge tone="amber" icon="wallet">
                {scenario.payments.advance.status === "confirmed"
                  ? "Mock confirmado"
                  : "Pendiente"}
              </Badge>
              <span className="muted">No es Preprod</span>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
