# Latitud 49 Sur

Demo de liquidación de un flete parcial sobre Cardano **Preprod**. El viaje
`TRIP-DEMO-001` paga un adelanto de 30 tADA y una liquidación de 70 tADA desde
una tesorería 2-de-3. Una recepción conforme 100/100 habilita la liquidación;
una recepción 98/100 abre una incidencia, deja el cierre pendiente y no paga.

El proyecto fue generado con
[cardano-init](https://github.com/input-output-hk/cardano-init) y conserva la
separación on-chain / off-chain / devnet / frontend.

## Equipo

- **Jair Emanuel Castillo** ([@ejaircastillo](https://github.com/ejaircastillo))
  — contrato, off-chain, frontend y operación del ensayo Preprod.
- Revisión de la candidata: Codex (reproducibilidad desde un clon limpio) y
  Claude (transacción y evidencia Cardano).

## Qué demuestra

- Tesorería **2-de-3** con Smart Wallet y Settings de contracts-library; dos
  firmas sobre el mismo cuerpo son obligatorias.
- **98/100:** incidencia abierta, liquidación y cierre pendientes, cero pagos.
- **100/100:** una liquidación de **70 tADA** al transportista de prueba,
  preparada y firmada por productor y destinatario.
- El cierre del viaje solo se declara cuando la confirmación fue observada; un
  envío `submitted` no alcanza.
- **MOCK** es el modo por defecto y no toca ninguna cadena. **Preprod** es
  opt-in. **Yaci** (magic 42) se usa solo para tests de integración.

Evidencia pública del ensayo:
[`evidence/preprod/README.md`](evidence/preprod/README.md). Los identificadores
públicos de validadores y políticas están en la sección
[Preprod](#cardano-preprod-ensayo-real).

## Architecture

```
latitud49-devx/
├── Justfile                    # Task orchestration
├── AGENTS.md                   # Guidance for AI coding agents (CLAUDE.md imports it)
├── on-chain/                   # Aiken
├── off-chain/                  # MeshJS (TypeScript)
├── devnet/                     # Yaci DevKit (TypeScript)
├── blueprint/                  # CIP-57 Plutus blueprint (drop or build plutus.json here)
├── spec/                       # Protocol specification (plain Markdown)
└── README.md
```

## Quick Start

```bash
just build    # Build all components (on-chain first, so the blueprint exists)
just test     # Build the blueprint, then run every component's tests in order
just clean    # Remove build artifacts
```

## Demo for reviewers

`just frontend` opens the mock UI at `http://127.0.0.1:5173` with no
configuration. Mock is the default and never touches a chain.

Preprod is **opt-in** from the top bar. A live Preprod rehearsal needs a local
`frontend/.env.local` (gitignored), an external Preprod provider, an active test
treasury initialized with `just -f off-chain/Justfile treasury-init`, and test
wallets funded only with test tADA. The full clean-clone steps, security
boundaries and reload/reconciliation behavior are in
[`frontend/README.md`](frontend/README.md). Never commit `.env.local`; Mainnet is
refused.

## Cardano Preprod (ensayo real)

Ensayado en **Preprod**, `network_magic = 1`, sobre
`devx/integration-preprod` en `6cf38ab641427be5ae943e6f7f43ce0b86df4690`.
No se usó Mainnet, no se repitió la inicialización de la tesorería y no se usó
`treasury-e2e`.

| Identificador público | Valor |
|---|---|
| Tesorería (2-de-3) | `addr_test1wqjc48ue8vls4pw7s44a5zxzs2y3pvyrxx6zv5h53u2dv8gwrhs8g` |
| Config policy ID | `f5855ac4a938639fb5d4027be7345791710754331120bd8b950883db` |
| Config address | `addr_test1wr6c2kky4yux88a46sp8hee527ghzp65xvgjp0vtj5yg8kcrrjgzk` |
| Smart Wallet hash | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d` |
| Wallet unit | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d5452454153555259` |
| Admin key hash | `72a97c35ccacc77c0725bea22a8a0a7f1a481a807f5c5332e48229ee` |
| Destinatario de prueba | `addr_test1qqr7mjfm9402u5ezzgmgnkkvzm74npdggk9x08znh7ynyl5qwrcplcj3s2p5600fzl4qpeszjmqv8vl4nz5p0tgdafasrv03cf` |
| Transacción de liquidación | [`e3ab318f…f1a1`](https://preprod.cexplorer.io/tx/e3ab318fca1f9e2aeba8d86d8169efa12575467c90ac70fe6b1661319512f1a1) |
| Bloque de confirmación | `5524999` |

Transacciones de la tesorería (Preprod, no Yaci):

| Paso | Hash |
|---|---|
| Config 2-de-3 | [`3edf3e83…077a4`](https://preprod.cexplorer.io/tx/3edf3e83306ef2a05252997dd0714250dfd1bf6c7b7d5934ef7d280362a077a4) |
| Mint tesorería | [`c1aefcec…6eb19`](https://preprod.cexplorer.io/tx/c1aefcec1441f30f53f081d2ece9effdbdb68098dc70141b486b0cfd46a6eb19) |
| Depósito 102 tADA | [`6e09a0b0…fc844`](https://preprod.cexplorer.io/tx/6e09a0b0a7811430cf32705222c2cf445dc86e39ac1dcc8a497e66f3f50fc844) |

En el ensayo, **98/100** abrió `INC-DEMO-001` sin ningún envío y **100/100**
generó una única liquidación de **70 tADA** con **2/2 firmas** sobre el mismo
cuerpo. El operador la envió una sola vez; quedó **confirmada** en el bloque
`5524999` y el viaje pasó a **Conforme** recién con la confirmación observada.
El destinatario recibió **70 tADA** en un único UTxO. Capturas, estado público
del pago y logs de build/tests: [`evidence/preprod/`](evidence/preprod/).

### Arranque desde un clon limpio

```bash
git clone https://github.com/ejaircastillo/latitud49-devx.git
cd latitud49-devx
git checkout devx/integration-preprod

npm --prefix off-chain install
npm --prefix off-chain run build

cp frontend/.env.example frontend/.env.local
# completar sin commitear: proveedor Preprod, deployment de la tesorería,
# tres frases semilla de prueba y destinatario addr_test1...

just frontend
```

`frontend/.env.example` no contiene secretos. Para una tesorería nueva, el
productor necesita ≥ 140 tADA y se corre **una sola vez**
`just -f off-chain/Justfile treasury-init`; ese comando deja la tesorería
activa. No usar `treasury-e2e` para preparar la demo porque cierra la
tesorería.

## Development

`build`, `test`, and `clean` run from the top level. Some components also expose a long-running `dev` — a watch mode, a local devnet, or a REPL. Not every component has one (it's optional), so check with `just -f <dir>/Justfile --list` and run it directly, e.g. `just -f <dir>/Justfile dev`.

When a component provisions a local devnet, its `dev` writes the connection details into `.env` and the off-chain component connects to it automatically; with no local devnet it falls back to Demeter's Blockfrost-compatible API (needs `DEMETER_API_KEY`). You never wire this by hand — it follows the presence of `INDEXER_URL` in `.env`.

## On-chain: Aiken

The `on-chain/` directory contains the smart contract logic written in Aiken.

```bash
just build-on-chain
just test-on-chain
```

## Off-chain: MeshJS

The `off-chain/` directory contains the transaction building and submission logic written in TypeScript.

```bash
just build-off-chain
just test-off-chain
```

## Frontend: UI mock (Vite + React)

The `frontend/` component renders the single `TRIP-DEMO-001` flow from
[`spec/fixtures/tr-demo-001.v1.json`](spec/fixtures/tr-demo-001.v1.json) and
uses a mock Cardano adapter. It shows the 100/100 receipt and the 98/100
incident branch without connecting to Preprod.

```bash
just dev-frontend    # http://127.0.0.1:5173
just frontend        # alias de dev-frontend
just test-frontend
just build-frontend
```

The UI labels every payment and network as `MOCK — no es Preprod`. The mock
adapter never returns a Preprod network or a non-`mock:` transaction reference.

Preprod is opt-in from the top bar and uses a local bridge around the real
`PreprodCardanoAdapter`. It requires an external provider key, a public test
treasury deployment, two test-wallet mnemonics, an explicit `addr_test1...`
recipient and at least 72 tADA in the treasury. See
[`frontend/README.md`](frontend/README.md) for the clean-clone setup, reload
recovery and reconciliation rules. Secrets stay in `frontend/.env.local`
(gitignored) and are never sent to the browser.

## contracts-library (beta)

The gift card is gated by a **Settings** instance from IOG's [contracts-library](https://github.com/input-output-hk/contracts-library): while its `pause_protocol` flag is `true`, no gift card can be redeemed. The Settings validator ships precompiled in `@contracts-library/meshjs`, so it isn't in `blueprint/plutus.json`. Drive it from the off-chain component, launching Settings before creating any gift card:

```bash
just -f off-chain/Justfile settings-init          # launch Settings (unpaused); saves settings.json
just -f off-chain/Justfile create <name> <lovelace>
just -f off-chain/Justfile pause                  # redeeming now fails
just -f off-chain/Justfile unpause
just -f off-chain/Justfile redeem <create-tx-hash>
```

The library is pre-release and not audited: its behavior and script hashes may change between v0.x versions.

## Devnet: Yaci DevKit

The `devnet/` directory runs a local throwaway chain via Yaci DevKit. `just test-integration` spins it up, runs an integration smoke test, and tears it down; `just -f devnet/Justfile dev` starts a persistent devnet that off-chain components connect to automatically (via `.env`).

```bash
just test-integration
```

## Network

The active network is controlled by a single variable - `CARDANO_NETWORK` in
[`.env`](.env) - which every component reads at runtime. El ensayo de esta
candidata usa **preprod**:

```bash
CARDANO_NETWORK=preprod
```

El frontend arranca en **MOCK** por defecto y no lee la cadena; Preprod se elige
explícitamente en la barra superior. El puente Preprod rechaza `mainnet` y solo
acepta `addr_test1...`. Los tests de integración usan el devnet Yaci local
(magic 42), que no es Preprod. Las redes públicas requieren un proveedor
Blockfrost-compatible (`DEMETER_API_KEY` o `PREPROD_PROVIDER_URL`).
