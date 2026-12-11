import { Badge } from "../components/Badges";
import { Card, CardHeader, DataList, Money, PageHeader } from "../components/Page";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";
import type { CompatibilityResult, LoadOffer } from "../domain/types";

export function LoadsPage() {
  const [accepted, rejected] = fixture.loads;
  const acceptedResult = fixture.compatibility.accepted;
  const rejectedResult = fixture.compatibility.rejected;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Cargas"
        title="La compatibilidad se muestra, no se asume"
        description="El lote TR-DEMO-001 entra en la capacidad del retorno. Una segunda oferta, TR-DEMO-002, demuestra el rechazo por peso."
        actions={<Badge tone="amber">2 ofertas evaluadas</Badge>}
      />

      <div className="load-grid">
        <LoadCard
          load={accepted}
          result={acceptedResult}
          status="accepted"
        />
        <LoadCard
          load={rejected}
          result={rejectedResult}
          status="rejected"
        />
      </div>

      <Card>
        <CardHeader title="Criterio de compatibilidad" />
        <div className="criteria-grid">
          <Criterion
            title="Tramo"
            text="Mismo origen y destino. El tramo internacional no se usa para prometer una ruta real."
          />
          <Criterion
            title="Peso"
            text="La carga aceptada usa 600 kg de 1.200 kg. La rechazada pide 1.400 kg y no entra."
          />
          <Criterion
            title="Volumen"
            text="3 m³ de 6 m³ en la carga aceptada. El volumen no reemplaza el control de peso."
          />
          <Criterion
            title="Ventana"
            text="El retiro debe caer dentro de la ventana publicada por el transportista."
          />
        </div>
      </Card>
    </div>
  );
}

function LoadCard({
  load,
  result,
  status,
}: {
  load: LoadOffer;
  result: CompatibilityResult;
  status: "accepted" | "rejected";
}) {
  const accepted = status === "accepted";

  return (
    <Card className={`load-card ${accepted ? "load-accepted" : "load-rejected"}`}>
      <CardHeader
        title={load.loadId}
        meta={<span className="mono">{load.lotId}</span>}
        action={
          <Badge tone={accepted ? "green" : "red"} icon={accepted ? "check" : "cross"}>
            {accepted ? "Compatible" : "Incompatible"}
          </Badge>
        }
      />
      <div className="load-summary">
        <div>
          <span className="eyebrow">Carga</span>
          <strong>{load.boxes} cajas</strong>
          <span className="muted">
            {load.weightKg.toLocaleString("es-AR")} kg · {load.volumeM3} m³
          </span>
        </div>
        <div>
          <span className="eyebrow">Flete</span>
          <Money amount={load.freightTAda} size="sm" />
          <span className="muted">Contraparte: {fixture.actors.producer.displayName}</span>
        </div>
      </div>
      <div className="check-list">
        {result.checks.map((check) => (
          <div className={`check-row ${check.ok ? "check-ok" : "check-bad"}`} key={check.code}>
            <span className="check-icon">
              <Icon name={check.ok ? "check" : "cross"} size={14} />
            </span>
            <span className="check-name">{labelForCheck(check.code)}</span>
            <span className="check-detail">{check.detail}</span>
          </div>
        ))}
      </div>
      {!accepted ? (
        <div className="load-reason">
          <Icon name="alert" size={16} />
          <span>No entra al viaje: {result.reasons.join(", ")}.</span>
        </div>
      ) : null}
      <DataList
        items={[
          {
            label: "Ruta",
            value: `${load.from.name} → ${load.to.name}`,
          },
          {
            label: "Ventana",
            value: `${formatWindow(load.pickupWindow.from)} → ${formatWindow(load.pickupWindow.to)}`,
          },
        ]}
      />
    </Card>
  );
}

function Criterion({ title, text }: { title: string; text: string }) {
  return (
    <div className="criterion">
      <span className="criterion-mark" aria-hidden="true" />
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

function labelForCheck(code: string) {
  const labels: Record<string, string> = {
    route: "Tramo",
    weight: "Peso",
    volume: "Volumen",
    pickup_window: "Ventana",
  };
  return labels[code] ?? code;
}

function formatWindow(value: string) {
  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(value));
}
