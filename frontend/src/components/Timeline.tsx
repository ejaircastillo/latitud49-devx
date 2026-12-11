import type { TimelineStep } from "../domain/types";

export function Timeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="timeline" aria-label="Recorrido del lote">
      {steps.map((step, index) => (
        <li key={step.id} className={`timeline-step timeline-${step.status}`}>
          <div className="timeline-rail" aria-hidden="true">
            <span className="timeline-dot">
              {step.status === "done"
                ? "✓"
                : step.status === "incident"
                  ? "!"
                  : index + 1}
            </span>
            {index < steps.length - 1 ? <span className="timeline-line" /> : null}
          </div>
          <div className="timeline-copy">
            <strong>{step.label}</strong>
            <span>{step.detail}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
