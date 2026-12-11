# Tesorería M-de-N y pagos del adaptador Cardano

> Especificación de la custodia multisig/threshold que respalda los pagos
> `advance` y `settlement` del adaptador Cardano de
> [`latitud49-sur.md`](latitud49-sur.md) §8 (decisión `D-003`). El cierre
> (Close) se documenta aparte en [`close.md`](close.md).
>
> Estado: implementado y probado offline y en devnet local (Yaci). **Preprod
> pendiente** de credenciales y fondos de prueba (§10).

## 1. Qué es y qué no es

Un pago v1 es un **payout desde una tesorería M-de-N** con autorización humana:
el flete se deposita en una wallet de script y cada pago sale solo si lo firman
al menos `threshold` de los `members` registrados en la configuración.

- **No es escrow.** Ningún validador comprueba recepción, documentos ni
  custodia. Que el documento esté aprobado o que el recibo sea `100/100` lo
  decide la app (y las personas que firman), no la cadena.
- **No es automático.** Sin las firmas requeridas no sale nada; con ellas, sale
  lo que el cuerpo firmado diga.

## 2. Versiones inspeccionadas (pinneadas)

| Pieza | Versión | Nota |
|---|---|---|
| Aiken | `v1.1.24+bacbeb3` | Plutus V3 |
| `aiken-lang/stdlib` | `v4.0.0` | |
| `input-output-hk/contracts-library-aiken` | **`v0.2.0`** | El scaffold traía `v0.1.0` con el paquete npm `0.2.0`; se alineó a `v0.2.0` (`on-chain/aiken.toml`). |
| `@contracts-library/meshjs` | `0.2.0` | Validadores precompilados; tag `v0.2.0`. |
| `@meshsdk/core` | `2.0.1` | API `TxBuilder` + parts. |
| Yaci DevKit | `0.12.0` | cardano-node `11.0.1`, yaci-store `2.0.7`, ogmios `7.0.0`. |

Hashes de los validadores de referencia que se usan sin parámetros aplicados,
fijados en `PINNED_CONTRACTS_LIBRARY` y verificados por test contra el
`package.json` del paquete instalado:

- `settings` (no tipado): `53144f7b…e12b` (ver `off-chain/src/treasury.ts`)
- `smart_wallet`: `7e9de60c16a77d08242052266ce1b71c3a2a6187a2f2841fc6d800d9`

ContractsLibrary es **beta y no auditada**: subir las versiones de Aiken y npm
juntas y volver a correr `aiken check`, los tests y el E2E.

## 3. Propuesta: Settings + Smart Wallet, tal como vienen

No se escribe un validador propio para la tesorería. Se componen dos contratos
de ContractsLibrary, sin modificarlos:

1. **Settings** (variante `settings`, no tipada): guarda
   `WalletConfig { members: List<VerificationKeyHash>, threshold: Int }`. Se
   usa la variante no tipada porque `settings_typed` exige un datum
   `Constr(0, [_])` de un solo campo y `WalletConfig` tiene dos. Su admin
   (`authKeyHash`) propone una config nueva y la aplica pasado `applyDelay`.
2. **Smart Wallet** (`smart_wallet`): un único UTxO identificado por un NFT
   (`TREASURY`). Redeemers:
   - `Spend`: exige `signed_m_of_n` leyendo `WalletConfig` del Settings como
     **reference input**, invoca los spenders delegados (aquí ninguno) y valida
     la continuación.
   - `Deposit`: abierto (lista de `depositors` vacía): cualquiera agrega fondos.
   - `UpdatePermissions` y `Close`: solo el `admin` de la wallet.

Para Latitud 49 Sur: `members = [productor, responsable documental,
destinatario]`, `threshold = 2`. Política de firmas de la app:

| Pago | Firmantes que pide el adaptador | Por qué |
|---|---|---|
| `advance` (30 tADA) | productor + responsable documental | el adelanto sigue a la aprobación documental |
| `settlement` (70 tADA) | productor + destinatario | la liquidación sigue a la recepción conforme |

El validador **solo cuenta** 2 de 3: no sabe qué par corresponde a qué pago.
Ese emparejamiento es política de la app (§4).

## 4. Qué valida cada capa

| Regla | Validador de ContractsLibrary (cadena) | Contrato propio del proyecto | App / adaptador (pre-flight) |
|---|---|---|---|
| ≥ `threshold` miembros distintos en `required_signers` | ✅ `signed_m_of_n` (miembros como conjunto, `0 < threshold ≤ #miembros`) | Sin validador propio; `on-chain/lib/treasury_threshold.test.ak` prueba ese predicado de la librería (15 casos) | ✅ `checkSignerQuorum` (rechaza antes de construir) |
| Config leída del Settings correcto (NFT exacto, datum inline) | ✅ `has_nft_strict` sobre el reference input | — | ✅ `fetchConfig` / `decodeTreasuryConfig` |
| Las firmas existen y verifican contra el cuerpo | ✅ ledger (fase 1: `MissingVKeyWitnessesUTXOW`) | — | ✅ `submit()` comprueba `signedKeyHashes` y no envía si falta una |
| El NFT queda en una sola continuación en la misma dirección | ✅ `validate_spend_continuation` | — | ✅ `assertSpendMatches` |
| **Quién** recibe y **cuánto** | ❌ | — | ✅ `assertSpendMatches` (destino, monto exacto, nada más sale de la wallet) y revisión del cofirmante (`reviewSpend`) |
| Qué par firma cada tipo de pago | ❌ | — | ✅ `PaymentSignerPolicy` |
| Documento aprobado / recibo `100/100` antes de pagar | ❌ | — | ❌ en el adaptador: lo decide la UI/producto (OpenCode) antes de llamar `buildAdvance`/`buildSettlement` |
| Vínculo pago ↔ viaje ↔ evidencia | ❌ | — | ✅ mensaje CIP-20 (label 674) en el auxiliary data; su hash está en el cuerpo y lo cubren las firmas |
| Red Preprod (magic 1) | — | — | ✅ `connect()` lee `network_magic` del proveedor; `networkId === 0` no alcanza |
| Mínimo en la wallet tras pagar | ❌ | — | ✅ `MIN_WALLET_LOVELACE` (2 ADA) |
| Close de la wallet | ✅ solo admin + quema del NFT (ver [`close.md`](close.md)) | — | ✅ solo admin |

El contrato propio de este repo sigue siendo el ejemplo gift card del scaffold
(`on-chain/validators/`); la tesorería no agrega validadores al blueprint.

## 5. Transacciones

| # | Transacción | Firma | Scripts |
|---|---|---|---|
| T1 | Lanzar config (Settings) con `2-de-3` | admin | Settings (mint + lock) |
| T2 | Mintear la wallet (NFT `TREASURY`) | admin | Smart Wallet (mint) |
| T3 | Depositar el flete | cualquiera (productor en el E2E) | Smart Wallet `Deposit` |
| T4 | Pago `advance` / `settlement` | 2 miembros (§3) + el pagador de fees | Smart Wallet `Spend`, Settings como reference input |
| T5 | Proponer / aplicar config nueva | admin del Settings | Settings |
| T6 | Close wallet, luego Close config | admin | ver [`close.md`](close.md) |

Cada pago lleva este mensaje CIP-20 (identificadores sintéticos y un digest;
nunca datos personales):

```
latitud49.payment.v1
kind <advance|settlement>
trip <tripId>
payment <paymentId>
to <counterpartyId>
evidence sha256
<64 hex>
```

## 6. Dos firmas sobre el mismo cuerpo

1. `buildAdvance`/`buildSettlement` devuelve `{ txId, cbor }`: `txId` es el hash
   del cuerpo; `cbor` va sin firmas.
2. Cada firmante firma **ese mismo `cbor`** (CIP-30 `signTx(cbor, true)`); el
   cofirmante puede revisar el cuerpo con `Treasury.reviewSpend` antes.
3. `collectSignatures(unsigned, w1, w2)` junta los testigos; rechaza un testigo
   que no verifique contra ese cuerpo.
4. `submit` comprueba que el hash del cuerpo es el construido (`BODY_CHANGED`)
   y que firmaron todas las claves requeridas (`MISSING_SIGNATURES`, sin enviar
   nada).

Firmar no cambia el cuerpo: el `txRef` en cadena es el `txId` construido
(verificado en devnet). **Si algo cambia** (monto, destino, fee, inputs,
validez, firmantes) se construye de nuevo, cambia el `txId` y **se renuevan las
dos firmas**: una firma vieja no verifica contra el cuerpo nuevo (test
`renews both signatures when the body changes` y paso `renewal: A+C` del E2E).

## 7. Taxonomía de rechazos

Se prueban por separado; no se mezclan en un mismo test.

| Clase | Quién rechaza | Qué pasa | Dónde se prueba |
|---|---|---|---|
| Pre-flight de app | `TreasuryError` / `AdapterError` | No se construye nada | `treasury.test.ts`, `cardano-adapter.test.ts`, E2E paso 4 |
| **Umbral en el validador** (fase 2) | Script `smart_wallet` | Evaluación local `EVALUATION_FAILED` con el hash del script; en el nodo `ValidationTagMismatch` + `PlutusFailure` | `treasury.test.ts` («threshold rejection by the validator»), E2E pasos 5–6 y «2 signers under 3-of-3» |
| Guarda del cliente | Mesh `MISSING_SIGNATURES` / adaptador | No se envía nada | `treasury.test.ts`, `cardano-adapter.test.ts`, E2E del adaptador («producer only») |
| **Testigos faltantes** (fase 1) | Ledger | `MissingVKeyWitnessesUTXOW`, ningún script corre | E2E de tesorería («signed by A only: ledger») |

El rechazo por umbral se prueba con un cuerpo que **sí** está firmado por todas
las claves que nombra (1 de 3): falla el script. El rechazo por testigos se
prueba con un cuerpo correcto 2-de-3 al que le falta la firma de B: falla el
ledger antes de cualquier script.

## 8. Invariantes

- I1: ningún lovelace sale de la wallet con menos de `threshold` miembros
  distintos de la config vigente en `required_signers` (validador).
- I2: el NFT `TREASURY` nunca se separa de la wallet salvo quemado por el admin
  (validador).
- I3: un pago del adaptador paga exactamente `amountTAda` a `destination` y nada
  más sale de la wallet (app; el validador no lo garantiza).
- I4: el `txRef` informado es el hash del cuerpo que firmaron todos (app).
- I5: un reintento no duplica un pago: con acuse del proveedor para el
  `paymentId`, `submit` devuelve el txRef guardado sin volver al proveedor;
  sin acuse, consulta el mismo hash antes de reenviar los mismos bytes. Un
  pago enviado y no visto no se reconstruye sin evidencia concluyente de que
  no entra (`failed`); un UTxO de la tesorería ya gastado no lo es (app). En cadena, además, dos payouts
  construidos sobre el mismo UTxO de la tesorería se excluyen: solo uno puede
  gastarlo (ledger).
- I6: cada payout tiene validez acotada (`validUntil`: 2 h por defecto, con
  tope en la mitad del horizonte de pronóstico de la red para evitar
  `PastHorizon`), así que «pendiente» termina: entra antes de ese límite o no
  entra nunca.
- I7: el modo `mock` nunca devuelve `networkName: "preprod"` ni envía nada a una
  red; el adaptador real rechaza txRefs `mock:` (app).

## 9. Riesgos abiertos

- **Admin único**: el admin de la wallet puede hacer Close y llevarse todo sin
  M-de-N; el admin del Settings puede cambiar miembros/umbral tras
  `applyDelay`. Mitigación: `applyDelay > 0` fuera del devnet (el CLI usa 60 s
  por defecto), monitorear propuestas, y a futuro un admin que sea script
  multisig (no implementado).
- **Destino y monto no los ve el validador**: dos miembros de acuerdo pueden
  pagar a cualquier dirección. Mitigación: revisión del cofirmante
  (`reviewSpend`) y la UI mostrando destino y monto antes de firmar.
- **Sin `fee_cap`**: un pagador malicioso podría inflar la fee; acota la
  revisión del cuerpo y el saldo del pagador.
- **Librería beta**: posibles cambios incompatibles entre `v0.x`.
- `confirm()` espera hasta `confirmTimeoutMs` (120 s); si no ve la
  transacción la deja **pendiente** (`AdapterError` `PENDING`), no fallida.
  `failed` solo con evidencia concluyente: scripts fallidos observados, o
  validez vencida según el reloj de la cadena con el hash ausente. Un UTxO
  de la tesorería que desaparece mientras el hash no figura deja el pago
  enviado y pendiente.
  La interfaz no tiene `pending`: se propone para la spec `1.1.0`
  (`off-chain/API.md` §7).

## 10. Evidencias

- `aiken check`: 22 checks (7 gift card + 15 umbral), 0 errores.
- Offline: `treasury.test.ts` 18/18, `cardano-adapter.test.ts` 26/26 (incluye reintentos y pendiente).
- Devnet Yaci: [`../evidence/treasury-yaci-devnet.json`](../evidence/treasury-yaci-devnet.json)
  y [`../evidence/adapter-yaci-devnet.json`](../evidence/adapter-yaci-devnet.json).
  **No son evidencia Preprod.**
- Preprod: pendiente; ver [`../evidence/README.md`](../evidence/README.md).
