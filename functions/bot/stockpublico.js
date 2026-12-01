// GET /stockPublico — qué modelos y sabores hay en stock, para que la web de venta (028import.com) oculte lo
// agotado y lo vuelva a mostrar cuando entra. Sale de las mismas listas de /operativo que lee el bot
// (settings/operativo.stockNicotinaTexto y stockThcTexto): si mañana esas listas se arman solas desde los
// lotes, este link no cambia.
//
// Es PÚBLICO (sin clave), porque lo llama el navegador de cualquier cliente de la web. Por eso devuelve
// solo si hay o no: nada de cantidades, precios, costos ni pedidos.
//
// Respuesta:
//   { ok, actualizadoEn, listas: [{ lista: "Nicotina" | "THC", modelos: [{ modelo, clave, disponible,
//       sabores: [{ sabor, clave, disponible }] }] }] }
// - `clave`: el nombre sin emojis, acentos ni mayúsculas, para comparar con los nombres de la web.
// - Un sabor con (0) viene con disponible: false. Un sabor que no está en la lista no viene.
// - Un modelo sin sabores debajo (un producto único) está disponible si figura.
"use strict";

const functions = require("firebase-functions");
const { db } = require("./firebase");
const { normalizar } = require("./texto");
const { parsearStock } = require("./catalogo");

const LISTAS = { stockNicotinaTexto: "Nicotina", stockThcTexto: "THC" };

function stockDeLista(texto) {
  return parsearStock(texto).map((m) => {
    const sabores = m.sabores
      .filter((s) => s.texto)
      .map((s) => ({ sabor: s.texto, clave: normalizar(s.texto), disponible: s.cantidad !== 0 }));
    return {
      modelo: m.nombre,
      clave: normalizar(m.nombre),
      disponible: sabores.length ? sabores.some((s) => s.disponible) : true,
      sabores,
    };
  });
}

const stockPublico = functions.https.onRequest(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "solo GET" });
  try {
    const snap = await db.collection("settings").doc("operativo").get();
    const op = snap.exists ? snap.data() : {};
    // Un minuto de caché: si 500 personas abren la web a la vez no son 500 lecturas, y un cambio en
    // /operativo se ve en la web en menos de un minuto.
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60");
    res.status(200).json({
      ok: true,
      actualizadoEn: op.actualizadoEn || null,
      listas: Object.entries(LISTAS).map(([campo, lista]) => ({ lista, modelos: stockDeLista(op[campo]) })),
    });
  } catch (e) {
    console.error("[stockPublico]", e);
    res.status(500).json({ ok: false, error: "no se pudo leer el stock" });
  }
});

module.exports = { stockPublico, stockDeLista };
