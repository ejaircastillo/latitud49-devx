export function PendingConfirmation({
  txRef,
  isChecking,
  onRefresh,
}: {
  txRef: string;
  isChecking: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="pending-confirmation" role="status">
      <div className="pending-copy">
        <strong>Enviado, esperando confirmación</strong>
        <span className="mono break-all">{txRef}</span>
        <span>Se consulta el mismo hash; no se reconstruye ni se reenvía.</span>
      </div>
      <button
        type="button"
        className="button button-secondary"
        onClick={onRefresh}
        disabled={isChecking}
      >
        {isChecking ? "Consultando…" : "Consultar de nuevo"}
      </button>
    </div>
  );
}
