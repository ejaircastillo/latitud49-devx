import { describe, expect, it } from "vitest";
import { fixture } from "../data/fixture";
import {
  applyReceipt,
  createInitialState,
  selectSemaphore,
  selectTimeline,
  setSettlementStatus,
} from "./trip";

describe("TR-DEMO-001 scenario", () => {
  it("starts in custody with the advance confirmed in mock mode", () => {
    const state = createInitialState();

    expect(state.trip.state).toBe("in_custody");
    expect(state.receipt).toBeNull();
    expect(state.payments.advance.status).toBe("confirmed");
    expect(state.payments.advance.mode).toBe("mock");
    expect(state.payments.settlement.status).toBe("pending");
    expect(selectSemaphore(state).light).toBe("yellow");
  });

  it("closes 100/100 only after the mock settlement is confirmed", () => {
    const received = applyReceipt(createInitialState(), 100, "intact");

    expect(received.trip.state).toBe("received_conforming");
    expect(received.receipt?.receivedBoxes).toBe(100);
    expect(received.receipt?.condition).toBe("intact");
    expect(received.incident).toBeNull();
    expect(received.payments.settlement.status).toBe("pending");
    expect(selectSemaphore(received).light).toBe("yellow");

    const settled = setSettlementStatus(
      received,
      "confirmed",
      "mock:settlement:TRIP-DEMO-001",
    );

    expect(settled.trip.state).toBe("settled");
    expect(settled.payments.settlement.status).toBe("confirmed");
    expect(selectSemaphore(settled).light).toBe("green");
    expect(selectTimeline(settled).find((step) => step.id === "settlement")?.status).toBe(
      "done",
    );
  });

  it("keeps 98/100 pending and opens an incident", () => {
    const received = applyReceipt(createInitialState(), 98, "damaged");

    expect(received.trip.state).toBe("incident");
    expect(received.trip.incidentId).toBe("INC-DEMO-001");
    expect(received.incident?.receivedBoxes).toBe(98);
    expect(received.incident?.damagedBoxes).toBe(2);
    expect(received.payments.settlement.status).toBe("pending");
    expect(received.payments.settlement.txRef).toBeUndefined();
    expect(selectSemaphore(received).light).toBe("red");
    expect(selectTimeline(received).find((step) => step.id === "settlement")?.status).toBe(
      "incident",
    );
  });

  it("keeps the rejected load incompatible by weight", () => {
    const rejected = fixture.compatibility.rejected;

    expect(rejected.status).toBe("incompatible");
    expect(rejected.reasons).toContain("weight_exceeds_capacity");
    expect(rejected.checks.find((check) => check.code === "weight")?.ok).toBe(false);
    expect(fixture.loads[1].weightKg).toBeGreaterThan(fixture.capacityOffer.weightKg);
  });

  it("never labels the fixture as Preprod", () => {
    expect(fixture.runtime.mode).toBe("mock");
    expect(fixture.runtime.networkName).toBe("mock");
    expect(fixture.runtime.preprodEvidence).toBe(false);
    expect(fixture.payments.advance.txRef).toMatch(/^mock:/);
    expect(fixture.payments.settlement.txRef).toMatch(/^mock:/);
    expect(fixture.payments.advance.networkName).not.toBe("preprod");
    expect(fixture.payments.settlement.networkName).not.toBe("preprod");
  });
});
