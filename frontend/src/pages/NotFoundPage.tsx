import { Link } from "react-router-dom";
import { Card, PageHeader } from "../components/Page";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";

export function NotFoundPage() {
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="404"
        title="Ese viaje no está en el fixture"
        description="La UI mock trabaja con un solo recorrido: TRIP-DEMO-001."
      />
      <Card>
        <div className="empty-state empty-state-large">
          <span className="empty-icon">
            <Icon name="route" size={26} />
          </span>
          <strong>Volver al recorrido</strong>
          <p>El fixture sintético solo contiene el flete TRIP-DEMO-001.</p>
          <Link className="button button-primary" to={`/viajes/${fixture.trip.tripId}`}>
            Abrir TRIP-DEMO-001
            <Icon name="arrow" size={15} />
          </Link>
        </div>
      </Card>
    </div>
  );
}
