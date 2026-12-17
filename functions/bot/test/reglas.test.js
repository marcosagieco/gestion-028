// Reglas sueltas del bot: importes, sabores, fichas THC, listas sin precios, formas de pago, qué pedido
// cuenta como "en curso" y el horario pedido para un Uber. Correr: node functions/bot/test/reglas.test.js
"use strict";
const { api, store, LISTAS, llamar, resumen, conHora, ok, resultados } = require("./dobles");
const { importeDeTexto, coincidencia } = require("../texto");
const { sinPrecios } = require("../catalogo");
const { formaDePago } = require("../precios");
const { esPedidoEnCurso } = require("../seguimiento");
const { avisoDeHorario, salidasMoto, diasFlash, opcionesMoto } = require("../salidas");

const post = (fn, body) => llamar(fn, { method: "POST", body });
const limpiar = (operativo = { ...LISTAS }) => { for (const k of Object.keys(store)) delete store[k]; store["settings/operativo"] = operativo; };

async function main() {
  // ── importes leídos de un comprobante ──
  for (const [texto, n] of [["$65.990", 65990], ["$65990.00", 65990], ["65.990,50", 65990.5], ["65,990.50", 65990.5], ["65990,5", 65990.5], ["1.000.000", 1000000]]) {
    ok(`importe: ${texto}`, importeDeTexto(texto) === n, importeDeTexto(texto));
  }
  for (const texto of ["-1000", "1,2,34", "1.000.00", "0", "sin monto"]) ok(`importe: rechaza ${texto}`, importeDeTexto(texto) === null, importeDeTexto(texto));

  // ── sabores en castellano ──
  ok("sabores: menta = mint", coincidencia("menta", ["miami", "mint"]) === 1, null);
  ok("sabores: frutillas = strawberry", coincidencia("frutillas", ["strawberry"]) === 1, null);
  ok("sabores: sandía no es menta", coincidencia("sandia", ["mint"]) === 0, null);

  // ── formas de pago ──
  for (const [texto, forma] of [["USDT en efectivo", ""], ["tarjeta", ""], ["efectivo al recibir", "efectivo"], ["al recibir (efectivo o transferencia)", "al recibir"],
    ["efectivo o transferencia", "efectivo"], ["mitad y mitad", "mitad y mitad"], ["te paso por alias", "transferencia"], ["como quieras", ""]]) {
    ok(`pago: "${texto}" → ${forma || "ninguna"}`, formaDePago(texto) === forma, formaDePago(texto));
  }

  // ── listas sin precios (para mandar como stock) ──
  const sin = sinPrecios("LISTA DE PRECIOS\nAdaptador 35W → $22.000\nBlueberry Ice (20)\n💰 1x $26.000\n🔥 2x $49.000");
  ok("sin precios: no borra productos ni cantidades de stock", sin.includes("Adaptador 35W") && sin.includes("Blueberry Ice (20)") && !sin.includes("$") && !sin.includes("1x"), sin);
  const stock = "STOCK\n\n\n🧊 ELFBAR ICE KING\n\nBlueberry Ice 🫐 (20)\nMiami Mint 🌿 (18)";
  ok("sin precios: una lista de stock queda exactamente igual", sinPrecios(stock) === stock, sinPrecios(stock));

  // ── catálogo y cotización contra las listas reales ──
  limpiar({ ...LISTAS, stockNicotinaTexto: "STOCK\nELFBAR TE 30K\nBubbaloo Grape (5)" });
  const cuatro = await post(api.agentCotizarProductos, { items: [{ producto: "ELFBAR TE 30K", variante: "Bubbaloo Grape", cantidad: 4 }] });
  ok("cotizar: cuatro TE sin combo son $92.000", cuatro.body.totalProductos === 92000, cuatro.body);
  const sinSabor = await post(api.agentCotizarProductos, { items: [{ producto: "ELFBAR TE 30K", cantidad: 4 }] });
  ok("cotizar: para consultar el precio alcanza el modelo, sin sabor", sinSabor.body.totalProductos === 92000, sinSabor.body);
  // Así está la lista real: el precio de antes tachado y el del combo en negrita.
  limpiar({ ...LISTAS, preciosVapesTexto: "🥊 *TYSON 7.500*\n💨 7.500 puff\n💰 1x $12.000\n🔥 2x ~$24.000~ *$18.000*\n🎁 5x ~$60.000~ *$40.000* ¡REGALADO!", stockNicotinaTexto: "STOCK\nTYSON 7.500\nStrawberry Banana (6)\nCool Mint (2)" });
  const tachado = await post(api.agentCotizarProductos, { items: [{ producto: "Tyson", variante: "Strawberry Banana", cantidad: 2 }] });
  ok("cotizar: el precio tachado no cuenta, 2 Tyson son $18.000", tachado.body.totalProductos === 18000, tachado.body);
  const tachadoCinco = await post(api.agentCotizarProductos, { items: [{ producto: "Tyson", variante: "Strawberry Banana", cantidad: 5 }] });
  ok("cotizar: 5 Tyson son el combo de $40.000", tachadoCinco.body.totalProductos === 40000, tachadoCinco.body);
  limpiar({ ...LISTAS, stockNicotinaTexto: "STOCK\nELFBAR TE 30K\nBubbaloo Grape (5)" });
  const repetidos = await post(api.agentCotizarProductos, { items: [{ producto: "ELFBAR TE 30K", variante: "Bubbaloo Grape", cantidad: 3 }, { producto: "ELFBAR TE 30K", variante: "Bubbaloo Grape", cantidad: 3 }] });
  ok("cotizar: suma el stock de renglones repetidos del mismo sabor", repetidos.body.ok === false && /hay solo 5/.test(repetidos.body.error), repetidos.body);
  for (const cantidad of [0, -1, 1.5, Infinity]) {
    const r = await post(api.agentCotizarProductos, { items: [{ producto: "ELFBAR TE 30K", cantidad }] });
    ok(`cotizar: rechaza la cantidad ${cantidad}`, r.body.ok === false, r.body);
  }
  const sinPreciosApi = await llamar(api.agentBuscarCatalogo, { query: { consulta: "Elfbar TE", sinPrecios: "true" } });
  ok("catálogo: si no pidió precios, no los manda", sinPreciosApi.body.resultados.length && sinPreciosApi.body.resultados.every((r) => r.precios === undefined && r.oferta === undefined), sinPreciosApi.body);
  const conPrecios = await llamar(api.agentBuscarCatalogo, { query: { consulta: "Elfbar TE" } });
  ok("catálogo: si pidió precios, los manda", conPrecios.body.resultados[0].precios.includes("$"), conPrecios.body);

  // ── fichas de los productos THC ──
  for (const consulta of ["DOZO", "BLOW"]) {
    const r = await llamar(api.agentBuscarCatalogo, { query: { consulta, sinPrecios: "true" } });
    const p = r.body.resultados.find((x) => x.nombre.includes(consulta));
    ok(`ficha: ${consulta} es descartable, sin pen ni rosca 510`, p && p.fichaProducto.requierePenExterno === false && p.fichaProducto.bateriaIntegrada && !/510/.test(p.detalle), p);
  }
  const capsula = await llamar(api.agentBuscarCatalogo, { query: { consulta: "cápsulas 028" } });
  const c028 = capsula.body.resultados.find((x) => /028/.test(x.nombre));
  ok("ficha: la cápsula 028 va con un pen a rosca 510 y el bot lo confirma", c028 && c028.fichaProducto.requierePenExterno && /Rosca 510/.test(c028.fichaProducto.compatibilidadPen) && /universal/.test(c028.fichaProducto.compatibilidadPen) && /Nunca pidas fotos/.test(c028.fichaProducto.compatibilidadPen), c028);
  // Lista real de stock THC (15/12, Mariano): «OG Kush (OGK)» tiene muchas mayúsculas por la sigla y se tomaba
  // como un modelo; las Cápsulas 028 quedaban sin sabores y el bot decía «sin stock» con la lista mostrando que sí.
  {
    const { parsearStock, faltaStock, buscarEnCatalogo } = require("../catalogo");
    const stockThc = "🔥 *STOCK THC*\n\n━━━━━━━━━━━━━━━\n\n💨 *CÁPSULAS THC*\n\n🔝🦾 *CÁPSULAS 028 1ML — PREMIUM*\n\n🌿 OG Kush (OGK)\n🍪 Girl Scout Cookies (GCS)\n🍋 Sour Tangie (ST)\n\n━━━━━━━━━━━━━━━\n\n💨 *DESCARTABLES THC*\n\n🍄 *SHOORMZ 8Ml*\n💣 Nuevo ingreso\n\n🍓🍋 Strawberry Lemonade → ⚡ Sativa\n🍊🌿 Sour Tangie → ⚡ Sativa\n";
    const modelos = parsearStock(stockThc);
    const c028 = modelos.find((m) => /028/.test(m.nombre));
    ok("stock: un sabor con sigla en mayúsculas («OG Kush (OGK)») no se toma como modelo", modelos.length === 2 && c028 && c028.sabores.length === 3 && /OG Kush/.test(c028.sabores[0].texto), modelos.map((m) => [m.nombre, m.sabores.map((s) => s.texto)]));
    ok("stock: «Nuevo ingreso» es una nota, no un sabor", !modelos.find((m) => /SHOORMZ/.test(m.nombre)).sabores.some((s) => /ingreso/i.test(s.texto)));
    ok("stock: las Cápsulas 028 OGK y GCS tienen stock", faltaStock(stockThc, "CÁPSULAS THC CÁPSULAS 028 1ML PREMIUM", "OG Kush", 1) === null && faltaStock(stockThc, "CÁPSULAS THC CÁPSULAS 028 1ML PREMIUM", "GCS", 1) === null);
    const op028 = { preciosThcTexto: "💨 CÁPSULAS THC\n\nCÁPSULAS 028 1ML PREMIUM\n1x $36.000\n", stockThcTexto: stockThc };
    const hallado = buscarEnCatalogo(op028, "CÁPSULAS THC CÁPSULAS 028 1ML PREMIUM OGK GCS", { conPrecios: false }).resultados[0];
    ok("catálogo: las Cápsulas 028 salen con sus sabores, no «sin stock»", hallado && Array.isArray(hallado.saboresConStock) && hallado.saboresConStock.length === 3, hallado);
  }
  const { fichaDelProducto } = require("../catalogo");
  const jeeter = fichaDelProducto("CÁPSULAS JEETER 1ML", "PRECIOS_THC");
  ok("ficha: la cápsula Jeeter también es rosca 510 (caso Elías 10/12: el bot pedía fotos del pen)", jeeter?.requierePenExterno && /universal/.test(jeeter.compatibilidadPen), jeeter);
  ok("ficha: un combo con batería no lleva la ficha de cápsula suelta", !fichaDelProducto("COMBO BATERÍA + CÁPSULA JEETER 1ML", "PRECIOS_THC"));
  // Sinónimos del cliente (10/12): «cart», «cap de wax» y «cápsula» buscan lo mismo.
  for (const consulta of ["cart 028", "cap de wax 028", "caps 028"]) {
    const r = await llamar(api.agentBuscarCatalogo, { query: { consulta } });
    ok(`catálogo: «${consulta}» encuentra las cápsulas 028`, r.body.resultados.some((x) => /c[aá]psulas 028/i.test(x.nombre)), r.body.resultados.map((x) => x.nombre));
  }
  const vape = await llamar(api.agentBuscarCatalogo, { query: { consulta: "Elfbar TE" } });
  ok("ficha: un vape de nicotina no lleva ficha THC", !vape.body.resultados[0].fichaProducto, vape.body.resultados[0]);

  // ── formas de pago en el resumen ──
  limpiar();
  await conHora("2026-10-06T09:00:00", async () => {
    const usdt = await resumen({ medioPago: "USDT en efectivo" });
    ok("resumen: USDT no es efectivo ni transferencia", usdt.body.ok === false, usdt.body);
    const efectivo = await resumen({ medioPago: "efectivo al recibir" });
    ok("resumen: efectivo al recibir lleva el descuento", efectivo.body.ok && efectivo.body.mensaje.includes("Descuento por efectivo"), efectivo.body);
    const alRecibir = await resumen({ medioPago: "al recibir (efectivo o transferencia)" });
    ok("resumen: al recibir no inventa el descuento", alRecibir.body.ok && !alRecibir.body.mensaje.includes("Descuento por efectivo"), alRecibir.body);
  });

  // ── qué pedido cuenta como "en curso" ──
  const ahora = Date.parse("2026-10-25T19:30:00-03:00");
  const viejo = { estado: "armado", tipoEnvio: "uber", createdAt: "2026-10-19T22:39:55Z", armadoAt: "2026-10-19T22:42:05Z", fechaSalida: "2026-10-19", origen: "bot_n8n" };
  ok("en curso: una compra de hace días no es la de ahora", !esPedidoEnCurso(viejo, ahora), null);
  ok("en curso: un pendiente de hoy sí", esPedidoEnCurso({ ...viejo, estado: "pendiente", createdAt: "2026-10-25T18:00:00-03:00", armadoAt: null, fechaSalida: "2026-10-25" }, ahora), null);
  ok("en curso: uno agendado para más adelante sigue, aunque se compró hace días", esPedidoEnCurso({ ...viejo, fechaSalida: "2026-10-28" }, ahora), null);
  ok("en curso: entregado no", !esPedidoEnCurso({ ...viejo, estado: "entregado", fechaSalida: "2026-10-25", entregadoEn: "2026-10-25T19:00:00-03:00" }, ahora), null);
  ok("en curso: finalizado no bloquea una compra nueva", !esPedidoEnCurso({ ...viejo, estado: "finalizado", fechaSalida: "2026-10-25" }, ahora), null);
  ok("en curso: un registro sin fecha no prueba nada", !esPedidoEnCurso({ estado: "armado", tipoEnvio: "uber" }, ahora), null);
  ok("en curso: el correo conserva cuatro días de tránsito", esPedidoEnCurso({ ...viejo, tipoEnvio: "correo", createdAt: "2026-10-23T12:00:00-03:00", armadoAt: null, fechaSalida: null }, ahora), null);

  // ── una compra nueva no usa el pedido de una compra anterior ──
  await conHora("2026-10-25T17:05:00", async () => {
    limpiar({ ...LISTAS, limitePorTanda: 100 });
    const telefono = "5491100000333";
    store["pedidos/anterior"] = { ...viejo, telefono, cliente: "Cliente QA", items: [{ producto: "Cápsulas MUHA MEDS", cantidad: 2 }], total: 101990 };
    const antes = structuredClone(store);
    const r = await post(api.agentPedido, { pedidoId: "anterior", telefono, items: [{ producto: "Dozo Live Rosin", cantidad: 1 }] });
    ok("compra nueva: el pedido viejo no se modifica ni deriva", r.body.ok === false && r.body.motivo === "pedido_anterior" && r.body.continuarCompra && !r.body.derivar, r.body);
    ok("compra nueva: no cambia nada guardado", JSON.stringify(store) === JSON.stringify(antes), null);
    const estado = await llamar(api.agentEstadoOperativo, { query: { telefono } });
    ok("compra nueva: el estado del día no lo muestra como pedido actual", estado.body.pedidoActual === null, estado.body.pedidoActual);
    store["pedidos/agendado"] = { ...store["pedidos/anterior"], fechaSalida: "2026-10-28" };
    store["pedidos/entregado"] = { ...store["pedidos/anterior"], estado: "entregado", createdAt: "2026-10-25T10:00:00-03:00", entregadoEn: "2026-10-25T12:00:00-03:00" };
    const agendado = await llamar(api.agentEstadoOperativo, { query: { telefono } });
    ok("en curso: encuentra el agendado aunque el más nuevo ya se entregó", agendado.body.pedidoActual?.id === "agendado", agendado.body.pedidoActual);
  });

  // ── el reparto en la calle, solo si es el de hoy y el de ese pedido ──
  await conHora("2026-10-25T19:30:00", async () => {
    limpiar();
    const telefono = "5491100000444";
    const enCalle = async (pedido, salidaEn) => {
      store["pedidos/moto"] = { telefono, origen: "bot_n8n", estado: "armado", tipoEnvio: "moto", repartidor: "moto1", createdAt: "2026-10-25T12:00:00-03:00", ...pedido };
      store["recorridos/activo"] = { estado: "en_calle", salidaEn };
      return (await llamar(api.agentEstadoOperativo, { query: { telefono } })).body.pedidoActual.puedeAfirmarEnCamino;
    };
    ok("reparto: un recorrido de otro día no despacha este pedido", !(await enCalle({ fechaSalida: "2026-10-25" }, "2026-10-24T18:30:00-03:00")), null);
    ok("reparto: el recorrido de hoy sí", await enCalle({ fechaSalida: "2026-10-25" }, "2026-10-25T18:30:00-03:00"), null);
    ok("reparto: el de hoy no despacha un pedido de mañana", !(await enCalle({ fechaSalida: "2026-10-26" }, "2026-10-25T18:30:00-03:00")), null);
  });

  // ── horarios ──
  await conHora("2026-10-27T19:10:00", async () => {
    const cerca = avisoDeHorario({}, null, { fecha: "2026-10-27", hora: "19:30", dia: "hoy" });
    ok("horario: cerca de las 20 avisa sin exigir anticipado en moto al recibir", cerca.cercaDelCierre && cerca.aviso.texto.includes("20:00") && cerca.aviso.texto.includes("no necesitan el 100% anticipado"), cerca);
  });
  await conHora("2026-10-27T13:00:00", async () => {
    limpiar({ ...LISTAS, limitePorTanda: 100, tarifaFlash: { activa: true, tramosTexto: "Hasta 100 km: $7.500" } });
    const estado = await llamar(api.agentEstadoOperativo);
    ok("envíos: la plantilla es la del cliente (10/12), con el Flash de 13:30 a 20 hs y sin cotizar a mano", /FORMAS DE ENVÍO/.test(estado.body.plantillas.FORMAS_DE_ENTREGA) && /De 13:30 a 20 hs/.test(estado.body.plantillas.FORMAS_DE_ENTREGA) && /Demora aprox: 1:30 hs/.test(estado.body.plantillas.FORMAS_DE_ENTREGA), estado.body.plantillas.FORMAS_DE_ENTREGA);
    const telefono = "5491100000888", direccion = "Cabildo 2000, Belgrano";
    const items = [{ producto: "ELFBAR TE 30K", variante: "Bubbaloo Grape", cantidad: 1 }];
    const r = await resumen({ telefono, tipoEnvio: "uber", direccion: { texto: direccion }, items, horaSolicitada: "16:30" });
    ok("uber: el resumen sale a las 16:30 pedidas y no en la primera tanda", r.body.ok && /16:30 \(horario pedido por el cliente\)/.test(r.body.mensaje) && r.body.total === 23000 + 7500, r.body);
  });

  // ── días con horario especial (fiestas, Lucio 15/12) ──
  {
    const op = { salidasMoto: { primera: "15:00", segunda: "17:00" }, salidaExtraMoto: { activa: true, hora: "20:00" }, diasSinDespacho: ["2027-01-01"],
      horariosEspeciales: { "2026-12-24": { desde: "", hasta: "18:00" }, "2026-12-25": { desde: "16:00", hasta: "20:00" }, "2026-12-31": { hasta: "18:00" } } };
    const horas = (f) => salidasMoto(op, f).map((t) => t.hora).join(",");
    ok("horario especial: el 24 no sale la moto de la noche", horas("2026-12-24") === "15:00,17:00", horas("2026-12-24"));
    ok("horario especial: el 25 no sale la moto de las 15", horas("2026-12-25") === "17:00,20:00", horas("2026-12-25"));
    ok("horario especial: un día común no cambia", horas("2026-12-23") === "15:00,17:00,20:00", horas("2026-12-23"));
    const flash = diasFlash(op, new Date("2026-12-23T15:00:00Z"), 4).map((d) => d.fecha.slice(8) + " " + d.desde + "-" + d.hasta).join(" | ");
    ok("horario especial: el Flash del 24 termina a las 18 y el del 25 arranca a las 16", flash === "23 13:30-20:00 | 24 13:30-18:00 | 25 16:00-20:00 | 26 13:30-20:00", flash);
    const enero = diasFlash(op, new Date("2026-12-31T15:00:00Z"), 3).map((d) => d.fecha).join(",");
    ok("horario especial: el 1/1 no hay salidas y se pasa al 2", enero === "2026-12-31,2027-01-02", enero);
    const motos = opcionesMoto(op, [], new Date("2026-12-31T12:00:00Z")).slice(0, 3).map((o) => o.fecha + " " + o.hora).join(" | ");
    ok("horario especial: la moto del 31 hasta las 17 y después el 2/1", motos === "2026-12-31 15:00 | 2026-12-31 17:00 | 2027-01-02 15:00", motos);
  }

  // ── descuento por cantidad de la campaña: se cuentan las unidades de todo el pedido (NAVIDAD 028, Lucio 17/12) ──
  {
    const { operativoVigente, tramosPorCantidad } = require("../campania");
    const { cotizarProductos } = require("../precios");
    const vapes = "LISTA NAVIDAD\n\n❄️ _IGNITE V400 ICE 40K_\n1x $27.000\n2x ~$51.000~ _$48.000_\n4x ~$102.000~ _$92.000_\n6x ~$153.000~ _$130.000_";
    const thc = "LISTA THC NAVIDAD\n\n🔝 _CÁPSULAS 028 1ML — PREMIUM_\n1x $45.000\n2x ~$85.000~ _$80.000_\n4x ~$170.000~ _$153.000_\n6x ~$245.000~ _$208.000_";
    const navidad = (extra = {}) => operativoVigente({ ...LISTAS, stockNicotinaTexto: "", stockThcTexto: "",
      perfumesTexto: "PERFUMES\n\n✨ ECLAIRE — LATTAFA\n💰 $75.000",
      campania: { activa: true, nombre: "NAVIDAD 028", inicio: "2026-12-14T00:00", fin: "2026-12-28T23:59", descuentoPorCantidad: "2x 6%, 4x 10%, 6x 15%",
        preciosVapesTexto: vapes, preciosThcTexto: thc, ...extra } }, new Date("2026-12-17T15:00:00Z"));
    const cot = (op, items) => cotizarProductos(op, items.map(([producto, cantidad]) => ({ producto, cantidad })), { permitirSinSabor: true });
    ok("cantidad: lee los tramos del panel", JSON.stringify(tramosPorCantidad("2x 6%, 4x 10%, 6x 15%")) === JSON.stringify([{ desde: 6, off: 15 }, { desde: 4, off: 10 }, { desde: 2, off: 6 }]), tramosPorCantidad("2x 6%, 4x 10%, 6x 15%"));
    const op = navidad();
    const uno = cot(op, [["IGNITE V400 ICE 40K", 1]]);
    ok("cantidad: 1 unidad va al precio de lista, sin descuento", uno.subtotal === 27000 && uno.descuentoPorCantidad === null, uno);
    const dos = cot(op, [["IGNITE V400 ICE 40K", 2]]);
    ok("cantidad: 2 del mismo modelo pagan su renglón 2x", dos.subtotal === 48000 && dos.descuentoPorCantidad.off === 6, dos);
    const seis = cot(op, [["CÁPSULAS 028 1ML — PREMIUM", 6]]);
    ok("cantidad: nunca más caro que la lista (6 cápsulas, $208.000)", seis.subtotal === 208000, seis);
    const tres = cot(op, [["IGNITE V400 ICE 40K", 1], ["CÁPSULAS 028 1ML — PREMIUM", 1], ["ECLAIRE", 1]]);
    ok("cantidad: 1 vape + 1 THC + 1 perfume = 3 unidades, 6% off a cada uno", tres.subtotal === 25500 + 42500 + 70500 && tres.descuentoPorCantidad.unidades === 3, tres);
    const cuatro = cot(op, [["IGNITE V400 ICE 40K", 2], ["CÁPSULAS 028 1ML — PREMIUM", 2]]);
    ok("cantidad: 2 vapes + 2 cápsulas = 4 unidades, 10% sobre el tachado", cuatro.subtotal === 46000 + 76500 && cuatro.descuentoPorCantidad.off === 10, cuatro);
    const sinTramos = cot(navidad({ descuentoPorCantidad: "" }), [["IGNITE V400 ICE 40K", 1], ["CÁPSULAS 028 1ML — PREMIUM", 1]]);
    ok("cantidad: sin tramos en el panel, cada producto con su lista", sinTramos.subtotal === 72000 && sinTramos.descuentoPorCantidad === null, sinTramos);
    const terminada = cot(operativoVigente({ ...LISTAS, campania: { activa: true, nombre: "NAVIDAD 028", inicio: "2026-12-14T00:00", fin: "2026-12-28T23:59", descuentoPorCantidad: "2x 6%" } }, new Date("2026-12-29T15:00:00Z")), [["ECLAIRE", 1], ["ECLAIRE", 1]]);
    ok("cantidad: terminada la campaña no hay descuento", terminada.subtotal === 150000 && terminada.descuentoPorCantidad === null, terminada);
  }

  const fallas = resultados.filter((r) => !r.ok);
  for (const r of resultados) console.log(`${r.ok ? "OK  " : "FALLA"} - ${r.nombre}${r.ok ? "" : "\n        " + String(JSON.stringify(r.detalle)).slice(0, 600)}`);
  console.log(`\n${resultados.length - fallas.length}/${resultados.length} pasaron.`);
  process.exit(fallas.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
