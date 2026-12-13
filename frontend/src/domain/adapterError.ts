/**
 * The Cardano adapter reports "sent but not observed yet" by throwing its
 * AdapterError with code PENDING. Keep this guard narrow: no other error is a
 * pending payment.
 */
export function isPendingAdapterError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AdapterError" && candidate.code === "PENDING";
}

export function confirmationErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return "La consulta de confirmación no está disponible en este momento.";
}
