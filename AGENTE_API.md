# Backend del bot de WhatsApp — contrato

Cloud Functions que usa el bot de n8n. El código está en `functions/bot/`, un archivo por tema. Todo
lo que es plata o logística se resuelve acá y nunca en el modelo: precios, combos, envío, descuentos,
total, salida, cupo y validación del pago. El backend no lee la conversación: recibe datos.

- **Base:** `https://us-central1-gestion-028.cloudfunctions.net/`
- **Auth:** header `X-Agent-Key: <AGENT_API_KEY>` (en `functions/.env` y en la credencial "028 Agent API"
  de n8n). Sin la clave: `401`.
- **Método:** todos aceptan POST con JSON. Las consultas también aceptan los datos en la query (GET).
- **Errores:** `{ ok: false, error, ... }`. El texto de `error` está escrito para el agente: le dice qué
  pedirle al cliente. `400` = falta o no sirve un dato; `409` = conflicto (cotización vencida, tanda
  llena, pedido que cambió). Si viene `derivar: true`, el caso lo tiene que ver el equipo.
- **Tests:** `node functions/bot/test/api.test.js` y `node functions/bot/test/reglas.test.js`, con
  dobles de Firestore, Storage, Google y n8n (`functions/bot/test/dobles.js`).

## Archivos

| Archivo | Qué tiene |
|---|---|
| `bot/index.js` | Qué endpoints se publican |
| `bot/estado.js` | `agentEstadoOperativo` y las plantillas fijas |
| `bot/consultas.js` | `agentBuscarCatalogo`, `agentCotizarProductos`, `agentCotizarEnvio` |
| `bot/pedidos.js` | `agentPedido`: resumen, carga y cambio de pedidos |
| `bot/comprobantes.js` | `agentGuardarComprobante`, `agentComprobantesDeLaPausa`, `serveComprobante` y la tolerancia del pago |
| `bot/uber.js` | `agentCrearCotizacionUber` y `agentAvisosCotizacionUber` |
| `bot/sinstock.js` | `agentAvisosSinStock`: el depósito marca «No hay stock» y el bot le avisa al cliente |
| `bot/carritos.js` | `carritoWeb` (lo llama la web) y `agentCarritosAbandonados`: carritos abandonados de la web |
| `bot/stockpublico.js` | `stockPublico`: link público con qué sabores hay, para la web de venta |
| `bot/estadisticas.js` | `agentEstadisticasBot` |
| `bot/web.js` | `actualizarInfoWebDiario`, `agentActualizarInfoWeb` y la `infoWeb` de `agentBuscarCatalogo` |
| `bot/campania.js` | La campaña vigente (por ejemplo CYBER 028): sus listas y su envío gratis |
| `bot/catalogo.js` | Lectura de las listas del panel, búsqueda, stock y fichas THC |
| `bot/precios.js` | Combos, lista mayorista, descuento por efectivo y formas de pago |
| `bot/envios.js` | Ubicación, zonas, costo de la moto, correo y envío seguro |
| `bot/salidas.js` | Salidas de moto con cupo, tandas del Uber, demora y aviso de cierre |
| `bot/seguimiento.js` | Qué pedido del cliente está en curso y si se puede cambiar |
| `bot/texto.js` | Normalizar y comparar texto, sabores en castellano, teléfonos, importes |

## `agentEstadoOperativo` — `{ telefono }`

Lo del día, en una sola llamada, antes de cada respuesta del agente.

```json
{
  "ok": true,
  "opcionesMoto": [{ "fecha": "2026-10-27", "hora": "15:30", "tandaId": "primera", "dia": "hoy", "fechaTexto": "27/10", "cuposDisponibles": 6 }],
  "salidaUber": { "dia": "hoy", "fecha": "2026-10-27", "hora": "13:30" },
  "atencionEnvios": { "cerradoHoy": false, "cercaDelCierre": false, "proximaMoto": {}, "proximoUber": {}, "aviso": null },
  "demora": "sale con la demora habitual, más o menos 1:30 hs desde que sale la moto",
  "mayorista": { "minimoUnidades": 10, "agrupacion": "por_modelo", "dolarEnPesos": 1585, "derivarSoloNegociacion": true },
  "pedidoActual": { "id": "…", "estado": "pendiente", "tipoEnvio": "moto", "descripcion": "…", "puedeAfirmarEnCamino": false, "puedeModificar": true, "cambio": {}, "detalle": {} },
  "cotizacionUber": { "id": "…", "estado": "cotizado", "montoUber": 7500, "venceEn": "…" },
  "carritoWeb": { "items": [{ "producto": "Elfbar Ice King", "variante": "Peach", "cantidad": 2, "precio": 24500 }], "total": 49000, "totalTexto": "$49.000", "avisadoEn": "…" },
  "plantillas": { "FORMAS_DE_ENTREGA": "…", "ALIAS": "…", "PRECIOS_VAPES": "…", "STOCK_NICOTINA": "…" }
}
```

- `opcionesMoto`: hasta cuatro salidas que no pasaron y tienen cupo. Son dos por día (`primera` y
  `segunda`, 15:30 y 18:30 por defecto, editables en `/operativo` como `salidasMoto`), más la `tercera`
  si en `/operativo` está prendida la salida extra (`salidaExtraMoto = { activa, hora }`, 20:00 por
  defecto). La extra solo se ofrece si su hora queda después de la segunda y hasta las 20:00; va con la
  moto de la noche (`repartidor: "moto2"`) y tiene el mismo cupo.
- `salidaUber`: la tanda de media hora en la que entra un pedido nuevo según la cola.
- `atencionEnvios.aviso`: el texto para el cliente si hoy ya no hay salidas o falta menos de una hora.
- `pedidoActual`: el pedido **en curso** del teléfono, o `null`. Un pedido viejo que quedó pendiente
  no cuenta: en curso es el que sale hoy o más adelante, o el que se movió en el último día (cuatro
  para el correo). `puedeAfirmarEnCamino` solo es `true` si el reparto de ese pedido está en la calle hoy.
- `cotizacionUber`: la cotización de la compra en curso, con `estado` `cotizado`, `pendiente`,
  `vencido` (`necesitaRecotizacion: true`) o `sin_cobertura`. `null` si no hay.
- `plantillas`: las fijas (`FORMAS_DE_ENTREGA`, `ENVIO_SEGURO`, `DESCUENTO_EFECTIVO`, `COMUNIDAD`,
  `COMPROBANTES_VALIDOS`, `GRACIAS`, `CONFIANZA`), `ALIAS` con los datos de la cuenta activa,
  `ALIAS_RESPALDO` (el alias 1, o el 2 si el activo es el 1) para el cliente que no puede transferir a la activa, las listas
  del panel y las de stock sin precios (`STOCK_PERFUMES`, `STOCK_APPLE_ACCESORIOS`).
- `campania`: la campaña que corre ahora, o `null` (ver «Campaña»).
- `diasMoto`: los días con salida de moto de los próximos 14 días, `{ fecha, dia, semana, horas }`, para
  cuando el cliente pide un día más adelante que las 4 de `opcionesMoto`.

## Campaña — `settings/operativo.campania`

El depósito la carga en `/operativo` (sección Campaña): `{ activa, nombre, inicio, fin, lanzamientoHasta,
envioGratisDesde, mensaje, preciosVapesTexto, appleTexto, mysteryBoxTexto }`, con fechas `AAAA-MM-DDTHH:mm`
en hora de Buenos Aires. Entre `inicio` y `fin`, con `activa`, todos los endpoints usan sus listas en lugar
de las de siempre (una lista vacía no reemplaza nada) y `MYSTERY_BOX` existe como plantilla y lista con
precio. Fuera de fecha vuelven solas las de siempre.

- `agentEstadoOperativo.campania`: `{ nombre, inicio, fin, envioGratisDesde, enLanzamiento, lanzamientoHasta, mensaje }`.
- Precios por escalón: un renglón `3x $17.500 c/u` es el precio de cada unidad desde 3. Todas las
  unidades valen el del escalón más alto al que llega la cantidad (4 pagan el de 3).
- Envío gratis, solo moto en CABA: con una Mystery Box, desde `envioGratisDesde` de productos o, hasta
  `lanzamientoHasta`, pagando por transferencia. Lo aplica `agentPedido` (el resumen dice
  «🎁 Envío gratis (motivo)»).

## `agentBuscarCatalogo` — `{ consulta, sinPrecios }`

Lo que hay de lo que pidió el cliente, con el mismo buscador que después cobra.

- Devuelve hasta 8 `resultados`: `{ lista, nombre, detalle, precios, oferta, saboresConStock, saboresQueCoinciden, bloqueStock, fichaProducto, autenticidadDeclarada }`.
- Los sabores se buscan también en castellano: «menta» encuentra Mint y Menthol, «frutilla»
  Strawberry, «sandía» Watermelon (grupos en `bot/texto.js`). Si lo buscado es un sabor,
  `saboresQueCoinciden` dice cuáles de cada modelo son.
- Con `sinPrecios: true` no manda precios ni ofertas.
- Sin resultados: `indice` con los nombres de cada lista y una `nota` para el agente.

## `agentCotizarProductos` — `{ items: [{ producto, variante, cantidad }], medioPago, mayorista }`

Precio de los productos con los combos. Para cotizar alcanza el modelo; el sabor se exige al cargar.
Responde `{ items, subtotal, montoDescuento, totalProductos, mensaje }`, y `conMysteryBox: true` si
lleva una caja de la campaña. Si un sabor puede ser más de uno («menta» en un modelo con Cool Mint y
Winter Mint), el error pide preguntarle al cliente.

## `agentCotizarEnvio` — `{ direccion }`

`{ encontrada, cubiertoMoto, monto, km, zona, admiteEfectivo }`. La moto cubre CABA y el Corredor Norte
(zona B) y se cobra por kilómetro real por calle ($1.000/km, mínimo $3.000). Con una campaña y una
dirección de CABA suma `envioGratis: { campania, desde, lanzamientoConTransferencia, conMysteryBox }`.

## `agentPedido`

`cuponWeb: { codigo, monto }` (opcional): el cupón de un pedido armado en la web. Se descuenta del total
(si es menor que los productos), sale en el resumen y queda en el pedido para que el equipo lo controle.

`publicidad: { red, anuncioId, titulo, llegoEn }` (opcional, al cargar): el anuncio de Facebook o Instagram
por el que llegó el cliente en los últimos 30 días. Lo detecta n8n (evento `anuncio` en `v2_eventos`), no
el modelo. Queda en el pedido y un cambio no lo toca.

| Pedido | Qué hace |
|---|---|
| `{ preview: true, ...compra }` | Calcula el resumen. No guarda nada |
| `{ ...compra, desdeCompra? }` | Carga el pedido en el panel |
| `{ pedidoId, ...cambios, preview }` | Calcula (`preview`) o aplica un cambio a un pedido pendiente |

`compra = { telefono, idConversacion, idMensajeOrigen, cliente, items, tipoEnvio (moto | uber | correo), direccion, salidaSeleccionada, horaSolicitada, medioPago, envioSeguro, datosCorreo, mayorista }`

- **Resumen:** `{ preview: true, mensaje, total, salida, opcionesMoto, saldoPendiente, requiereTransferencia }`.
  `mensaje` es el detalle para mandarle al cliente tal cual.
- **Carga:** `{ pedidoId, mensaje, total, salida, tipoEnvio }`. El id sale de `idConversacion` +
  `idMensajeOrigen`: si n8n reintenta, devuelve el mismo pedido con `reutilizado: true`.
- **Moto:** exige `salidaSeleccionada` (una de `opcionesMoto`). El cupo se controla de nuevo al guardar.
- **Uber:** usa el precio vigente que cargó el depósito. Sin precio: `400` con `necesitaCotizacion`.
  Vencido (más de 45 minutos desde que se le informó): `409` con `necesitaRecotizacion`. Si ya pagó,
  se carga con el último precio que se le pasó. `horaSolicitada` programa el Uber a esa hora si se puede.
- **Pago por transferencia o mitad y mitad:** el backend toma los comprobantes de la compra: los que
  guardó `agentGuardarComprobante` en esta conversación y teléfono, sin usar en ningún pedido, llegados
  después del pedido que se cambia o, si es nuevo, después del último pedido, de 30 minutos antes de
  `desdeCompra` (cuando empezó la compra en el bot: muchos transfieren antes de escribir) y de las últimas 24
  horas. Un comprobante reenviado cuenta desde su último envío (`ultimoEnvio`). El modelo no pasa links (los copiaba mal). El
  número y el importe salen del comprobante guardado. Se suman todos; el primero es el principal y los
  otros, adicionales. No cuentan los que van a otra cuenta, no se leen, ya pagaron otro pedido o llegaron con el equipo atendiendo (`conEquipo`): si
  ninguno sirve, `400` con `requiereComprobante` y qué decirle al cliente; si sirve alguno, la `nota` lo
  avisa. Tolerancia: $5.000. Si falta más, `400` con `requierePago` y `faltante`; si sobra, se carga
  con `pagoDeMas`. Un mismo pago no paga dos pedidos.
- **Cambios (regla de Lucio, 18/11):** solo de un pedido del bot, de ese cliente, en curso y **sin
  pagar** (`restriccionCambio`). Pagado (comprobante o `montoPagado`) deriva con
  `cambio_de_pedido_pagado`. Sin pagar se cambia aunque esté armado: vuelve a `pendiente`, queda
  `cambiadoTrasArmado` y la respuesta trae `avisarAlEquipo` para que n8n avise que hay que rearmarlo.
  Armado con la hora de salida cumplida no se cambia (`bloqueadoSalida`). Uno de una compra anterior
  responde `continuarCompra` (`pedido_anterior`).

## `agentGuardarComprobante` — `{ url, lectura, telefono, cliente, idConversacion, idMensaje, conEquipo }`

Lo llama el bot con cada imagen o PDF que manda un cliente. `lectura` es lo que leyó el modelo del
archivo, como objeto o JSON:
`{ esComprobante, edicionDetectada, monto, numeroOperacion, titular, destinatario, cbuCvu, alias, cuit }`.

- Guarda el comprobante en `comprobantes` (se cargue o no el pedido; el panel lo muestra como suelto).
- La misma transferencia (`claveOperacion`: cuenta, dígitos del número e importe) no se guarda dos veces,
  aunque llegue en otro archivo: responde `reutilizado` con el id del primero y suma `veces` (el panel
  muestra «Duplicado: el cliente lo mandó N veces»). Si todavía no está en un pedido, anota `ultimoEnvio`:
  para la compra en curso cuenta desde ese reenvío. Con otro importe u otra cuenta es otro comprobante.
- `conEquipo: true` si llegó mientras la charla la atendía el equipo (asignada a una persona o el bot en
  pausa): ese pedido lo carga el equipo a mano y `agentPedido` no lo usa. Si el mismo comprobante vuelve a
  llegar sin el equipo (la charla volvió al bot con el cliente esperando), se desmarca.
- Responde `{ guardado: true, id, monto, numero, cuentaDelNegocio }`, o `guardado: false` con `motivo`:
  `no_es_comprobante` o `lectura_incompleta`. Que parezca editado no frena: queda `posibleEdicion`.
- La cuenta se reconoce por cualquiera de sus datos (titular, alias, CUIT o CBU/CVU).

## POST `agentComprobantesDeLaPausa` — `{ telefono, idConversacion, desde, liberar }`

Lo llama el bot cuando la charla vuelve a él después de una pausa. Devuelve los comprobantes de esta
conversación que llegaron desde `desde` (segundos, milisegundos o ISO) y no están en ningún pedido:
`{ comprobantes: [{ id, monto, cuentaDelNegocio, conEquipo, liberado }] }`. Durante la pausa se guardaron
con `conEquipo` (los carga el equipo). Con `liberar: true` (nadie del equipo escribió en la pausa) se
desmarcan y `agentPedido` los puede usar para cargar la compra.

## `serveComprobante` — `?pedido=` o `?comprobante=` (sin clave)

La foto del comprobante para el panel.

## `agentCrearCotizacionUber` — `{ idConversacion, telefonoCliente, nombreCliente, direccion, explicacion, pedido }`

Le pide al depósito el precio del Flash. Si ya hay un precio vigente (`yaCotizado`), una pendiente
(`yaPendiente`) o el depósito dijo «No llegamos» hoy (`sinCobertura`; otro día se puede volver a pedir), la
devuelve sin crear otra. Hay una sola cotización abierta por compra y dirección: una pendiente sin respuesta
en 45 minutos se le vuelve a avisar al depósito (en horario del Flash); un precio vencido se pide de nuevo.
`avisarAlEquipo: true` cuando n8n tiene que mandarle el aviso al equipo. Fuera del horario del Flash se pide
igual y `mensaje` dice cuándo se cotiza.

## GET/POST `agentAvisosCotizacionUber`

Cuando el depósito carga el precio (`cotizado`) o avisa que no llega (`no_llegamos`), el bot se lo
avisa al cliente. El n8n lo busca cada minuto (el backend no llama al n8n: esa llamada se cortaba en el
servidor y el cliente se quedaba sin el precio).

- `GET` devuelve `{ avisos: [{ id, idConversacion, telefono, direccion, montoUber | noLlegamos }] }`: los
  precios cargados hace menos de 45 minutos y los «no llegamos» de las últimas 24 horas. Una que ya no
  corresponde avisar (venció sin avisarse, se canceló, se sustituyó o el cliente ya compró) queda
  `procesado` con `avisoNoEnviado: true`, así el panel no la muestra como «Enviando al cliente…».
- `POST { id, enviadoEn }` cuando el mensaje salió: queda `procesado` y el precio vale 45 minutos desde
  `enviadoEn`. Si no se confirma, el siguiente minuto se vuelve a intentar.

## GET/POST `agentAvisosSinStock`

Cuando el depósito toca «No hay stock» en un pedido de `/pedidos` y marca qué producto falta, el bot se
lo avisa al cliente en su conversación y le ofrece lo que sí hay. Igual que el Uber: el n8n lo busca cada
minuto (el backend no llama al n8n).

- `GET` devuelve `{ avisos: [...] }`, uno por pedido:
  ```json
  {
    "pedidoId": "bot-…", "idConversacion": "1545", "telefono": "549…", "cliente": "Fede",
    "faltantes": [{ "producto": "Elfbar Ice King", "variante": "Peach", "cantidad": 2 }],
    "nota": "queda 1 sola",
    "alternativas": [{ "faltante": "2x Elfbar Ice King Peach", "opciones": [{ "producto": "ELFBAR ICE KING", "precios": "1x $26.000, 2x $49.000", "sabores": ["Blueberry Ice (2)"] }] }],
    "pagado": false, "total": 52000, "totalTexto": "$52.000",
    "puedeModificar": true, "cambio": { "permitido": true },
    "stockActual": [{ "lista": "STOCK_NICOTINA", "texto": "STOCK…" }],
    "siNoQuiereOtro": "No pagó: si no quiere otro, sacá ese producto…",
    "mensajeSugerido": "Hola Fede! Te escribimos por tu pedido: nos quedamos sin 2x Elfbar Ice King Peach 😔\n\nLo que sí tenemos:\n• ELFBAR ICE KING: Blueberry Ice\n\n¿Querés cambiarlo por alguno de estos?"
  }
  ```
  - `alternativas`: otros sabores con stock del mismo modelo (sin el que falta) o modelos parecidos, del
    mismo buscador que `agentBuscarCatalogo`.
  - `stockActual`: `[{ lista, texto }]`, la lista entera de la categoría del faltante (de vapes y THC la de
    stock; de perfumes y Apple la de productos), sin los sabores en (0) ni el que falta. Al cliente se le manda
    todo el stock actualizado, no solo los parecidos.
  - `siNoQuiereOtro`: qué hacer si el cliente no quiere ningún otro. Pagado: **no se ofrece devolución**, se
    deriva a una persona con el motivo `sin_stock_pagado`. Sin pagar: se saca el producto del pedido (o se
    cancela si no queda nada).
  - `mensajeSugerido`: un texto listo para mandar; el agente lo puede usar tal cual o redactar el suyo. Ya trae el stock actualizado.
  - `puedeModificar` / `cambio`: cuando el cliente elige otro producto, **el bot actualiza el pedido** con
    `agentPedido { pedidoId, items }` (los items completos, con el nuevo en lugar del que falta). Vale **aunque
    esté pagado** (`cambio.porSinStock`): si el nuevo cuesta más, `agentPedido` responde `requierePago` con lo que
    falta; si cuesta menos, queda anotado lo pagado de más. Con ese cambio el faltante queda resuelto (el cartel
    se va del panel) y vuelve la regla de siempre: armado y pagado, los cambios los hace el equipo.
  - No aparecen los pedidos cancelados o que ya salieron, ni los marcados hace más de 24 horas (quedan
    `descartado`), ni los que no vinieron por WhatsApp (quedan `sin_whatsapp` y el panel le dice al
    depósito que avise él).
- `POST { pedidoId, enviadoEn }` cuando el mensaje salió: el pedido queda `enviado` y el panel muestra
  «✓ El bot ya le avisó». Si no se confirma, el siguiente minuto se vuelve a intentar.
- Además, mientras no se resuelva, `agentEstadoOperativo.pedidoActual.sinStock` trae
  `{ faltantes: ["2x Elfbar Ice King Peach"], nota, avisadoAlCliente }`, para que el agente lo sepa cuando
  el cliente responde.

## Carritos abandonados de la web — POST `carritoWeb` (la web) y GET/POST `agentCarritosAbandonados` (n8n)

Si alguien deja su WhatsApp en el checkout de 028import.com y no hace el pedido, el bot le escribe **una sola
vez** para retomarlo. Los pedidos de la web terminan en WhatsApp, así que "hizo el pedido" es que el bot le
cargó uno a ese teléfono.

- `carritoWeb` lo llama el **servidor** de la web (nunca el navegador) con `X-Web-Key` = `WEB_CARRITO_KEY` de
  `functions/.env`, cada vez que cambia el carrito con el WhatsApp cargado:
  `{ carritoId, telefono, nombre, items: [{ producto, variante, cantidad, precio }], total, link, confirmado? }`.
  Solo celulares argentinos; el `link` solo si es de 028import.com. Con `confirmado: true` (terminó el
  checkout) ya no se le escribe. Un carrito que ya se avisó no se pisa.
- `GET agentCarritosAbandonados` devuelve `{ avisos: [{ carritoId, telefono, nombre, desde, mensaje }] }`, ya
  reservados: n8n manda cada `mensaje` y confirma con `POST { carritoId, conversacion }`, o
  `POST { carritoId, descartar: "hablando_con_el_bot" | "no_salio" }`. Uno reservado que no se confirma en una
  hora queda como falla: nunca se manda dos veces.
- Reglas para que WhatsApp no bloquee el número (no cambiarlas sin hablarlo): una hora sin novedades del
  carrito; solo dentro de las 24 horas; de 10 a 21 (lo de la noche sale a la mañana); tope por día
  (`settings/operativo.carritosTopeDiario`, 15 si no está); el mismo teléfono, a lo sumo uno cada 7 días; el texto
  cambia de un cliente a otro; no se le escribe si ya hizo un pedido o tiene uno en curso.
- Al cargar un pedido nuevo de ese teléfono, el carrito queda `recuperado` (con `pedidoId` y `totalPedido`) si
  se le había escrito en los 3 días anteriores, o `confirmado` si todavía no. `agentEstadoOperativo.carritoWeb`
  trae el carrito por el que se le escribió mientras no compre.
- `carritos_web/{id}`: `estado` abierto → enviando → avisado → recuperado; o confirmado, descartado (`motivo`),
  vencido, falla.

## Información de productos de la web — `actualizarInfoWebDiario` y POST `agentActualizarInfoWeb`

Todos los días a las 6 (y cuando se llama `agentActualizarInfoWeb`) se lee el sitemap de 028import.com y
los datos estructurados (JSON-LD) de cada producto, y queda en `settings/infoWeb`. Se guarda solo la
descripción, sin los renglones de precios, promociones, stock, originalidad o garantía: eso sale del panel.
Si no lee ningún producto, no pisa lo que había. `agentBuscarCatalogo` le suma a cada modelo `infoWeb`:
`{ modelo, sabores? }` (las especificaciones del modelo y el perfil de los sabores buscados), solo si el
modelo de la web coincide seguro con el del panel.

## POST `agentEstadisticasBot` — `{ dias: [{ dia, mensajes, clientes, resumenes, pedidos, clientesConPedido, abandonos, derivaciones, clientesPublicidad, pedidosPublicidad, porAnuncio }] }`

`clientesPublicidad`: los que llegaron ese día por un anuncio. `pedidosPublicidad`: pedidos de ese día de
clientes que llegaron por un anuncio en los 30 días anteriores. `porAnuncio`: `{ titulo: { clientes, pedidos } }`.

Los totales de cada día (`dia` en AAAA-MM-DD, hora de Buenos Aires) para el panel. Los cuenta n8n cada
hora («028 v2 - estadísticas», con los eventos que anota el bot en `v2_eventos`) y los manda acá. Cada día
se reemplaza entero en `bot_estadisticas/{dia}`. Lo que no es un entero positivo queda en 0.

## Lo que lee y escribe en Firestore

| Colección | Uso |
|---|---|
| `settings/operativo` | Listas, salidas, cupo, alias activo, situación, días sin despacho (lo carga el depósito) |
| `pedidos` | Los pedidos del bot (`origen: "bot_n8n"`, `schemaVersion: 3`), con los mismos campos que usa el panel |
| `comprobantes` | Los comprobantes recibidos, vinculados al pedido cuando se usan (`pedidoId`) |
| `cotizaciones_uber` | Las cotizaciones del Flash (las ve y resuelve el depósito en /cotizar-uber) |
| `bot_estadisticas` | Los totales del bot por día (los manda n8n) |
| `bot_tandas`, `bot_pagos` | Bloqueos: cupo de la tanda y un pago por pedido |
| `recorridos` | Si el reparto salió (lo escribe /reparto) |

## GET `stockPublico` (público, sin clave)

Lo usa la web de venta (028import.com) para ocultar los sabores agotados y volver a mostrarlos cuando entran. No lo usa el bot. Sale de las listas de stock de /operativo (`stockNicotinaTexto` y `stockThcTexto`). Devuelve solo si hay o no: sin cantidades, precios ni pedidos. Tiene un minuto de caché.

```
{ ok, actualizadoEn, listas: [{ lista: "Nicotina" | "THC", modelos: [{ modelo, clave, disponible, sabores: [{ sabor, clave, disponible }] }] }] }
```

- `clave` es el nombre sin emojis, acentos ni mayúsculas, para comparar.
- Un sabor con (0) viene con `disponible: false`. Un sabor que no figura en la lista no viene.
- Un modelo sin sabores debajo está disponible si figura; uno con todos sus sabores en (0) viene con `disponible: false`.
