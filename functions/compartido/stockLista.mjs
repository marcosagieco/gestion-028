// Las listas de stock de /operativo (settings/operativo.stockNicotinaTexto y stockThcTexto): leerlas,
// descontar y devolver unidades, sacar un sabor y juntar dos versiones de la misma lista.
//
// Este archivo lo usan las dos partes, así la regla es una sola:
// - la web: src/pedidos/stockOperativo.js lo re-exporta (PedidosPage, OperativoPage, /escaner);
// - el servidor: functions/stock-escaneo.js lo importa con require() (Node 24 carga ESM sin await).
// Por eso no importa nada.
//
// Las listas son texto libre: un título por modelo (en mayúsculas) y debajo sus sabores, con la
// cantidad entre paréntesis ("Miami Mint 🌴🌿❄️ (3)"). En THC a veces no hay cantidad ("Gelato 🍦").
// Regla de Marcos (01/12): lo que se termina se BORRA de la lista (no queda en (0)); si el modelo se
// queda sin sabores, se borra también su título. La web de venta (028import.com, vía stockPublico)
// oculta todo lo que no figura.

export const LISTAS_STOCK = { stockNicotinaTexto: 'Nicotina', stockThcTexto: 'THC' };
// THC no se escanea ni se descuenta (Marcos, 02/12): su lista se maneja a mano.
export const CAMPO_THC = 'stockThcTexto';

const sinAcentos = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const palabras = (s) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/).filter(w => w.length > 0);
const SEPARADOR = /^[\s⸻━─—–=_-]+$/;
const CANTIDAD = /\((\d+)\)\s*$/;
const RUIDO = /stock|lista/i;

// Igual que esNombre del bot (functions/bot/catalogo.js): un renglón casi todo en mayúsculas es un modelo.
export const esTitulo = (linea) => {
  const letras = linea.match(/\p{L}/gu) || [];
  const mayus = letras.filter(c => c !== c.toLowerCase()).length;
  return letras.length >= 2 && mayus / letras.length >= 0.6;
};
// La clave de un modelo o sabor: sin emojis, acentos, mayúsculas ni cantidad. «Miami Mint 🌴 (3)» → «miami mint».
export const claveDe = (texto) => palabras(String(texto || '').replace(CANTIDAD, '')).join(' ');
// Para mostrar: sin emojis ni cantidad.
export const textoLimpio = (texto) => String(texto || '').replace(CANTIDAD, '').replace(/[^\p{L}\p{N}\s.,&'’%+/-]/gu, ' ').replace(/\s+/g, ' ').trim();

// "ice" = "ice"; plurales y cortes ("blueberr" / "blueberry") cuentan como la misma palabra.
const igual = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));
const esta = (w, lista) => lista.some(x => igual(w, x));

// Cada renglón de una lista: { indice, linea, tipo: 'titulo' | 'sabor' | 'otro', titulo?, modeloClave?, saborClave?, cantidad? }.
function parsear(lineas) {
  let titulo = null;
  return lineas.map((cruda, indice) => {
    const linea = cruda.trim();
    if (!linea || SEPARADOR.test(linea) || RUIDO.test(linea)) return { indice, linea: cruda, tipo: 'otro' };
    if (esTitulo(linea)) {
      titulo = { indice, linea: cruda, clave: claveDe(linea) };
      return { indice, linea: cruda, tipo: 'titulo', modeloClave: titulo.clave };
    }
    if (!titulo) return { indice, linea: cruda, tipo: 'otro' };
    const m = linea.match(CANTIDAD);
    return { indice, linea: cruda, tipo: 'sabor', titulo, modeloClave: titulo.clave, saborClave: claveDe(linea), cantidad: m ? Number(m[1]) : null };
  });
}
const renglones = (op, campo) => String(op?.[campo] || '').split('\n');

// ── ¿Es de THC? ──
// Por el nombre: si coincide con un modelo de las listas de THC de /operativo (stock o precios) y no con
// uno de nicotina. «Cápsulas Jeeter 1ml Berry White» → sí; «Fume Pro Black Ice» → no.
const LISTAS_THC = ['stockThcTexto', 'preciosThcTexto'];
const LISTAS_NICOTINA = ['stockNicotinaTexto', 'preciosVapesTexto'];
const NO_ES_MODELO = new Set(['stock', 'lista', 'precios', 'precio', 'clientes', 'completo', 'actualizado', 'thc', 'vapes', 'import']);
function modelosDe(op, campos) {
  const out = [];
  for (const campo of campos) {
    for (const cruda of renglones(op, campo)) {
      const linea = cruda.trim();
      if (!linea || SEPARADOR.test(linea) || /\$\s*\d/.test(linea) || !esTitulo(linea)) continue;
      const ws = palabras(linea.replace(CANTIDAD, '')).filter(w => !NO_ES_MODELO.has(w));
      if (ws.length) out.push(ws);
    }
  }
  return out;
}
const coincideModelo = (P, T) => T.filter(w => esta(w, P)).length / T.length >= 2 / 3;
// También los modelos de THC que hoy no están en las listas (Dozo, Ghost, Astro…): los de THC se miden
// en ml o gramos chicos («2.5ML», «3,5ML», «7ML»; los perfumes son de 50 ml para arriba) o son cápsulas,
// baterías, pens, gomitas. Los vapes de nicotina se miden en pitadas («40K»).
const PALABRAS_THC = ['thc', 'elfthc', 'capsula', 'capsulas', 'cartucho', 'cartuchos', 'gummies', 'gomitas', 'rosin', 'bateria', 'pen'];
const MEDIDA_THC = /(\d+(?:[.,]\d+)?)\s*(ml|g|gr)\b/i;
export function esProductoThc(op, nombre) {
  const P = palabras(nombre);
  if (!P.length) return false;
  if (P.includes('thc')) return true;
  const medida = String(nombre || '').match(MEDIDA_THC);
  const porNombre = P.some(w => PALABRAS_THC.includes(w)) || (medida && parseFloat(medida[1].replace(',', '.')) <= 10);
  if (!porNombre && !modelosDe(op, LISTAS_THC).some(T => coincideModelo(P, T))) return false;
  return !modelosDe(op, LISTAS_NICOTINA).some(T => coincideModelo(P, T));
}
// Un ítem de pedido ({ producto, variante }) o escaneado ({ product, variant }).
export const esItemThc = (op, it) => esProductoThc(op, `${it?.producto || it?.product || ''} ${it?.variante || it?.variant || ''}`);

// Todos los sabores de las dos listas, para elegir uno a mano: [{ campo, lista, modelo, sabor, ref, cantidad, linea }].
// Con { sinThc: true }, solo los de nicotina (los que descuenta el escaneo).
export function lineasDeStock(op, { sinThc = false } = {}) {
  const out = [];
  for (const [campo, lista] of Object.entries(LISTAS_STOCK)) {
    if (sinThc && campo === CAMPO_THC) continue;
    for (const r of parsear(renglones(op, campo))) {
      if (r.tipo !== 'sabor') continue;
      out.push({ campo, lista, modelo: textoLimpio(r.titulo.linea), sabor: textoLimpio(r.linea), cantidad: r.cantidad, linea: r.linea.trim(),
        ref: { campo, modelo: r.modeloClave, sabor: r.saborClave } });
    }
  }
  return out;
}
export const claveRef = (ref) => `${ref.campo}|${ref.modelo}|${ref.sabor}`;

// Los renglones de las listas que son ese producto (búsqueda flexible por nombre, para cuando no se
// sabe el renglón exacto): [{ campo, indice, modelo, linea, exacto }].
export function renglonesDe(op, faltante) {
  const P = palabras(faltante.producto);
  const V = palabras(faltante.variante);
  const todas = [...P, ...V];
  const hallados = [];
  for (const campo of Object.keys(LISTAS_STOCK)) {
    for (const r of parsear(renglones(op, campo))) {
      if (r.tipo !== 'sabor') continue;
      const linea = r.linea.trim();
      const sabor = palabras(linea.replace(CANTIDAD, ''));
      if (!sabor.length) continue;
      // El sabor: el que se eligió, o (si se escribió todo junto, «Ice King Peach») las palabras del renglón.
      const esSabor = V.length ? V.every(w => esta(w, sabor)) : sabor.every(w => esta(w, todas));
      if (!esSabor) continue;
      // El modelo: lo que queda del producto sin el sabor tiene que estar en el título, o casi todo el
      // título en el producto («ELFBAR ICE KING 40K» para «Elfbar Ice King»).
      const modeloPalabras = palabras(r.titulo.linea);
      const delModelo = P.filter(w => !esta(w, sabor));
      const enTitulo = delModelo.length > 0 && delModelo.every(w => esta(w, modeloPalabras));
      const tituloEnProducto = modeloPalabras.filter(w => esta(w, P)).length / modeloPalabras.length >= 2 / 3;
      if (enTitulo || tituloEnProducto) hallados.push({ campo, indice: r.indice, modelo: r.titulo.linea.trim(), linea, exacto: V.length > 0 && sabor.every(w => esta(w, V)) });
    }
  }
  // «Strawberry» en un modelo con «Strawberry» y «Strawberry Kiwi»: vale el que es exactamente ese sabor.
  const exactos = hallados.filter(h => h.exacto);
  return hallados.length > 1 && exactos.length === 1 ? exactos : hallados;
}

// El renglón de stock de un producto escaneado: el que tiene el ítem, el que se le asignó a su código
// de barras, o el único que coincide por nombre. null si no se sabe.
export function refDeItem(op, item, codigosBarra) {
  if (item?.operativo?.campo) return item.operativo;
  const delCodigo = item?.codigo && codigosBarra?.[item.codigo]?.operativo;
  if (delCodigo?.campo) return delCodigo;
  const variante = item?.variant === 'Único' ? '' : item?.variant;
  const r = renglonesDe(op, { producto: item?.product, variante });
  if (r.length !== 1) return null;
  return { campo: r[0].campo, modelo: claveDe(r[0].modelo), sabor: claveDe(r[0].linea) };
}

// ── Cambios sobre un arreglo de renglones ──

const buscar = (lineas, ref) => parsear(lineas).find(r => r.tipo === 'sabor' && r.modeloClave === ref.modelo && r.saborClave === ref.sabor);

// Borra el renglón de un sabor y, si su modelo se queda sin sabores, también el título.
function borrarSabor(lineas, r) {
  lineas.splice(r.indice, 1);
  const quedan = parsear(lineas).some(x => x.tipo === 'sabor' && x.titulo.indice === r.titulo.indice);
  if (!quedan) lineas.splice(r.titulo.indice, 1);
}

// Pone un renglón de sabor debajo de su modelo (al final de sus sabores). Si el modelo no está, lo agrega al final.
function insertarSabor(lineas, modeloClave, titulo, linea) {
  const p = parsear(lineas);
  const t = p.find(r => r.tipo === 'titulo' && r.modeloClave === modeloClave);
  if (!t) {
    while (lineas.length && !lineas[lineas.length - 1].trim()) lineas.pop();
    lineas.push('', titulo, '', linea);
    return;
  }
  const delModelo = p.filter(r => r.tipo === 'sabor' && r.titulo.indice === t.indice);
  const pos = delModelo.length ? delModelo[delModelo.length - 1].indice + 1
    : (lineas[t.indice + 1] !== undefined && !lineas[t.indice + 1].trim() ? t.indice + 2 : t.indice + 1);
  lineas.splice(pos, 0, linea);
}

const conCantidad = (linea, n) => CANTIDAD.test(linea) ? linea.replace(CANTIDAD, `(${n})`) : `${linea.replace(/\s+$/, '')} (${n})`;

// Sin renglones en blanco de más ni separadores seguidos (quedan al borrar un modelo entero).
function ordenar(lineas) {
  const out = [];
  for (const l of lineas) {
    const blanco = !l.trim();
    if (blanco && out.length && !out[out.length - 1].trim()) continue;
    if (SEPARADOR.test(l.trim()) && l.trim()) {
      const previo = [...out].reverse().find(x => x.trim());
      if (!previo || SEPARADOR.test(previo.trim())) continue;
    }
    out.push(l);
  }
  while (out.length && (!out[out.length - 1].trim() || SEPARADOR.test(out[out.length - 1].trim()))) out.pop();
  return out;
}

// Descuenta `n` unidades (n > 0). Devuelve { estado, descontado, linea, titulo }:
//   'descontado' (quedan), 'borrado' (llegó a 0 y se sacó de la lista), 'sin_cantidad' (el renglón no
//   tiene número: no se toca), 'no_estaba' (no está en la lista: no se toca).
function descontar(lineas, ref, n) {
  const r = buscar(lineas, ref);
  if (!r) return { estado: 'no_estaba', descontado: 0 };
  const base = { linea: r.linea.trim(), titulo: r.titulo.linea.trim() };
  if (r.cantidad === null) return { ...base, estado: 'sin_cantidad', descontado: 0 };
  const queda = r.cantidad - n;
  if (queda > 0) { lineas[r.indice] = conCantidad(r.linea, queda); return { ...base, estado: 'descontado', descontado: n, queda }; }
  borrarSabor(lineas, r);
  return { ...base, estado: 'borrado', descontado: r.cantidad, queda: 0, faltaron: -queda };
}

// Devuelve `n` unidades (n > 0). Si el renglón se había borrado, lo vuelve a poner con su texto de antes.
function devolver(lineas, ref, n, { linea, titulo } = {}) {
  const r = buscar(lineas, ref);
  if (r && r.cantidad !== null) { lineas[r.indice] = conCantidad(r.linea, r.cantidad + n); return { estado: 'sumado', devuelto: n }; }
  if (r) return { estado: 'sin_cantidad', devuelto: 0 };
  if (!linea || !titulo) return { estado: 'no_se_pudo', devuelto: 0 };
  insertarSabor(lineas, ref.modelo, titulo, conCantidad(linea, n));
  return { estado: 'repuesto', devuelto: n };
}

function conLineas(op, fn) {
  const textos = Object.fromEntries(Object.keys(LISTAS_STOCK).map(c => [c, renglones(op, c)]));
  const tocados = new Set();
  const salida = fn(textos, tocados);
  const cambios = Object.fromEntries([...tocados].map(c => [c, ordenar(textos[c]).join('\n')]));
  return { cambios, ...salida };
}

// ── Lo que usa el escaneo ──

// Lleva la lista de lo que ya se descontó por un pedido (o una salida) a lo que corresponde ahora.
//   aplicado: [{ ref, cantidad, descontado, linea, titulo }] — lo que ya se hizo (cantidad = lo escaneado,
//             descontado = lo que de verdad se pudo restar de la lista).
//   objetivo: [{ ref, cantidad }] — lo escaneado ahora ([] si el pedido se canceló).
// Devuelve { cambios: { campo: textoNuevo }, aplicado: nuevo, movimientos: [...] }. Volver a llamarla con
// el aplicado que devolvió no cambia nada, así el trigger del servidor no se pisa a sí mismo.
export function sincronizarStock(op, aplicado = [], objetivo = []) {
  const antes = new Map((aplicado || []).map(a => [claveRef(a.ref), { ...a }]));
  const ahora = new Map();
  for (const o of objetivo || []) {
    if (!o?.ref?.campo || !(Number(o.cantidad) > 0)) continue;
    const k = claveRef(o.ref);
    const prev = ahora.get(k);
    ahora.set(k, { ref: o.ref, cantidad: (prev?.cantidad || 0) + Number(o.cantidad) });
  }
  return conLineas(op, (textos, tocados) => {
    const nuevo = [];
    const movimientos = [];
    for (const k of new Set([...antes.keys(), ...ahora.keys()])) {
      const a = antes.get(k) || { ref: ahora.get(k).ref, cantidad: 0, descontado: 0 };
      const quiero = ahora.get(k)?.cantidad || 0;
      const entrada = { ...a, cantidad: quiero };
      const lineas = textos[a.ref.campo];
      if (!lineas) continue;
      if (quiero > a.cantidad) {
        const r = descontar(lineas, a.ref, quiero - a.cantidad);
        if (r.descontado) tocados.add(a.ref.campo);
        entrada.descontado = (a.descontado || 0) + r.descontado;
        if (r.linea) { entrada.linea = r.linea; entrada.titulo = r.titulo; }
        movimientos.push({ ref: a.ref, delta: -(quiero - a.cantidad), ...r });
      } else if (quiero < a.cantidad) {
        // Se devuelve solo lo que de verdad se había descontado.
        const n = Math.min(a.cantidad - quiero, a.descontado || 0);
        if (n > 0) {
          const r = devolver(lineas, a.ref, n, a);
          if (r.devuelto) tocados.add(a.ref.campo);
          entrada.descontado = (a.descontado || 0) - r.devuelto;
          movimientos.push({ ref: a.ref, delta: n, ...r });
        }
      }
      if (quiero > 0 || (entrada.descontado || 0) > 0) nuevo.push(entrada);
    }
    return { aplicado: nuevo, movimientos };
  });
}

// «No hay stock» en /pedidos: saca de la lista los faltantes que se encuentran sin dudas.
// Devuelve { cambios, resultado: [{ faltante, estado: 'sacado' | 'no_encontrado' | 'ambiguo', linea?, opciones? }] }.
export function sacarDeLaLista(op, faltantes) {
  return conLineas(op, (textos, tocados) => ({
    resultado: faltantes.map(f => {
      const nombre = [f.producto, f.variante].filter(Boolean).join(' ');
      const r = renglonesDe(op, f);
      if (!r.length) return { faltante: nombre, estado: 'no_encontrado' };
      if (r.length > 1) return { faltante: nombre, estado: 'ambiguo', opciones: r.map(x => `${x.modelo}: ${x.linea}`) };
      const ref = { campo: r[0].campo, modelo: claveDe(r[0].modelo), sabor: claveDe(r[0].linea) };
      const hallado = buscar(textos[ref.campo], ref);
      if (!hallado) return { faltante: nombre, estado: 'no_encontrado' };
      borrarSabor(textos[ref.campo], hallado);
      tocados.add(ref.campo);
      return { faltante: nombre, estado: 'sacado', linea: r[0].linea };
    }),
  }));
}

// ── /operativo: juntar lo que alguien editó con lo que cambió el escaneo mientras tanto ──
// base: la lista cuando empezó a editar; local: lo que escribió; remoto: cómo está guardada ahora.
// Cada sabor que cambió en remoto y la persona no tocó, se lleva a lo suyo (descuentos, borrados y
// renglones repuestos). Si los dos tocaron el mismo sabor, gana lo que escribió la persona.
// Devuelve { texto, aplicados, conflictos }.
export function juntarListas(base, local, remoto) {
  const mapa = (texto) => new Map(parsear(String(texto || '').split('\n')).filter(r => r.tipo === 'sabor').map(r => [`${r.modeloClave}|${r.saborClave}`, r]));
  const B = mapa(base), R = mapa(remoto), L = mapa(local);
  const lineas = String(local || '').split('\n');
  let aplicados = 0, conflictos = 0;
  for (const k of new Set([...B.keys(), ...R.keys()])) {
    const b = B.get(k)?.linea.trim(), r = R.get(k)?.linea.trim(), l = L.get(k)?.linea.trim();
    if (r === b) continue;
    if (l !== b) { if (l !== r) conflictos++; continue; }
    const [modeloClave, saborClave] = k.split('|');
    const actual = buscar(lineas, { modelo: modeloClave, sabor: saborClave });
    if (r === undefined) { if (actual) borrarSabor(lineas, actual); }
    else if (actual) lineas[actual.indice] = R.get(k).linea;
    else insertarSabor(lineas, modeloClave, R.get(k).titulo.linea.trim(), R.get(k).linea.trim());
    aplicados++;
  }
  return { texto: aplicados ? ordenar(lineas).join('\n') : String(local || ''), aplicados, conflictos };
}
