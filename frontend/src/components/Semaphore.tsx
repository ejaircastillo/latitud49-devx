import type { Light } from "../domain/types";

export function Semaphore({
  light,
  label,
  detail,
  compact = false,
}: {
  light: Light;
  label: string;
  detail?: string;
  compact?: boolean;
}) {
  return (
    <div className={`semaphore ${compact ? "semaphore-compact" : ""}`}>
      <span className={`semaphore-light semaphore-${light}`} aria-hidden="true" />
      <div className="semaphore-copy">
        <strong>{label}</strong>
        {detail ? <span>{detail}</span> : null}
      </div>
    </div>
  );
}
