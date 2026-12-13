import { fixture } from "../data/fixture";
import type { Receipt } from "../domain/types";
import { useScenario } from "../state/ScenarioContext";
import { Icon } from "./Icons";

export function ReceiptActions({ onSelect }: { onSelect?: () => void }) {
  const { scenario, isProcessing, confirmReceipt } = useScenario();
  const disabled = scenario.trip.state !== "in_custody" || isProcessing;
  const record = ({ receivedBoxes, condition }: Receipt) => {
    onSelect?.();
    void confirmReceipt(receivedBoxes, condition);
  };

  return (
    <div className="receipt-actions">
      <button type="button" className="button button-primary button-lg"
        onClick={() => record(fixture.receipt)} disabled={disabled}>
        <Icon name="check" size={17} />
        Confirmar 100/100 intactas
      </button>
      <button type="button" className="button button-danger-ghost"
        onClick={() => record(fixture.negativeReceipt)} disabled={disabled}>
        <Icon name="alert" size={17} />
        Registrar 98/100 con daños
      </button>
    </div>
  );
}
