import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import {
  assertExplicitConfirmation,
  assertLocalPreprodRequest,
  PreprodGuardError,
} from "./preprodGuard";

function req(
  method: string,
  headers: Record<string, string>,
): IncomingMessage {
  return { method, headers } as unknown as IncomingMessage;
}

describe("Preprod local-only guard", () => {
  it("accepts a same-origin POST from localhost", () => {
    expect(() =>
      assertLocalPreprodRequest(
        req("POST", {
          host: "127.0.0.1:5173",
          origin: "http://127.0.0.1:5173",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).not.toThrow();
  });

  it("accepts GET without Origin but rejects a foreign Host", () => {
    expect(() =>
      assertLocalPreprodRequest(req("GET", { host: "localhost:5173" })),
    ).not.toThrow();
    expect(() =>
      assertLocalPreprodRequest(req("GET", { host: "example.com:5173" })),
    ).toThrow(PreprodGuardError);
  });

  it("rejects a POST from another origin", () => {
    expect(() =>
      assertLocalPreprodRequest(
        req("POST", {
          host: "127.0.0.1:5173",
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toThrow(PreprodGuardError);
  });

  it("requires an explicit same-origin Origin for state-changing requests", () => {
    expect(() =>
      assertLocalPreprodRequest(req("POST", { host: "127.0.0.1:5173" })),
    ).toThrow(PreprodGuardError);
    expect(() =>
      assertLocalPreprodRequest(
        req("POST", {
          host: "127.0.0.1:5173",
          origin: "http://localhost:5173",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).not.toThrow();
  });

  it("rejects cross-site fetch metadata", () => {
    expect(() =>
      assertLocalPreprodRequest(
        req("POST", {
          host: "127.0.0.1:5173",
          origin: "http://127.0.0.1:5173",
          "sec-fetch-site": "cross-site",
        }),
      ),
    ).toThrow(PreprodGuardError);
  });

  it("requires confirm: true for signing operations", () => {
    expect(() => assertExplicitConfirmation({})).toThrow(PreprodGuardError);
    expect(() => assertExplicitConfirmation({ confirm: false })).toThrow(
      PreprodGuardError,
    );
    expect(() => assertExplicitConfirmation({ confirm: true })).not.toThrow();
  });
});
