// Precio del Flash (Uber) con la tarifa fija del panel (settings/operativo.tarifaFlash): sale de la distancia
// por calle desde el depósito, al instante. Hasta el 10/12 también existía la cotización a mano del depósito
// (/cotizar-uber, colección cotizaciones_uber): con la tarifa fija no se usaba más y se sacó (Lucio, 10/12).
"use strict";

const { conClave, rechazar } = require("./http");
const { normalizarTelefono, pesos } = require("./texto");
const { ubicar, tramosFlash, precioFlash } = require("./envios");
const { horaBuenosAires, horarioUber, salidaUber, diasSinDespacho } = require("./salidas");
const { leerOperativo } = require("./campania");

const SIN_TARIFA = "El Flash no tiene la tarifa cargada en el panel: hoy no se puede cotizar. Ofrecé moto o correo.";

// El Flash se cotiza a cualquier hora (Lucio, 6/11): fuera del horario de salidas lo único que espera es la
// salida. Antes se le decía al cliente «se cotiza desde las 13:30» y el precio no llegaba hasta esa hora.
// null si ahora hay salidas de Flash; si no, cuándo saldría, para decírselo al cliente desde el primer mensaje.
function salidaFueraDeHorario(op, ahora = new Date()) {
  const a = horaBuenosAires(ahora);
  const h = horarioUber(a.dia, a.fecha, op.horariosUberPorFecha || {});
  if (h && a.minutos >= h.inicio && a.minutos < h.fin && !diasSinDespacho(op).includes(a.fecha)) return null;
  const proximo = salidaUber(op, 0, ahora);
  return `Ahora no hay salida de Flash: si confirma, sale ${proximo ? `${proximo.dia} a las ${proximo.hora}` : "el próximo día con despacho"}. Decíselo desde ahora.`;
}

// El Flash con la tarifa fija del panel: { monto, km }, { lejos, mensaje } (más allá del último tramo) o { error }.
// La distancia es por calle desde el depósito, la misma que usa la moto.
async function flashConTarifa(op, direccion) {
  if (!String(direccion || "").trim()) return { error: "falta la dirección: pedile calle, altura y barrio" };
  const u = await ubicar(direccion);
  if (!u) return { error: "no pude ubicar la dirección: pedile calle, altura y barrio" };
  // El Flash va por el camino más corto (18/11); la moto, por el más rápido (envios.ubicar).
  const p = precioFlash(op, u.kmFlash);
  if (p.lejos) return { lejos: true, km: u.kmFlash, mensaje: `El Flash llega hasta ${p.maxKm} km del depósito y esa dirección está a ${u.kmFlash} km: ofrecé correo (sucursal o domicilio).` };
  return { monto: p.monto, km: u.kmFlash };
}

// POST /agentCrearCotizacionUber — { idConversacion, telefonoCliente, direccion }: el precio del Flash a esa dirección.
const agentCrearCotizacionUber = conClave(async (req, res) => {
  const b = req.body || {};
  if (!String(b.idConversacion || "").trim() || !normalizarTelefono(b.telefonoCliente)) return rechazar(res, "faltan idConversacion o telefonoCliente");
  const op = await leerOperativo();
  if (!tramosFlash(op)) return res.json({ ok: false, sinTarifa: true, error: SIN_TARIFA });
  const r = await flashConTarifa(op, String(b.direccion || "").trim());
  if (r.error) return res.json({ ok: false, error: r.error });
  if (r.lejos) return res.json({ ok: true, sinCobertura: true, mensaje: r.mensaje });
  const salida = salidaFueraDeHorario(op);
  res.json({ ok: true, tarifaFija: true, montoUber: r.monto, km: r.km,
    mensaje: `El Flash a esa dirección sale ${pesos(r.monto)} (${r.km} km del depósito).${salida ? " " + salida : ""}` });
});

module.exports = { SIN_TARIFA, flashConTarifa, agentCrearCotizacionUber };
