// Catálogo: las listas de precios y de stock que el depósito carga en /operativo, leídas como texto.
//
// Las listas son texto libre, con bloques como
//     ✨ ELFBAR EB CREATE 40K        ← nombre (en mayúsculas)
//     🚀 Modelo económico            ← descripción
//     💰 1x $22.000                  ← precio por cantidad: "2x $40.000" es el combo de 2 entero
// o precios sueltos ("💰 $75.000" = una unidad) y renglones con nombre y precio juntos
// ("🔌 USB-C a Lightning → $13.000"). Las de stock tienen un título por modelo y debajo sus sabores,
// en nicotina con la cantidad entre paréntesis ("Miami Mint 🌴🌿❄️ (3)").
"use strict";

const { normalizar, palabras, sinEmojis, textoDe, coincidencia, pesos } = require("./texto");

// Listas del panel: nombre de la plantilla → campo de settings/operativo.
const LISTAS_DEL_PANEL = {
  STOCK_NICOTINA: "stockNicotinaTexto",
  PRECIOS_VAPES: "preciosVapesTexto",
  STOCK_THC: "stockThcTexto",
  PRECIOS_THC: "preciosThcTexto",
  PERFUMES: "perfumesTexto",
  APPLE_ACCESORIOS: "appleTexto",
  PRECIOS_MAYORISTA: "preciosMayoristaTexto",
  OFERTAS: "ofertasTexto",
  COMBOS_BATERIAS: "combosBateriasTexto",
  MYSTERY_BOX: "mysteryBoxTexto", // solo durante una campaña (campania.js)
};
const NOMBRE_LISTA = Object.fromEntries(Object.entries(LISTAS_DEL_PANEL).map(([nombre, campo]) => [campo, nombre]));
// Listas minoristas en pesos: todas menos las de stock, la mayorista (en USD, ver precios.js) y las
// ofertas (pisan precios). Una lista nueva que se sume a LISTAS_DEL_PANEL se cobra sola.
const LISTAS_CON_PRECIO = Object.values(LISTAS_DEL_PANEL)
  .filter((campo) => !/^stock/.test(campo) && !["preciosMayoristaTexto", "ofertasTexto"].includes(campo));
// La lista de stock de cada lista de precios (perfumes y Apple no tienen).
const STOCK_DE = { preciosVapesTexto: "stockNicotinaTexto", preciosThcTexto: "stockThcTexto" };

const SEPARADOR_RE = /^[\s⸻━─—–=_-]+$/;
const PRECIOS_RE = /\$\s*([\d.,]+)/g;
const CANTIDAD_RE = /(\d+)\s*x\b/i;
const PRECIO_POR_UNIDAD_RE = /c\s*\/\s*u\b|cada un[oa]/i;
// Un monto que no es un precio de venta: "Valuada en $65.000", "Envío gratis desde $100.000", "¡Ahorrás $10.000!",
// "Precio anterior: $75.000", "Precio regular: $85.000" (el de antes de la promo, cuando no está tachado).
const INFORMATIVO_RE = /valuad[ao]s?\b|\bdesde\b|a partir de|env[ií]o gratis|ahorr[aá]s?\b|precio (anterior|regular|de lista)\b|\bantes\b/i;
// Un rótulo de precio, no un nombre de producto: "🔥 PRECIO COMBO: $70.000", "Precio actualizado: $67.000". El precio es
// del producto del bloque (el título de arriba). Antes «PRECIO COMBO» quedaba como un producto aparte y el combo
// Batería + Cápsula 028 se cobraba como la batería sola ($40.000 en vez de $70.000; 20/11).
const ROTULO_RE = /^(precios?( (combo|actualizad[oa]|final|promo|promocional|oferta|especial|nuevo|de hoy|hoy))?|ahora|oferta|promo|total|valor)$/;
// Un precio con nombre genérico ("📦 BOX $100.000" bajo "MYSTERY BOX DESCARTABLES"): el producto es la sección.
const GENERICO_RE = /^(box|caja|combo|pack|kit)$/i;
// El precio de la 3ra unidad sobre el 2x: "Sumá un 3ro por $20.000", "el 3ro a $20.000", "3° unidad $20.000".
const TERCERO_RE = /\b(3\s*(ro|ra|er|°|º)|tercer[oa]?)\b|3\s*[°º]/;
const enMiles = (monto) => (monto % 1000 === 0 ? `${monto / 1000} MIL` : pesos(monto));

// Un renglón en mayúsculas es un nombre de modelo o de sección; uno en minúsculas, un sabor. Lo que va entre
// paréntesis es una sigla o una nota y no cuenta: «OG Kush (OGK)» es un sabor, pero con la sigla tenía más de
// 60% de mayúsculas, se tomaba como modelo y las Cápsulas 028 quedaban «sin stock» (Mariano, 15/12).
function esNombre(linea) {
  const sinParentesis = linea.replace(/\([^)]*\)/g, " ");
  const letras = sinParentesis.match(/\p{L}/gu)?.length >= 2 ? sinParentesis.match(/\p{L}/gu) : linea.match(/\p{L}/gu) || [];
  const mayusculas = letras.filter((c) => c !== c.toLowerCase()).length;
  return letras.length >= 2 && mayusculas / letras.length >= 0.6;
}

// Cada producto guarda además `lineas`: todos los renglones de texto de su bloque (título de sección,
// nombre y descripción). El nombre se adivina por las mayúsculas, y cada lista se escribe distinto
// ("🔥 COMBOS DISPONIBLES" arriba de "🖊️ Batería ELFTHC + Cápsula 028 1ML"): buscarProducto busca en
// todos los renglones, así un producto se encuentra aunque su nombre no sea el renglón elegido.
function parsearProductos(texto) {
  const productos = [];
  let nombres = [];
  let detalles = [];
  let bloque = []; // los renglones de texto desde el último precio o separador
  let vienePrecio = false;
  let actual = null; // el producto que está recibiendo renglones de precio
  for (const cruda of String(texto || "").split("\n")) {
    // Lo tachado (~$24.000~) es el precio de antes: el que vale es el que sigue (*$18.000*).
    const linea = cruda.replace(/~[^~\n]*~/g, "").replace(/\s{2,}/g, " ").trim();
    if (!linea) continue;
    if (SEPARADOR_RE.test(linea)) {
      nombres = [];
      detalles = [];
      bloque = [];
      actual = null;
      continue;
    }
    // Con dos precios en el renglón, el primero es el de antes y el último el que vale: "2x ~$56.000~ *$52.000*"
    // muchas veces queda guardado sin el tachado ("2x $56.000 $52.000").
    const montos = [...linea.matchAll(PRECIOS_RE)];
    const informativo = montos.length && INFORMATIVO_RE.test(linea.slice(0, montos[0].index));
    const precio = (!informativo && montos[0]) || null;
    if (precio) vienePrecio = true;
    if (!precio) {
      if (vienePrecio) bloque = []; // texto después de precios: empieza el bloque de otro producto
      vienePrecio = false;
      actual = null;
      if (/lista|precio/i.test(linea)) continue; // encabezados: "LISTA DE PRECIOS", "PRECIO LIQUIDACIÓN"
      (esNombre(linea) ? nombres : detalles).push(sinEmojis(linea));
      bloque.push(sinEmojis(linea));
      continue;
    }
    const monto = parseInt(montos[montos.length - 1][1].replace(/\D/g, ""), 10);
    if (!(monto > 0)) continue;
    // El precio tachado (~$51.000~) es el de siempre: con descuento por cantidad de una campaña, la base del % (precios.js).
    const tachado = cruda.match(/~[^~\n]*\$\s*([\d.,]+)[^~\n]*~/);
    const montoAntes = tachado ? parseInt(tachado[1].replace(/\D/g, ""), 10) : 0;
    const antes = linea.slice(0, precio.index);
    const cantidad = Number((antes.match(CANTIDAD_RE) || [])[1]) || 1;
    const enLinea = sinEmojis(antes.replace(CANTIDAD_RE, " "));
    const nombreEnLinea = ROTULO_RE.test(normalizar(enLinea)) ? "" : enLinea;
    // "3x $17.500 c/u" es el precio de cada unidad desde 3: el producto se cobra por escalones (ver precios.js).
    // precios guarda siempre el total de esa cantidad.
    const porUnidad = PRECIO_POR_UNIDAD_RE.test(linea.slice(precio.index));
    const total = porUnidad ? monto * cantidad : monto;
    // "➕ Sumá un 3ro por $20.000" (BLACK FRIDAY 028, 26/11): no es otro producto ni el precio de 1, es lo que
    // se suma al 2x del producto de arriba. Antes quedaba como un producto «Sumá un 3ro por» y 3 unidades se
    // cobraban como 2x + 1x ($70.000 en vez de $66.000).
    if (actual && actual.precios[2] && !CANTIDAD_RE.test(antes) && TERCERO_RE.test(normalizar(enLinea))) {
      actual.precios[3] = actual.precios[2] + monto;
      continue;
    }
    if (GENERICO_RE.test(nombreEnLinea.trim()) && nombres.length) {
      productos.push({ nombre: nombres.join(" "), detalle: detalles.join(" "), lineas: [...bloque], precios: { [cantidad]: total }, seccion: nombres.join(" "), montoSeccion: monto });
      continue;
    }
    if ((nombreEnLinea.match(/\p{L}/gu) || []).length >= 3) {
      productos.push({ nombre: nombreEnLinea, detalle: [...nombres, ...detalles].join(" "), lineas: [nombreEnLinea], precios: { [cantidad]: total }, ...(porUnidad ? { porUnidad } : {}),
        ...(montoAntes > 0 ? { preciosAntes: { [cantidad]: porUnidad ? montoAntes * cantidad : montoAntes } } : {}) });
      continue;
    }
    if (!actual) {
      actual = { nombre: nombres.join(" ") || detalles[0] || "", detalle: detalles.join(" "), lineas: bloque, precios: {} };
      productos.push(actual);
      nombres = [];
      detalles = [];
    }
    actual.precios[cantidad] = total;
    if (montoAntes > 0) (actual.preciosAntes ||= {})[cantidad] = porUnidad ? montoAntes * cantidad : montoAntes;
    if (porUnidad) actual.porUnidad = true;
  }
  // Varias cajas en la misma sección se distinguen por el monto: "MYSTERY BOX DESCARTABLES DE 100 MIL".
  const porSeccion = {};
  for (const p of productos) if (p.seccion) porSeccion[p.seccion] = (porSeccion[p.seccion] || 0) + 1;
  for (const p of productos.filter((x) => x.seccion)) {
    if (porSeccion[p.seccion] > 1) p.nombre = `${p.seccion} DE ${enMiles(p.montoSeccion)}`;
    // También con el monto en número: "de 50 mil" y "de $50.000" son la misma caja.
    p.lineas = [p.nombre, `${p.seccion} ${p.montoSeccion}`, ...p.lineas];
    delete p.seccion;
    delete p.montoSeccion;
  }
  return productos.filter((p) => p.nombre);
}

// Los productos de todas las listas en pesos, cada uno con la lista de la que salió.
const productosEnPesos = (op) => LISTAS_CON_PRECIO.flatMap((campo) => parsearProductos(op[campo]).map((p) => ({ ...p, lista: campo })));
// Los nombres de los productos de una lista de precios: para cruzar cada uno con su modelo de stock.
const nombresDeLaLista = (op, lista) => parsearProductos(op[lista]).map((p) => p.nombre);

// Busca el producto que nombró el agente. Casi todas sus palabras tienen que estar en el producto, y
// se compara con cada renglón del producto (su nombre y los de su bloque): gana el renglón más
// parecido, así "Ignite V400" no se confunde con "Ignite V400 Mix" y "Batería ELFTHC" no se confunde
// con el combo "Batería ELFTHC + Cápsula 028 1ML". Si dos quedan empatados es ambiguo y no se elige.
function buscarProducto(productos, nombre) {
  const q = palabras(nombre);
  if (!q.length) return null;
  const candidatos = [];
  for (const p of productos) {
    const renglones = [p.nombre, ...(p.lineas || [])];
    const enTodo = [...renglones, p.detalle].flatMap(palabras);
    const encontradas = q.filter((w) => coincidencia(w, enTodo) > 0).length;
    if (encontradas / q.length < 2 / 3) continue;
    let mejor = null;
    for (const renglon of renglones) {
      const enRenglon = palabras(renglon);
      if (!enRenglon.length) continue;
      const parecido = q.reduce((s, w) => s + coincidencia(w, enRenglon), 0) / q.length;
      if (!parecido) continue;
      // Pesa más cuánto del pedido está en el renglón que cuánto del renglón cubre el pedido: si no,
      // una descripción corta ("🌿 Live Rosin" de otra cápsula) le gana al nombre ("DOZO LIVE ROSIN 2.5G").
      const cubierto = enRenglon.filter((w) => coincidencia(w, q) > 0).length / enRenglon.length;
      // El nombre del producto pesa más que su descripción: una caja o un combo que nombra lo que trae
      // ("Hawas Tropical + 9PM") no le gana al producto suelto ("HAWAS TROPICAL — RASASI").
      const puntaje = 2 * parecido + cubierto + (renglon === p.nombre ? 0.5 : 0);
      if (!mejor || puntaje > mejor.puntaje) mejor = { puntaje, renglon };
    }
    if (mejor) candidatos.push({ p, ...mejor });
  }
  candidatos.sort((a, b) => b.puntaje - a.puntaje);
  if (!candidatos.length) return null;
  if (candidatos[1] && candidatos[1].puntaje === candidatos[0].puntaje) {
    return { ambiguo: [candidatos[0].renglon, candidatos[1].renglon] };
  }
  return { producto: candidatos[0].p };
}

// La oferta de un producto de la lista, o null. Tiene que ser del mismo producto: todas las palabras del nombre de la
// oferta están en el producto. Si no, la búsqueda aproximada le daba la promo del combo con Cápsula 028 al combo con
// Jeeter («batería cápsula 1ml» coincide en 3 de 4 palabras).
function ofertaDe(ofertas, producto) {
  const o = buscarProducto(ofertas, producto.nombre)?.producto;
  if (!o) return null;
  const delProducto = [producto.nombre, ...(producto.lineas || []), producto.detalle].flatMap(palabras);
  return palabras(o.nombre).every((w) => coincidencia(w, delProducto) > 0) ? o : null;
}

// { producto, precios } o { error } para una línea del pedido. Las ofertas pisan los precios de la
// lista para las cantidades que tengan cargadas. Un producto que está solo en las ofertas también se vende.
function productoDeLinea(listas, ofertas, item) {
  const regular = buscarProducto(listas, item.producto);
  if (regular && regular.ambiguo) {
    return { ambiguo: true, error: `"${item.producto}" coincide con más de un producto (${regular.ambiguo.join(" / ")}): usá el nombre exacto de la lista` };
  }
  if (regular && regular.producto) {
    const oferta = ofertaDe(ofertas, regular.producto);
    if (!oferta) return { producto: regular.producto, precios: { ...regular.producto.precios } };
    // «2x $38.000 c/u» en la oferta: el precio es por unidad aunque la lista lo tenga como combo.
    const producto = oferta.porUnidad && !regular.producto.porUnidad ? { ...regular.producto, porUnidad: true } : regular.producto;
    return { producto, precios: { ...regular.producto.precios, ...oferta.precios } };
  }
  const soloOferta = buscarProducto(ofertas, item.producto);
  if (soloOferta && soloOferta.ambiguo) {
    return { ambiguo: true, error: `"${item.producto}" coincide con más de un producto (${soloOferta.ambiguo.join(" / ")}): usá el nombre exacto de la lista` };
  }
  if (!(soloOferta && soloOferta.producto)) {
    return { error: `no encontré "${item.producto}" en las listas de precios de hoy: usá el nombre tal cual figura en la lista` };
  }
  return { producto: soloOferta.producto, precios: { ...soloOferta.producto.precios } };
}

// Lista mayorista: un modelo por renglón y debajo "10x → 13,5 USD c/u". Precios en centavos de dólar.
// Desde MINIMO_MAYORISTA unidades se cobra con esta lista (precios.js).
const MINIMO_MAYORISTA = 10;
function parsearMayorista(texto) {
  const productos = [];
  let actual = null;
  for (const raw of String(texto || "").split(/\r?\n/)) {
    const linea = raw.trim();
    const precio = linea.match(/(\d+)\s*x\s*(?:[→➜:=-]+)?\s*(\d+(?:[.,]\d{1,2})?)\s*USD\b/i);
    if (precio && actual) {
      actual.precios[Number(precio[1])] = Math.round(Number(precio[2].replace(",", ".")) * 100);
      continue;
    }
    if (!linea || /^[\s⸻━─—–=_-]+$/.test(linea) || /lista|mayorista|USD|c\/u/i.test(linea)) continue;
    // Lo que va después de un guion es una nota, no el modelo: "EB CREATE 40K — PRECIOS ACTUALIZADOS", "— PRE PAGO".
    const nombre = linea.split(/\s[—–-]\s/)[0].replace(/[^\p{L}\p{N}\s&'-]/gu, " ").replace(/\s+/g, " ").trim();
    if (!nombre) continue;
    actual = { nombre, detalle: "", precios: {}, prepago: /pre\s*pago/i.test(linea) };
    productos.push(actual);
  }
  return productos.filter((p) => Object.keys(p.precios).length);
}
// El producto de la lista mayorista de un modelo de vapes. La mayorista agrupa: "IGNITE V400" vale para
// "IGNITE V400 ICE 40K" y "IGNITE V400 SWEET 40K". Gana el producto mayorista más específico cuyo nombre
// entero esté en el del modelo ("IGNITE V400 MIX" antes que "IGNITE V400"); si ninguno, el buscador.
function productoMayorista(listaMayorista, nombre) {
  const buscadas = palabras(nombre);
  const dentro = listaMayorista
    .filter((m) => palabras(m.nombre).length && palabras(m.nombre).every((w) => coincidencia(w, buscadas) > 0))
    .sort((a, b) => palabras(b.nombre).length - palabras(a.nombre).length)[0];
  return dentro || buscarProducto(listaMayorista, nombre)?.producto || null;
}
// El precio por unidad del tramo que alcanza esa cantidad.
function precioMayorista(producto, cantidad) {
  const tramo = Object.keys(producto.precios).map(Number).filter((n) => n <= cantidad).sort((a, b) => b - a)[0];
  return tramo ? producto.precios[tramo] : null;
}

// Un modelo sin stock no aparece en la lista.
function parsearStock(texto) {
  const modelos = [];
  for (const cruda of String(texto || "").split("\n")) {
    const linea = cruda.trim();
    if (!linea || SEPARADOR_RE.test(linea) || /stock|lista/i.test(linea)) continue;
    // Una nota del depósito debajo del modelo («💣 Nuevo ingreso»), no un sabor.
    if (/^nuevos? ingresos?$|^novedad(es)?$|^reci[eé]n llegad[oa]s?$/i.test(sinEmojis(linea).trim())) continue;
    if (esNombre(linea)) {
      // Un título sin sabores seguido de otro título es de sección ("DESCARTABLES THC"), no un modelo.
      if (modelos.length && !modelos[modelos.length - 1].sabores.length) modelos.pop();
      modelos.push({ nombre: sinEmojis(linea), titulo: linea, detalle: "", sabores: [] });
    } else if (modelos.length) {
      const cantidad = linea.match(/\((\d+)\)\s*$/);
      modelos[modelos.length - 1].sabores.push({ texto: sinEmojis(linea.replace(/\(\d+\)\s*$/, "")), cantidad: cantidad ? Number(cantidad[1]) : null, linea });
    }
  }
  return modelos;
}

// El modelo de la lista de stock para un nombre de la lista de precios. Las dos listas no siempre lo
// escriben igual:
// - En precios el nombre a veces arrastra el título de la sección ("DESCARTABLES THC DOZO LIVE ROSIN"):
//   vale el modelo de stock cuyo nombre entero esté dentro del nombre de precios.
// - En stock a veces es más largo ("IGNITE V400 ICE" para "IGNITE V400" de precios): vale el modelo de
//   stock que contiene el nombre de precios entero, salvo que ese modelo tenga su propio producto en
//   precios (otrosNombres: "IGNITE V400 MIX" es de "IGNITE V400 MIX", no de "IGNITE V400").
function modeloEnStock(modelos, nombre, otrosNombres = []) {
  const igual = modelos.find((m) => normalizar(m.nombre) === normalizar(nombre));
  if (igual) return igual;
  const ajenos = new Set(otrosNombres.filter((n) => normalizar(n) !== normalizar(nombre))
    .map((n) => modelos.find((m) => normalizar(m.nombre) === normalizar(n)) || buscarProducto(modelos, n)?.producto).filter(Boolean));
  const propios = modelos.filter((m) => !ajenos.has(m));
  const hallado = buscarProducto(propios, nombre);
  if (hallado && hallado.producto) return hallado.producto;
  const buscadas = palabras(nombre);
  const dentro = propios.filter((m) => palabras(m.nombre).every((w) => coincidencia(w, buscadas) > 0))
    .sort((a, b) => palabras(b.nombre).length - palabras(a.nombre).length)[0];
  if (dentro) return dentro;
  const contienen = propios.filter((m) => buscadas.every((w) => coincidencia(w, palabras(m.nombre)) > 0))
    .sort((a, b) => palabras(a.nombre).length - palabras(b.nombre).length);
  // Si dos lo contienen con el mismo largo es ambiguo: no se elige.
  return contienen[0] && !(contienen[1] && palabras(contienen[1].nombre).length === palabras(contienen[0].nombre).length) ? contienen[0] : null;
}

// null si hay stock; si no, el error para el agente. Sin lista de stock cargada no se frena la venta.
function faltaStock(textoStock, producto, variante, cantidad, otrosNombres = []) {
  if (!String(textoStock || "").trim()) return null;
  const modelo = modeloEnStock(parsearStock(textoStock), producto, otrosNombres);
  if (!modelo) return `no hay stock de ${producto}: ofrecele otro de la lista de stock`;
  const { sabores } = modelo;
  if (!sabores.length) return null;
  const listado = sabores.filter((s) => s.cantidad !== 0).map((s) => s.texto + (s.cantidad ? ` (${s.cantidad})` : "")).join(", ");
  const pedidas = palabras(variante);
  if (!pedidas.length) return `falta el sabor de ${producto}; con stock hay: ${listado}`;
  const candidatos = sabores
    .map((s) => ({ s, puntaje: pedidas.filter((w) => coincidencia(w, palabras(s.texto)) > 0).length / pedidas.length }))
    .filter((x) => x.puntaje >= 2 / 3)
    .sort((a, b) => b.puntaje - a.puntaje || palabras(a.s.texto).length - palabras(b.s.texto).length);
  const sabor = candidatos[0];
  // "menta" en un modelo con Cool Mint y Winter Mint: no se elige uno por el cliente, se le pregunta.
  const empatados = candidatos.filter((x) => x.puntaje === (sabor && sabor.puntaje) && x.s.cantidad !== 0);
  if (empatados.length > 1 && !empatados.some((x) => normalizar(x.s.texto) === normalizar(variante))) {
    return `"${variante}" puede ser más de un sabor de ${producto}: ${empatados.map((x) => x.s.texto).join(", ")}. Preguntale al cliente cuál quiere`;
  }
  if (!sabor || sabor.s.cantidad === 0) return `no hay stock de ${producto} ${variante}; con stock hay: ${listado}`;
  if (sabor.s.cantidad !== null && sabor.s.cantidad < cantidad) return `de ${producto} ${sabor.s.texto} hay solo ${sabor.s.cantidad}`;
  return null;
}

// El modelo de stock de un producto de precios: null si su lista no tiene stock cargado.
function stockDelProducto(op, producto) {
  const campo = STOCK_DE[producto.lista];
  if (!campo || !textoDe(op[campo])) return null;
  return modeloEnStock(parsearStock(op[campo]), producto.nombre, nombresDeLaLista(op, producto.lista)) || { titulo: "", sabores: [] };
}

// Formato físico de los productos THC, confirmado por el negocio. No dice nada de stock ni precios.
function fichaDelProducto(nombre, lista) {
  if (lista !== "PRECIOS_THC") return null;
  const n = normalizar(nombre);
  // El formato del modelo prevalece sobre palabras que también pueden ser parte de un sabor.
  if (/\b(?:dozo|blow)\b/.test(n)) {
    return { tipoDispositivo: "descartable todo en uno", bateriaIntegrada: true, capsulaIntercambiable: false, requierePenExterno: false,
      compatibilidadPen: "No se conecta a un pen ni a una batería externa. No es una cápsula intercambiable; no corresponde revisar una rosca 510 para conectarlo." };
  }
  // Todas las cápsulas son rosca 510 (Jeeter también): antes solo se reconocían Cookies, Muha y 028, y con una
  // Jeeter el bot decía «no puedo confirmar» y pedía fotos del pen (caso Elías, 10/12). Los combos traen su batería.
  if (/\bcapsulas?\b/.test(n) && !/\b(?:combo|bateria)\b/.test(n)) {
    return { tipoDispositivo: "cápsula intercambiable", bateriaIntegrada: false, capsulaIntercambiable: true, requierePenExterno: true,
      // Regla del negocio (Lucio, 5/11 y 10/12): la rosca 510 es universal. No se piden fotos del pen ni de la rosca.
      compatibilidadPen: "Rosca 510, que es universal: es compatible con cualquier pen o batería a rosca 510. Nunca pidas fotos del pen ni de la rosca. Si el cliente duda, decile: «La rosca 510 es universal y es compatible con nuestras cápsulas. Para sacarte la duda, buscá el modelo de tu batería en Google y fijate si dice rosca 510»." };
  }
  return null;
}

// Lo que dice la lista sobre si un accesorio Apple es original: el agente no lo puede afirmar por su cuenta.
function autenticidadDeclarada(producto) {
  const texto = normalizar(producto.nombre + " " + (producto.lineas || []).join(" "));
  if (/original/.test(texto)) return "original según la lista del negocio";
  if (/foxconn|foxcom/.test(texto)) return "Foxconn según la lista del negocio; no equivale por sí solo a original Apple";
  return "no especificada; no afirmar original ni Foxconn";
}

// Los modelos con stock que no son de ningún producto de la lista de precios (`propios`: los nombres de
// stock que ya tienen el suyo). Van con el producto de la lista mayorista, si está, para cotizarlos por mayor.
function modelosSinPrecio(op, propios) {
  const listaMayorista = parsearMayorista(op.preciosMayoristaTexto);
  return Object.entries(STOCK_DE).flatMap(([lista, campo]) => parsearStock(op[campo])
    .filter((m) => !propios.has(m.nombre) && m.sabores.some((s) => s.cantidad !== 0))
    .map((modelo) => {
      const mayorista = lista === "preciosVapesTexto" ? productoMayorista(listaMayorista, modelo.nombre) : null;
      const p = { nombre: modelo.nombre, detalle: "", lineas: [modelo.nombre], precios: {}, lista, sinPrecio: true, mayorista };
      return { p, modelo, sabores: modelo.sabores.filter((s) => s.cantidad !== 0) };
    }));
}

// Palabras que no distinguen un producto ("¿qué vapes tenés?"): no cuentan para buscar.
const PALABRAS_GENERICAS = new Set(["vape", "vapes", "vaper", "vapers", "pod", "pods", "descartable", "descartables", "thc", "nicotina",
  "perfume", "perfumes", "accesorio", "accesorios", "stock", "precio", "precios", "lista", "catalogo", "hay", "tenes", "tienen", "tenian",
  "que", "sabor", "sabores", "producto", "productos", "quiero", "busco", "uno", "una", "vapo", "vapos"]);

// Cómo le dicen los clientes a las cápsulas THC (Lucio, 10/12): «cart», «cap», «cap de wax» son «cápsula».
// «Wax» solo acompaña («cap de wax»): no es un producto aparte.
const SINONIMOS = { cart: "capsula", carts: "capsulas", cartucho: "capsula", cartuchos: "capsulas", cap: "capsula", caps: "capsulas", wax: null };

// Lo que hay de lo que pidió el cliente: los modelos que coinciden, con sus sabores en stock. El agente
// no recibe el catálogo entero en cada turno (se paga en cada respuesta) y se busca con el mismo
// buscador que después cobra.
function buscarEnCatalogo(op, consulta, { conPrecios = true } = {}) {
  const q = palabras(consulta).map((w) => (w in SINONIMOS ? SINONIMOS[w] : w)).filter((w) => w && !PALABRAS_GENERICAS.has(w));
  const ofertas = parsearProductos(op.ofertasTexto);
  const precios = (p) => Object.entries(p.precios).map(([n, m]) => `${n}x ${pesos(m)}`).join(", ");
  const respuesta = { ok: true, consulta: String(consulta || ""), resultados: [] };
  if (q.length) {
    const conStock = productosEnPesos(op).map((p) => {
      const modelo = stockDelProducto(op, p);
      const sabores = modelo && modelo.sabores.filter((s) => s.cantidad !== 0);
      return { p, modelo, sabores };
    });
    // Un modelo que está en stock pero todavía no en la lista de precios (uno nuevo) también se encuentra:
    // nunca se le dice al cliente que no hay algo que sí hay.
    conStock.push(...modelosSinPrecio(op, new Set(conStock.map((x) => x.modelo && x.modelo.nombre).filter(Boolean))));
    // Se busca en el nombre, la descripción y los sabores con stock ("watermelon" trae los modelos que lo tienen).
    const puntaje = ({ p, sabores }) => {
      const enTodo = [p.nombre, ...(p.lineas || []), p.detalle, ...(sabores || []).map((s) => s.texto)].flatMap(palabras);
      return q.filter((w) => coincidencia(w, enTodo) > 0).length / q.length;
    };
    let hallados = conStock.map((x) => ({ ...x, s: puntaje(x), exacto: !!buscarProducto([x.p], consulta)?.producto }))
      .filter((x) => x.s >= (q.length === 1 ? 1 : 0.5))
      .sort((a, b) => b.s - a.s || b.exacto - a.exacto);
    // Si hay productos que coinciden con todo lo pedido, los parciales sobran ("ice king" no trae "Sweet King").
    if (hallados.some((x) => x.s === 1)) hallados = hallados.filter((x) => x.s === 1);
    respuesta.resultados = hallados.slice(0, 8).map(({ p, modelo, sabores }) => {
      const r = { lista: NOMBRE_LISTA[p.lista], nombre: p.nombre, detalle: (p.lineas || []).filter((l) => l !== p.nombre).join(" · ") };
      if (p.sinPrecio) {
        r.sinPrecioPorUnidad = true;
        if (conPrecios && p.mayorista) r.preciosMayoristas = Object.entries(p.mayorista.precios).map(([n, c]) => `${n}x USD ${c / 100} c/u`).join(", ");
        r.aviso = `Lo tenemos, pero todavía no tiene precio por unidad cargado. ${p.mayorista ? `Desde ${MINIMO_MAYORISTA} unidades va a precio mayorista y se cotiza normal. ` : ""}`
          + `Por menos, decile que lo tenemos y derivá con motivo producto_sin_precio para que el equipo le pase el precio: no inventes uno.`;
      } else if (conPrecios) {
        r.precios = precios(p);
        const oferta = ofertaDe(ofertas, p);
        if (oferta) r.oferta = precios(oferta);
      }
      if (p.lista === "appleTexto") r.autenticidadDeclarada = autenticidadDeclarada(p);
      if (sabores) {
        r.saboresConStock = sabores.length ? sabores.map((s) => s.texto + (s.cantidad ? ` (${s.cantidad})` : "")) : "sin stock";
        // Si lo buscado es un sabor ("menta"), cuáles de este modelo son. Solo cuentan las palabras
        // que no son del nombre del modelo ("ice king" no filtra los sabores Ice).
        const delModelo = [p.nombre, ...(p.lineas || [])].flatMap(palabras);
        const deSabor = q.filter((w) => !coincidencia(w, delModelo));
        const coinciden = deSabor.length ? sabores.filter((s) => deSabor.some((w) => coincidencia(w, palabras(s.texto)) > 0)) : [];
        if (coinciden.length) r.saboresQueCoinciden = coinciden.map((s) => s.texto + (s.cantidad ? ` (${s.cantidad})` : ""));
        // El pedazo de la lista de stock de este modelo, tal como lo escribió el depósito.
        if (sabores.length) r.bloqueStock = [modelo.titulo, "", ...sabores.map((s) => s.linea)].join("\n");
      } else {
        // Perfumes, Apple y accesorios no tienen lista de stock: lo que está en el panel, está (Lucio, 17/12).
        r.enStock = true;
      }
      const ficha = fichaDelProducto(p.nombre, r.lista);
      if (ficha) {
        r.fichaProducto = ficha;
        // Un descartable no lleva rosca: se sacan de la descripción las líneas que lo contradicen.
        if (!ficha.capsulaIntercambiable) r.detalle = r.detalle.split(" · ").filter((s) => !/510|rosca|intercambiable|compatib|capsulas?/i.test(s)).join(" · ");
      }
      return r;
    });
  }
  if (conPrecios && /mayor/i.test(consulta || "") && textoDe(op.preciosMayoristaTexto)) respuesta.listaMayorista = textoDe(op.preciosMayoristaTexto);
  if (textoDe(op.informacionProductosTexto)) respuesta.informacionAdicionalProductos = textoDe(op.informacionProductosTexto);
  if (!respuesta.resultados.length) {
    respuesta.indice = Object.fromEntries(LISTAS_CON_PRECIO.map((campo) => [NOMBRE_LISTA[campo], parsearProductos(op[campo]).map((p) => p.nombre)]).filter(([, v]) => v.length));
    respuesta.nota = q.length
      // Cierra la búsqueda: el modelo, si no, sigue probando nombres hasta agotar sus vueltas.
      ? `"${consulta}" no está en las listas de hoy: no lo tenemos. No lo busques de nuevo con otras palabras: respondé ya que no lo tenemos y ofrecé 2 o 3 parecidos del índice (si querés sus sabores o precio, una sola búsqueda por el nombre exacto del índice)`
      : "consulta general: si quiere ver todo, mandá la plantilla de esa categoría; si no, preguntale qué busca";
  }
  return respuesta;
}

// La misma lista sin precios, para mandar como stock ("CATÁLOGO" en vez de "LISTA DE PRECIOS").
const TIENE_PRECIO = /\$|\b(?:USD|USDT|ARS)\s*\d|\d[\d.,]*\s*(?:USD|USDT)\b/i;
function sinPrecios(texto) {
  const original = String(texto || "");
  if (!TIENE_PRECIO.test(original) && !/lista de precios/i.test(original)) return original.trim();
  return original.split("\n").map((linea) => {
    let s = linea.replace(/lista de precios/gi, "CATÁLOGO");
    if (!TIENE_PRECIO.test(s)) return /precio liquidaci[oó]n/i.test(s) ? "" : s;
    s = s.replace(/(?:\s*[→:—–-]\s*)?(?:(?:USD|USDT|ARS)\s*)?\$\s*[\d.,]+(?:\s*(?:c\/u|cada uno|pesos|ARS))?/gi, "")
      .replace(/\b(?:USD|USDT|ARS)\s*[\d.,]+(?:\s*c\/u)?|[\d.,]+\s*(?:USD|USDT)(?:\s*c\/u)?/gi, "")
      .trim();
    // Un renglón que solo tenía el precio ("💰 1x $22.000") desaparece.
    if (/^[^\p{L}\p{N}]*(?:\d+\s*x\s*)?[→:—–-]*$/u.test(s)) return "";
    if (/^(?:precio|total|subtotal|desde|c\/u)\s*[:→-]?$/i.test(s.replace(/[^\p{L}\p{N}\s/:→-]/gu, ""))) return "";
    return s;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

module.exports = {
  LISTAS_DEL_PANEL, STOCK_DE, esNombre, parsearProductos, productosEnPesos, nombresDeLaLista, buscarProducto, productoDeLinea, faltaStock, parsearStock,
  MINIMO_MAYORISTA, parsearMayorista, precioMayorista, productoMayorista, buscarEnCatalogo, sinPrecios, fichaDelProducto,
};
