# Close: cierre de la tesorería

> Se documenta aparte de los pagos porque **no es un pago** y **no pasa por el
> M-de-N**. Complementa [`treasury.md`](treasury.md). Código:
> `Treasury.buildCloseWallet` y `Treasury.buildCloseConfig`
> (`off-chain/src/treasury.ts`).

## 1. Dos cierres, en este orden

| Paso | Qué se cierra | Quién | Qué valida la cadena | Qué valida la app |
|---|---|---|---|---|
| C1 | **Wallet** (Smart Wallet, redeemer `Close`) | admin de la wallet (`adminKeyHash`) | `checks.validate_close`: autorización del `admin` (firma o withdrawal), quema de **exactamente 1** NFT de la wallet y baja de los scripts delegados `spenders`/`depositors` (aquí no hay) | Solo el admin construye; lo liberado va a la dirección de cambio del admin |
| C2 | **Config** (Settings, `close`) | admin del Settings (`authKeyHash`) | `settings/spend.validate_close`: autorización de `auth` y quema del NFT de Settings | Se rechaza (`WALLET_STILL_OPEN`) mientras exista la wallet |

## 2. Qué NO hace Close

- **No lee la config** (no hay reference input de Settings) y **no exige firmas
  de miembros**: un solo admin cierra.
- **No restringe el destino**: el validador no mira las salidas; el admin puede
  enviar el saldo a cualquier dirección. La app lo manda al admin.
- No es `advance` ni `settlement` y no tiene `PaymentIntent`: la UI no debe
  mostrarlo como pago ni como liquidación.

## 3. Por qué este orden

Un `Spend` necesita el UTxO de Settings como reference input. Si la config se
cerrara primero, la wallet quedaría con fondos que **ningún** M-de-N puede
mover; solo el admin, con Close, podría sacarlos. Por eso la app exige cerrar
la wallet antes que la config (C1 → C2).

## 4. Riesgo y uso

Close es la salida de emergencia y de fin de viaje, y a la vez el mayor riesgo
de custodia: **un admin con una sola clave puede vaciar la tesorería sin los
miembros**. En v1 se acepta y se declara. Recomendado fuera de devnet: admin
distinto de los miembros, clave guardada fuera del navegador, y a futuro un
admin que sea un script multisig (no implementado).

## 5. Evidencia

- Offline (`off-chain/src/treasury.test.ts`): Close sin reference inputs y con
  el NFT quemado; un no-admin es rechazado por el validador; la config no se
  cierra con la wallet abierta.
- Devnet Yaci: pasos `close wallet` y `close config` en
  [`../evidence/treasury-yaci-devnet.json`](../evidence/treasury-yaci-devnet.json)
  y [`../evidence/adapter-yaci-devnet.json`](../evidence/adapter-yaci-devnet.json).
- Preprod: pendiente (ver [`../evidence/README.md`](../evidence/README.md)).
