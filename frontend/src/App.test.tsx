import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "./App";
import {
  DeferredCardanoAdapter,
  NonPendingConfirmErrorAdapter,
  PendingThenConfirmedAdapter,
} from "./test/DeferredCardanoAdapter";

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

  it("keeps submitted after PENDING and confirms the same hash on refresh", async () => {
    const user = userEvent.setup();
    const adapter = new PendingThenConfirmedAdapter();

    render(
      <MemoryRouter initialEntries={["/viajes/TRIP-DEMO-001/custodia"]}>
        <App adapter={adapter} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /Confirmar 100\/100/i }));

    expect(
      await screen.findByText("Enviado, esperando confirmación"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("mock:mock-tx-settlement-PAY-SET-DEMO-001"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No se pudo consultar la confirmación"),
    ).not.toBeInTheDocument();
    expect(adapter.buildCalls).toBe(1);
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.confirmCalls).toBe(1);
    expect(screen.queryByText("Liquidación confirmada")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Consultar de nuevo/i }));

    expect(await screen.findByText("Liquidación confirmada")).toBeInTheDocument();
    expect(adapter.buildCalls).toBe(1);
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.confirmCalls).toBe(2);
    expect(adapter.confirmRefs).toEqual([
      "mock:mock-tx-settlement-PAY-SET-DEMO-001",
      "mock:mock-tx-settlement-PAY-SET-DEMO-001",
    ]);
  });

  it("does not turn a non-PENDING confirmation error into pending", async () => {
    const user = userEvent.setup();
    const adapter = new NonPendingConfirmErrorAdapter();

    render(
      <MemoryRouter initialEntries={["/viajes/TRIP-DEMO-001/custodia"]}>
        <App adapter={adapter} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /Confirmar 100\/100/i }));

    expect(
      await screen.findByText("No se pudo consultar la confirmación"),
    ).toBeInTheDocument();
    expect(screen.getByText("network unavailable")).toBeInTheDocument();
    expect(
      screen.queryByText("Enviado, esperando confirmación"),
    ).not.toBeInTheDocument();
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.confirmCalls).toBe(1);

    await user.click(
      screen.getByRole("button", { name: /Reintentar consulta/i }),
    );

    expect(await screen.findByText("Liquidación confirmada")).toBeInTheDocument();
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.confirmCalls).toBe(2);
  });

  it("discards a late settlement response after reset (P2 regression)", async () => {
    const user = userEvent.setup();
    const adapter = new DeferredCardanoAdapter();

    render(
      <MemoryRouter initialEntries={["/viajes/TRIP-DEMO-001/custodia"]}>
        <App adapter={adapter} />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /Confirmar 100\/100/i }));
    await waitFor(() => expect(adapter.buildCalls).toBe(1));

    // Reset while the mock settlement is still waiting for the builder.
    await user.click(
      screen.getAllByRole("button", { name: /Reiniciar escenario/i })[0],
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Registrar 98\/100/i }),
      ).toBeEnabled(),
    );

    await user.click(screen.getByRole("button", { name: /Registrar 98\/100/i }));
    expect(await screen.findByText("INC-DEMO-001")).toBeInTheDocument();

    // Deliver the old operation's full response after the new incident exists.
    // It reuses the fixture's PAY-SET-DEMO-001, so the guard cannot rely on ID.
    adapter.resolveBuild({
      txId: "mock-tx-settlement-PAY-SET-DEMO-001",
      cbor: "mock-cbor:PAY-SET-DEMO-001",
    });
    adapter.resolveSubmit({
      txRef: "mock:mock-tx-settlement-PAY-SET-DEMO-001",
      status: "submitted",
    });
    adapter.resolveConfirm({
      txRef: "mock:mock-tx-settlement-PAY-SET-DEMO-001",
      status: "confirmed",
      blockHeight: 0,
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(screen.getByText("INC-DEMO-001")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Liquidación" }));
    expect(await screen.findByText("Cierre pendiente")).toBeInTheDocument();
    expect(screen.getByText("Todavía no enviada")).toBeInTheDocument();
    expect(screen.getByText("pending")).toBeInTheDocument();
    expect(screen.queryByText("Liquidación confirmada")).not.toBeInTheDocument();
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
