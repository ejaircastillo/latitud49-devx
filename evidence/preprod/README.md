# Evidencia Preprod — Latitud 49 Sur

Red: **Cardano Preprod**, `network_magic = 1`. No es Mainnet, no es Yaci
(magic 42) y no es el modo MOCK del frontend.

Fecha del ensayo: 2026-12-13. Candidato probado:
`6cf38ab641427be5ae943e6f7f43ce0b86df4690` (`devx/integration-preprod`,
PR #5). Los builds y tests finales se corrieron sobre el mismo código; si el
SHA final solo agrega documentación y evidencia, el código validado sigue
siendo ese.

## Tesorería 2-de-3

| Dato | Valor |
|---|---|
| Dirección | `addr_test1wqjc48ue8vls4pw7s44a5zxzs2y3pvyrxx6zv5h53u2dv8gwrhs8g` |
| Umbral | 2 de 3 |
| Saldo tras el depósito | 103,5 tADA (102 tADA + 1,5 tADA de UTxO mínimo) |
| Config policy ID | `f5855ac4a938639fb5d4027be7345791710754331120bd8b950883db` |
| Config address | `addr_test1wr6c2kky4yux88a46sp8hee527ghzp65xvgjp0vtj5yg8kcrrjgzk` |
| Smart Wallet hash | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d` |
| Wallet unit | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d5452454153555259` |
| Admin key hash | `72a97c35ccacc77c0725bea22a8a0a7f1a481a807f5c5332e48229ee` |

### Transacciones de inicialización

| Paso | Hash | Explorador |
|---|---|---|
| Config 2-de-3 | `3edf3e83306ef2a05252997dd0714250dfd1bf6c7b7d5934ef7d280362a077a4` | https://preprod.cexplorer.io/tx/3edf3e83306ef2a05252997dd0714250dfd1bf6c7b7d5934ef7d280362a077a4 |
| Mint tesorería | `c1aefcec1441f30f53f081d2ece9effdbdb68098dc70141b486b0cfd46a6eb19` | https://preprod.cexplorer.io/tx/c1aefcec1441f30f53f081d2ece9effdbdb68098dc70141b486b0cfd46a6eb19 |
| Depósito 102 tADA | `6e09a0b0a7811430cf32705222c2cf445dc86e39ac1dcc8a497e66f3f50fc844` | https://preprod.cexplorer.io/tx/6e09a0b0a7811430cf32705222c2cf445dc86e39ac1dcc8a497e66f3f50fc844 |

`treasury-init` se ejecutó **una sola vez** y dejó wallet y config activas.
No se usó `treasury-e2e` (ese runner cierra la tesorería).

## Escenario 98/100 — incidencia, sin pago

- Recepción declarada: 100 cajas; recibidas: 98; con daño: 2.
- Incidencia `INC-DEMO-001`, estado `open`, liquidación `pending`, cierre
  `pending`.
- `GET /api/preprod/state` devolvió `state: "none"`, `txRef: null`,
  `prepared: null`.
- No se creó ledger de pago y la tesorería siguió en 103,5 tADA.
- Capturas:
  - [`98-100-custodia.png`](98-100-custodia.png)
  - [`98-100-incidencia.png`](98-100-incidencia.png)

## Escenario 100/100 — liquidación preparada y firmada

- Recepción: 100/100, condición `intact`.
- Pago: **70,000000 tADA** a
  `addr_test1qqr7mjfm9402u5ezzgmgnkkvzm74npdggk9x08znh7ynyl5qwrcplcj3s2p5600fzl4qpeszjmqv8vl4nz5p0tgdafasrv03cf`
  (transportista de prueba).
- Cuerpo único: `e3ab318fca1f9e2aeba8d86d8169efa12575467c90ac70fe6b1661319512f1a1`.
  (Cuerpos anteriores `93ac5bb0…b93657` y `615e912e…2286f` expiraron sin
  enviarse y se reconstruyeron; no existe pago en cadena de esos cuerpos.)
- Firmas: **2/2** (`producer` y `consignee`) sobre ese mismo cuerpo.
- Estado antes del envío: `built`; `reconciliationRequired: false`.
- El botón **Enviar a Preprod** quedó habilitado y sin pulsar hasta la
  confirmación del operador.
- Capturas y datos:
  - [`100-100-custodia.png`](100-100-custodia.png)
  - [`100-100-listo-para-enviar.png`](100-100-listo-para-enviar.png)
  - [`preprod-ready.json`](preprod-ready.json)

## Envío y confirmación

El operador pulsó **Enviar a Preprod una sola vez**. El servidor devolvió el
mismo cuerpo como `txRef`; no se reconstruyó ni se reenvió nada.

| Dato | Valor |
|---|---|
| Hash de la transacción | `e3ab318fca1f9e2aeba8d86d8169efa12575467c90ac70fe6b1661319512f1a1` |
| Explorador | https://preprod.cexplorer.io/tx/e3ab318fca1f9e2aeba8d86d8169efa12575467c90ac70fe6b1661319512f1a1 |
| Bloque | `5524999` |
| Estado | `confirmed` (7 confirmaciones al capturar) |
| Salida al destinatario | **70,000000 tADA** |
| Cambio a la tesorería | **33,500000 tADA** |
| Fee | 0,495881 tADA |

- La UI pasó de **“Enviado, esperando confirmación”** / viaje **“En curso”** a
  **“Confirmado en Preprod”** / viaje **“Conforme”** recién al consultar la
  confirmación del mismo hash.
- El ledger local tiene **un solo registro** (`PAY-SET-DEMO-001`) y el
  destinatario tiene **un solo UTxO de 70 tADA**, sin gastar.
- La tesorería quedó **abierta** con 33,5 tADA. Está por debajo del umbral de
  72 tADA para otra liquidación, por eso el panel la muestra **Inactiva**; no
  se cerró la wallet ni la config.
- Capturas: [`100-100-confirmado.png`](100-100-confirmado.png) y
  [`100-100-listo-para-enviar.png`](100-100-listo-para-enviar.png). Datos:
  [`preprod-confirmed.json`](preprod-confirmed.json),
  [`onchain-verification.json`](onchain-verification.json) y
  [`tx-utxos.json`](tx-utxos.json).

Koios reporta **2 inputs y 3 outputs**. La respuesta del proveedor
Blockfrost-compatible incluye además la entrada de referencia de config y lista
dos veces la entrada del productor `6e09…:1`; se conserva tal como la devolvió
el proveedor y no afecta la salida única de 70 tADA. Ver
[`tx-utxos-koios.json`](tx-utxos-koios.json) y [`tx-utxos.json`](tx-utxos.json).

No hubo segundo envío, no se usó Mainnet y no se cerró la tesorería.

## Reproducción

1. Clonar la rama y construir el off-chain:

   ```bash
   git clone https://github.com/ejaircastillo/latitud49-devx.git
   cd latitud49-devx
   git checkout devx/integration-preprod
   npm --prefix off-chain install
   npm --prefix off-chain run build
   ```

2. Copiar `frontend/.env.example` a `frontend/.env.local` y completar sin
   commitear: red `preprod`, proveedor Blockfrost-compatible
   (`DEMETER_API_KEY` o `PREPROD_PROVIDER_URL`), deployment público de la
   tesorería, las tres frases semilla de prueba y el destinatario
   `addr_test1...`.

3. Levantar la UI y elegir **Preprod**:

   ```bash
   just frontend
   ```

4. Para una tesorería nueva, fondear el productor con ≥ 140 tADA y correr una
   sola vez `just -f off-chain/Justfile treasury-init`. En este ensayo no se
   repitió la inicialización.

> `frontend/.env.local`, `frontend/.preprod/` y
> `frontend/preprod-treasury.json` están gitignored. Esta carpeta de evidencia
> solo contiene direcciones, hashes y capturas públicas.
