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
import type {
  CardanoAdapter,
  Receipt,
  ScenarioState,
} from "../domain/types";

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

export function ScenarioProvider({
  children,
  adapter = mockCardanoAdapter,
}: {
  children: ReactNode;
  adapter?: CardanoAdapter;
}) {
  const [scenario, setScenario] = useState<ScenarioState>(() =>
    createInitialState(),
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const processingRef = useRef(false);
  const runIdRef = useRef(0);

  const confirmReceipt = useCallback(
    async (receivedBoxes: number, condition: Receipt["condition"]) => {
      const runId = runIdRef.current;
      const isCurrentRun = () => runIdRef.current === runId;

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
        if (!isCurrentRun()) {
          return;
        }

        setScenario((current) =>
          isCurrentRun() ? setSettlementPhase(current, "signing") : current,
        );
        const unsigned = await adapter.buildSettlement({
          tripId: fixture.trip.tripId,
          paymentId: fixture.payments.settlement.paymentId,
          kind: "settlement",
          amountTAda: fixture.payments.settlement.amountTAda,
          asset: "tADA",
          destination: fixture.actors.carrier.actorId,
          evidenceDigest: receipt.evidenceDigest,
          counterpartyId: fixture.actors.producer.actorId,
        });

        if (!isCurrentRun()) {
          return;
        }

        setScenario((current) =>
          isCurrentRun() ? setSettlementStatus(current, "signed") : current,
        );
        const submitted = await adapter.submit({
          txId: unsigned.txId,
          cbor: unsigned.cbor,
        });

        if (!isCurrentRun()) {
          return;
        }

        setScenario((current) =>
          isCurrentRun()
            ? setSettlementStatus(current, "submitted", submitted.txRef)
            : current,
        );
        setScenario((current) =>
          isCurrentRun() ? setSettlementPhase(current, "confirming") : current,
        );

        const confirmed = await adapter.confirm(submitted.txRef);

        if (!isCurrentRun()) {
          return;
        }

        setScenario((current) =>
          isCurrentRun()
            ? setSettlementStatus(current, confirmed.status, submitted.txRef)
            : current,
        );
      } catch {
        if (isCurrentRun()) {
          setScenario((current) => setSettlementStatus(current, "failed"));
        }
      } finally {
        if (isCurrentRun()) {
          processingRef.current = false;
          setIsProcessing(false);
        }
      }
    },
    [scenario, adapter],
  );

  const reset = useCallback(() => {
    runIdRef.current += 1;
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
