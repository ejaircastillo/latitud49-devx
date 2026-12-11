import { describe, expect, it } from "vitest";
import { mockCardanoAdapter } from "./mockCardanoAdapter";

describe("MockCardanoAdapter", () => {
  it("is explicitly a mock and never claims Preprod", async () => {
    expect(mockCardanoAdapter.mode).toBe("mock");
    expect(mockCardanoAdapter.networkName).toBe("mock");
    expect(mockCardanoAdapter.networkMagic).toBeNull();

    const connection = await mockCardanoAdapter.connect();
    expect(connection.networkName).toBe("mock");
    expect(connection.networkMagic).toBeNull();
  });

  it("returns mock-prefixed tx refs and a separate confirmation", async () => {
    const unsigned = await mockCardanoAdapter.buildSettlement({
      tripId: "TRIP-DEMO-001",
      paymentId: "PAY-SET-DEMO-001",
      kind: "settlement",
      amountTAda: "70.000000",
      asset: "tADA",
      destination: "CARRIER-DEMO-001",
      evidenceDigest:
        "sha256:7f620a113bf2a78d5823ef87bf6a20078e0b53d3d54ca05637d04339abbb1997",
      counterpartyId: "PRODUCER-DEMO-001",
    });

    const submitted = await mockCardanoAdapter.submit(unsigned);
    expect(submitted.status).toBe("submitted");
    expect(submitted.txRef).toMatch(/^mock:/);
    expect(submitted.txRef).not.toContain("preprod");

    const confirmed = await mockCardanoAdapter.confirm(submitted.txRef);
    expect(confirmed.status).toBe("confirmed");
    expect(confirmed.txRef).toBe(submitted.txRef);
  });
});
