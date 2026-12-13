import { Badge } from "./Badges";
import { Card, CardHeader, DataList, Money } from "./Page";
import { ConfirmationErrorNotice } from "./ConfirmationErrorNotice";
import { Icon } from "./Icons";
import { PendingConfirmation } from "./PendingConfirmation";
import { selectStatusLabel } from "../domain/trip";
import type { PaymentIntent, ScenarioState } from "../domain/types";

export function PaymentPanel({
  payment,
  title,
  description,
  evidenceDigest,
  onRefreshConfirmation,
  isCheckingConfirmation = false,
  settlementPhase,
  confirmationError,
}: {
  payment: PaymentIntent;
  title: string;
  description: string;
  evidenceDigest?: string;
  onRefreshConfirmation?: () => void;
  isCheckingConfirmation?: boolean;
  settlementPhase?: ScenarioState["settlementPhase"];
  confirmationError?: string | null;
}) {
  const tone =
    payment.status === "confirmed"
      ? "green"
      : payment.status === "failed"
        ? "red"
        : payment.status === "pending"
          ? "neutral"
          : "amber";

  return (
    <Card className="payment-card">
      <CardHeader
        title={title}
        action={
          <div className="header-badges">
            {payment.kind === "advance" && (
              <Badge tone={tone} icon={payment.status === "confirmed" ? "check" : "wallet"}>
                {selectStatusLabel(payment.status)}
              </Badge>
            )}
            <Badge tone="neutral">Simulado</Badge>
          </div>
        }
      />
      <p className="card-lead">{description}</p>
      <div className="payment-amount">
        <Money amount={payment.amountTAda} size="lg" />
      </div>
      <DataList
        items={[
          {
            label: "Transacción",
            value: payment.txRef ? (
              <span className="mono break-all">{payment.txRef}</span>
            ) : (
              "Todavía no enviada"
            ),
          },
        ]}
      />
      <details className="payment-details">
        <summary>Detalles del pago</summary>
        <DataList items={[
          { label: "Referencia", value: <span className="mono">{payment.paymentId}</span> },
          { label: "Entorno", value: payment.networkName },
          {
            label: "Evidencia vinculada",
            value: evidenceDigest ? <span className="digest-line">{evidenceDigest}</span> : "Sin evidencia",
          },
        ]} />
      </details>
      <PaymentSteps status={payment.status} />
      {payment.status === "submitted" &&
      payment.txRef &&
      onRefreshConfirmation ? (
        <div className="payment-pending">
          {confirmationError ? (
            <ConfirmationErrorNotice
              message={confirmationError}
              isChecking={isCheckingConfirmation}
              onRetry={onRefreshConfirmation}
            />
          ) : settlementPhase === "awaiting_confirmation" ? (
            <PendingConfirmation
              txRef={payment.txRef}
              isChecking={isCheckingConfirmation}
              onRefresh={onRefreshConfirmation}
            />
          ) : null}
        </div>
      ) : null}
      {payment.status !== "confirmed" ? (
        <div className="notice-row compact-notice">
          <div className="notice-icon notice-icon-amber">
            <Icon name="alert" size={17} />
          </div>
          <p>
            El viaje sigue abierto hasta que se confirme el pago.
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function PaymentSteps({ status }: { status: PaymentIntent["status"] }) {
  const steps = ["signed", "submitted", "confirmed"] as const;
  const currentIndex = steps.indexOf(status as (typeof steps)[number]);

  return (
    <ol className="payment-steps" aria-label="Estados del pago">
      {steps.map((step, index) => {
        const done = currentIndex >= index;
        return (
          <li key={step} className={done ? "payment-step done" : "payment-step"}>
            <span className="payment-step-dot">{done ? "✓" : index + 1}</span>
            <span>{selectStatusLabel(step)}</span>
          </li>
        );
      })}
    </ol>
  );
}
