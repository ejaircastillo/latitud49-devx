import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, describe, expect, it } from "vitest";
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
});

describe("Todo Ruta · Resumen", () => {
  // jsdom lacks the native dialog API. Chromium covers focus and dismissal.
  beforeAll(() => {
    const proto = HTMLDialogElement.prototype;
    if (typeof proto.showModal === "function") return;
    proto.showModal = function () { this.open = true; };
    proto.close = function () { this.open = false; };
    return () => {
      Reflect.deleteProperty(proto, "showModal");
      Reflect.deleteProperty(proto, "close");
    };
  });

  function overview(adapter = new PendingThenConfirmedAdapter()) {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App adapter={adapter} />
      </MemoryRouter>,
    );
    return { user: userEvent.setup(), adapter };
  }

  const button = (name: string | RegExp) => screen.getByRole("button", { name });

  it("starts in custody and distinguishes the handover from the final destination", async () => {
    const { user } = overview();
    expect(screen.getByRole("article")).toHaveClass("trip-yellow");
    expect(screen.getByText("En custodia")).toBeVisible();
    expect(screen.getByText("Simulado")).toBeVisible();
    expect(screen.getByText("Falta confirmar la entrega")).toBeVisible();
    expect(screen.getByText("Destinatario Autorizado Demo")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(button("Historial"));
    expect(screen.getByText(/Lote TR-DEMO-001/)).toBeVisible();
    const events = screen.getAllByRole("listitem");
    expect(events[1]).toHaveTextContent("Traspaso de custodia");
    expect(events[1]).toHaveTextContent("Bahía Blanca");
    expect(events[2]).toHaveTextContent("Recepción final pendiente");
    expect(events[2]).toHaveTextContent("Destino Sintético (exterior)");
    expect(events[2]).not.toHaveTextContent("Bahía Blanca");
    await user.click(button("Cerrar"));
    await user.click(button("Mapa"));
    expect(screen.getByRole("img", { name: /Esquema de la RN 3/ })).toBeVisible();
  });

  it("keeps a pending payment open, then consults the same reference only", async () => {
    const { user, adapter } = overview();
    await user.click(button("Registrar recepción"));
    await user.click(button(/Confirmar 100\/100/));
    expect(await screen.findByText("Enviado, esperando confirmación")).toBeVisible();
    expect(screen.queryByText(/Viaje cerrado/)).toBeNull();
    expect(screen.queryByText(/Ver comprobante/)).toBeNull();
    await user.click(button("Consultar pago"));
    expect(await screen.findByText("Viaje cerrado · Pago confirmado")).toBeVisible();
    expect(adapter.buildCalls).toBe(1);
    expect(adapter.submitCalls).toBe(1);
    expect(adapter.confirmRefs).toHaveLength(2);
    expect(adapter.confirmRefs[0]).toBe(adapter.confirmRefs[1]);
    await user.click(screen.getByRole("link", { name: "Ver comprobante" }));
    expect(screen.getByText("Liquidación confirmada")).toBeVisible();
    expect(screen.getByText(adapter.confirmRefs[0])).toBeVisible();
  });

  it("keeps a query error distinct from a pending payment in Resumen", async () => {
    const { user, adapter } = overview(new NonPendingConfirmErrorAdapter());
    await user.click(button("Registrar recepción"));
    await user.click(button(/Confirmar 100\/100/));
    expect(await screen.findByText("No se pudo consultar la confirmación")).toBeVisible();
    expect(screen.queryByText(/Viaje cerrado|Enviado, esperando confirmación/)).toBeNull();
    await user.click(button("Reintentar consulta"));
    expect(await screen.findByText("Viaje cerrado · Pago confirmado")).toBeVisible();
    expect(adapter).toMatchObject({ buildCalls: 1, submitCalls: 1, confirmCalls: 2 });
    expect(adapter.confirmRefs[0]).toBe(adapter.confirmRefs[1]);
  });

  it("opens the 98/100 incident without building, submitting or confirming", async () => {
    const { user, adapter } = overview();
    await user.click(button("Registrar recepción"));
    await user.click(button(/Registrar 98\/100/));
    expect(screen.getByText("Incidencia abierta")).toBeVisible();
    expect(screen.getByText("Pago pendiente")).toBeVisible();
    expect(screen.getByText("Sin envío")).toBeVisible();
    expect(screen.queryByText(/Ver comprobante|Consultar pago|Registrar recepción/)).toBeNull();
    await user.click(screen.getByRole("link", { name: "Ver incidencia" }));
    expect(screen.getByText("INC-DEMO-001")).toBeVisible();
    expect(adapter).toMatchObject({ buildCalls: 0, submitCalls: 0, confirmCalls: 0 });
  });

  it("leaves Preprod payment to Liquidación after a simulated receipt", async () => {
    const { user, adapter } = overview();
    await user.click(button("Menú"));
    await user.click(button("Preprod"));
    await user.click(button("Cerrar"));
    await user.click(button("Registrar recepción"));
    await user.click(button(/Confirmar 100\/100/));
    expect(screen.getByText("Recepción simulada")).toBeVisible();
    expect(screen.getByText("Preprod · red de prueba")).toBeVisible();
    expect(screen.getByRole("link", { name: "Ver liquidación" }))
      .toHaveAttribute("href", "/viajes/TRIP-DEMO-001/liquidacion");
    expect(screen.queryByText(/Viaje cerrado|Consultar pago|Ver comprobante/)).toBeNull();
    expect(adapter).toMatchObject({ buildCalls: 0, submitCalls: 0, confirmCalls: 0 });
  });
});
