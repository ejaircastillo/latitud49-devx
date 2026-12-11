import { Badge, MockBadge } from "./Badges";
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
        meta={<span className="mono">{payment.paymentId}</span>}
        action={
          <div className="header-badges">
            <Badge tone={tone} icon={payment.status === "confirmed" ? "check" : "wallet"}>
              {selectStatusLabel(payment.status)}
            </Badge>
            <MockBadge />
          </div>
        }
      />
      <p className="card-lead">{description}</p>
      <div className="payment-amount">
        <Money amount={payment.amountTAda} size="lg" />
        <span className="muted">Asset {payment.asset}</span>
      </div>
      <DataList
        items={[
          {
            label: "Red",
            value: (
              <span className="network-inline">
                <span className="network-dot" />
                {payment.networkName} · networkMagic {String(payment.networkMagic)}
              </span>
            ),
            hint: "Mock local: no es Preprod.",
          },
          {
            label: "Transacción",
            value: payment.txRef ? (
              <span className="mono break-all">{payment.txRef}</span>
            ) : (
              "Todavía no enviada"
            ),
            hint: payment.txRef
              ? "Enviado no es confirmado. El estado se muestra por separado."
              : undefined,
          },
          {
            label: "Evidencia vinculada",
            value: evidenceDigest ? (
              <span className="digest-line">{evidenceDigest}</span>
            ) : (
              "Sin evidencia"
            ),
          },
        ]}
      />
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
            La liquidación no se declara cerrada hasta observar `confirmed`. Un envío
            `submitted` no alcanza.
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
