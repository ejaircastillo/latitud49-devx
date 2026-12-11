import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/Layout";
import { fixture } from "./data/fixture";
import { AdvancePage } from "./pages/AdvancePage";
import { CustodyPage } from "./pages/CustodyPage";
import { DocumentsPage } from "./pages/DocumentsPage";
import { IncidentPage } from "./pages/IncidentPage";
import { LoadsPage } from "./pages/LoadsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReturnPage } from "./pages/ReturnPage";
import { SettlementPage } from "./pages/SettlementPage";
import { ScenarioProvider } from "./state/ScenarioContext";
import type { CardanoAdapter } from "./domain/types";

const trip = fixture.trip.tripId;

export function App({ adapter }: { adapter?: CardanoAdapter } = {}) {
  return (
    <ScenarioProvider adapter={adapter}>
      <Routes>
        <Route path="/" element={<AppShell />}>
          <Route index element={<Navigate to={`/viajes/${trip}`} replace />} />
          <Route path="viajes/:tripId" element={<OverviewPage />} />
          <Route path="viajes/:tripId/retorno" element={<ReturnPage />} />
          <Route path="viajes/:tripId/cargas" element={<LoadsPage />} />
          <Route path="viajes/:tripId/documentos" element={<DocumentsPage />} />
          <Route path="viajes/:tripId/adelanto" element={<AdvancePage />} />
          <Route path="viajes/:tripId/custodia" element={<CustodyPage />} />
          <Route path="viajes/:tripId/liquidacion" element={<SettlementPage />} />
          <Route path="viajes/:tripId/incidencia" element={<IncidentPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </ScenarioProvider>
  );
}
