import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { mockCardanoAdapter } from "../adapters/mockCardanoAdapter";
import { fixture } from "../data/fixture";
import {
  applyReceipt,
  createInitialState,
  resetScenario,
  setSettlementPhase,
  setSettlementStatus,
} from "../domain/trip";
import type { Receipt, ScenarioState } from "../domain/types";

interface ScenarioContextValue {
  scenario: ScenarioState;
  isProcessing: boolean;
  confirmReceipt: (
    receivedBoxes: number,
    condition: Receipt["condition"],
  ) => Promise<void>;
  reset: () => void;
}

const ScenarioContext = createContext<ScenarioContextValue | null>(null);

export function ScenarioProvider({ children }: { children: ReactNode }) {
  const [scenario, setScenario] = useState<ScenarioState>(() =>
    createInitialState(),
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const processingRef = useRef(false);

  const confirmReceipt = useCallback(
    async (receivedBoxes: number, condition: Receipt["condition"]) => {
      if (processingRef.current || scenario.trip.state !== "in_custody") {
        return;
      }

      processingRef.current = true;
      const withReceipt = applyReceipt(scenario, receivedBoxes, condition);
      setScenario(withReceipt);

      if (receivedBoxes !== 100 || condition !== "intact") {
        processingRef.current = false;
        return;
      }

      const receipt = withReceipt.receipt;
      if (!receipt) {
        processingRef.current = false;
        return;
      }

      setIsProcessing(true);
      try {
        setScenario((current) => setSettlementPhase(current, "signing"));
        const unsigned = await mockCardanoAdapter.buildSettlement({
          tripId: fixture.trip.tripId,
          paymentId: fixture.payments.settlement.paymentId,
          kind: "settlement",
          amountTAda: fixture.payments.settlement.amountTAda,
          asset: "tADA",
          destination: fixture.actors.carrier.actorId,
          evidenceDigest: receipt.evidenceDigest,
          counterpartyId: fixture.actors.producer.actorId,
        });

        setScenario((current) => setSettlementStatus(current, "signed"));
        const submitted = await mockCardanoAdapter.submit({
          txId: unsigned.txId,
          cbor: unsigned.cbor,
        });
        setScenario((current) =>
          setSettlementStatus(current, "submitted", submitted.txRef),
        );

        setScenario((current) => setSettlementPhase(current, "confirming"));
        const confirmed = await mockCardanoAdapter.confirm(submitted.txRef);
        setScenario((current) =>
          setSettlementStatus(current, confirmed.status, submitted.txRef),
        );
      } catch {
        setScenario((current) => setSettlementStatus(current, "failed"));
      } finally {
        processingRef.current = false;
        setIsProcessing(false);
      }
    },
    [scenario],
  );

  const reset = useCallback(() => {
    processingRef.current = false;
    setIsProcessing(false);
    setScenario(resetScenario());
  }, []);

  const value = useMemo(
    () => ({ scenario, isProcessing, confirmReceipt, reset }),
    [scenario, isProcessing, confirmReceipt, reset],
  );

  return (
    <ScenarioContext.Provider value={value}>
      {children}
    </ScenarioContext.Provider>
  );
}

export function useScenario(): ScenarioContextValue {
  const value = useContext(ScenarioContext);
  if (!value) {
    throw new Error("useScenario must be used inside ScenarioProvider");
  }
  return value;
}
