import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "./App";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("Latitud 49 Sur UI", () => {
  it("completes the 100/100 receipt and confirms the mock settlement", async () => {
    const user = userEvent.setup();
    renderAt("/viajes/TRIP-DEMO-001/custodia");

    expect(screen.getByRole("button", { name: /Confirmar 100\/100/i })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: /Confirmar 100\/100/i }));

    expect(await screen.findByText("Liquidación confirmada")).toBeInTheDocument();
    expect(screen.getByText("Recibidas")).toBeInTheDocument();
    expect(screen.getByText("100/100")).toBeInTheDocument();
    expect(screen.getAllByText(/MOCK · no es Preprod/i).length).toBeGreaterThan(0);
    expect(screen.queryByText("INC-DEMO-001")).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Ver liquidación/i }));
    expect(await screen.findByText("Liquidación confirmada")).toBeInTheDocument();
    expect(screen.getAllByText("Confirmada").length).toBeGreaterThan(0);
  });

  it("keeps 98/100 pending and opens an incident instead of settling", async () => {
    const user = userEvent.setup();
    renderAt("/viajes/TRIP-DEMO-001/custodia");

    await user.click(screen.getByRole("button", { name: /Registrar 98\/100/i }));

    expect(await screen.findByText("INC-DEMO-001")).toBeInTheDocument();
    expect(screen.getByText(/Se declararon 98\/100 cajas/)).toBeInTheDocument();
    expect(screen.getAllByText(/cierre pendiente/i).length).toBeGreaterThan(0);
    expect(screen.queryByText("Liquidación confirmada")).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Liquidación" }));
    expect(await screen.findByText("Cierre pendiente")).toBeInTheDocument();
    expect(screen.getByText("Todavía no enviada")).toBeInTheDocument();
    expect(screen.getByText("pending")).toBeInTheDocument();
  });

  it("shows the compatible and rejected loads with the weight reason", () => {
    renderAt("/viajes/TRIP-DEMO-001/cargas");

    expect(screen.getByText("LOAD-DEMO-001")).toBeInTheDocument();
    expect(screen.getByText("LOAD-DEMO-002")).toBeInTheDocument();
    expect(screen.getByText(/1400 kg > 1200 kg de capacidad/)).toBeInTheDocument();
    expect(screen.getByText(/No entra al viaje/)).toBeInTheDocument();
  });

  it("shows the document as approved with a human review history", () => {
    renderAt("/viajes/TRIP-DEMO-001/documentos");

    expect(screen.getByText("Historial de revisión")).toBeInTheDocument();
    expect(screen.getByText("Responsable Documental Demo")).toBeInTheDocument();
    expect(screen.getAllByText("Aprobado").length).toBeGreaterThan(0);
  });

  it("starts the overview in yellow and labels the environment as mock", () => {
    renderAt("/viajes/TRIP-DEMO-001");

    expect(screen.getByText("Semáforo del viaje")).toBeInTheDocument();
    expect(screen.getAllByText("En curso").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/MOCK · no es Preprod/i).length).toBeGreaterThan(0);
    expect(screen.getByText("TR-DEMO-001")).toBeInTheDocument();
  });
});
