# Evidencias

Todo lo que hay acá salió de redes de prueba (devnet local Yaci) y de builds y
tests locales. **Nada de esta carpeta es evidencia Preprod todavía** (§3). No
contiene claves, frases semilla ni API keys: solo hashes de transacciones,
direcciones de prueba y key hashes públicos.

## 1. Build y tests (logs en `logs/`)

| Archivo | Comando | Resultado |
|---|---|---|
| [`logs/just-build.log`](logs/just-build.log) | `just build` | on-chain (Aiken 1.1.24) + off-chain OK, «Bundled 4 validators from blueprint» |
| [`logs/aiken-check.log`](logs/aiken-check.log) | `cd on-chain && aiken check` | 22 checks, 0 errores (7 gift card + 15 umbral M-de-N) |
| [`logs/just-test.log`](logs/just-test.log) | `just test` | Fase sin devnet: 53 passed, 3 skipped. Fase con devnet Yaci efímero: **56/56 passed** (gift card, tesorería, adaptador); devnet bajado al final |

Los logs se limpiaron de códigos de color y de cualquier línea con formato de
clave privada (`*_sk1…`); Yaci imprime sus claves de devnet por defecto cuando
un test falla.

## 2. Devnet local (Yaci DevKit 0.12.0, network magic 42)

### [`treasury-yaci-devnet.json`](treasury-yaci-devnet.json) — `just -f off-chain/Justfile treasury-e2e` / `treasury.integration.test.ts`

Tesorería 2-de-3 {A, B, C}, admin aparte. Pasos y cómo se rechazó cada caso:

| Paso | Resultado |
|---|---|
| launch config, mint wallet, depósito 20 ADA | confirmados |
| spend 1-de-3, pre-flight de app | rechazado por la **app** (`THRESHOLD_NOT_MET`), nada construido |
| spend 1-de-3, evaluación local | rechazado por el **validador** (`EVALUATION_FAILED`, hash de `smart_wallet`) |
| spend 1-de-3 forzado al nodo | rechazado por el **ledger, fase 2**: `ValidationTagMismatch` + `PlutusFailure` (el script corrió y falló; no faltaba ninguna firma) |
| spend 2-de-3 firmado solo por A, cliente | rechazado por el **cliente** (Mesh `MISSING_SIGNATURES`), nada enviado |
| mismo cuerpo enviado crudo al nodo | rechazado por el **ledger, fase 1**: solo `MissingVKeyWitnessesUTXOW`, con la key hash de B |
| spend 2-de-3 A+B sobre el mismo cuerpo | confirmado, `txHash == bodyHash` |
| renovación: firma de A sobre el cuerpo viejo | rechazada (`BODY_CHANGED`) |
| renovación: A+C firman el cuerpo nuevo | confirmado |
| propose/apply config 3-de-3 | confirmados |
| spend con 2 firmas bajo 3-de-3 | rechazado por el **validador** |
| close wallet, close config | confirmados (ver [`../spec/close.md`](../spec/close.md)) |

### [`adapter-yaci-devnet.json`](adapter-yaci-devnet.json) — `just -f off-chain/Justfile adapter-e2e` / `cardano-adapter.integration.test.ts`

El flujo de pagos del adaptador con `TreasuryPaymentAdapter` enlazado al
devnet. `PreprodCardanoAdapter.connect()` sobre el mismo devnet se rechaza con
`WRONG_NETWORK` (esperaba magic 1, observó 42).

| Paso | Resultado |
|---|---|
| `advance` 30 tADA (`PAY-ADV-DEMO-001`), solo productor | rechazado por el adaptador (`MISSING_SIGNATURES`), nada enviado |
| `advance`, productor + responsable documental | `confirmed` |
| `advance`, **reintento**: `submit` otra vez + `buildAdvance` otra vez | el mismo hash está en cadena: no se envía nada; el build da `ALREADY_PAID` |
| `settlement` 70 tADA (`PAY-SET-DEMO-001`), solo productor | rechazado por el adaptador, nada enviado |
| `settlement`, productor + destinatario | `confirmed` |
| `settlement`, **reintento** | igual que arriba: sin segundo pago |
| close wallet, close config | confirmados |

El transportista recibió exactamente 100 tADA: los reintentos no duplicaron
ningún pago. Los hashes están en el JSON. Los devnets se reinician: no se
pueden consultar en ningún explorador.

**Hallazgo en devnet:** con una validez de 2 h el nodo rechazó el pago con
`PastHorizon` (el horizonte de este devnet es ~5 min). Desde entonces el TTL
por defecto tiene tope en la mitad del horizonte de la red; en Preprod (~36 h)
siguen rigiendo las 2 h.

Los casos de plazo vencido (pendiente, no fallido), reintento tras una
respuesta perdida, validez expirada, UTxO de la tesorería desaparecido con el
hash sin indexar (sigue enviado y pendiente, no se reconstruye) y `submit`
con acuse previo (devuelve el txRef guardado sin llamar al proveedor) se
prueban offline en
`off-chain/src/cardano-adapter.test.ts` («a retry never pays twice»).

## 3. Preprod: pendiente

No se pudo correr desde el entorno de desarrollo: su red no permite llegar a
Demeter/Blockfrost y no hay (ni debe haber en el repo) una API key ni una
wallet de prueba con fondos. Para generar la evidencia Preprod:

1. En `off-chain/.env.local` (gitignored, nunca en Git):
   `CARDANO_NETWORK=preprod`, `DEMETER_API_KEY=<key de Preprod>`,
   `MNEMONIC=<frase de una wallet SOLO de prueba>`, e `INDEXER_URL` vacío.
2. Fondear la cuenta 0 de esa frase con ≥ 140 tADA desde el faucet de Preprod
   (≥ 80 tADA para `treasury-e2e`).
3. Correr:
   ```bash
   just -f off-chain/Justfile adapter-e2e
   just -f off-chain/Justfile treasury-e2e
   ```
4. Se escriben `evidence/adapter-preprod-<fecha>.json` y
   `evidence/treasury-preprod-<fecha>.json` con enlaces a
   `https://preprod.cardanoscan.io/transaction/<hash>`. Revisar que no tengan
   secretos y subirlos en el mismo PR.

Según la spec (§8, §12), la aceptación Preprod requiere `networkName:
"preprod"`, `networkMagic: 1` observado, `txRef` no mock y `confirmed`
observado: es lo que registra `adapter-preprod-*.json`.
