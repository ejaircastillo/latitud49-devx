# Latitud 49 Sur — pitch (versión para revisión)

> **Borrador interno.** La demo usa datos sintéticos del fixture
> [`spec/fixtures/tr-demo-001.v1.json`](../spec/fixtures/tr-demo-001.v1.json).
> El precio es una hipótesis. El hash real de Preprod está pendiente.

## El problema

Un productor chico de Santa Cruz tiene 100 cajas que llevar al norte. Para un camión completo es poco y para un flete dedicado, caro. Al mismo tiempo, un transportista independiente que bajó a Río Gallegos vuelve por la RN-3 con espacio libre. Ese viaje se hace igual, lleno o vacío.

**Latitud 49 Sur junta a los dos.** El transportista publica su retorno con la capacidad que le sobra. El productor publica su carga. Si la carga entra, se acuerda el flete. Si no entra, queda afuera antes de que nadie se comprometa.

## Lo importante: la entrega

El flete no se cierra cuando el camión sale ni cuando pasa por el depósito intermedio. **Se cierra cuando el destinatario autorizado confirma lo que recibió.**

- **100/100 intactas:** se habilita el cierre. El productor autoriza el saldo y el transportista cobra.
- **98/100:** queda una diferencia abierta. Se abre una incidencia, el saldo queda pendiente y el viaje no se da por conforme.

La custodia tiene un orden fijo: despacho → traspaso → recepción. Que el operador intermedio reciba el lote no cuenta como entrega final.

## Qué hace Cardano y qué no

Cardano respalda la **liquidación de prueba**:

- los pagos salen de una tesorería que exige un mínimo de firmas sobre el mismo cuerpo de transacción;
- cada pago lleva en la cadena un memo con el tipo de pago, el viaje, el identificador del pago, el destinatario y el digest de la evidencia;
- un reintento no duplica el pago. Si no se sabe si un pago ya entró (por ejemplo, se cortó la respuesta o la transacción todavía no aparece), el sistema consulta **el mismo hash** ya enviado en vez de emitir otro pago. Mientras no haya evidencia concluyente, el pago queda pendiente, no fallido.

Cardano **no certifica la entrega física**. La cadena no cuenta cajas, no certifica que los documentos sean auténticos y no les da validez legal. La condición de cierre (100/100) la controla la aplicación, no el contrato. El contrato controla quién puede firmar los pagos y cuántas firmas hacen falta.

## Demo actual (sintética)

Lo que existe hoy es una demostración. No hubo ningún viaje real.

| Paso | Dato de la demo |
|---|---|
| Retorno | 1.200 kg / 6 m³ de capacidad, Río Gallegos → Bahía Blanca (traspaso) → destino final sintético |
| Carga compatible | Lote `TR-DEMO-001`: 100 cajas, 600 kg, 3 m³ |
| Carga rechazada | Lote `TR-DEMO-002`: 1.400 kg, excede la capacidad |
| Flete | 100 tADA: adelanto de 30 y saldo de 70 |
| Recepción conforme | 100/100 → cierre habilitado |
| Variante negativa | 98/100 → incidencia `INC-DEMO-001`, cierre pendiente |

- **Los actores, la recepción y los hitos (despacho, traspaso, recepción) son sintéticos.** Salen del fixture y no son firmas independientes de un transportista, un operador o un destinatario reales.
- Los pagos usan solo tADA de prueba. La modalidad por defecto es mock.
- La tesorería y el adaptador Cardano se probaron en un devnet local (Yaci DevKit). Ese trabajo está en revisión aparte y no forma parte de este documento.
- **Hash de Preprod: pendiente.** Se completa cuando exista una transacción real en Preprod. Hasta entonces no se cita ninguno.

## Quién pagaría y por qué *(hipótesis)*

- **Quién paga:** el **productor**, al cerrar conforme. Paga cuando la entrega se confirmó 100/100 y no antes. Si hay una diferencia abierta, no hay cobro.
- **Por qué:** paga menos que un flete dedicado y obtiene un registro de qué se declaró en cada paso y cuándo se liquidó.
- **El transportista** gana plata con un viaje que igual iba a hacer y tiene un cobro con condiciones claras.
- **Precio:** una comisión sobre el flete cerrado conforme. **El porcentaje está sin definir.** No hay datos que lo respalden todavía.

## Piloto futuro (no realizado)

Es una propuesta para validar las hipótesis. No se hizo todavía.

1. **Un** retorno real Río Gallegos → norte, con **un** productor y **un** destinatario que acepten participar.
2. El flete se paga por los medios habituales. En paralelo, la liquidación se registra en Preprod con tADA de prueba, sin fondos reales.
3. Los hitos los declaran las personas reales de cada rol, no el fixture.
4. Medimos:
   - si la carga se acordó antes del retiro;
   - si el destinatario confirmó la recepción en el lugar;
   - cuánto tardó el cierre;
   - si el productor pagaría una comisión al cerrar conforme, y cuánto.
5. Si hay una diferencia, registramos cómo se resolvió fuera del sistema. Eso define qué tiene que hacer la incidencia.
6. **Éxito mínimo:** un flete cerrado conforme, o una incidencia bien registrada, y una respuesta concreta del productor sobre el precio.

## Pendientes

- [ ] Hash real de una transacción en Preprod.
- [ ] Porcentaje de la comisión.
- [ ] Productor, transportista y destinatario para el piloto.
