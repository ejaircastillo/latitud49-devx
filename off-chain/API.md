# API del adaptador Cardano (off-chain)

Implementa la interfaz `CardanoAdapter` de
[`spec/latitud49-sur.md`](../spec/latitud49-sur.md) §8 (spec `1.0.0`) **sin
cambiarla**. Los tipos están copiados tal cual en
[`src/cardano-adapter.ts`](src/cardano-adapter.ts) y se exportan desde el
paquete (`src/index.ts`).

## 1. Implementaciones

| Clase | `mode` / `networkName` / `networkMagic` | Para qué |
|---|---|---|
| `MockCardanoAdapter` | `"mock"` / `"mock"` / `null` | UI y tests con el fixture. No toca ninguna red. |
| `PreprodCardanoAdapter` | `"preprod"` / `"preprod"` / `1` | Pagos reales en Preprod desde la tesorería 2-de-3. |
| `TreasuryPaymentAdapter` | cualquiera (lo da el que construye) | El motor de `PreprodCardanoAdapter`, enlazado a otra red de prueba (devnet). **No** implementa `CardanoAdapter`: la interfaz solo admite `preprod` y `mock`. |

### Mock

```ts
const adapter = new MockCardanoAdapter(); // opcional: { failPaymentIds: ["PAY-SET-DEMO-001"] }
const tx = await adapter.buildAdvance(request);       // txId = "mock:advance:TRIP-DEMO-001:PAY-ADV-DEMO-001"
const { txRef } = await adapter.submit(tx);           // status "submitted"
const { status } = await adapter.confirm(txRef);      // "confirmed"
```

Los `txRef` coinciden con los del fixture `tr-demo-001.v1.json` (test). El
mock valida los requests igual que el real y rechaza transacciones que no
construyó. La UI debe mostrar `MOCK — no es Preprod`.

### Preprod

```ts
const adapter = new PreprodCardanoAdapter({
  provider,              // Blockfrost/Demeter Preprod (IFetcher & ISubmitter)
  deployment,            // TreasuryDeployment (datos públicos de la tesorería)
  wallet,                // wallet CIP-30 conectada: paga fees y es miembro firmante
  signers: {
    advance:    [producerKeyHash, reviewerKeyHash],
    settlement: [producerKeyHash, consigneeKeyHash],
  },
});
await adapter.connect(); // obligatorio: verifica network_magic === 1
```

`connect()` lee `network_magic` del `/genesis` del proveedor (o de
`fetchNetworkMagic` si se inyecta) y lo exige igual a `1`. Preview (magic 2) y
un devnet (42) se rechazan con `WRONG_NETWORK` aunque `getNetworkId()` sea `0`
en todos. Sin `connect()` exitoso, `build*` y `submit` fallan con
`NOT_CONNECTED`.

## 2. Flujo de dos firmas (mismo cuerpo)

```ts
const unsigned = await adapter.buildAdvance(request); // { txId: hash del cuerpo, cbor sin firmas }

// En cada navegador/wallet firmante, sobre el MISMO cbor:
const w1 = await producerWallet.signTx(unsigned.cbor, true);  // witness set
const w2 = await reviewerWallet.signTx(unsigned.cbor, true);

const signed = await collectSignatures(unsigned, w1, w2);     // { txId, cbor firmado }
const { txRef } = await adapter.submit(signed);               // txRef === unsigned.txId
const result = await adapter.confirm(txRef);
```

- `collectSignatures` rechaza (`BODY_CHANGED`) un testigo que no verifique
  contra ese cuerpo.
- `submit` rechaza sin enviar nada: `BODY_CHANGED` si el cuerpo no es el
  construido para `txId`; `MISSING_SIGNATURES` (con `details.missing`) si falta
  una firma requerida; `MOCK_TX_REJECTED` para un `txRef` `mock:`.
- **Si cambia cualquier cosa** del pago, llamar de nuevo a `build*`: hay un
  `txId` nuevo y **las dos firmas se piden otra vez**.
- Antes de firmar, el cofirmante puede verificar el cuerpo:
  `adapter.engine.requestOf(txId)`, `adapter.engine.requiredSignersOf(txId)`,
  `readPaymentMemo(cbor)` y `treasury.reviewSpend(cbor, intent)`.

## 3. `PaymentRequest` → transacción

| Campo | Uso |
|---|---|
| `kind` | Debe coincidir con el método (`WRONG_KIND`). Elige el par de firmantes. |
| `amountTAda` | String decimal, hasta 6 decimales (`"30.000000"`); sin floats. |
| `asset` | Solo `"tADA"`. |
| `destination` | Dirección bech32 de prueba que recibe el pago. |
| `tripId`, `paymentId`, `counterpartyId` | Identificadores cortos (≤ 48, `[A-Za-z0-9._-]`); van en el mensaje CIP-20. |
| `evidenceDigest` | `sha256:<64 hex minúsculas>`; va en el mensaje CIP-20. No certifica nada. |

El mensaje CIP-20 (label 674) queda cubierto por las firmas. Solo
identificadores sintéticos y el digest: **nunca** datos personales.

## 4. Lo que el adaptador NO decide

- Si el documento está `approved` o si la recepción es `100/100`: eso lo
  resuelve la UI/producto antes de llamar a `buildAdvance`/`buildSettlement`.
- El validador on-chain solo exige 2 de 3 miembros: qué par firma cada pago es
  política del adaptador (`signers`). Ver [`spec/treasury.md`](../spec/treasury.md) §4.

## 5. Estados, plazo vencido y reintentos

| Momento | `PaymentStatus` para la UI |
|---|---|
| Antes de `build*` | `pending` |
| Firmas completas (`collectSignatures`) | `signed` |
| `submit` OK | `submitted` |
| `confirm` → `confirmed` | `confirmed` (mostrar `blockHeight` y el `txRef`) |
| `confirm` lanza `AdapterError` `PENDING` | **sigue `submitted`**: enviada y todavía no vista; volver a llamar a `confirm` más tarde |
| `confirm` → `failed` | `failed`: no puede entrar nunca a la cadena (ver abajo) |

**Si vence el plazo sin ver la transacción queda pendiente, no fallida.**
`confirm` espera hasta `confirmTimeoutMs` (120 s); si no la ve, lanza
`PENDING` con `details.txRef` y `details.validUntil`. Solo devuelve `failed`
con **evidencia concluyente** de que la transacción no entra:

- el nodo la registró con scripts fallidos (`validContract: false`);
- el reloj de la propia cadena (último bloque del indexador, o `chainTime`
  inyectado) pasó su validez (`validUntil`) más 5 min de margen y el mismo
  hash sigue sin aparecer. Sin reloj de la cadena no se concluye nada.

**Que el UTxO de la tesorería haya desaparecido no es evidencia**: quien lo
gastó puede ser esta misma transacción todavía no indexada. Si el UTxO
desaparece y el hash aún no figura, el pago sigue enviado y `confirm` sigue
en `PENDING`; no se reconstruye.

**Validez de cada pago.** `validUntil` = hora de la cadena + `paymentTtlMs`
(por defecto 2 h, con tope en la mitad del horizonte de pronóstico de la red,
3k/f ranuras leído de `/genesis`). Un límite más lejano que ese horizonte hace
que el nodo rechace la transacción (`PastHorizon`): en Preprod el horizonte es
~36 h, así que rige 2 h; en un devnet Yaci (k = 100, f = 1) es ~5 min y el TTL
queda en 150 s. Los firmantes tienen que firmar y enviar dentro de ese plazo;
si no, el pago se vuelve a construir y se firma de nuevo.

**Reintentos sin doble pago.** El adaptador registra cada pago por
`paymentId` (`PaymentRecord`: `built` → `sending` → `sent` → `confirmed` |
`failed`; `sending` = entregado al proveedor sin acuse, `sent` = con acuse):

- Si el proveedor **ya dio acuse** para ese `paymentId` (`sent` o
  `confirmed`), `submit` devuelve el **txRef guardado sin llamar al
  proveedor**: ni reenvío ni consulta. Vale también si llega otro cuerpo del
  mismo `paymentId`.
- Si el envío anterior **no tuvo acuse** (`sending`: la respuesta se perdió),
  `submit` consulta primero el mismo hash; si no figura, reenvía los **mismos
  bytes** (misma transacción: no puede pagar dos veces) y lanza
  `SUBMIT_FAILED` si tampoco hay acuse esta vez.
- `buildAdvance`/`buildSettlement` de un `paymentId` ya enviado también
  consulta el hash: `ALREADY_PAID` si está confirmado, `PAYMENT_PENDING` si
  todavía puede entrar. Solo se puede reconstruir cuando es `failed` (o si
  nunca se envió).
- Un cuerpo reemplazado por otro build del mismo pago se rechaza con
  `SUPERSEDED`.

El registro vive en memoria por defecto. Para que sobreviva a un recargo de
página, pasar `ledger` (cualquier objeto con `get(paymentId)` y
`set(record)`; `PaymentRecord` es JSON plano, p. ej. en `localStorage`).

## 6. Errores

`AdapterError.code`: `INVALID_REQUEST`, `WRONG_KIND`, `NOT_CONNECTED`,
`WRONG_NETWORK`, `UNKNOWN_TX`, `BODY_CHANGED`, `MISSING_SIGNATURES`,
`MOCK_TX_REJECTED`, `SUBMIT_FAILED`, `PENDING`, `PAYMENT_PENDING`,
`ALREADY_PAID`, `SUPERSEDED`. Del pre-flight de la tesorería pueden llegar
`TreasuryError` (`THRESHOLD_NOT_MET`, `NOT_A_MEMBER`, `INSUFFICIENT_FUNDS`,
`CONFIG_NOT_FOUND`, `WALLET_NOT_FOUND`, …). Salvo `PENDING` (enviada, no vista)
y `SUBMIT_FAILED` (puede haber salido; reintentar consulta el hash), ninguno
envió nada a la red.

El mock replica esto: `submit` repetido no reenvía (`sends`), el rebuild de un
pago enviado da `PAYMENT_PENDING` o `ALREADY_PAID`, y
`new MockCardanoAdapter({ pendingPaymentIds: [...] })` simula `PENDING` para
probar la UI.

## 7. Cambios de interfaz propuestos (no aplicados)

La interfaz §8 de `spec/latitud49-sur.md` `1.0.0` no se modificó. Se propone,
para que lo apruebe el integrador antes de aplicarlo (spec `1.1.0`):

1. **`confirm` con estado `pending`**:
   ```ts
   confirm(txRef: string): Promise<{
     txRef: string;
     status: "confirmed" | "failed" | "pending";
     blockHeight?: number;
   }>;
   ```
   Hoy, sin cambiar el tipo, el pendiente se informa lanzando
   `AdapterError("PENDING")`. Con el cambio, `confirm` devolvería
   `status: "pending"` en vez de lanzar, y la UI no tendría que distinguir un
   error de un estado.
2. **Juntar firmas** (`addSignature(tx, witness): Promise<SignedTx>`): hoy es
   el helper aparte `collectSignatures`.

Otros helpers fuera de la interfaz: `engine.requestOf`,
`engine.requiredSignersOf`, `engine.paymentRecord`, `readPaymentMemo`.

## 8. Comandos

```bash
just -f off-chain/Justfile test          # unitarios (+ integración si hay devnet)
just -f off-chain/Justfile adapter-e2e   # flujo de pagos en Preprod o devnet
just -f off-chain/Justfile treasury-e2e  # escenario completo de la tesorería
```

`adapter-e2e` en Preprod necesita `CARDANO_NETWORK=preprod`,
`DEMETER_API_KEY` y un `MNEMONIC` **de prueba** en `off-chain/.env.local`
(nunca en Git), con ≥ 140 tADA en la cuenta 0. Escribe
`evidence/adapter-preprod-*.json` con hashes y enlaces a Cardanoscan Preprod.
Se niega a correr en mainnet.
