// Carritos abandonados de la web (028import.com, 03/12). La web avisa el carrito apenas el cliente deja su
// WhatsApp en el checkout; si en una hora no hizo el pedido, el bot le escribe UNA vez para retomarlo.
// Mismo camino que el aviso del Uber y el de «No hay stock»: el backend no llama al n8n, el n8n consulta.
//
// Reglas para que WhatsApp no bloquee el número del bot (escribirle a alguien que no escribió primero es
// lo más riesgoso con WAHA). No se cambian sin hablarlo:
//   - un solo mensaje por carrito, nunca un segundo (el GET lo reserva antes de mandarlo: si algo falla
//     en el medio, queda como falla y no se reintenta)
//   - solo dentro de las 24 horas, a partir de una hora sin novedades del carrito
//   - nunca de noche: de 10 a 21 (hora de Buenos Aires); lo de la noche sale a la mañana
//   - tope de mensajes por día (settings/operativo.carritosTopeDiario, 15 si no está)
//   - el mismo teléfono no recibe otro de estos mensajes en 7 días
//   - el texto cambia de un cliente a otro
//   - no se le escribe si ya hizo un pedido o tiene uno en curso; si está hablando con el bot, lo descarta n8n
//
// carritos_web/{id}: { carritoIdWeb, telefono, nombre, items: [{ producto, variante, cantidad, precio }],
//   total, link, creadoEn, actualizadoEn, estado, motivo?, reservadoEn?, avisadoEn?, conversacion?,
//   pedidoId?, totalPedido?, recuperadoEn? }
// estado: abierto → enviando → avisado → recuperado
//         abierto → confirmado (hizo el pedido solo) | descartado (motivo) | vencido
//         enviando → falla (no salió: no se reintenta)
"use strict";

const functions = require("firebase-functions");
const { db } = require("./firebase");
const { conClave, rechazar } = require("./http");
const { normalizarTelefono, hashCorto, pesos } = require("./texto");
const { horaBuenosAires } = require("./salidas");
const { leerOperativo } = require("./campania");
const { esPedidoEnCurso } = require("./seguimiento");

const COLECCION = "carritos_web";
const HORA = 3600000;
const ESPERA_MS = 1 * HORA;           // sin novedades del carrito por una hora = abandonado
const VENTANA_MS = 24 * HORA;         // después de 24 horas ya no se le escribe
const SIN_CONFIRMAR_MS = 1 * HORA;    // un «enviando» sin respuesta de n8n queda como falla
const REPETIR_MS = 7 * 24 * HORA;     // el mismo teléfono, a lo sumo un mensaje cada 7 días
const RECUPERA_MS = 72 * HORA;        // un pedido hasta 3 días después del mensaje cuenta como recuperado
const HORA_DESDE = 10 * 60;
const HORA_HASTA = 21 * 60;
const TOPE_DIARIO = 15;
const MAX_ITEMS = 30;
const LINK_WEB = /^https:\/\/(www\.)?028import\.com(\/|$)/;

// La hora de ahora (los tests la congelan con conHora).
let reloj = () => new Date();
const fecha = (v) => Date.parse(v || "") || 0;
const topeDiario = (op) => (Number(op?.carritosTopeDiario) > 0 ? Math.floor(Number(op.carritosTopeDiario)) : TOPE_DIARIO);
const dentroDelHorario = (ahora) => { const m = horaBuenosAires(ahora).minutos; return m >= HORA_DESDE && m < HORA_HASTA; };
const primerNombre = (n) => String(n || "").trim().split(/\s+/)[0].replace(/[^\p{L}'-]/gu, "").slice(0, 20);

// Un celular argentino (549 + 10 dígitos) o null: a un fijo o un número de otro país no se le escribe.
function celular(valor) {
  const tel = normalizarTelefono(valor);
  return /^549\d{10}$/.test(tel) ? tel : null;
}

// Lo que manda la web, limpio. { carrito } o { error }.
function leerCarrito(b) {
  const carritoIdWeb = String(b?.carritoId || "").trim().slice(0, 100);
  if (!carritoIdWeb) return { error: "falta carritoId" };
  const telefono = celular(b.telefono);
  if (!telefono) return { error: "el teléfono no es un celular argentino" };
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, MAX_ITEMS).map((it) => ({
    producto: String(it?.producto || it?.nombre || it?.name || "").trim().slice(0, 120),
    variante: String(it?.variante || it?.sabor || "").trim().slice(0, 80),
    cantidad: Math.max(1, Math.min(99, Math.floor(Number(it?.cantidad ?? it?.qty) || 1))),
    precio: Number(it?.precio ?? it?.price) > 0 ? Number(it?.precio ?? it?.price) : null,
  })).filter((it) => it.producto);
  if (!items.length) return { error: "el carrito no tiene productos" };
  const link = String(b.link || "").trim();
  return { carrito: {
    carritoIdWeb, telefono, items,
    nombre: String(b.nombre || "").trim().slice(0, 60),
    total: Number(b.total) > 0 ? Math.round(Number(b.total)) : null,
    // Solo un link de la web: el mensaje sale desde el número del bot.
    link: LINK_WEB.test(link) ? link.slice(0, 300) : null,
  } };
}

// POST /carritoWeb (lo llama el servidor de la web con el header X-Web-Key, no el navegador: con la clave a
// la vista cualquiera podría hacer que el bot le escriba a cualquier número).
// { carritoId, telefono, nombre, items: [{ producto, variante, cantidad, precio }], total, link, confirmado? }
// Se llama cada vez que cambia el carrito con el WhatsApp ya cargado, y con confirmado: true al terminar.
const carritoWeb = functions.https.onRequest(async (req, res) => {
  const clave = process.env.WEB_CARRITO_KEY || "";
  if (!clave || req.get("X-Web-Key") !== clave) return res.status(401).json({ ok: false, error: "no autorizado" });
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "solo POST" });
  try {
    const { carrito, error } = leerCarrito(req.body || {});
    if (error) return rechazar(res, error);
    const ref = db.collection(COLECCION).doc(hashCorto(carrito.carritoIdWeb));
    const actual = await ref.get();
    const ahora = reloj().toISOString();
    const previo = actual.exists ? actual.data() : null;
    // Lo que ya se avisó, se recuperó o se descartó no vuelve atrás: solo un carrito abierto se actualiza.
    if (previo && previo.estado !== "abierto") return res.json({ ok: true, estado: previo.estado });
    const estado = req.body.confirmado === true ? "confirmado" : "abierto";
    await ref.set({ ...(previo || { creadoEn: ahora }), ...carrito, actualizadoEn: ahora, estado,
      ...(estado === "confirmado" ? { motivo: "confirmo_en_la_web" } : {}) });
    res.json({ ok: true, estado });
  } catch (e) {
    console.error("[carritoWeb]", e);
    res.status(500).json({ ok: false, error: "error interno" });
  }
});

// Los mensajes: cambian de un cliente a otro (WhatsApp mira los textos repetidos).
const MENSAJES = [
  (c) => `Hola${c.nombre ? ` ${c.nombre}` : ""}! 👋 Vimos que dejaste armado un pedido en la web:\n\n${c.lista}${c.total}\n\n¿Te lo terminamos de armar por acá?${c.link ? ` Si preferís, lo retomás desde este link: ${c.link}` : ""}`,
  (c) => `¡Hola${c.nombre ? ` ${c.nombre}` : ""}! Te quedó un carrito sin terminar en 028import.com:\n\n${c.lista}\n\nSi te surgió alguna duda con el envío o el pago, escribinos y lo resolvemos.${c.link ? `\nTu carrito: ${c.link}` : ""}`,
  (c) => `Hola${c.nombre ? ` ${c.nombre}` : ""}, ¿cómo va? Quedó guardado tu pedido de la web:\n\n${c.lista}${c.total}\n\nSi lo querés, respondé este mensaje y te lo cerramos por acá 🙌`,
  (c) => `Hola${c.nombre ? ` ${c.nombre}` : ""}! Te escribimos de 028 Import por el pedido que empezaste en la web:\n\n${c.lista}\n\n¿Seguís con ganas? ${c.link ? `Lo podés retomar acá: ${c.link} o confirmarlo` : "Confirmalo"} respondiendo este mensaje.`,
];
function mensajeDe(carrito, id) {
  const lista = carrito.items.map((it) => `• ${it.cantidad}x ${it.producto}${it.variante ? ` - ${it.variante}` : ""}`).join("\n");
  const datos = { nombre: primerNombre(carrito.nombre), lista, total: carrito.total ? `\nTotal: ${pesos(carrito.total)}` : "", link: carrito.link };
  return MENSAJES[parseInt(hashCorto(id).slice(0, 8), 16) % MENSAJES.length](datos);
}

// Qué pasa con cada carrito ahora (sin tocar nada): la regla entera, para probarla sola.
// carritos: [{ id, ...datos }] de todos los estados; pedidosPorTel: { telefono: [pedidos] }.
// Devuelve { avisar: [{ id, mensaje }], cambios: [{ id, estado, motivo }] }.
function decidir(carritos, pedidosPorTel, { ahora = new Date(), tope = TOPE_DIARIO } = {}) {
  const t = ahora.getTime();
  const hoy = horaBuenosAires(ahora).fecha;
  const cambios = [];
  const cambiar = (c, estado, motivo) => { cambios.push({ id: c.id, estado, motivo }); c.estado = estado; };

  for (const c of carritos) {
    if (c.estado === "enviando" && t - fecha(c.reservadoEn) > SIN_CONFIRMAR_MS) cambiar(c, "falla", "n8n_no_confirmo");
  }
  const enviadosHoy = carritos.filter((c) => ["enviando", "avisado", "recuperado"].includes(c.estado) && c.reservadoEn
    && horaBuenosAires(new Date(fecha(c.reservadoEn))).fecha === hoy).length;
  // El último mensaje a cada teléfono (de cualquier carrito).
  const ultimoAviso = {};
  for (const c of carritos) {
    if (!c.reservadoEn) continue;
    ultimoAviso[c.telefono] = Math.max(ultimoAviso[c.telefono] || 0, fecha(c.reservadoEn));
  }

  const abiertos = carritos.filter((c) => c.estado === "abierto").sort((a, b) => fecha(a.actualizadoEn) - fecha(b.actualizadoEn));
  const masNuevo = {};
  for (const c of abiertos) masNuevo[c.telefono] = c.id;
  const avisar = [];
  for (const c of abiertos) {
    const quieto = t - fecha(c.actualizadoEn);
    const pedidos = pedidosPorTel[c.telefono] || [];
    if (pedidos.some((p) => fecha(p.createdAt) >= fecha(c.creadoEn))) { cambiar(c, "confirmado", "hizo_el_pedido"); continue; }
    if (quieto > VENTANA_MS) { cambiar(c, "vencido", "pasaron_24_horas"); continue; }
    if (masNuevo[c.telefono] !== c.id) { cambiar(c, "descartado", "tiene_otro_carrito_mas_nuevo"); continue; }
    if (quieto < ESPERA_MS || !dentroDelHorario(ahora)) continue;
    if (pedidos.some((p) => esPedidoEnCurso(p))) { cambiar(c, "descartado", "tiene_un_pedido_en_curso"); continue; }
    if (ultimoAviso[c.telefono] && t - ultimoAviso[c.telefono] < REPETIR_MS) { cambiar(c, "descartado", "ya_se_le_escribio_esta_semana"); continue; }
    if (enviadosHoy + avisar.length >= tope) continue; // se llegó al tope: espera a mañana (si sigue dentro de las 24 horas)
    avisar.push({ id: c.id, mensaje: mensajeDe(c, c.id) });
    ultimoAviso[c.telefono] = t;
  }
  return { avisar, cambios };
}

// GET /agentCarritosAbandonados — los carritos a los que hay que escribirles ahora, ya reservados («enviando»):
// n8n tiene que confirmar cada uno con el POST. Uno que no confirma en una hora queda como falla.
// POST /agentCarritosAbandonados { carritoId, conversacion } — salió el mensaje.
// POST { carritoId, descartar: "hablando_con_el_bot" | "no_salio" } — no se mandó (no se reintenta).
const agentCarritosAbandonados = conClave(async (req, res) => {
  const ahora = reloj();
  if (req.method === "POST") {
    const id = String(req.body?.carritoId || "").trim();
    if (!id) return rechazar(res, "falta el carritoId");
    const ref = db.collection(COLECCION).doc(id);
    const actual = await ref.get();
    if (!actual.exists || actual.data().estado !== "enviando") return res.json({ ok: true, marcado: false });
    const descartar = String(req.body.descartar || "").trim();
    await ref.update(descartar
      ? { estado: descartar === "no_salio" ? "falla" : "descartado", motivo: descartar.slice(0, 40) }
      : { estado: "avisado", avisadoEn: ahora.toISOString(), conversacion: String(req.body.conversacion || "") || null });
    return res.json({ ok: true, marcado: true });
  }

  const snap = await db.collection(COLECCION).get();
  const carritos = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    // Los cerrados hace más de una semana ya no cuentan para nada.
    .filter((c) => ["abierto", "enviando"].includes(c.estado) || ahora.getTime() - fecha(c.reservadoEn || c.actualizadoEn) < REPETIR_MS);
  const telefonos = [...new Set(carritos.filter((c) => c.estado === "abierto").map((c) => c.telefono))];
  const pedidosPorTel = {};
  for (const tel of telefonos) {
    const s = await db.collection("pedidos").where("telefono", "==", tel).get();
    pedidosPorTel[tel] = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const op = await leerOperativo();
  const { avisar, cambios } = decidir(carritos, pedidosPorTel, { ahora, tope: topeDiario(op) });
  for (const c of cambios) await db.collection(COLECCION).doc(c.id).update({ estado: c.estado, motivo: c.motivo });
  const reservadoEn = ahora.toISOString();
  const avisos = [];
  for (const a of avisar) {
    await db.collection(COLECCION).doc(a.id).update({ estado: "enviando", reservadoEn, mensaje: a.mensaje });
    const c = carritos.find((x) => x.id === a.id);
    avisos.push({ carritoId: a.id, telefono: c.telefono, nombre: c.nombre || "", desde: c.creadoEn, mensaje: a.mensaje });
  }
  res.json({ ok: true, avisos });
});

// Al cargar un pedido nuevo (pedidos.js): si se le había escrito por un carrito, queda recuperado; si el
// carrito estaba abierto, lo hizo solo y ya no se le escribe.
async function carritoAlCargarPedido(telefono, pedidoId, total) {
  const snap = await db.collection(COLECCION).where("telefono", "==", telefono).get();
  const ahora = reloj();
  for (const d of snap.docs) {
    const c = d.data();
    const ref = db.collection(COLECCION).doc(d.id);
    if (c.estado === "avisado" && ahora.getTime() - fecha(c.avisadoEn) < RECUPERA_MS) {
      await ref.update({ estado: "recuperado", pedidoId, totalPedido: Number(total) || null, recuperadoEn: ahora.toISOString() });
    } else if (c.estado === "abierto") {
      await ref.update({ estado: "confirmado", motivo: "hizo_el_pedido", pedidoId });
    }
  }
}

// Para el CONTEXTO del agente: el carrito por el que se le escribió (si fue en los últimos 3 días y no compró).
async function carritoDelCliente(telefono) {
  const tel = normalizarTelefono(telefono);
  if (!tel) return null;
  const snap = await db.collection(COLECCION).where("telefono", "==", tel).get();
  const c = snap.docs.map((d) => d.data())
    .filter((x) => x.estado === "avisado" && reloj().getTime() - fecha(x.avisadoEn) < RECUPERA_MS)
    .sort((a, b) => fecha(b.avisadoEn) - fecha(a.avisadoEn))[0];
  if (!c) return null;
  return { items: c.items, total: c.total, totalTexto: c.total ? pesos(c.total) : null, avisadoEn: c.avisadoEn };
}

module.exports = { carritoWeb, agentCarritosAbandonados, carritoAlCargarPedido, carritoDelCliente, decidir, leerCarrito, mensajeDe };
