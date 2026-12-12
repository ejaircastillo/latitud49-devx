# Integration candidate — Preprod UI

This branch is a **candidate only**. It is not merged to `master`.

## Sources

| Source | Commit / head |
|---|---|
| PR #2 — Cardano adapter (mock + Preprod) | `1493138e482557930162b4d8c963be1627a07b7c` |
| PR #4 — AdapterError PENDING / UI pending fix | `d2e371a20330ff8188822fe768f18afd84605bc6` |
| Preprod UI bridge | `d6688c2aac46bcbc751d0c8062aee57cc8f8767f` |
| Integration merge | `cd6363a` |

The candidate combines the actual off-chain adapter with the UI bridge. The
bridge dynamically loads `off-chain/dist`; it does not use a temporary Codex
harness.

## Clean clone

```bash
git clone https://github.com/ejaircastillo/latitud49-devx.git
cd latitud49-devx
git checkout devx/integration-preprod

npm --prefix off-chain install
npm --prefix off-chain run build
cp frontend/.env.preprod.example frontend/.env.local
# Fill the provider key, deployment path, test wallets and addr_test1 recipient.
```

Initialize a test treasury that stays active (this is not `treasury-e2e`, which
closes it):

```bash
just -f off-chain/Justfile treasury-init
```

Then:

```bash
just frontend
```

See `frontend/README.md` for the full Preprod flow, reload recovery and security
boundaries. Mock remains the default. Mainnet is refused. No merge or form
submission is part of this candidate.
