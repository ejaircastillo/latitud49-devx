import { fixture } from "../data/fixture";
import { useScenario } from "../state/ScenarioContext";
import { Icon } from "./Icons";
import { formatDate } from "./Page";
import { RouteMap } from "./RouteMap";

const { route, actors } = fixture;
const lastLeg = route.legs.at(-1)!;
const stops = {
  dispatch: { label: "Despacho", place: route.legs[0].from.name },
  handover: { label: "Traspaso de custodia", place: lastLeg.from.name },
  receipt: { label: "Recepción final", place: lastLeg.to.name },
};

export function JourneyMap() {
  return (
    <>
      <RouteMap />
      <dl className="trip-facts">
        <div><dt>Traspaso · RN 3</dt><dd>{stops.handover.place}</dd></div>
        <div><dt>Recepción final · tramo ficticio</dt><dd>{stops.receipt.place}</dd></div>
      </dl>
    </>
  );
}

export function JourneyHistory() {
  const { scenario } = useScenario();
  return (
    <>
      <p>Simulado · Lote {scenario.trip.lotId}</p>
      <ol className="trip-events">
        {scenario.custody.map(event => {
          const stop = stops[event.type];
          const actor = Object.values(actors).find(actor => actor.actorId === event.actorId);
          return (
            <li key={event.eventId}>
              <Icon name="check" size={20} />
              {stop.label}
              <strong>{stop.place}</strong>
              {actor?.displayName}
              <time dateTime={event.occurredAt}>
                {formatDate(event.occurredAt)} · {event.boxes} cajas
                {event.condition !== "intact" && " · Con diferencias"}
              </time>
            </li>
          );
        })}
        {!scenario.receipt && (
          <li>
            Recepción final pendiente
            <strong>{stops.receipt.place}</strong>
            {actors.consignee.displayName}
            <time dateTime={route.receiptAt}>Prevista · {formatDate(route.receiptAt)}</time>
          </li>
        )}
      </ol>
    </>
  );
}
