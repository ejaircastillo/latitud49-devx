import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { fixture } from "../data/fixture";
import { selectSemaphore } from "../domain/trip";
import { useScenario } from "../state/ScenarioContext";
import { MockBadge } from "./Badges";
import { Icon } from "./Icons";
import { Semaphore } from "./Semaphore";

const tripId = fixture.trip.tripId;

const navItems = [
  { to: `/viajes/${tripId}`, label: "Resumen", icon: "shield" as const, end: true },
  { to: `/viajes/${tripId}/retorno`, label: "Retorno", icon: "route" as const },
  { to: `/viajes/${tripId}/cargas`, label: "Cargas", icon: "package" as const },
  { to: `/viajes/${tripId}/documentos`, label: "Documentos", icon: "file" as const },
  { to: `/viajes/${tripId}/adelanto`, label: "Adelanto", icon: "wallet" as const },
  { to: `/viajes/${tripId}/custodia`, label: "Custodia", icon: "truck" as const },
  { to: `/viajes/${tripId}/liquidacion`, label: "Liquidación", icon: "lock" as const },
  { to: `/viajes/${tripId}/incidencia`, label: "Incidencia", icon: "alert" as const },
];

export function AppShell() {
  const { scenario, reset } = useScenario();
  const semaphore = selectSemaphore(scenario);
  const location = useLocation();
  const current = navItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to),
  );

  return (
    <div className="app-shell">
      <a className="skip-link" href="#contenido">
        Saltar al contenido
      </a>

      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <span>49</span>
            <i />
          </div>
          <div>
            <strong>Latitud 49 Sur</strong>
            <span>Flete parcial · DevX</span>
          </div>
        </div>

        <div className="sidebar-trip">
          <span className="eyebrow">Viaje activo</span>
          <strong>{tripId}</strong>
          <span className="mono">Lote {fixture.trip.lotId}</span>
        </div>

        <nav className="side-nav" aria-label="Recorrido del viaje">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-item${isActive ? " active" : ""}`}
            >
              <Icon name={item.icon} size={17} />
              <span>{item.label}</span>
              {item.label === "Incidencia" && scenario.incident ? (
                <span className="nav-alert" aria-label="Incidencia abierta" />
              ) : null}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <MockBadge />
          <span>Fixture 1.0.0 · adaptador mock</span>
          <button type="button" className="text-button" onClick={reset}>
            <Icon name="refresh" size={14} />
            Reiniciar escenario
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-title">
            <span className="eyebrow">Operación</span>
            <strong>{current?.label ?? "Resumen"}</strong>
          </div>
          <div className="topbar-meta">
            <span className="network-pill">
              <span className="network-dot" />
              Mock local
            </span>
            <Semaphore
              light={semaphore.light}
              label={semaphore.label}
              compact
            />
          </div>
        </header>

        <main id="contenido" className="main-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
