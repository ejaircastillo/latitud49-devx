import type {
  PreprodApiError,
  PreprodConfirmResult,
  PreprodPrepared,
  PreprodSignResult,
  PreprodSigner,
  PreprodState,
  PreprodStatus,
  PreprodSubmitResult,
} from "./types";

export class PreprodClientError extends Error {
  readonly missing?: string[];
  readonly reconciliationRequired?: boolean;
  readonly txRef?: string;

  constructor(
    message: string,
    options: {
      missing?: string[];
      reconciliationRequired?: boolean;
      txRef?: string;
    } = {},
  ) {
    super(message);
    this.name = "PreprodClientError";
    this.missing = options.missing;
    this.reconciliationRequired = options.reconciliationRequired;
    this.txRef = options.txRef;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/preprod${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });

  const data = (await response.json().catch(() => null)) as
    | T
    | PreprodApiError
    | null;

  if (!response.ok) {
    const error = (data ?? {}) as PreprodApiError;
    throw new PreprodClientError(
      error.error ?? `Preprod respondió HTTP ${response.status}.`,
      {
        missing: error.missing,
        reconciliationRequired: error.reconciliationRequired,
        txRef: error.txRef,
      },
    );
  }

  return data as T;
}

export const preprodClient = {
  status: () => request<PreprodStatus>("/status"),
  state: () => request<PreprodState>("/state"),
  prepare: () =>
    request<PreprodPrepared>("/prepare", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  sign: (signer: PreprodSigner) =>
    request<PreprodSignResult>("/sign", {
      method: "POST",
      body: JSON.stringify({ signer, confirm: true }),
    }),
  submit: () =>
    request<PreprodSubmitResult>("/submit", {
      method: "POST",
      body: JSON.stringify({ confirm: true }),
    }),
  confirm: () =>
    request<PreprodConfirmResult>("/confirm", {
      method: "POST",
      body: JSON.stringify({}),
    }),
  invalidate: () =>
    request<PreprodState>("/invalidate", {
      method: "POST",
      body: JSON.stringify({ reason: "receipt_changed" }),
    }),
};
