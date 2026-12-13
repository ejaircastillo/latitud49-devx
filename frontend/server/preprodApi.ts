import { resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import fixture from "../../spec/fixtures/tr-demo-001.v1.json" with { type: "json" };
import type { PreprodSigner } from "../src/preprod/types.js";
import { FilePreprodLedger } from "./preprodLedger.js";
import {
  assertExplicitConfirmation,
  assertLocalPreprodRequest,
  PreprodGuardError,
} from "./preprodGuard.js";
import { createPreprodRuntime, loadPreprodEnv } from "./preprodRuntime.js";
import {
  PreprodService,
  PreprodServiceError,
  type PreprodPaymentRequest,
} from "./preprodService.js";

type Next = (error?: unknown) => void;

export function createPreprodService(): PreprodService {
  loadPreprodEnv();
  const ledger = new FilePreprodLedger(
    process.env.PREPROD_LEDGER_FILE?.trim() ||
      resolve(process.cwd(), ".preprod", "ledger.json"),
  );
  const recipient = process.env.PREPROD_RECIPIENT_ADDRESS?.trim() ?? "";
  const request: PreprodPaymentRequest = {
    tripId: fixture.trip.tripId,
    paymentId: fixture.payments.settlement.paymentId,
    kind: "settlement",
    amountTAda: fixture.payments.settlement.amountTAda,
    asset: "tADA",
    destination: recipient,
    evidenceDigest:
      fixture.receipt.evidenceDigest as `sha256:${string}`,
    counterpartyId: fixture.actors.carrier.actorId,
  };

  return new PreprodService({
    loadRuntime: createPreprodRuntime(ledger),
    ledger,
    paymentId: request.paymentId,
    request,
  });
}

export function createPreprodMiddleware(
  service: PreprodService = createPreprodService(),
  options: { port?: number } = {},
) {
  const port = options.port ?? 5173;
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next: Next,
  ): Promise<void> => {
    try {
      assertLocalPreprodRequest(req, port);
    } catch (error) {
      if (error instanceof PreprodGuardError) {
        return json(res, error.statusCode, { error: error.message });
      }
      return json(res, 403, { error: "Request local rechazado." });
    }

    const url = new URL(req.url ?? "/", "http://preprod.local");
    const path =
      url.pathname.replace(/^\/api\/preprod/, "").replace(/\/+$/, "") || "/";
    const method = req.method ?? "GET";

    try {
      if (method === "GET" && path === "/status") {
        return json(res, 200, await service.status());
      }

      if (method === "GET" && path === "/state") {
        return json(res, 200, await service.state());
      }

      if (method === "POST" && path === "/prepare") {
        return json(res, 200, await service.prepare());
      }

      if (method === "POST" && path === "/sign") {
        const body = await readJson(req);
        assertExplicitConfirmation(body);
        const signer = body.signer;
        if (signer !== "producer" && signer !== "consignee") {
          throw new PreprodServiceError(
            'signer debe ser "producer" o "consignee".',
            400,
          );
        }
        return json(res, 200, await service.sign(signer as PreprodSigner));
      }

      if (method === "POST" && path === "/submit") {
        const body = await readJson(req);
        assertExplicitConfirmation(body);
        return json(res, 200, await service.submit());
      }

      if (method === "POST" && path === "/confirm") {
        return json(res, 200, await service.confirm());
      }

      if (method === "POST" && path === "/invalidate") {
        return json(res, 200, await service.invalidatePrepared());
      }

      next();
    } catch (error) {
      if (error instanceof PreprodGuardError) {
        return json(res, error.statusCode, { error: error.message });
      }
      if (error instanceof PreprodServiceError) {
        return json(res, error.statusCode, {
          error: error.message,
          ...(error.missing ? { missing: error.missing } : {}),
          ...(error.reconciliationRequired
            ? { reconciliationRequired: true }
            : {}),
          ...(error.txRef ? { txRef: error.txRef } : {}),
        });
      }

      return json(res, 500, {
        error:
          error instanceof Error
            ? error.message
            : "Error inesperado del puente Preprod.",
      });
    }
  };
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(value));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) {
      throw new PreprodServiceError("El cuerpo de la solicitud es demasiado grande.", 413);
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new PreprodServiceError("El cuerpo de la solicitud no es JSON válido.", 400);
  }
}
