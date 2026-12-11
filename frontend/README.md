# Frontend — Latitud 49 Sur

Vite + React UI for the single `TRIP-DEMO-001` flow. Mock is the default and
needs no configuration.

```bash
just frontend        # alias of just dev-frontend → http://127.0.0.1:5173
just test-frontend
just build-frontend
```

## Preprod mode

Preprod is **opt-in**. Pick `Preprod` in the top bar; the settlement page then
uses the local Preprod bridge instead of the mock adapter. The bridge:

- loads the actual `PreprodCardanoAdapter` from the off-chain package;
- verifies network magic 1 before building anything;
- verifies that the treasury wallet exists and holds at least 72 tADA (70 tADA
  payout + 2 tADA minimum) before enabling signatures;
- asks two test wallets for signatures over the **same unsigned body**;
- never returns the unsigned/signed CBOR or a witness to the browser;
- persists only public payment metadata (`txRef`, state, validity) to a local
  ledger outside Git;
- never sends a Mainnet transaction or accepts an `addr1...` recipient.

### 1. Until PR #2 is merged

The Preprod bridge imports the built off-chain package. On a clean `master`
clone, PR #2 is not merged yet, so build its adapter branch in a separate
checkout and point `OFFCHAIN_DIR` there:

```bash
git fetch origin claude/keen-volta-zx8se7
git worktree add ../latitud49-adapter origin/claude/keen-volta-zx8se7
cd ../latitud49-adapter/off-chain
npm install
npm run build
```

After PR #2 is merged, use the repository's own `off-chain/`:

```bash
npm --prefix off-chain install
npm --prefix off-chain run build
```

### 2. Local configuration

Copy the example and fill it in. `.env.local` is gitignored; do not commit it.

```bash
cp frontend/.env.preprod.example frontend/.env.local
```

Required variables:

| Variable | Meaning |
|---|---|
| `CARDANO_NETWORK` | Must be `preprod`. `mainnet` is refused. |
| `PREPROD_PROVIDER_URL` or `DEMETER_API_KEY` | External Blockfrost-compatible Preprod provider. Use one. |
| `PREPROD_TREASURY_DEPLOYMENT` | Path to the public treasury deployment JSON (`TreasuryDeployment`). |
| `PREPROD_WALLET_PRODUCER_MNEMONIC` | Test wallet that pays fees and signs the settlement. |
| `PREPROD_WALLET_CONSIGNEE_MNEMONIC` | Second test wallet; co-signs the settlement. |
| `PREPROD_RECIPIENT_ADDRESS` | Explicit `addr_test1...` recipient for the 70 tADA payout. |
| `OFFCHAIN_DIR` | Path to the built off-chain package (`../off-chain` after PR #2 merges). |
| `PREPROD_LEDGER_FILE` | Optional; default `./.preprod/ledger.json`. Public metadata only. |

Both test wallets must be members of the 2-of-3 treasury configured in the
deployment. The producer wallet also needs tADA for fees/collateral. The
treasury must hold at least **72 tADA** for the 70 tADA settlement plus its
minimum UTxO.

### 3. Run

```bash
just frontend
```

1. Open `http://127.0.0.1:5173/viajes/TRIP-DEMO-001/custodia`.
2. Switch the top bar to **Preprod**.
3. Confirm the synthetic receipt `100/100`.
4. Open **Liquidación**; the panel validates Preprod, magic 1, treasury, and
   recipient before enabling **Preparar liquidación Preprod**.
5. Sign with the producer and consignee test wallets; both signatures are over
   the same body hash.
6. Submit. The bridge returns only the `txRef` and state.
7. If confirmation is pending, use **Consultar confirmación**; the same hash is
   queried. No rebuild, re-sign or resend.

### 4. Reload and reconciliation

The bridge keeps a public ledger at `frontend/.preprod/ledger.json` (gitignored).
If a payment was sent and the page reloads, **Preprod** shows its `txRef` and
lets you confirm the same hash only. It does not rebuild or re-sign.

If the local ledger is unreadable, a submit has no certain acknowledgement, or a
confirmation query fails for a non-`PENDING` reason, the panel shows **Requiere
conciliación** and blocks rebuild/re-sign/resend. A confirmation can still be
attempted against the stored hash. A `PENDING` `AdapterError` from the adapter is
the only condition that keeps the payment as sent-and-waiting.

### Security boundaries

- Seeds and provider credentials live only in `frontend/.env.local` (server
  process) and are never bundled, logged, returned by the API or committed.
- Signed transactions and witnesses stay in server memory; the browser only
  receives status, body hash and `txRef`.
- The local ledger contains public metadata only, never signed bytes, witnesses,
  seeds or credentials.
- Mock remains the default. `Mainnet` and `addr1...` recipients are refused.
