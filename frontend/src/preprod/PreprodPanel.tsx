import { useCallback, useEffect, useState } from "react";
import { Badge } from "../components/Badges";
import { Card, CardHeader, DataList } from "../components/Page";
import { Icon } from "../components/Icons";
import { fixture } from "../data/fixture";
import { useScenario } from "../state/ScenarioContext";
import {
  PreprodClientError,
  preprodClient,
} from "./preprodClient";
import type {
  PreprodPrepared,
  PreprodSigner,
  PreprodState,
  PreprodStatus,
} from "./types";

const signerLabels: Record<PreprodSigner, string> = {
  producer: "Productor · billetera de prueba",
  consignee: "Destinatario · billetera de prueba",
};

export function PreprodPanel() {
  const { mode, scenario, markExternalSettlement } = useScenario();
  const [status, setStatus] = useState<PreprodStatus | null>(null);
  const [state, setState] = useState<PreprodState | null>(null);
  const [prepared, setPrepared] = useState<PreprodPrepared | null>(null);
  const [signedBy, setSignedBy] = useState<PreprodSigner[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<PreprodClientError | null>(null);

  const refresh = useCallback(async () => {
    const [nextStatus, nextState] = await Promise.all([
      preprodClient.status(),
      preprodClient.state(),
    ]);
    setStatus(nextStatus);
    setState(nextState);
    setPrepared(nextState.prepared);
    setSignedBy(nextState.prepared?.signedBy ?? []);
  }, []);

  useEffect(() => {
    if (mode !== "preprod") return;
    let active = true;
    setError(null);
    refresh().catch((err: unknown) => {
      if (!active) return;
      setError(toClientError(err));
    });
    return () => {
      active = false;
    };
  }, [mode, refresh]);

  const receiptReady =
    scenario.receipt?.receivedBoxes === 100 &&
    scenario.receipt.condition === "intact";

  useEffect(() => {
    if (mode !== "preprod" || receiptReady) return;
    if (!prepared && !state?.prepared) return;

    let active = true;
    setPrepared(null);
    setSignedBy([]);
    setConfirmed(false);
    preprodClient
      .invalidate()
      .then((next) => {
        if (!active) return;
        setState(next);
        setPrepared(next.prepared);
      })
      .catch((err: unknown) => {
        if (active) setError(toClientError(err));
      });
    return () => {
      active = false;
    };
  }, [mode, receiptReady, prepared, state?.prepared]);

  if (mode !== "preprod") {
    return null;
  }

  const hasSentRef =
    state !== null &&
    ["sending", "sent", "confirmed"].includes(state.state) &&
    state.txRef !== null;
  const canPrepare =
    status?.ready === true &&
    receiptReady &&
    !hasSentRef &&
    !state?.reconciliationRequired &&
    !busy;
  const signed = new Set(signedBy);
  const canSubmit =
    prepared !== null && receiptReady && signed.size >= 2 && !busy && confirmed;

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(toClientError(err));
      await refresh().catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="preprod-panel">
      <CardHeader
        title="Liquidación Preprod"
        meta={<span>Adaptador real · red de prueba · sin Mainnet</span>}
        action={
          status?.ready ? (
            <Badge tone="green" icon="check">
              Preprod lista
            </Badge>
          ) : (
            <Badge tone="amber" icon="lock">
              Preprod no habilitada
            </Badge>
          )
        }
      />

      <div className="preprod-grid">
        <div className="preprod-status">
          <h3>Validación previa</h3>
          <DataList
            items={[
              {
                label: "Red",
                value: status?.network.valid ? (
                  <Badge tone="green">Preprod · magic 1</Badge>
                ) : (
                  <Badge tone="red">Sin validar</Badge>
                ),
              },
              {
                label: "Tesorería",
                value: status?.treasury?.active ? (
                  <Badge tone="green">Activa</Badge>
                ) : (
                  <Badge tone="red">Inactiva</Badge>
                ),
                hint: status?.treasury
                  ? `${status.treasury.balanceTAda ?? "?"} tADA · umbral ${status.treasury.threshold ?? "?"}`
                  : "Falta el deployment público.",
              },
              {
                label: "Destinatario de prueba",
                value: status?.recipient ? (
                  <span className="mono break-all">{status.recipient}</span>
                ) : (
                  "No configurado"
                ),
                hint: "Dirección addr_test1 configurada explícitamente.",
              },
              {
                label: "Firmas",
                value: `${signed.size}/2 sobre el mismo cuerpo`,
                hint: "Dos billeteras de prueba; no se muestran testigos en el navegador.",
              },
            ]}
          />

          {status?.missing && status.missing.length > 0 ? (
            <div className="preprod-missing">
              <strong>Falta configurar</strong>
              <ul>
                {status.missing.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {status && !status.network.valid && status.missing.length === 0 ? (
            <div className="preprod-error">
              <strong>Red no validada</strong>
              <span>{status.message}</span>
            </div>
          ) : null}

          {status && status.network.valid && status.treasury && !status.treasury.active ? (
            <div className="preprod-error">
              <strong>Tesorería no activa</strong>
              <span>{status.message}</span>
            </div>
          ) : null}
        </div>

        <div className="preprod-action">
          <h3>Pago 70 tADA</h3>
          <p className="card-lead">
            La recepción 100/100 habilita la liquidación. Se piden dos firmas
            sobre un único cuerpo; el navegador nunca recibe el CBOR firmado ni
            las semillas.
          </p>

          {state?.reconciliationRequired ? (
            <div className="preprod-reconciliation" role="alert">
              <strong>Requiere conciliación</strong>
              <p>
                {state.message} No se habilita reconstruir, firmar ni reenviar
                desde esta pantalla.
              </p>
              {state.txRef ? (
                <span className="mono break-all">{state.txRef}</span>
              ) : null}
              {state.txRef ? (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    void run("confirm", async () => {
                      const result = await preprodClient.confirm();
                      markExternalSettlement(result.status, result.txRef);
                    })
                  }
                  disabled={busy !== null || status?.network.valid !== true}
                >
                  {busy === "confirm" ? "Consultando…" : "Consultar el mismo hash"}
                </button>
              ) : null}
            </div>
          ) : hasSentRef ? (
            <div className="preprod-sent">
              <Badge tone={state.state === "confirmed" ? "green" : "amber"} icon="wallet">
                {state.state === "confirmed"
                  ? "Confirmado en Preprod"
                  : "Enviado, esperando confirmación"}
              </Badge>
              <span className="mono break-all">{state.txRef}</span>
              <p>
                Se conserva la referencia. Solo se consulta el mismo hash; no se
                reconstruye, firma ni envía de nuevo.
              </p>
              {state.state !== "confirmed" ? (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    void run("confirm", async () => {
                      const result = await preprodClient.confirm();
                      markExternalSettlement(result.status, result.txRef);
                    })
                  }
                  disabled={busy !== null || status?.network.valid !== true}
                >
                  {busy === "confirm" ? "Consultando…" : "Consultar confirmación"}
                </button>
              ) : null}
            </div>
          ) : prepared && receiptReady ? (
            <div className="preprod-prepared">
              <span className="eyebrow">Cuerpo a firmar</span>
              <span className="mono break-all">{prepared.txId}</span>
              <p>
                La misma transacción para las dos billeteras. No se reconstruye
                entre firmas.
              </p>
              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>
                  Confirmo que revisé el destino, el importe y que ambas firmas
                  son sobre este mismo cuerpo.
                </span>
              </label>
              <div className="signature-list">
                {(["producer", "consignee"] as PreprodSigner[]).map((signer) => (
                  <div className="signature-row" key={signer}>
                    <div>
                      <strong>{signerLabels[signer]}</strong>
                      <span>
                        {signed.has(signer)
                          ? "Firma registrada en el servidor"
                          : "Esperando firma"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() =>
                        void run(`sign-${signer}`, async () => {
                          const result = await preprodClient.sign(signer);
                          setSignedBy(result.signedBy);
                        })
                      }
                      disabled={busy !== null || signed.has(signer) || !confirmed}
                    >
                      {signed.has(signer)
                        ? "Firmada"
                        : busy === `sign-${signer}`
                          ? "Firmando…"
                          : "Firmar"}
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="button button-primary button-lg"
                disabled={!canSubmit}
                onClick={() =>
                  void run("submit", async () => {
                    const result = await preprodClient.submit();
                    markExternalSettlement("submitted", result.txRef);
                    setPrepared(null);
                    setConfirmed(false);
                  })
                }
              >
                {busy === "submit" ? "Enviando…" : "Enviar a Preprod"}
              </button>
            </div>
          ) : (
            <div className="preprod-prepare">
              <div className="preprod-recipient">
                <span className="eyebrow">Destino de prueba</span>
                <strong>
                  {status?.recipient ?? "Falta PREPROD_RECIPIENT_ADDRESS"}
                </strong>
              </div>
              <div className="preprod-amount">
                <span>{fixture.payments.settlement.amountTAda} tADA</span>
                <span className="muted">Liquidación del flete</span>
              </div>
              {!receiptReady ? (
                <p className="fine-print">
                  Primero confirmá la recepción 100/100 en Custodia. En modo
                  Preprod no se crea un pago mock.
                </p>
              ) : null}
              <button
                type="button"
                className="button button-primary button-lg"
                disabled={!canPrepare}
                onClick={() =>
                  void run("prepare", async () => {
                    const next = await preprodClient.prepare();
                    setPrepared(next);
                    setSignedBy(next.signedBy);
                    setConfirmed(false);
                  })
                }
              >
                {busy === "prepare"
                  ? "Preparando…"
                  : "Preparar liquidación Preprod"}
              </button>
            </div>
          )}

          {error ? (
            <div className="preprod-error" role="alert">
              <strong>Error de Preprod</strong>
              <span>{error.message}</span>
              {error.missing ? (
                <ul>
                  {error.missing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {error.reconciliationRequired ? (
                <span>Requiere conciliación; el reenvío está bloqueado.</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function toClientError(error: unknown): PreprodClientError {
  if (error instanceof PreprodClientError) return error;
  return new PreprodClientError(
    error instanceof Error ? error.message : "Error inesperado de Preprod.",
  );
}
