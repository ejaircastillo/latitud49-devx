# Frontend — Latitud 49 Sur

Vite + React UI for the single `TRIP-DEMO-001` flow. Mock is the default and
needs no configuration.

```bash
just frontend        # alias of just dev-frontend → http://127.0.0.1:5173
just test-frontend
just build-frontend
```

## Resultado del ensayo Preprod

Red **Cardano Preprod** (`network_magic = 1`), candidato
`6cf38ab641427be5ae943e6f7f43ce0b86df4690`. No es MOCK ni Yaci.

| Identificador público | Valor |
|---|---|
| Tesorería 2-de-3 | `addr_test1wqjc48ue8vls4pw7s44a5zxzs2y3pvyrxx6zv5h53u2dv8gwrhs8g` |
| Config policy ID | `f5855ac4a938639fb5d4027be7345791710754331120bd8b950883db` |
| Config address | `addr_test1wr6c2kky4yux88a46sp8hee527ghzp65xvgjp0vtj5yg8kcrrjgzk` |
| Smart Wallet hash | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d` |
| Wallet unit | `258a9f993b3f0a85de856bda08c2828910b08331b42652f48f14d61d5452454153555259` |
| Admin key hash | `72a97c35ccacc77c0725bea22a8a0a7f1a481a807f5c5332e48229ee` |
| Destinatario de prueba | `addr_test1qqr7mjfm9402u5ezzgmgnkkvzm74npdggk9x08znh7ynyl5qwrcplcj3s2p5600fzl4qpeszjmqv8vl4nz5p0tgdafasrv03cf` |
| Transacción de liquidación | [`e3ab318f…f1a1`](https://preprod.cexplorer.io/tx/e3ab318fca1f9e2aeba8d86d8169efa12575467c90ac70fe6b1661319512f1a1) |
| Bloque de confirmación | `5524999` |

- **98/100:** incidencia `INC-DEMO-001`, liquidación y cierre `pending`,
  `state: "none"` y cero envíos.
- **100/100:** una sola liquidación de **70 tADA**, con **2/2 firmas**
  (`producer` y `consignee`) sobre el mismo cuerpo. El operador la envió una
  sola vez; quedó **confirmada** en el bloque `5524999` y el viaje pasó a
  **Conforme** recién con la confirmación observada.
- El destinatario recibió **70 tADA** en un único UTxO. La tesorería quedó
  abierta con 33,5 tADA (debajo del umbral de 72 tADA para otra liquidación).
- Capturas y JSON público: [`../evidence/preprod/`](../evidence/preprod/).

## Preprod mode

Preprod is **opt-in**. Pick `Preprod` in the top bar; the settlement page then
uses the local Preprod bridge instead of the mock adapter. The bridge:

- loads the actual `PreprodCardanoAdapter` from the off-chain package;
- verifies network magic 1 before building anything;
- verifies that the treasury wallet exists and holds at least 72 tADA (70 tADA
  payout + 2 tADA minimum) before enabling signatures;
- asks two test wallets for signatures over the **same unsigned body**;
- requires an explicit confirmation before each signing operation;
- never returns the unsigned/signed CBOR or a witness to the browser;
- persists only public payment metadata (`txRef`, state, validity) to a local
  ledger outside Git;
- never sends a Mainnet transaction or accepts an `addr1...` recipient.

### 1. Clean clone

This candidate includes PR #2, PR #4 and the Preprod bridge. From a clean clone
of the candidate branch:

```bash
git clone https://github.com/ejaircastillo/latitud49-devx.git
cd latitud49-devx
git checkout devx/integration-preprod

npm --prefix off-chain install
npm --prefix off-chain run build     # creates off-chain/dist
```

`just frontend` installs the frontend dependencies on demand. The bridge imports
`off-chain/dist/index.js` and `off-chain/dist/node.js`; without that build the
status panel reports `off-chain/dist del PR #2 (OFFCHAIN_DIR)` as missing.

### 2. Local configuration

```bash
cp frontend/.env.example frontend/.env.local
```

Fill `frontend/.env.local` (gitignored; never commit it):

| Variable | Meaning |
|---|---|
| `CARDANO_NETWORK` | Must be `preprod`. `mainnet` is refused. |
| `PREPROD_PROVIDER_URL` or `DEMETER_API_KEY` | External Blockfrost-compatible Preprod provider. Use one. |
| `PREPROD_TREASURY_DEPLOYMENT` | Path to the public treasury deployment JSON (`TreasuryDeployment`). |
| `PREPROD_WALLET_PRODUCER_MNEMONIC` | Test wallet that pays fees, signs and acts as treasury admin during setup. |
| `PREPROD_WALLET_REVIEWER_MNEMONIC` | Third treasury member; only needed to initialize the 2-of-3 config. |
| `PREPROD_WALLET_CONSIGNEE_MNEMONIC` | Second settlement signer; co-signs the 70 tADA payout. |
| `PREPROD_RECIPIENT_ADDRESS` | Explicit `addr_test1...` recipient for the 70 tADA payout. |
| `OFFCHAIN_DIR` | Path to the built off-chain package; default `../off-chain`. |
| `PREPROD_LEDGER_FILE` | Optional; default `./.preprod/ledger.json`. Public metadata only. |
| `TREASURY_INIT_OUT` | Optional; default `./preprod-treasury.json`. |

The producer, reviewer and consignee wallets are the three distinct members of
the 2-of-3 treasury. The producer is also the admin/payer for the one-shot
initialization. The producer and consignee are the two settlement signers; the
reviewer is not needed by the UI after initialization.

### 3. Initialize a test treasury and leave it active

The producer/admin needs at least **140 tADA** on Preprod. The setup deposits
**102 tADA** into the treasury, which leaves enough for the 70 tADA settlement
and the minimum UTxO.

```bash
just -f off-chain/Justfile treasury-init
```

This one-shot command:

- launches the 2-of-3 Settings/Smart Wallet config;
- mints the treasury wallet;
- deposits 102 tADA;
- writes the public `TreasuryDeployment` JSON to `TREASURY_INIT_OUT` or
  `frontend/preprod-treasury.json`;
- **does not close** the wallet or config, so the treasury remains active for
  the UI.

Do **not** use `treasury-e2e` for this purpose: that runner closes the treasury
at the end. `treasury-init` is deliberately separate.

### 4. Run the UI

```bash
just frontend
```

1. Open `http://127.0.0.1:5173/viajes/TRIP-DEMO-001/custodia`.
2. Switch the top bar to **Preprod**.
3. Confirm the synthetic receipt `100/100`.
4. Open **Liquidación**; the panel validates Preprod, magic 1, treasury, member
   wallets and recipient before enabling **Preparar liquidación Preprod**.
5. Check the explicit confirmation box.
6. Sign with the producer and consignee test wallets; both signatures are over
   the same body hash.
7. Submit. The bridge returns only the `txRef` and state.
8. If confirmation is pending, use **Consultar confirmación**; the same hash is
   queried. No rebuild, re-sign or resend.

### 5. Reload and reconciliation

The bridge keeps a public ledger at `frontend/.preprod/ledger.json` (gitignored).
If a payment was sent and the page reloads, **Preprod** shows its `txRef` and
lets you confirm the same hash only. It does not rebuild or re-sign.

If the local ledger is unreadable, a submit has no certain acknowledgement, or a
confirmation query fails for a non-`PENDING` reason, the panel shows **Requiere
conciliación** and blocks rebuild/re-sign/resend. A confirmation can still be
attempted against the stored hash. A `PENDING` `AdapterError` from the adapter is
the only condition that keeps the payment as sent-and-waiting.

### Security boundaries

- The Vite server and the Preprod bridge bind to **127.0.0.1:5173** only.
- State-changing requests require an explicit local `Origin`; foreign origins,
  foreign Host headers and cross-site fetch metadata are rejected.
- Sign and submit require `confirm: true`; the UI also requires the explicit
  confirmation checkbox.
- Seeds and provider credentials live only in `frontend/.env.local` (server
  process) and are never bundled, logged, returned by the API or committed.
- Signed transactions and witnesses stay in server memory; the browser only
  receives status, body hash and `txRef`.
- The local ledger contains public metadata only, never signed bytes, witnesses,
  seeds or credentials.
- Mock remains the default. `Mainnet` and `addr1...` recipients are refused.
