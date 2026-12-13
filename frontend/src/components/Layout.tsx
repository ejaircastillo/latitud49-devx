import { useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";
import { fixture } from "../data/fixture";
import { selectSemaphore } from "../domain/trip";
import { useScenario } from "../state/ScenarioContext";
import { Badge, MockBadge } from "./Badges";
import { Icon } from "./Icons";
import { Semaphore } from "./Semaphore";
import { TripSheet } from "./TripSheet";
import "./trip-home.css";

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
  const { scenario, mode, reset } = useScenario();
  const semaphore = selectSemaphore(scenario);
  const location = useLocation();
  const current = navItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to),
  );

  const isOverview = useMatch("/viajes/:tripId");
  if (isOverview) return <TripHome />;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#contenido">
        Saltar al contenido
      </a>

      <aside className="sidebar">
        <NavLink to={navItems[0].to} className="brand">
          <img src="/favicon.svg" alt="" width="32" height="32" />
          <strong>Todo Ruta</strong>
        </NavLink>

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
          {mode === "mock" ? (
            <MockBadge />
          ) : (
            <Badge tone="blue">Preprod · red de prueba</Badge>
          )}
          <button type="button" className="text-button" onClick={reset}>
            <Icon name="refresh" size={14} />
            Reiniciar escenario
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-title">
            <strong>{current?.label ?? "Resumen"}</strong>
          </div>
          <div className="topbar-meta">
            <ModeSwitch />
            <span className="network-pill">
              <span
                className={`network-dot${mode === "preprod" ? " network-dot-preprod" : ""}`}
              />
              {mode === "mock" ? "Mock local" : "Preprod"}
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

function ModeSwitch() {
  const { mode, setMode } = useScenario();
  return (
    <div className="mode-switch" role="group" aria-label="Entorno de pago">
      <button
        type="button"
        className={mode === "mock" ? "active" : ""}
        onClick={() => setMode("mock")}
        aria-pressed={mode === "mock"}
      >
        MOCK
      </button>
      <button
        type="button"
        className={mode === "preprod" ? "active" : ""}
        onClick={() => setMode("preprod")}
        aria-pressed={mode === "preprod"}
      >
        Preprod
      </button>
    </div>
  );
}

function TripHome() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { reset } = useScenario();
  const close = () => setMenuOpen(false);

  return (
    <div className="trip-home">
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      <header className="trip-bar">
        <div>
          <strong><img src="/favicon.svg" alt="" width="32" height="32" />Todo Ruta</strong>
          <button type="button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog">
            <Icon name="menu" /> Menú
          </button>
        </div>
      </header>
      <main id="contenido"><Outlet /></main>
      {menuOpen && (
        <TripSheet title="Menú" onDismiss={close}>
          <nav aria-label="Recorrido del viaje">
            {navItems.map(item => (
              <NavLink key={item.to} to={item.to} end={item.end} onClick={close}>
                {item.label}<Icon name="arrow" size={16} />
              </NavLink>
            ))}
          </nav>
          <div className="trip-mode">
            <strong>Entorno de pago</strong>
            <ModeSwitch />
          </div>
          <p>Cambiar de entorno reinicia la recepción local.</p>
          <button type="button" className="trip-reset" onClick={() => { reset(); close(); }}>
            <Icon name="refresh" size={16} /> Reiniciar escenario
          </button>
        </TripSheet>
      )}
    </div>
  );
}
