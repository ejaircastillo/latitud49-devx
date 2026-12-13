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
import { preprodClient } from "../preprod/preprodClient";
import {
  confirmationErrorMessage,
  isPendingAdapterError,
} from "../domain/adapterError";
import {
  applyReceipt,
  createInitialState,
  resetScenario,
  setSettlementPhase,
  setSettlementStatus,
} from "../domain/trip";
import type {
  CardanoAdapter,
  PaymentStatus,
  Receipt,
  ScenarioMode,
  ScenarioState,
} from "../domain/types";

interface ScenarioContextValue {
  scenario: ScenarioState;
  mode: ScenarioMode;
  isProcessing: boolean;
  isCheckingConfirmation: boolean;
  confirmReceipt: (
    receivedBoxes: number,
    condition: Receipt["condition"],
  ) => Promise<void>;
  refreshConfirmation: () => Promise<void>;
  markExternalSettlement: (status: PaymentStatus, txRef: string) => void;
  setMode: (mode: ScenarioMode) => void;
  reset: () => void;
}

const ScenarioContext = createContext<ScenarioContextValue | null>(null);

function applyPendingConfirmation(
  current: ScenarioState,
  txRef: string,
): ScenarioState {
  return {
    ...setSettlementPhase(
      setSettlementStatus(current, "submitted", txRef),
      "awaiting_confirmation",
    ),
    confirmationError: null,
  };
}

function applyConfirmationError(
  current: ScenarioState,
  message: string,
): ScenarioState {
  // Keep the payment submitted and its txRef. It is not pending and not failed:
  // the query itself failed, so the user can retry the same hash.
  return {
    ...setSettlementPhase(current, "confirmation_error"),
    confirmationError: message,
  };
}

function applyConfirmationResult(
  current: ScenarioState,
  status: PaymentStatus,
  txRef: string,
): ScenarioState {
  return {
    ...setSettlementStatus(current, status, txRef),
    confirmationError: null,
  };
}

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
  const [mode, setModeState] = useState<ScenarioMode>("mock");
  const [isProcessing, setIsProcessing] = useState(false);
  const [isCheckingConfirmation, setIsCheckingConfirmation] = useState(false);
  const processingRef = useRef(false);
  const checkingRef = useRef(false);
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
        if (mode === "preprod") {
          void preprodClient.invalidate().catch(() => {
            // The panel will also invalidate on mount if the service is
            // reachable; this is a best-effort immediate fence.
          });
        }
        processingRef.current = false;
        return;
      }

      if (mode === "preprod") {
        // The Preprod settlement is an explicit prepare/sign/submit flow on
        // the settlement page. Receipt stays local and no mock tx is created.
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

        let confirmed: Awaited<ReturnType<CardanoAdapter["confirm"]>>;
        try {
          confirmed = await adapter.confirm(submitted.txRef);
        } catch (error) {
          if (!isCurrentRun()) {
            return;
          }

          if (isPendingAdapterError(error)) {
            setScenario((current) =>
              isCurrentRun()
                ? applyPendingConfirmation(current, submitted.txRef)
                : current,
            );
          } else {
            setScenario((current) =>
              isCurrentRun()
                ? applyConfirmationError(
                    current,
                    confirmationErrorMessage(error),
                  )
                : current,
            );
          }
          return;
        }

        if (!isCurrentRun()) {
          return;
        }

        setScenario((current) =>
          isCurrentRun()
            ? applyConfirmationResult(current, confirmed.status, submitted.txRef)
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
    [scenario, adapter, mode],
  );

  const markExternalSettlement = useCallback(
    (status: PaymentStatus, txRef: string) => {
      setScenario((current) => ({
        ...applyConfirmationResult(current, status, txRef),
        settlementPhase: "idle",
      }));
    },
    [],
  );

  const setMode = useCallback(
    (next: ScenarioMode) => {
      if (next === mode) return;
      runIdRef.current += 1;
      processingRef.current = false;
      checkingRef.current = false;
      setIsProcessing(false);
      setIsCheckingConfirmation(false);
      setScenario(createInitialState());
      setModeState(next);
    },
    [mode],
  );

  const refreshConfirmation = useCallback(async () => {
    if (checkingRef.current) {
      return;
    }

    const settlement = scenario.payments.settlement;
    const txRef = settlement.txRef;
    if (settlement.status !== "submitted" || !txRef) {
      return;
    }

    const runId = runIdRef.current;
    const isCurrentRun = () => runIdRef.current === runId;
    checkingRef.current = true;
    setIsCheckingConfirmation(true);

    try {
      const result = await adapter.confirm(txRef);

      if (!isCurrentRun()) {
        return;
      }

      setScenario((current) =>
        isCurrentRun()
          ? applyConfirmationResult(current, result.status, txRef)
          : current,
      );
    } catch (error) {
      if (!isCurrentRun()) {
        return;
      }

      if (isPendingAdapterError(error)) {
        setScenario((current) =>
          isCurrentRun()
            ? applyPendingConfirmation(current, txRef)
            : current,
        );
      } else {
        setScenario((current) =>
          isCurrentRun()
            ? applyConfirmationError(current, confirmationErrorMessage(error))
            : current,
        );
      }
    } finally {
      if (isCurrentRun()) {
        checkingRef.current = false;
        setIsCheckingConfirmation(false);
      }
    }
  }, [adapter, scenario.payments.settlement.status, scenario.payments.settlement.txRef]);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    processingRef.current = false;
    checkingRef.current = false;
    setIsProcessing(false);
    setIsCheckingConfirmation(false);
    setScenario(resetScenario());
  }, []);

  const value = useMemo(
    () => ({
      scenario,
      mode,
      isProcessing,
      isCheckingConfirmation,
      confirmReceipt,
      refreshConfirmation,
      markExternalSettlement,
      setMode,
      reset,
    }),
    [
      scenario,
      mode,
      isProcessing,
      isCheckingConfirmation,
      confirmReceipt,
      refreshConfirmation,
      markExternalSettlement,
      setMode,
      reset,
    ],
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
