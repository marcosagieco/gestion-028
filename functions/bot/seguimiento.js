// Seguimiento: el pedido en curso de un cliente, explicado para que el agente no tenga que deducir si
// salió o no, y si todavía se puede cambiar.
"use strict";

const { db } = require("./firebase");
const { normalizarTelefono } = require("./texto");
const { fechaBA } = require("./salidas");

const DIA = 86400000;
const instante = (v) => (v?.toMillis ? v.toMillis() : typeof v === "number" ? v : Date.parse(v || ""));

// Un pedido es "en curso" si no está cerrado y sale hoy o más adelante, o si se movió hace poco
// (un día; cuatro para el correo). Uno viejo que quedó pendiente en el sistema no es el de ahora.
function esPedidoEnCurso(p, ahora = Date.now()) {
  if (!p || !["pendiente", "armado"].includes(p.estado) || p.entregadoEn || p.canceladoAt || p.finalizadoAt) return false;
  const fecha = String(p.fechaSalida || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha) && fecha >= fechaBA(new Date(ahora))) return true;
  const actividad = Math.max(...[p.createdAt, p.armadoAt].map(instante).filter(Number.isFinite));
  const ventana = p.datosCorreo || p.tipoEnvio === "correo" ? 4 * DIA : DIA;
  return Number.isFinite(actividad) && actividad <= ahora + 5 * 60000 && ahora - actividad <= ventana;
}

// Pagado: con un comprobante o con plata ya recibida (también la mitad de «mitad y mitad»).
const estaPagado = (p) => Number(p?.montoPagado) > 0 || !!p?.comprobante;

// «No hay stock» (sinstock.js): lo que el depósito marcó que falta, mientras no se resuelva. Así el bot lo
// sabe en la conversación aunque el aviso ya haya salido.
const nombreFaltante = (f) => `${Number(f.cantidad) > 1 ? `${f.cantidad}x ` : ""}${f.producto}${f.variante ? ` ${f.variante}` : ""}`;
const sinStockActivo = (p) => p?.sinStock && !p.sinStock.resueltoEn && (p.sinStock.faltantes || []).length
  ? { faltantes: p.sinStock.faltantes.map(nombreFaltante), nota: p.sinStock.nota || "", avisadoAlCliente: p.avisoSinStock === "enviado" }
  : null;

// Si el cliente puede cambiar el pedido, o qué pasa si lo pide. Reglas de Lucio: solo se deriva si ya está
// armado Y pagado (27/11). Pagado sin armar, el bot lo cambia (si sube el total, el cliente transfiere la
// diferencia; si baja, queda anotado para devolverle): caso Melia (conv. 3058), pagó y quería sumar un vape y se
// derivó al pedo. Armado sin pagar, el bot lo cambia y vuelve a pendiente con aviso al equipo (18/11).
// Con la hora de salida cumplida ya no se cambia nada.
function restriccionCambio(pedido, ahora = Date.now()) {
  if (!pedido) return { permitido: false, derivar: false, mensaje: "No figura un pedido para modificar." };
  if (!["pendiente", "armado"].includes(pedido.estado)) {
    return { permitido: false, derivar: false, bloqueadoSalida: true, motivo: "ya_salio", mensaje: "el pedido ya salió o se entregó; ya no se puede modificar" };
  }
  const salida = Date.parse(`${pedido.fechaSalida || ""}T${pedido.horaSalida || ""}:00-03:00`);
  if (pedido.estado === "armado" && Number.isFinite(salida) && ahora >= salida) {
    return { permitido: false, derivar: false, bloqueadoSalida: true, motivo: "salida_cerrada", mensaje: "tu pedido ya está armado y llegó la hora de salida; ya no podemos modificarlo" };
  }
  // Excepción: si el depósito marcó que falta stock (sinstock.js), el bot cambia ese producto por otro aunque
  // esté armado y pagado (Marcos 27/11). Si el nuevo cuesta más, agentPedido pide la diferencia; si cuesta menos,
  // queda anotado lo pagado de más. Con el cambio de productos el faltante queda resuelto y vuelve la regla de siempre.
  if (estaPagado(pedido) && sinStockActivo(pedido)) {
    return { permitido: true, derivar: false, pagado: true, porSinStock: true, armado: pedido.estado === "armado",
      mensaje: "Falta stock: cambiá ese producto por el que elija el cliente aunque el pedido esté pagado. Si el nuevo cuesta más, pedile la diferencia; si cuesta menos, queda anotado lo que pagó de más." };
  }
  if (pedido.estado === "armado" && estaPagado(pedido)) {
    return { permitido: false, derivar: true, armado: true, pagado: true, motivo: "cambio_de_pedido_pagado", mensaje: "El pedido ya está pagado y el depósito ya lo armó: los cambios los hace el equipo. Derivá con el motivo cambio_de_pedido_pagado y contale al cliente qué quiere cambiar en el resumen." };
  }
  return { permitido: true, derivar: false, armado: pedido.estado === "armado", pagado: estaPagado(pedido) };
}

// Hay tres repartos (tarde, tarde-noche y noche) y cada uno tiene su recorrido: se mira el del reparto de ESTE
// pedido, si no a un cliente del segundo se le diría que salió solo porque salió el primero. Los
// documentos salen de src/reparto/repartidores.js.
const DOC_RECORRIDO = { moto1: "activo", moto2: "activo_moto2", moto3: "activo_moto3" };
// A qué reparto va el pedido: la misma regla que el panel (repartidores.js, repartidorDe). Uno de la salida de
// las 20:00 que quedó en moto2 sin que nadie lo eligiera va a la moto de la noche.
function repartidorDe(pedido) {
  if (pedido?.tandaSalida === "tercera" && pedido?.repartidor === "moto2" && !pedido?.turnoManual) return "moto3";
  return DOC_RECORRIDO[pedido?.repartidor] ? pedido.repartidor : "moto1";
}
async function repartoEnLaCalle(pedido, ahora = Date.now()) {
  const doc = await db.collection("recorridos").doc(DOC_RECORRIDO[repartidorDe(pedido)]).get();
  const r = doc.exists ? doc.data() : null;
  if (!r || r.estado !== "en_calle" || !Number.isFinite(instante(r.salidaEn))) return false;
  const fecha = fechaBA(new Date(instante(r.salidaEn)));
  return fecha === fechaBA(new Date(ahora)) && (!pedido.fechaSalida || pedido.fechaSalida === fecha);
}

// Con la moto en la calle: cuántas entregas tiene antes que la de este pedido, en el orden del recorrido que ve
// el repartidor (RepartoMoto.jsx: los armados de moto de su reparto, sin los pasados a otro día, por
// ordenRecorrido). Lucio (10/12): «faltan dos direcciones para la tuya», «es la siguiente». null si el pedido
// todavía no tiene lugar en el recorrido. Nunca se dice a dónde van las otras.
async function lugarEnElRecorrido(pedido, ahora = Date.now()) {
  if (pedido.ordenRecorrido == null) return null;
  const hoy = fechaBA(new Date(ahora));
  const rep = repartidorDe(pedido);
  const snap = await db.collection("pedidos").where("estado", "==", "armado").get();
  const paradas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => p.tipoEnvio === "moto" && p.direccion && !(/^\d{4}-\d{2}-\d{2}$/.test(p.programadoPara || "") && p.programadoPara > hoy)
      && repartidorDe(p) === rep)
    .sort((a, b) => (a.ordenRecorrido ?? 999) - (b.ordenRecorrido ?? 999));
  const i = paradas.findIndex((p) => p.id === pedido.id);
  if (i < 0) return null;
  return { entregasAntes: i, esLaSiguiente: i === 0, entregasPendientes: paradas.length,
    texto: i === 0 ? "la moto va ahora a su dirección: es la próxima entrega" : `faltan ${i} ${i === 1 ? "entrega" : "entregas"} antes de la suya` };
}

const ESTADOS = {
  pendiente: "el pedido está registrado y pendiente de armado; todavía no figura como despachado",
  armado: "el pedido está armado, pero todavía no figura como entregado ni tiene seguimiento cargado",
  armadoEnLaCalle: "el pedido está armado y el reparto ya está en la calle; no hay una hora exacta ni seguimiento individual cargado",
};

// El pedido en curso del teléfono, o null. Los pedidos manuales viejos no tienen teléfono
// estructurado y, por seguridad, no se adivinan leyendo texto libre.
async function pedidoEnCurso(telefono) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  const snap = await db.collection("pedidos").where("telefono", "==", tel).get();
  const pedido = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (instante(b.createdAt) || 0) - (instante(a.createdAt) || 0))
    .find((p) => esPedidoEnCurso(p));
  if (!pedido) return null;
  const tipoEnvio = pedido.datosCorreo ? "correo" : pedido.tipoEnvio;
  const enLaCalle = tipoEnvio === "moto" && pedido.estado === "armado" && await repartoEnLaCalle(pedido);
  const recorrido = enLaCalle ? await lugarEnElRecorrido(pedido) : null;
  return {
    id: pedido.id,
    estado: pedido.estado,
    tipoEnvio: tipoEnvio || null,
    descripcion: enLaCalle ? ESTADOS.armadoEnLaCalle : ESTADOS[pedido.estado],
    fechaSalida: pedido.fechaSalida || null,
    horaSalida: pedido.horaSalida || null,
    puedeAfirmarEnCamino: enLaCalle,
    // Con la moto en la calle: { entregasAntes, esLaSiguiente, entregasPendientes, texto } o null.
    recorrido,
    pagado: estaPagado(pedido),
    sinStock: sinStockActivo(pedido),
    puedeModificar: pedido.origen === "bot_n8n" && restriccionCambio(pedido).permitido,
    cambio: restriccionCambio(pedido),
    detalle: pedido.origen === "bot_n8n" ? {
      cliente: pedido.cliente, direccion: pedido.direccion, items: pedido.items, total: pedido.total,
      medioPago: pedido.medioPago, mayorista: pedido.mayorista || false, datosCorreo: pedido.datosCorreo, envioSeguro: pedido.envioSeguro,
    } : null,
  };
}

// La memoria del cliente (Lucio, 05/12): su última compra entregada, para que el bot no le vuelva a preguntar
// todo («¿te lo mando a la misma dirección?», «lo mismo que la última vez»). Solo pedidos del bot (son los que
// tienen productos y dirección cargados por separado), entregados o finalizados, nunca cancelados ni el que
// está en curso. null si nunca compró por acá.
const fechaCorta = (iso) => { const f = fechaBA(new Date(instante(iso))); return f.slice(8, 10) + "/" + f.slice(5, 7) + "/" + f.slice(0, 4); };
async function ultimaCompra(telefono, ahora = Date.now()) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  const snap = await db.collection("pedidos").where("telefono", "==", tel).get();
  const compras = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .filter((p) => p.estado !== "cancelado" && !p.canceladoAt && !esPedidoEnCurso(p, ahora)
      && (p.finalizadoAt || p.entregadoEn || ["entregado", "finalizado"].includes(p.estado))
      && Array.isArray(p.items) && p.items.length)
    .sort((a, b) => (instante(b.createdAt) || 0) - (instante(a.createdAt) || 0));
  const p = compras[0];
  if (!p) return null;
  const tipoEnvio = p.datosCorreo ? "correo" : p.tipoEnvio || null;
  return {
    fecha: fechaCorta(p.createdAt),
    haceDias: Math.max(0, Math.floor((ahora - (instante(p.createdAt) || ahora)) / DIA)),
    compras: compras.length,
    items: p.items.map((i) => ({ producto: i.producto, variante: i.variante || "", cantidad: Number(i.cantidad) || 1 })),
    tipoEnvio,
    direccion: tipoEnvio === "moto" || tipoEnvio === "uber" ? { texto: p.direccion?.texto || "", referencias: p.direccion?.referencias || "" } : null,
    datosCorreo: tipoEnvio === "correo" ? p.datosCorreo || null : null,
    medioPago: p.medioPago || null,
    cliente: p.cliente || null,
    total: typeof p.total === "number" ? p.total : null,
  };
}

module.exports = { esPedidoEnCurso, estaPagado, restriccionCambio, pedidoEnCurso, ultimaCompra, nombreFaltante, sinStockActivo };
