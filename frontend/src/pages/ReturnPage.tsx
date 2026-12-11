import { Badge, SyntheticBadge } from "../components/Badges";
import {
  Card,
  CardHeader,
  DataList,
  PageHeader,
  formatDateLong,
} from "../components/Page";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";

export function ReturnPage() {
  const offer = fixture.capacityOffer;
  const route = fixture.route;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Retorno"
        title="Capacidad publicada, no promesa de transporte"
        description="El transportista vuelve vacío desde Río Gallegos hacia el norte. Publica 1.200 kg y 6 m³ disponibles para un flete parcial."
        actions={<Badge tone="green">Capacidad disponible</Badge>}
      />

      <div className="two-column">
        <Card>
          <CardHeader
            title="Oferta de retorno"
            meta={<span className="mono">{offer.offerId}</span>}
          />
          <div className="capacity-grid">
            <CapacityMeter
              label="Peso"
              used={fixture.loads[0].weightKg}
              total={offer.weightKg}
              unit="kg"
            />
            <CapacityMeter
              label="Volumen"
              used={fixture.loads[0].volumeM3}
              total={offer.volumeM3}
              unit="m³"
            />
          </div>
          <DataList
            items={[
              {
                label: "Tramo ofrecido",
                value: `${offer.from.name} → ${offer.to.name}`,
              },
              {
                label: "Ventana de retiro",
                value: `${formatDateLong(route.pickupWindow.from)} → ${formatDateLong(
                  route.pickupWindow.to,
                )}`,
              },
              {
                label: "Salida",
                value: formatDateLong(route.departAt),
              },
              {
                label: "Transportista",
                value: fixture.actors.carrier.displayName,
                hint: "Actor sintético",
              },
            ]}
          />
        </Card>

        <Card>
          <CardHeader title="Tramos del viaje" />
          <div className="leg-list">
            {route.legs.map((leg) => (
              <div className="leg" key={leg.legId}>
                <div className="leg-rail" aria-hidden="true">
                  <span className="leg-dot" />
                  <span className="leg-line" />
                </div>
                <div className="leg-copy">
                  <div className="leg-heading">
                    <strong>{leg.from.name}</strong>
                    <Icon name="arrow" size={15} />
                    <strong>{leg.to.name}</strong>
                    {leg.synthetic ? <SyntheticBadge label="Tramo sintético" /> : null}
                  </div>
                  <span className="muted">
                    {leg.road ? `${leg.road} · ` : ""}
                    {leg.from.province ?? "Exterior"} → {leg.to.province ?? "Exterior"}
                  </span>
                  <p>{leg.note}</p>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Lo que esta oferta no promete"
          meta={<span>Regla de producto</span>}
        />
        <div className="notice-row">
          <div className="notice-icon">
            <Icon name="alert" size={18} />
          </div>
          <p>
            Ofrecer capacidad libre no equivale a prometer transporte. La aceptación
            depende de compatibilidad por tramo, peso, volumen y ventana. El tramo
            internacional es ficticio y está rotulado; no se afirma aduana, exportación
            ni certificación.
          </p>
        </div>
      </Card>
    </div>
  );
}

function CapacityMeter({
  label,
  used,
  total,
  unit,
}: {
  label: string;
  used: number;
  total: number;
  unit: string;
}) {
  const percent = Math.min(100, Math.round((used / total) * 100));
  return (
    <div className="capacity">
      <div className="capacity-top">
        <span>{label}</span>
        <strong>
          {used.toLocaleString("es-AR")} / {total.toLocaleString("es-AR")} {unit}
        </strong>
      </div>
      <div className="meter" role="img" aria-label={`${percent}% de ${label.toLowerCase()} utilizada`}>
        <span style={{ width: `${percent}%` }} />
      </div>
      <span className="muted">{percent}% de la capacidad del retorno</span>
    </div>
  );
}
