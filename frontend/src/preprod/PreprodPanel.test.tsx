import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type {
  PreprodPrepared,
  PreprodSigner,
  PreprodState,
  PreprodStatus,
} from "./types";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

function jsonResponse(value: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => value,
  } as Response;
}

const readyStatus: PreprodStatus = {
  configured: true,
  ready: true,
  network: { name: "preprod", magic: 1, valid: true },
  treasury: {
    active: true,
    address: "addr_test1_treasury",
    balanceTAda: "102.000000",
    threshold: 2,
    members: ["producer-key", "consignee-key"],
  },
  recipient: "addr_test1_test_recipient",
  missing: [],
  reconciliationRequired: false,
  message: "Preprod validada: red magic 1 y tesorería activa.",
};

const prepared: PreprodPrepared = {
  paymentId: "PAY-SET-DEMO-001",
  txId: "tx-body-hash",
  destination: "addr_test1_test_recipient",
  amountTAda: "70.000000",
  signedBy: [],
  status: "awaiting_signatures",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Preprod panel", () => {
  it("requires two signatures and one submit, then keeps the same hash pending", async () => {
    const user = userEvent.setup();
    const calls = {
      prepare: 0,
      sign: 0,
      submit: 0,
      confirm: 0,
    };
    let signedBy: PreprodSigner[] = [];
    let state: PreprodState = {
      paymentId: "PAY-SET-DEMO-001",
      txRef: null,
      state: "none",
      reconciliationRequired: false,
      message: "No hay un pago Preprod preparado.",
      prepared: null,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);

        if (url.endsWith("/status")) {
          return jsonResponse(readyStatus);
        }

        if (url.endsWith("/state")) {
          return jsonResponse(state);
        }

        if (url.endsWith("/prepare")) {
          calls.prepare += 1;
          state = {
            ...state,
            state: "built",
            txRef: prepared.txId,
            prepared,
          };
          return jsonResponse(prepared);
        }

        if (url.endsWith("/sign")) {
          calls.sign += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            signer: PreprodSigner;
          };
          signedBy = [...signedBy, body.signer];
          state = {
            ...state,
            prepared: { ...prepared, signedBy },
          };
          return jsonResponse({
            bodyHash: prepared.txId,
            signer: body.signer,
            keyHash: `${body.signer}-key`,
            signedBy,
          });
        }

        if (url.endsWith("/submit")) {
          calls.submit += 1;
          state = {
            ...state,
            state: "sent",
            txRef: prepared.txId,
            prepared: null,
          };
          return jsonResponse({ txRef: prepared.txId, status: "submitted" });
        }

        if (url.endsWith("/confirm")) {
          calls.confirm += 1;
          return jsonResponse({ txRef: prepared.txId, status: "pending" });
        }

        throw new Error(`unexpected fetch: ${url}`);
      }),
    );

    renderAt("/viajes/TRIP-DEMO-001/custodia");
    await user.click(screen.getByRole("button", { name: "Preprod" }));
    await user.click(screen.getByRole("button", { name: /Confirmar 100\/100/i }));
    await user.click(screen.getByRole("link", { name: "Liquidación" }));

    expect(await screen.findByText("Preprod lista")).toBeInTheDocument();
    const prepareButton = screen.getByRole("button", {
      name: /Preparar liquidación Preprod/i,
    });
    expect(prepareButton).toBeEnabled();
    await user.click(prepareButton);

    expect(await screen.findByText(prepared.txId)).toBeInTheDocument();

    const producerRow = screen
      .getByText("Productor · billetera de prueba")
      .closest(".signature-row");
    const consigneeRow = screen
      .getByText("Destinatario · billetera de prueba")
      .closest(".signature-row");
    expect(producerRow).not.toBeNull();
    expect(consigneeRow).not.toBeNull();

    await user.click(
      within(producerRow as HTMLElement).getByRole("button", { name: "Firmar" }),
    );
    await user.click(
      within(consigneeRow as HTMLElement).getByRole("button", { name: "Firmar" }),
    );

    const submitButton = screen.getByRole("button", {
      name: /Enviar a Preprod/i,
    });
    await waitFor(() => expect(submitButton).toBeEnabled());
    await user.click(submitButton);

    expect(
      await screen.findByText("Enviado, esperando confirmación"),
    ).toBeInTheDocument();
    expect(screen.getByText(prepared.txId)).toBeInTheDocument();
    expect(calls).toMatchObject({
      prepare: 1,
      sign: 2,
      submit: 1,
    });

    await user.click(
      screen.getByRole("button", { name: /Consultar confirmación/i }),
    );
    expect(await screen.findByText("Enviado, esperando confirmación")).toBeInTheDocument();
    expect(calls.confirm).toBe(1);
    expect(calls.prepare).toBe(1);
    expect(calls.sign).toBe(2);
    expect(calls.submit).toBe(1);
  });
});
