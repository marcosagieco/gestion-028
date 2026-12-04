// Tests de los carritos abandonados de la web (carritos.js), con los dobles de ./dobles.js.
// Correr: node functions/bot/test/carritos.test.js
"use strict";
process.env.WEB_CARRITO_KEY = "clave-web-test";
const { api, store, LISTAS, llamar, pedido, conHora, ok, resultados } = require("./dobles");
const { decidir, mensajeDe } = require("../carritos");

const WEB = { "X-Web-Key": "clave-web-test" };
const TEL = "5491158696086";
const H = 3600000;
const carrito = (extra) => ({ carritoId: "web-1", telefono: "+54 9 11 5869-6086", nombre: "Uma Bach",
  items: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 2, precio: 24500 }], total: 49000,
  link: "https://028import.com/carrito?c=abc", ...extra });
const mandar = (body, headers = WEB) => llamar(api.carritoWeb, { method: "POST", body, headers });
const delCarrito = (idWeb) => Object.entries(store).find(([k, v]) => k.startsWith("carritos_web/") && v.carritoIdWeb === idWeb);

async function main() {
  store["settings/operativo"] = { ...LISTAS, aliasActivo: "alias3" };

  // ── lo que manda la web ──
  {
    const r = await mandar(carrito(), {});
    ok("web: sin X-Web-Key -> 401", r.status === 401, r.body);
    const r2 = await mandar(carrito(), { "X-Agent-Key": "clave-test" });
    ok("web: la clave del agente no sirve para la web", r2.status === 401, r2.body);
    const r3 = await mandar(carrito({ telefono: "011 4567-8901" }));
    ok("web: un fijo no se guarda (no se le puede escribir)", r3.status === 400, r3.body);
    const r4 = await mandar(carrito({ items: [] }));
    ok("web: un carrito sin productos no se guarda", r4.status === 400, r4.body);
  }
  await conHora("2026-12-03T12:00", async () => {
    const r = await mandar(carrito({ link: "https://otra-pagina.com/estafa" }));
    const [, c] = delCarrito("web-1");
    ok("web: se guarda abierto, con el celular normalizado", r.body.estado === "abierto" && c.telefono === TEL, { r: r.body, c });
    ok("web: un link que no es de la web se descarta (el mensaje sale del número del bot)", c.link === null, c);
  });
  await conHora("2026-12-03T12:10", async () => {
    await mandar(carrito({ items: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 3 }], total: 73500 }));
    const [, c] = delCarrito("web-1");
    ok("web: un cambio del carrito lo actualiza (y corre la hora)", c.items[0].cantidad === 3 && c.actualizadoEn.includes("15:10") && c.creadoEn.includes("15:00"), c);
  });

  // ── la regla ──
  const base = (extra) => ({ id: "c1", telefono: TEL, nombre: "Uma", estado: "abierto", items: [{ producto: "Elfbar Ice King", cantidad: 1 }],
    total: 26000, creadoEn: "2026-12-03T14:00:00Z", actualizadoEn: "2026-12-03T14:00:00Z", ...extra });
  const a = (iso) => new Date(iso + "-03:00");
  {
    let d = decidir([base()], {}, { ahora: a("2026-12-03T11:30") });
    ok("regla: antes de una hora no se le escribe", !d.avisar.length && !d.cambios.length, d);
    d = decidir([base()], {}, { ahora: a("2026-12-03T12:01") });
    ok("regla: a la hora sin novedades, se le escribe", d.avisar.length === 1 && /Elfbar Ice King/.test(d.avisar[0].mensaje), d);
    d = decidir([base({ actualizadoEn: "2026-12-04T01:30:00Z" })], {}, { ahora: a("2026-12-03T23:30") });
    ok("regla: de noche no (abandonó 22:30, a las 23:30 espera)", !d.avisar.length && !d.cambios.length, d);
    d = decidir([base({ actualizadoEn: "2026-12-04T01:30:00Z" })], {}, { ahora: a("2026-12-04T09:55") });
    ok("regla: a las 9:55 todavía no", !d.avisar.length, d);
    d = decidir([base({ actualizadoEn: "2026-12-04T01:30:00Z" })], {}, { ahora: a("2026-12-04T10:00") });
    ok("regla: a las 10 sale el de la noche", d.avisar.length === 1, d);
    d = decidir([base()], {}, { ahora: a("2026-12-04T11:10") });
    ok("regla: pasadas 24 horas queda vencido", !d.avisar.length && d.cambios[0]?.estado === "vencido", d);
    d = decidir([base()], { [TEL]: [{ createdAt: "2026-12-03T14:20:00Z", estado: "pendiente" }] }, { ahora: a("2026-12-03T12:30") });
    ok("regla: si hizo el pedido, el carrito queda confirmado y no se le escribe", !d.avisar.length && d.cambios[0]?.estado === "confirmado", d);
    d = decidir([base()], { [TEL]: [{ createdAt: "2026-12-02T14:00:00Z", estado: "armado", fechaSalida: "2099-01-01" }] }, { ahora: a("2026-12-03T12:30") });
    ok("regla: con un pedido en curso (de antes) tampoco", !d.avisar.length && d.cambios[0]?.motivo === "tiene_un_pedido_en_curso", d);
    d = decidir([base(), base({ id: "c2", creadoEn: "2026-12-03T14:05:00Z", actualizadoEn: "2026-12-03T14:05:00Z" })], {}, { ahora: a("2026-12-03T12:30") });
    ok("regla: dos carritos del mismo teléfono, un solo mensaje (el más nuevo)", d.avisar.length === 1 && d.avisar[0].id === "c2" && d.cambios[0]?.id === "c1", d);
    d = decidir([base(), base({ id: "viejo", estado: "avisado", reservadoEn: "2026-11-30T15:00:00Z", avisadoEn: "2026-11-30T15:00:00Z" })], {}, { ahora: a("2026-12-03T12:30") });
    ok("regla: el mismo teléfono no recibe otro en 7 días", !d.avisar.length && d.cambios[0]?.motivo === "ya_se_le_escribio_esta_semana", d);
    d = decidir([base(), base({ id: "viejo", estado: "avisado", reservadoEn: "2026-11-25T15:00:00Z" })], {}, { ahora: a("2026-12-03T12:30") });
    ok("regla: pasada la semana, sí", d.avisar.length === 1, d);
    d = decidir([base({ id: "e", estado: "enviando", reservadoEn: "2026-12-03T14:00:00Z" })], {}, { ahora: a("2026-12-03T12:30") });
    ok("regla: uno reservado sin confirmar por más de una hora queda como falla (no se reintenta)", d.cambios[0]?.estado === "falla" && !d.avisar.length, d);
    const muchos = Array.from({ length: 5 }, (_, i) => base({ id: "m" + i, telefono: "54911000000" + (10 + i) }));
    const hoy = [base({ id: "h1", telefono: "5491100000099", estado: "avisado", reservadoEn: "2026-12-03T13:10:00Z" })];
    d = decidir([...hoy, ...muchos], {}, { ahora: a("2026-12-03T12:30"), tope: 3 });
    ok("regla: tope por día (3, ya salió 1 hoy: salen 2)", d.avisar.length === 2, d.avisar.map((x) => x.id));
    const textos = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => mensajeDe(base(), id).split("\n")[0]));
    ok("regla: el texto cambia de un cliente a otro", textos.size >= 3, [...textos]);
    ok("regla: el mensaje va con el primer nombre", mensajeDe(base({ nombre: "Uma Bach" }), "x").includes("Uma") && !mensajeDe(base({ nombre: "Uma Bach" }), "x").includes("Bach"));
  }

  // ── lo que consulta n8n ──
  await conHora("2026-12-03T13:30", async () => {
    const sinClave = await llamar(api.agentCarritosAbandonados, { headers: {} });
    ok("n8n: sin X-Agent-Key -> 401", sinClave.status === 401, sinClave.body);
    const r = await llamar(api.agentCarritosAbandonados);
    const [id, c] = delCarrito("web-1");
    ok("n8n: devuelve el carrito abandonado con el mensaje", r.body.avisos.length === 1 && r.body.avisos[0].telefono === TEL && r.body.avisos[0].mensaje.includes("3x Elfbar Ice King"), r.body);
    ok("n8n: queda reservado antes de mandarlo", c.estado === "enviando", c);
    const r2 = await llamar(api.agentCarritosAbandonados);
    ok("n8n: la consulta siguiente no lo vuelve a dar (un solo mensaje)", r2.body.avisos.length === 0, r2.body);
    await llamar(api.agentCarritosAbandonados, { method: "POST", body: { carritoId: id.split("/")[1], conversacion: "77" } });
    ok("n8n: al confirmar queda avisado", store[id].estado === "avisado" && store[id].conversacion === "77", store[id]);
    const r3 = await mandar(carrito({ total: 1 }));
    ok("web: un carrito ya avisado no se pisa", r3.body.estado === "avisado" && store[id].total === 73500, store[id]);
    const e = await llamar(api.agentEstadoOperativo, { query: { telefono: TEL } });
    ok("bot: el CONTEXTO trae el carrito por el que se le escribió", e.body.carritoWeb?.items?.[0]?.cantidad === 3 && e.body.carritoWeb.totalTexto === "$73.500", e.body.carritoWeb);
  });
  await conHora("2026-12-03T14:00", async () => {
    const [id] = delCarrito("web-1");
    const r = await pedido({ items: [{ producto: "Elfbar Ice King", variante: "Peach", cantidad: 3 }] });
    ok("pedido: carga bien", r.body.ok, r.body);
    ok("pedido: el carrito queda recuperado, con el pedido y su total", store[id].estado === "recuperado" && store[id].pedidoId === r.body.pedidoId && store[id].totalPedido === r.body.total, store[id]);
    const e = await llamar(api.agentEstadoOperativo, { query: { telefono: TEL } });
    ok("bot: ya comprado, el carrito sale del CONTEXTO", e.body.carritoWeb === null, e.body.carritoWeb);
  });
  await conHora("2026-12-03T14:05", async () => {
    await mandar(carrito({ carritoId: "web-2", telefono: "1144445555" }));
    const [id] = delCarrito("web-2");
    await mandar(carrito({ carritoId: "web-2", telefono: "1144445555", confirmado: true }));
    ok("web: confirmado en la web, no se le escribe", store[id].estado === "confirmado", store[id]);
  });
  await conHora("2026-12-03T23:00", async () => {
    await mandar(carrito({ carritoId: "web-3", telefono: "1166667777" }));
    const [id] = delCarrito("web-3");
    store[id].actualizadoEn = "2026-12-04T00:30:00.000Z"; // 21:30
    const r = await llamar(api.agentCarritosAbandonados);
    ok("n8n: de noche no devuelve nada", r.body.avisos.length === 0 && store[id].estado === "abierto", r.body);
    await llamar(api.agentCarritosAbandonados, { method: "POST", body: { carritoId: id.split("/")[1] } });
    ok("n8n: no se puede marcar avisado uno que no se reservó", store[id].estado === "abierto", store[id]);
  });
  await conHora("2026-12-04T10:05", async () => {
    const [id] = delCarrito("web-3");
    const r = await llamar(api.agentCarritosAbandonados);
    ok("n8n: a la mañana sale", r.body.avisos.length === 1, r.body);
    await llamar(api.agentCarritosAbandonados, { method: "POST", body: { carritoId: id.split("/")[1], descartar: "hablando_con_el_bot" } });
    ok("n8n: si está hablando con el bot, se descarta", store[id].estado === "descartado" && store[id].motivo === "hablando_con_el_bot", store[id]);
  });

  const fallas = resultados.filter((r) => !r.ok);
  for (const r of resultados) console.log(`${r.ok ? "OK  " : "FALLA"} - ${r.nombre}${r.ok ? "" : "\n        " + String(JSON.stringify(r.detalle)).slice(0, 600)}`);
  console.log(`\n${resultados.length - fallas.length}/${resultados.length} pasaron.`);
  process.exit(fallas.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
