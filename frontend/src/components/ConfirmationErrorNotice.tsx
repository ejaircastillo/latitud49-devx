export function ConfirmationErrorNotice({
  message,
  isChecking,
  onRetry,
}: {
  message: string;
  isChecking: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="confirmation-error" role="alert">
      <div className="confirmation-error-copy">
        <strong>No se pudo consultar la confirmación</strong>
        <span>{message}</span>
        <span>El pago sigue enviado; se conserva el mismo txRef.</span>
      </div>
      <button
        type="button"
        className="button button-secondary"
        onClick={onRetry}
        disabled={isChecking}
      >
        {isChecking ? "Consultando…" : "Reintentar consulta"}
      </button>
    </div>
  );
}
