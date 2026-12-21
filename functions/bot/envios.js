// Envíos: dónde queda una dirección, si llega la moto y cuánto sale. También el correo y el envío seguro.
"use strict";

const axios = require("axios");
const { GOOGLE_MAPS_KEY } = require("./firebase");
const { normalizar, normalizarTelefono } = require("./texto");

// El depósito es Av. del Libertador 6299 (coordenadas confirmadas por el dueño; igual que src/reparto/zonas.js).
// El 19/11 se pasó por error a Miñones 2061, que es la casa de Lucio, no el depósito: se volvió a Libertador.
const DEPOSITO = { lat: -34.55359497285959, lng: -58.4523699884262 };
const TARIFA_POR_KM = 1000;
const MINIMO_ENVIO = 3500; // Lucio, 21/12 (antes $3.000)
const PRECIO_ENVIO_SEGURO = 1990; // solo flash (Uber)
const CORREO = { sucursal: 19000, domicilio: 29000 }; // lo paga el cliente a Vía Cargo al recibir

// Barrio/localidad → zona del mapa de reparto (mismo mapeo que src/reparto/zonas.js). La zona B es
// el Corredor Norte: la única parte de la cobertura que no es CABA.
const BARRIO_A_ZONA = {
  belgrano: "A", nunez: "A", colegiales: "A", coghlan: "A", "las canitas": "A",
  "palermo chico": "A", "barrio parque": "A", "villa ortuzar": "A",
  "vicente lopez": "B", olivos: "B", "la lucila": "B", florida: "B", munro: "B", martinez: "B",
  palermo: "C1", "palermo hollywood": "C1", "palermo soho": "C1", "palermo botanico": "C1",
  "alto palermo": "C1", "barrio norte": "C1",
  recoleta: "C2", retiro: "C2", "san nicolas": "C2", tribunales: "C2", monserrat: "C2",
  "villa urquiza": "D", "parque chas": "D", chacarita: "D", agronomia: "D",
  "villa pueyrredon": "D", "villa del parque": "D",
  "villa crespo": "E", almagro: "E", caballito: "E",
  "villa santa rita": "F", floresta: "F", liniers: "F", "velez sarsfield": "F", "villa real": "F",
  versalles: "F", "monte castro": "F", "villa luro": "F", mataderos: "F",
  "san telmo": "G", constitucion: "G", barracas: "G", "la boca": "G",
  "parque patricios": "G", "nueva pompeya": "G",
};
// Solo estos componentes de Google nombran un barrio o localidad (una calle "Florida" en San
// Nicolás no es la localidad de Florida).
const TIPOS_DE_BARRIO = ["neighborhood", "sublocality", "sublocality_level_1", "locality", "administrative_area_level_2"];
// Barrios de CABA a los que no va la moto: solo Flash (Uber) o correo (Lucio, 15/12: «la parte de VILLA LUGANO no se
// pueda mandar por motomensajería, solo Uber o correo»). Sin moto tampoco hay pago al recibir.
const BARRIOS_SIN_MOTO = new Set(["villa lugano"]);
const NOMBRES_CABA = new Set(["ciudad autonoma de buenos aires", "caba", "capital federal"]);

function haversineKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Kilómetros REALES por calle entre el depósito y un punto. Son dos:
// - Flash: el camino en auto con MENOS km (Lucio, 18/11). A Av. Córdoba 1540 la ruta más rápida daba ~13 km
//   por autopista cuando por Libertador son 8,9 km, y el Flash se cobraba de más.
// - Moto: la ruta MÁS RÁPIDA en moto, con tránsito (Marcos y Lucio, 27/11): es la que hace el motomensajero,
//   aunque tenga más km. La calle es un 39% más larga que la línea recta (medido sobre 131 entregas reales): si
// Google no contesta, se usa la línea recta por ese factor: menos exacto, pero no deja el cobro corto.
const FACTOR_CALLE = 1.4;

// Google no siempre trae el camino más corto entre las alternativas (a Av. Córdoba 1540 la ruta por
// Libertador no aparecía): se pide también sin autopistas, que suele ser el más corto en la ciudad, y se
// toma el mínimo de todo. Si una de las dos consultas falla, vale la otra.
async function rutas(destino, extra) {
  const { data } = await axios.post(
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    {
      origin: { location: { latLng: { latitude: DEPOSITO.lat, longitude: DEPOSITO.lng } } },
      destination: { location: { latLng: { latitude: destino.lat, longitude: destino.lng } } },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_UNAWARE",
      computeAlternativeRoutes: true,
      ...extra,
    },
    { headers: { "X-Goog-Api-Key": GOOGLE_MAPS_KEY, "X-Goog-FieldMask": "routes.distanceMeters" }, timeout: 8000 }
  );
  return (data.routes || []).map((r) => r.distanceMeters).filter((m) => typeof m === "number" && m > 0);
}

// La ruta más rápida en moto (la primera que devuelve Google con tránsito). null si no responde.
async function kmRutaRapida(destino) {
  try {
    const { data } = await axios.post(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
      {
        origin: { location: { latLng: { latitude: DEPOSITO.lat, longitude: DEPOSITO.lng } } },
        destination: { location: { latLng: { latitude: destino.lat, longitude: destino.lng } } },
        travelMode: "TWO_WHEELER",
        routingPreference: "TRAFFIC_AWARE",
      },
      { headers: { "X-Goog-Api-Key": GOOGLE_MAPS_KEY, "X-Goog-FieldMask": "routes.distanceMeters" }, timeout: 8000 }
    );
    const metros = data.routes && data.routes[0] && data.routes[0].distanceMeters;
    if (!(metros > 0)) throw new Error("sin rutas");
    return metros / 1000;
  } catch (e) {
    console.error("[bot] Routes API (moto) no respondió:", e.message);
    return null;
  }
}

async function kmPorCalle(destino) {
  try {
    const consultas = await Promise.allSettled([rutas(destino, {}), rutas(destino, { routeModifiers: { avoidHighways: true } })]);
    const distancias = consultas.flatMap((c) => (c.status === "fulfilled" ? c.value : []));
    if (!distancias.length) throw consultas.find((c) => c.status === "rejected")?.reason || new Error("sin rutas");
    return Math.min(...distancias) / 1000;
  } catch (e) {
    console.error("[bot] Routes API no respondió, se usa el estimado:", e.message);
    return null;
  }
}

// Ubica la dirección y resuelve todo lo que depende de ella. La moto cubre CABA (menos BARRIOS_SIN_MOTO) y el
// Corredor Norte (zona B); en toda esa zona se puede pagar al recibir. null si Google no la ubica.
async function geocodificar(direccion) {
  const { data } = await axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
    params: { address: direccion, key: GOOGLE_MAPS_KEY, region: "ar", components: "country:AR" },
    timeout: 8000,
  });
  return (data.results && data.results[0]) || null;
}

// Lo que el cliente agrega para el repartidor («(en la esquina de Santa Fe y Paraná)», «entre X e Y», «ref: …») no
// es la dirección y confunde a Google: se saca antes de ubicarla. Solo si antes ya está la altura, así una calle
// como «Entre Ríos 1200» queda entera.
function limpiarDireccion(texto) {
  let t = String(texto || "").replace(/\([^)]*\)/g, " ");
  const corte = t.search(/[,\s]\s*(en la esquina|esquina|entre|ref(erencias?)?\b)/i);
  if (corte > 0 && /\d/.test(t.slice(0, corte))) t = t.slice(0, corte);
  return t.replace(/\s+/g, " ").replace(/[\s,]+$/, "").trim();
}

// Varias calles de CABA se llaman como una ciudad (Santa Fe, Córdoba, Paraná, Corrientes…). Martu, 19/12: «Santa Fe
// 1495 2 G (en la esquina de santa fe y parana)», en Recoleta, Google la ubicó en la ciudad de Santa Fe (459 km) y el
// bot le dijo que no llegaban ni la moto ni el Flash. Si cae lejos (fuera del AMBA) y la ciudad que encontró es en
// realidad el nombre de la calle, o el cliente nombró un barrio de la cobertura, se busca de nuevo en CABA. Una
// dirección de verdad lejana («Bv. Pellegrini 1200, Rosario») no se toca.
const AMBA_KM = 60;
async function geocodificarEnCobertura(direccion) {
  const r = await geocodificar(direccion);
  if (!r || haversineKm(DEPOSITO, r.geometry.location) <= AMBA_KM) return r;
  const texto = normalizar(direccion);
  const calle = normalizar(direccion.split(/\d/)[0]).replace(/\b(av|avda|avenida|calle)\b/g, " ").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const ciudades = (r.address_components || [])
    .filter((c) => c.types.some((t) => ["locality", "administrative_area_level_1", "administrative_area_level_2"].includes(t)))
    .map((c) => normalizar(c.long_name));
  const calleComoCiudad = !!calle && ciudades.includes(calle);
  const nombraCobertura = Object.keys(BARRIO_A_ZONA).some((b) => new RegExp("\\b" + b + "\\b").test(texto)) || /\bcaba\b|capital federal/.test(texto);
  if (!calleComoCiudad && !nombraCobertura) return r;
  const enCABA = await geocodificar(`${direccion}, Ciudad Autónoma de Buenos Aires`);
  return enCABA && haversineKm(DEPOSITO, enCABA.geometry.location) <= AMBA_KM ? enCABA : r;
}

async function ubicar(direccion) {
  if (!String(direccion || "").trim()) return null;
  const r = await geocodificarEnCobertura(limpiarDireccion(direccion) || String(direccion).trim());
  if (!r) return null;
  const componentes = r.address_components || [];
  const barrios = componentes
    .filter((c) => c.types.some((t) => TIPOS_DE_BARRIO.includes(t)))
    .flatMap((c) => [normalizar(c.long_name), normalizar(c.short_name)]);
  const zona = barrios.map((b) => BARRIO_A_ZONA[b]).find(Boolean) || null;
  const esCABA = componentes.some((c) => NOMBRES_CABA.has(normalizar(c.long_name)) || NOMBRES_CABA.has(normalizar(c.short_name)));
  const { lat, lng } = r.geometry.location;
  const [kmCorto, kmRapido] = await Promise.all([kmPorCalle({ lat, lng }), kmRutaRapida({ lat, lng })]);
  const estimado = haversineKm(DEPOSITO, { lat, lng }) * FACTOR_CALLE;
  const redondo = (n) => Math.round(n * 10) / 10;
  // km: la moto (ruta más rápida); kmFlash: el Flash (camino más corto). Si una consulta falla, vale la otra.
  const km = redondo(kmRapido ?? kmCorto ?? estimado);
  const kmFlash = redondo(kmCorto ?? kmRapido ?? estimado);
  return {
    lat, lng, zona, km, kmFlash, esCABA, kmExacto: kmRapido !== null || kmCorto !== null,
    cubiertoMoto: (esCABA || zona === "B") && !barrios.some((b) => BARRIOS_SIN_MOTO.has(b)),
    monto: Math.max(Math.round(km * TARIFA_POR_KM), MINIMO_ENVIO),
  };
}

// El agente a veces manda la dirección como texto y a veces partida en campos (calle, altura,
// barrio, piso…): se arma siempre entera, para cotizar bien y para que el depósito la vea completa.
function armarDireccion(d) {
  if (typeof d === "string") return { texto: d.trim(), referencias: null };
  const dir = d || {};
  let texto = String(dir.texto || dir.calle || "").trim();
  if (dir.altura && !texto.includes(String(dir.altura))) texto += ` ${dir.altura}`;
  const piso = dir.piso && `piso ${dir.piso}`;
  const depto = dir.depto && dir.depto !== dir.piso && `depto ${dir.depto}`;
  for (const parte of [dir.barrio, dir.localidad, piso, depto]) {
    if (parte && !texto.toLowerCase().includes(String(parte).toLowerCase())) texto += `, ${parte}`;
  }
  return { texto: texto.trim(), referencias: dir.referencias || null };
}

// El agente escribe la misma dirección distinta cada vez ("Av. del Libertador 5930, Belgrano, CABA,
// esquina Juramento" / "Av. del Libertador 5930, entre Juramento y Echeverría"): se compara solo la
// calle y la altura, y la localidad si las dos la dicen. Sin dirección no hay con qué comparar.
function nucleoDireccion(direccion) {
  const calle = normalizar(String(direccion || "").split(/[,(]|\bentre\b|\besquina\b/i)[0]).replace(/\b(av|avda|avenida|calle)\b/g, " ").replace(/\s+/g, " ").trim();
  const numero = [...calle.matchAll(/\b\d{1,5}\b/g)].find((m) => !/^ de\b/.test(calle.slice(m.index + m[0].length)));
  return numero ? calle.slice(0, numero.index).trim() + "|" + numero[0] : calle;
}
const LOCALIDADES_FUERA_DE_CABA = ["vicente lopez", "olivos", "la lucila", "florida", "munro", "martinez", "san isidro", "san fernando",
  "tigre", "san martin", "avellaneda", "lanus", "quilmes", "moron"];
function localidadDe(direccion) {
  const resto = normalizar(String(direccion).split(",").slice(1).join(" "));
  const fuera = LOCALIDADES_FUERA_DE_CABA.find((l) => new RegExp("\\b" + l + "\\b").test(resto));
  if (fuera) return fuera;
  if (/\bcaba\b|capital federal|ciudad autonoma|belgrano|palermo|recoleta|san telmo|caballito|villa urquiza|nunez|colegiales/.test(resto)) return "caba";
  return null;
}
function mismaDireccion(a, b) {
  if (!String(a || "").trim() || !String(b || "").trim()) return true;
  const [la, lb] = [localidadDe(a), localidadDe(b)];
  return nucleoDireccion(a) === nucleoDireccion(b) && (!la || !lb || la === lb);
}

// Retiro en persona (Lucio, 16/11): no hay local, pero algunos clientes pueden pasar a retirar. Los carga el
// depósito en /operativo («Pueden retirar en persona»): un teléfono por renglón, con el nombre si quiere
// («11 6445 7972 Martin»). El lugar y la hora los coordina el equipo con cada uno.
const telefonosConRetiro = (op) => String(op?.retiroPermitidoTexto || "").split("\n")
  .map((l) => normalizarTelefono((l.match(/\+?\d[\d\s().-]{7,}\d/) || [""])[0])).filter(Boolean);
const puedeRetirar = (op, telefono) => !!normalizarTelefono(telefono) && telefonosConRetiro(op).includes(normalizarTelefono(telefono));

// Tarifa fija del Flash (Lucio, 4/11 y 18/11): en vez de que el depósito cotice cada Uber, un precio por tramo de
// distancia, sacado de los 841 viajes que cotizó el equipo. Se carga en /operativo: settings/operativo.tarifaFlash =
// { activa, tramosTexto }, un tramo por renglón con los km hasta los que vale y el precio («hasta 3 km: $3.000»).
// Más allá del último tramo no hay Flash (se ofrece correo). Apagada, el Flash se cotiza a mano como antes.
function tramosFlash(op) {
  const t = op?.tarifaFlash;
  if (!t || t.activa !== true) return null;
  // Los km son el número pegado a «km» («de 3 a 6 km» vale hasta 6) y el precio, el que va después del «$».
  const tramos = String(t.tramosTexto || "").split("\n").map((l) => {
    const km = l.match(/(\d+(?:[.,]\d+)?)\s*km/i);
    const precio = l.match(/\$\s*(\d[\d.]*)/);
    const hasta = km ? Number(km[1].replace(",", ".")) : NaN;
    const monto = precio ? Number(precio[1].replace(/\./g, "")) : NaN;
    return hasta > 0 && monto > 0 ? { hasta, monto } : null;
  }).filter(Boolean).sort((a, b) => a.hasta - b.hasta);
  return tramos.length ? tramos : null;
}
// El precio del Flash a una distancia: { monto } o { lejos: true, maxKm }. null si la tarifa fija está apagada.
function precioFlash(op, km) {
  const tramos = tramosFlash(op);
  if (!tramos) return null;
  const tramo = tramos.find((t) => km <= t.hasta);
  // El mínimo de envío vale también para el Flash (Lucio, 21/12): un tramo más barato se cobra $3.500.
  return tramo ? { monto: Math.max(tramo.monto, MINIMO_ENVIO) } : { lejos: true, maxKm: tramos[tramos.length - 1].hasta };
}

module.exports = {
  limpiarDireccion, PRECIO_ENVIO_SEGURO, CORREO, ubicar, armarDireccion, mismaDireccion, puedeRetirar, tramosFlash, precioFlash };
