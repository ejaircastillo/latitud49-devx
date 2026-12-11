# Latitud 49 Sur — especificación de producto e integración

| Campo | Valor |
|---|---|
| Versión de esta spec | `1.0.0` |
| Estado | Kickoff verificado; implementación pendiente del adaptador Cardano |
| Fecha | 2026-12-10 |
| SHA base | `18fc9600a78f151f85c5a2f64777652c648c446f` |
| Primer commit del scaffold | `e08474b4243cc9b6b2c9f42d9b9785196371bc29` |
| Fixture compartido | [`fixtures/tr-demo-001.v1.json`](fixtures/tr-demo-001.v1.json) |
| Modo de datos | Sintético; pagos mock hasta la integración Preprod real |

## 1. Kickoff verificado

- **Repo:** <https://github.com/ejaircastillo/latitud49-devx>
- **Cuenta:** `ejaircastillo` — Jair Emanuel Castillo
- **Visibilidad:** pública
- **Rama principal:** `master`
- **Primer commit:** `e08474b4243cc9b6b2c9f42d9b9785196371bc29` — `chore: scaffold project with cardano-init`
- **Base de esta entrega:** `18fc9600a78f151f85c5a2f64777652c648c446f` — `fix(devnet): normalize devnet-test.sh line endings to LF`

El primer commit de `cardano-init` queda intacto. No se regenera el scaffold, no se duplica el repo y no se reescribe el historial.

### Versiones observadas

| Herramienta | Versión |
|---|---|
| `cardano-init` | `0.6.1` |
| Aiken | `1.1.24` (`v1.1.24+bacbeb3`) |
| MeshJS | `@meshsdk/core 2.0.1` |
| ContractsLibrary | `@contracts-library/meshjs 0.2.0` (beta) |
| Yaci DevKit | `0.12.0` |
| Node.js | `22.22.2` (requiere `>=22`) |
| `just` | `1.59.0` |
| Docker | `29.1.3` (prueba en WSL2 Ubuntu) |

El scaffold está configurado con `CARDANO_NETWORK=preview`. **Preprod es una configuración explícita posterior**; no se deduce de `getNetworkId() === 0` ni de un hash de envío.

**Baseline de pruebas:** `sh -n devnet/scripts/devnet-test.sh` pasó y `CARDANO_INIT_REQUIRE_DEVNET=1 just test` pasó completo en WSL2 Ubuntu con Yaci DevKit `0.12.0`: on-chain 7/7, off-chain 10/10 con el devnet y teardown correcto. Esa prueba es de devnet local, no de Preprod.

## 2. Alcance

Un solo recorrido, un solo flete y un solo lote:

1. retorno con capacidad disponible;
2. carga compatible y una carga rechazada;
3. revisión documental humana;
4. adelanto;
5. despacho;
6. traspaso a un operador intermedio;
7. recepción final por el destinatario autorizado;
8. liquidación o incidencia.

**Fuera de alcance de esta versión:** fondos reales, Mainnet, aduana o exportación reales, certificación legal, autenticidad de documentos, verificación física de las cajas, marketplace multi-viaje, arbitraje, reclamos y módulos DeFi decorativos. No se usan documentos, datos personales ni secretos reales.

## 3. Actores y permisos

| Actor | ID de fixture | Permisos |
|---|---|---|
| Productor | `PRODUCER-DEMO-001` | Publica la carga, acepta la oferta, autoriza adelanto y liquidación. |
| Transportista independiente | `CARRIER-DEMO-001` | Publica el retorno, acepta la carga y despacha el lote. |
| Responsable documental | `REVIEWER-DEMO-001` | Revisa y aprueba o rechaza el requisito documental. Aprobación humana explícita. |
| Operador intermedio | `OPERATOR-DEMO-001` | Da fe de la recepción en custodia. No da fe de la entrega final. |
| Destinatario autorizado | `CONSIGNEE-DEMO-001` | Confirma la recepción final y firma el recibo. Es el único actor que puede cerrar conforme. |

Los nombres son ficticios. No hay personas, empresas, teléfonos, correos ni direcciones reales.

## 4. Recorrido único

| # | Paso | Actor | Resultado | Estado del viaje |
|---|---|---|---|---|
| 0 | Retorno publicado | Transportista | Capacidad de `1.200 kg / 6 m³`, ventana de retiro `2026-12-11 08:00–12:00 -03`. | `published` |
| 1 | Carga compatible | Productor | Lote `TR-DEMO-001`: 100 cajas, `600 kg`, `3 m³`. Compatibilidad total. | `agreed` |
| 2 | Carga rechazada | Productor | Lote `TR-DEMO-002`: `1.400 kg`, excede la capacidad. No entra al viaje. | — |
| 3 | Revisión documental | Responsable | `constancia_de_retiro` sintética: `missing → under_review → approved`. | `agreed` |
| 4 | Adelanto | Productor | `30 tADA` de un flete total de `100 tADA`; se firma tras aprobar el documento. | `agreed` |
| 5 | Despacho | Transportista | Declara 100 cajas intactas y sale de Río Gallegos. | `dispatched` |
| 6 | Traspaso | Operador intermedio | Recibe 100 cajas intactas en Bahía Blanca; queda en custodia. | `in_custody` |
| 7 | Recepción | Destinatario | Confirma `100/100` intactas en el destino final sintético. | `received_conforming` |
| 8 | Liquidación | Productor | Autoriza los `70 tADA` restantes; la liquidación queda confirmada. | `settled` |

**Variante negativa:** si el destinatario declara `98/100` o daño, se abre `INC-DEMO-001`, el estado pasa a `incident`, la liquidación queda `pending` y el cierre no se declara conforme.

## 5. Rutas reales

### 5.1 Rutas de la aplicación

| Ruta | Contenido |
|---|---|
| `/` | Redirige a `/viajes/TRIP-DEMO-001`. |
| `/viajes/:tripId` | Línea de tiempo, semáforo y resumen del flete. |
| `/viajes/:tripId/retorno` | Publicación del retorno y capacidad del transportista. |
| `/viajes/:tripId/cargas` | Carga compatible, carga rechazada y detalle de compatibilidad. |
| `/viajes/:tripId/documentos` | Requisito, estado, evidencia y revisión humana. |
| `/viajes/:tripId/adelanto` | Autorización y estado del adelanto. |
| `/viajes/:tripId/custodia` | Despacho, traspaso y recepción. |
| `/viajes/:tripId/liquidacion` | Estado de la liquidación y referencia de transacción. |
| `/viajes/:tripId/incidencia` | Recepción disconforme, faltante o daño; cierre pendiente. |

Cada ruta debe renderizar datos reales del fixture o del adaptador. No se aceptan pantallas “próximamente” ni botones que simulen una operación sin estado verificable.

### 5.2 Tramos del viaje

| Tramo | Origen | Destino | Referencia | Tipo |
|---|---|---|---|---|
| `LEG-1` | Río Gallegos, Santa Cruz, AR | Caleta Olivia, Santa Cruz, AR | Ruta Nacional 3 | Geografía real; operación sintética |
| `LEG-2` | Caleta Olivia, Santa Cruz, AR | Bahía Blanca, Buenos Aires, AR | Ruta Nacional 3 | Geografía real; operación sintética |
| `LEG-3` | Bahía Blanca, Buenos Aires, AR | Destino Sintético (exterior) | — | **Ficticio y rotulado** |

El traspaso ocurre en Bahía Blanca. El tramo `LEG-3` es ficticio: no representa una ruta internacional real, aduana, exportación ni certificación. La UI debe mostrar `Tramo sintético` en ese tramo.

## 6. Estados, compatibilidad y semáforo

### 6.1 Estados canónicos

```ts
type TripState =
  | "published"
  | "agreed"
  | "dispatched"
  | "in_custody"
  | "received_conforming"
  | "settled"
  | "incident";

type DocumentStatus = "missing" | "under_review" | "approved" | "rejected";
type PaymentStatus = "pending" | "signed" | "submitted" | "confirmed" | "failed";
type CompatibilityStatus = "compatible" | "incompatible";
type Light = "green" | "yellow" | "red";
```

`incident` es una salida del recorrido, no un estado de éxito. `settled` solo es válido con recepción conforme `100/100` y liquidación `confirmed`.

### 6.2 Compatibilidad

Se evalúan cuatro checks, todos visibles: `route`, `weight`, `volume`, `pickup_window`. Una carga incompatible muestra el check que falló y no avanza. Ofrecer capacidad libre no equivale a prometer transporte.

### 6.3 Semáforo

El semáforo es una señal de UI; **no es una prueba on-chain ni una certificación**.

- **Rojo:** carga incompatible, documento `rejected`, incidencia abierta o pago `failed`.
- **Amarillo:** documento `missing`/`under_review`, viaje `agreed`/`dispatched`/`in_custody`, adelanto `signed`/`submitted`, recepción pendiente o liquidación `pending`.
- **Verde:** compatibilidad `compatible`, documento `approved`, recepción `100/100` intacta y liquidación `confirmed`.

Precedencia: rojo > amarillo > verde. Si el adaptador está en modo `mock`, la UI debe mostrar además `MOCK — no es Preprod`. Un verde mock no cuenta como evidencia Preprod.

## 7. Interfaces canónicas

```ts
type Iso8601 = string;
type Sha256Digest = `sha256:${string}`;
type ActorRole =
  | "producer"
  | "carrier"
  | "document_reviewer"
  | "handover_operator"
  | "consignee";

interface ActorRef {
  actorId: string;
  role: ActorRole;
  displayName: string;
}

interface Place {
  name: string;
  country: "AR" | null;
  synthetic: boolean;
}

interface Window {
  from: Iso8601;
  to: Iso8601;
}

interface CapacityOffer {
  offerId: string;
  carrierId: string;
  from: Place;
  to: Place;
  pickupWindow: Window;
  weightKg: number;
  volumeM3: number;
  status: "published" | "withdrawn" | "matched";
}

interface LoadOffer {
  loadId: string;
  lotId: string;
  producerId: string;
  from: Place;
  to: Place;
  pickupWindow: Window;
  boxes: number;
  weightKg: number;
  volumeM3: number;
  freightTAda: string;
  status: "candidate" | "accepted" | "rejected";
}

interface CompatibilityCheck {
  code: "route" | "weight" | "volume" | "pickup_window";
  ok: boolean;
  detail: string;
}

interface CompatibilityResult {
  loadId: string;
  status: CompatibilityStatus;
  checks: CompatibilityCheck[];
  reasons: string[];
}

interface DocumentRequirement {
  requirementId: string;
  tripId: string;
  kind: string;
  status: DocumentStatus;
  evidenceDigest?: Sha256Digest;
  reviewerId?: string;
  reviewedAt?: Iso8601;
}

interface CustodyEvent {
  eventId: string;
  tripId: string;
  type: "dispatch" | "handover" | "receipt";
  actorId: string;
  boxes: number;
  condition: "intact" | "damaged" | "short";
  occurredAt: Iso8601;
  evidenceDigest?: Sha256Digest;
}

interface Receipt {
  receiptId: string;
  version: "latitud49.receipt.v1";
  tripId: string;
  lotId: string;
  actorId: string;
  declaredBoxes: number;
  receivedBoxes: number;
  condition: "intact" | "damaged" | "short";
  occurredAt: Iso8601;
  evidenceDigest: Sha256Digest;
  signatureMode: "synthetic" | "wallet";
}

interface PaymentIntent {
  paymentId: string;
  tripId: string;
  kind: "advance" | "settlement";
  amountTAda: string;
  asset: "tADA";
  status: PaymentStatus;
  mode: "preprod" | "mock";
  networkName: "preprod" | "mock";
  networkMagic: 1 | null;
  txRef?: string;
}

interface Trip {
  tripId: string;
  lotId: string;
  capacityOfferId: string;
  acceptedLoadId: string;
  state: TripState;
  documentRequirementId: string;
  custodyEventIds: string[];
  advancePaymentId: string;
  settlementPaymentId: string;
  incidentId: string | null;
}
```

Los importes se expresan como string decimal en `tADA` para evitar punto flotante. `txRef` solo existe cuando el adaptador lo devuelve.

## 8. Contrato del adaptador Cardano

Claude entrega la implementación de validadores, builders y este adaptador. OpenCode integra la UI y la lógica de producto contra esta interfaz; no edita los validadores/builders de Claude en paralelo ni cambia la API sin avisar.

```ts
interface PaymentRequest {
  tripId: string;
  paymentId: string;
  kind: "advance" | "settlement";
  amountTAda: string;
  asset: "tADA";
  destination: string;
  evidenceDigest: Sha256Digest;
  counterpartyId: string;
}

interface UnsignedTx {
  txId: string;
  cbor: string;
}

interface SignedTx {
  txId: string;
  cbor: string;
}

interface CardanoAdapter {
  readonly mode: "preprod" | "mock";
  readonly networkName: "preprod" | "mock";
  readonly networkMagic: 1 | null;

  connect(): Promise<{
    address: string;
    networkName: "preprod" | "mock";
    networkMagic: 1 | null;
  }>;

  buildAdvance(input: PaymentRequest): Promise<UnsignedTx>;
  buildSettlement(input: PaymentRequest): Promise<UnsignedTx>;

  submit(tx: SignedTx): Promise<{
    txRef: string;
    status: "submitted";
  }>;

  confirm(txRef: string): Promise<{
    txRef: string;
    status: "confirmed" | "failed";
    blockHeight?: number;
  }>;
}
```

Invariantes:

- `mode: "mock"` nunca devuelve `networkName: "preprod"`. Sus `txRef` empiezan con `mock:` y la UI los rotula.
- Preprod real exige `networkName: "preprod"`, `networkMagic: 1`, `txRef` no mock y confirmación observada. `getNetworkId() === 0` por sí solo no distingue Preprod de otras testnets.
- `submitted` no es `confirmed`. La UI muestra ambos estados y no declara liquidación hasta `confirmed`.
- Al recolectar firmas se conserva la misma transacción; si se reconstruye, se vuelve a firmar.
- No se exponen claves, frases semilla ni secretos en el bundle, logs, `.env.example` o fixtures. La wallet firma en el navegador.
- **Modo de pago v1 previsto:** multisig/threshold con autorización humana, a implementar por el adaptador de Claude. No se llama `escrow` ni se promete bloqueo automático hasta que el validador imponga y pruebe la condición de recepción. Si Claude implementa y verifica ese camino, se actualiza esta spec y recién entonces se rotula como condicional.

## 9. Custodia y recibo canónico

Secuencia obligatoria: `dispatch → handover → receipt`.

- El lote conserva `lotId` en todos los eventos.
- El transportista declara el despacho; el operador intermedio da fe de la recepción en custodia; el destinatario autorizado confirma la entrega final.
- Un handover del operador **no** prueba la entrega final.
- El recibo identifica lote, cantidad declarada/recibida, condición, actor, fecha y digest de evidencia.
- La firma del recibo demuestra qué fue declarado, no que las cajas hayan sido verificadas físicamente.
- `98/100` o daño abre incidencia y deja el cierre pendiente; no liquida.
- El digest de evidencia no es certificación, autenticidad ni validez jurídica.

## 10. Fixture sintético compartido

Archivo: [`fixtures/tr-demo-001.v1.json`](fixtures/tr-demo-001.v1.json)

| Dato | Valor |
|---|---|
| Fixture | `latitud49.tr-demo-001` |
| Versión | `1.0.0` |
| Flete | `TRIP-DEMO-001` |
| Lote | `TR-DEMO-001` |
| Capacidad | `1.200 kg / 6 m³` |
| Carga aceptada | 100 cajas, `600 kg`, `3 m³` |
| Carga rechazada | `1.400 kg`; falla `weight` |
| Documento | `DOC-DEMO-001`, `constancia_de_retiro`, `approved` |
| Adelanto | `30 tADA`, mock confirmado |
| Liquidación | `70 tADA`, mock confirmado |
| Recepción | `100/100` intactas, `RECEIPT-DEMO-001` |
| Variante negativa | `98/100`, `INC-DEMO-001`, cierre pendiente |

Reglas del fixture:

- Es **sintético** y su runtime es `mock`; no es evidencia Preprod.
- Es la única fuente de datos para las pruebas de UI y compatibilidad. No se duplican valores en componentes.
- Claude y Codex pueden consumirlo, pero no modificarlo sin bumpear `version` y actualizar esta spec.
- Los `txRef` mock empiezan con `mock:` y la UI muestra `MOCK — no es Preprod`.
- Solo el adaptador real puede agregar un `txRef` Preprod y un estado `confirmed`.

## 11. Decisiones versionadas

| ID | Decisión |
|---|---|
| `D-001` | Un solo recorrido y un solo flete: `TRIP-DEMO-001`. No marketplace multi-viaje en v1. |
| `D-002` | Preprod es explícito; el scaffold está en preview. No se infiere red por `networkId`. |
| `D-003` | Pago v1 multisig/threshold con autorización humana; no escrow automático sin validador probado. |
| `D-004` | Firma de recibo ≠ verificación física; digest de evidencia ≠ certificación. |
| `D-005` | Handover del operador ≠ entrega final; solo el destinatario autorizado confirma. |
| `D-006` | Tramo internacional, documentos y actores son sintéticos; no se afirman aduana, exportación ni certificación. |
| `D-007` | Spec y fixture son versionados y compartidos; no se suben prompts, sesiones, datos reales ni secretos. |

## 12. Pruebas y aceptación

Pruebas de producto (con fixture, sin contar como Preprod):

- compatibilidad aceptada: los cuatro checks en `ok`;
- compatibilidad rechazada: `weight` falso, sin avance de estado;
- documento `missing`/`under_review` bloquea adelanto; `approved` lo habilita;
- secuencia de custodia válida y rechazo de receipt antes de handover;
- solo el destinatario autorizado puede emitir el recibo final;
- `98/100` o daño abre incidencia y deja liquidación `pending`;
- `submitted` no se muestra como `confirmed`;
- semáforo con precedencia rojo > amarillo > verde;
- modo mock rotulado en todas las pantallas que muestran pagos o red.

Aceptación Preprod (fuera de este commit): requiere adaptador real de Claude, `networkName: "preprod"`, `networkMagic: 1`, `txRef` no mock y confirmación observada. Las pruebas con fixture o mocks **no** cuentan como Preprod.

## 13. Riesgos y próximo bloqueo

- **Bloqueo actual:** no existe rama/PR con el adaptador de Claude; el repo solo tiene `master`. No se puede conectar Preprod todavía.
- El scaffold está en `preview`; falta configurar Preprod y una wallet de prueba con fondos de testnet, sin secretos en Git.
- ContractsLibrary es beta y no auditada; las versiones deben quedar pinneadas y actualizarse juntas.
- No deben entrar PDFs reales, datos personales, claves ni secretos. La evidencia es un digest sintético.
- Cualquier merge o push de esta rama requiere aprobación de Jair. No hay force push, rebase ni reescritura del primer commit.

## 14. Propiedad y merge

| Área | Dueño |
|---|---|
| Frontend, viajes/retornos/compatibilidad, semáforo, custodia y composición | OpenCode |
| Validadores, builders, adaptador Cardano y operación Preprod | Claude |
| Aceptación independiente, README/pitch y clon limpio | Codex |
| Aprobación de publicación y merge a `master` | Jair |

Cada PR se revisa antes de integrar. Los archivos compartidos (`spec/latitud49-sur.md` y `spec/fixtures/tr-demo-001.v1.json`) cambian con versión y revisión del integrador. No se integran prompts, sesiones ni datos privados al repo público.
