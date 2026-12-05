/**
 * stock-escaneo.js — lo que se escanea al armar un pedido se descuenta solo de la lista de stock de
 * /operativo (la que leen el bot y la web de venta). Pedido de Marcos (01/12).
 *
 * Corre en el servidor cada vez que cambia un pedido, así funciona venga de donde venga el cambio:
 * - Se escanea o se corrige el escaneo (/pedidos o la Salida de /escaner con pedido) → se descuenta la diferencia.
 * - El pedido se cancela (desde /pedidos, Gestión o el bot) o se borra → vuelve lo que se había descontado.
 *   Si el renglón se había borrado por llegar a 0, se vuelve a poner con su texto de antes.
 * - Una Salida de /escaner SIN pedido (salidasDeposito nueva) → se descuenta una vez.
 *
 * Lo ya descontado queda en el propio pedido (stockEscaneo.aplicado), así volver a correr no descuenta dos
 * veces. Las reglas de la lista (borrar en 0, devolver, buscar el renglón) están en compartido/stockLista.mjs,
 * que también usa la web.
 *
 * Se engancha desde index.js.
 */
const { onDocumentWritten, onDocumentCreated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
const L = require("./compartido/stockLista.mjs");

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();
const OPERATIVO = () => db.collection("settings").doc("operativo");
const DESCUENTA_DESDE = "2026-12-02T11:00:00Z";

const claveItem = (it) => it.codigo || `${it.product}|${it.variant || ""}`;
const nombreItem = (it) => [it.product, it.variant && it.variant !== "Único" ? it.variant : ""].filter(Boolean).join(" ");

// Qué hay que tener descontado por este pedido: [{ ref, cantidad }], y lo escaneado que no está en la lista.
// `refs` son los renglones ya usados antes por cada ítem: se respetan aunque el renglón ya no esté (porque
// se terminó), así no se confunde «no está más» con «no era de la lista» y se devuelve de más.
function objetivoDe(op, pedido, codigos, refs = {}) {
  if (!pedido || pedido.estado === "cancelado") return { objetivo: [], sinRenglon: [], refs };
  const objetivo = [];
  const sinRenglon = [];
  const nuevas = { ...refs };
  for (const it of pedido.escaneoItems || []) {
    if (it.noDescuenta) continue;
    const cantidad = parseInt(it.cantidad) || 0;
    if (cantidad <= 0) continue;
    // THC no se descuenta (Marcos, 02/12): su lista se maneja a mano.
    if (L.esItemThc(op, it)) continue;
    const ref = it.operativo?.campo ? it.operativo : (refs[claveItem(it)] || L.refDeItem(op, it, codigos));
    if (ref?.campo === L.CAMPO_THC) continue;
    if (!ref) { sinRenglon.push(nombreItem(it)); continue; }
    nuevas[claveItem(it)] = ref;
    objetivo.push({ ref, cantidad });
  }
  return { objetivo, sinRenglon, refs: nuevas };
}

// Lo que cambia el resultado: si no cambió, no hace falta leer /operativo.
const firmaDe = (pedido) => JSON.stringify(!pedido || pedido.estado === "cancelado" ? [] :
  (pedido.escaneoItems || []).map((it) => [claveItem(it), parseInt(it.cantidad) || 0, it.operativo ? L.claveRef(it.operativo) : "", !!it.noDescuenta]));

async function codigosDe(items) {
  const ids = [...new Set((items || []).map((it) => it.codigo).filter(Boolean))];
  if (!ids.length) return {};
  const snaps = await db.getAll(...ids.map((id) => db.collection("codigosBarra").doc(String(id))));
  return Object.fromEntries(snaps.filter((s) => s.exists).map((s) => [s.id, s.data()]));
}

const resumenMovimientos = (movs) => (movs || []).map((m) => ({
  sabor: `${m.titulo || m.ref.modelo} · ${m.linea || m.ref.sabor}`.replace(/\s*\(\d+\)\s*$/, ""),
  delta: m.delta, estado: m.estado, ...(m.faltaron ? { faltaron: m.faltaron } : {}),
}));

exports.onPedidoStockEscaneo = onDocumentWritten("pedidos/{id}", async (event) => {
  const antes = event.data.before && event.data.before.exists ? event.data.before.data() : null;
  const despues = event.data.after && event.data.after.exists ? event.data.after.data() : null;
  const previo = (despues || antes || {}).stockEscaneo || {};
  const firma = firmaDe(despues);
  if (firma === (previo.firma || "[]")) return; // nada que descontar ni devolver
  // Lo escaneado antes de que existiera esto (un pedido de octubre) no se descuenta.
  if (!previo.firma && String((despues || antes || {}).escaneadoAt || "") < DESCUENTA_DESDE) return;
  const ref = event.data.after.ref;
  const codigos = await codigosDe([...(despues?.escaneoItems || [])]);

  await db.runTransaction(async (tx) => {
    const opSnap = await tx.get(OPERATIVO());
    const pedSnap = despues ? await tx.get(ref) : null;
    const pedido = pedSnap && pedSnap.exists ? pedSnap.data() : null;
    const yaHecho = (pedido || antes || {}).stockEscaneo || {};
    if (pedido && firmaDe(pedido) === (yaHecho.firma || "[]")) return; // otra corrida ya lo hizo
    const op = opSnap.exists ? opSnap.data() : {};
    const { objetivo, sinRenglon, refs } = objetivoDe(op, pedido, codigos, yaHecho.refs || {});
    const { cambios, aplicado, movimientos } = L.sincronizarStock(op, yaHecho.aplicado || [], objetivo);
    const ahora = new Date().toISOString();
    if (Object.keys(cambios).length) tx.set(OPERATIVO(), { ...cambios, stockEscaneoEn: ahora }, { merge: true });
    if (pedido) {
      tx.update(ref, { stockEscaneo: {
        firma: firmaDe(pedido), aplicado, refs, sinRenglon,
        movimientos: movimientos.length ? resumenMovimientos(movimientos) : (yaHecho.movimientos || []),
        en: ahora,
      } });
    }
    if (movimientos.length) console.log("[stock-escaneo]", event.params.id, JSON.stringify(resumenMovimientos(movimientos)));
  });
});

// Salida de /escaner sin pedido (por ejemplo un mayorista): se descuenta una vez. Las que tienen pedido
// las cuenta el pedido (onPedidoStockEscaneo), incluidas las `pedido_<id>` del escaneo de /pedidos.
exports.onSalidaDepositoStock = onDocumentCreated("salidasDeposito/{id}", async (event) => {
  const salida = event.data && event.data.data();
  if (!salida || salida.pedidoId || !(salida.items || []).length) return;
  const codigos = await codigosDe(salida.items);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(event.data.ref);
    if (snap.data().stockEscaneo) return;
    const opSnap = await tx.get(OPERATIVO());
    const op = opSnap.exists ? opSnap.data() : {};
    const { objetivo, sinRenglon } = objetivoDe(op, { estado: "salida", escaneoItems: salida.items }, codigos);
    const { cambios, aplicado, movimientos } = L.sincronizarStock(op, [], objetivo);
    const ahora = new Date().toISOString();
    if (Object.keys(cambios).length) tx.set(OPERATIVO(), { ...cambios, stockEscaneoEn: ahora }, { merge: true });
    tx.update(event.data.ref, { stockEscaneo: { aplicado, sinRenglon, movimientos: resumenMovimientos(movimientos), en: ahora } });
  });
});

exports._objetivoDe = objetivoDe;
exports._firmaDe = firmaDe;
