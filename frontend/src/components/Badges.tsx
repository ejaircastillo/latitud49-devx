import type { ReactNode } from "react";
import { Icon } from "./Icons";

type BadgeTone = "green" | "amber" | "red" | "neutral" | "blue";

export function Badge({
  tone = "neutral",
  children,
  icon,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  icon?: "check" | "cross" | "alert" | "lock" | "file" | "wallet";
}) {
  return (
    <span className={`badge badge-${tone}`}>
      {icon ? <Icon name={icon} size={13} /> : null}
      {children}
    </span>
  );
}

export function MockBadge() {
  return (
    <span className="badge badge-mock" title="Datos y pagos simulados; no es Preprod">
      <span className="badge-dot" />
      MOCK · no es Preprod
    </span>
  );
}

export function SyntheticBadge({ label = "Sintético" }: { label?: string }) {
  return <span className="badge badge-synthetic">{label}</span>;
}
