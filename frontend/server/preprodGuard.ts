import type { IncomingMessage } from "node:http";

export class PreprodGuardError extends Error {
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = "PreprodGuardError";
  }
}

const header = (req: IncomingMessage, name: string): string | null => {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
};

export function allowedHosts(port: number): Set<string> {
  return new Set([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
  ]);
}

export function allowedOrigins(port: number): Set<string> {
  return new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
  ]);
}

/**
 * The signing bridge is a local development service. It rejects a non-local
 * Host header, a cross-origin Origin, and any state-changing request without a
 * same-origin Origin. This is in addition to Vite binding to 127.0.0.1.
 */
export function assertLocalPreprodRequest(
  req: IncomingMessage,
  port = 5173,
): void {
  const host = header(req, "host")?.toLowerCase();
  if (!host || !allowedHosts(port).has(host)) {
    throw new PreprodGuardError(
      "El puente Preprod solo acepta requests con Host local.",
    );
  }

  const origin = header(req, "origin");
  const origins = allowedOrigins(port);
  if (origin && !origins.has(origin)) {
    throw new PreprodGuardError(
      "El puente Preprod no acepta requests desde otro origen.",
    );
  }

  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    if (!origin) {
      throw new PreprodGuardError(
        "Las operaciones del puente Preprod requieren un Origin local explícito.",
      );
    }
    if (!origins.has(origin)) {
      throw new PreprodGuardError(
        "El puente Preprod no acepta requests desde otro origen.",
      );
    }
  }

  const site = header(req, "sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new PreprodGuardError(
      "El puente Preprod no acepta requests cross-site.",
    );
  }
}

export function assertExplicitConfirmation(body: Record<string, unknown>): void {
  if (body.confirm !== true) {
    throw new PreprodGuardError(
      "La operación requiere confirmación explícita (confirm: true).",
    );
  }
}
