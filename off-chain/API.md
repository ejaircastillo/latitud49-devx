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

## 5. Estados

| Momento | `PaymentStatus` sugerido para la UI |
|---|---|
| Antes de `build*` | `pending` |
| Firmas completas (`collectSignatures`) | `signed` |
| `submit` OK | `submitted` |
| `confirm` → `confirmed` | `confirmed` (mostrar `blockHeight` y el `txRef`) |
| `confirm` → `failed` | `failed` **solo** si la UI lo considera definitivo |

`confirm` espera hasta `confirmTimeoutMs` (120 s). `failed` después del plazo
significa **no observada todavía**, no rechazada: la UI puede mantener
`submitted` y volver a llamar. Un script fallido en cadena
(`validContract: false`) también devuelve `failed`.

## 6. Errores

`AdapterError.code`: `INVALID_REQUEST`, `WRONG_KIND`, `NOT_CONNECTED`,
`WRONG_NETWORK`, `UNKNOWN_TX`, `BODY_CHANGED`, `MISSING_SIGNATURES`,
`MOCK_TX_REJECTED`, `SUBMIT_FAILED`. Del pre-flight de la tesorería pueden
llegar `TreasuryError` (`THRESHOLD_NOT_MET`, `NOT_A_MEMBER`,
`INSUFFICIENT_FUNDS`, `CONFIG_NOT_FOUND`, `WALLET_NOT_FOUND`, …). Ninguno de
estos envió nada a la red.

## 7. Fuera de la interfaz (propuestas, no aplicadas)

La interfaz §8 no tiene un paso para juntar firmas de varias wallets. Para no
cambiarla, se entregan helpers **aparte**, que la UI usa si hace falta:
`collectSignatures`, `engine.requestOf`, `engine.requiredSignersOf`,
`readPaymentMemo`. Si el integrador prefiere que esto entre en la interfaz
(p. ej. `addSignature(tx, witness): Promise<SignedTx>`) o que `confirm` pueda
devolver un estado `pending`, se propone para la spec `1.1.0`; **no** se cambió
nada sin acuerdo.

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
