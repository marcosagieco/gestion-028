// Tipo de cliente de un pedido según sus compras anteriores, para que «Anotar venta» en /pedidos
// (PedidosPage → handleAbrirFinalizar) lo complete solo.
//
// El historial sale de los pedidos finalizados que /pedidos ya tiene cargados (todos, de siempre), por
// teléfono: no hay una colección aparte que cargar ni que se pueda desfasar. Así entran todos los que
// compraron antes, y editar o volver a abrir una venta no suma una compra de más.
//
// Regla (Marcos 27/11; audio del cliente 03/12):
//   - ya compró y alguna vez vino por publicidad → «Clientes - Publicidad»
//   - ya compró (solo orgánico)                  → «Frecuente»
//   - Revendedor y Dropdeal se mantienen si fue lo último que se anotó
//   - nunca compró y el bot vio que llegó por un anuncio → «Nuevo - Publicidad»
//   - nunca compró, pedido del bot sin anuncio           → «Nuevo - Orgánico» (el historial arranca el 02/09/2026:
//     quien compró antes y no volvió desde entonces aparece como nuevo; el panel avisa que lo revisen)
//   - nunca compró, pedido cargado a mano: no se sabe por dónde llegó → queda para elegir

const PUBLICIDAD = ['Nuevo - Publicidad', 'Clientes - Publicidad'];
const SE_MANTIENEN = ['Revendedor', 'Dropdeal'];

// Los últimos 10 dígitos de un teléfono argentino, o null: así «5491140987284», «+54 9 11 4098-7284» y
// «1140987284» son el mismo cliente.
export function claveTelefono(valor) {
  const digitos = String(valor || '').replace(/\D/g, '');
  return digitos.length >= 10 && digitos.length <= 13 ? digitos.slice(-10) : null;
}

// El teléfono de un pedido: el del bot, o el que está en el mensaje después del nombre
// («Fede — 5491140987284»), como lo arman la web y los pedidos cargados a mano.
export function telefonoDePedido(p) {
  const delBot = claveTelefono(p?.telefono);
  if (delBot) return delBot;
  const m = String(p?.mensaje || '').match(/[—–-]\s*\+?(\d[\d\s-]{8,17}\d)/);
  return m ? claveTelefono(m[1]) : null;
}

// Las compras anteriores del cliente de `pedido`: { compras, tipos: { tipo: n }, ultimoTipo, ultimaCompra },
// o null si nunca compró. Cuenta los finalizados con venta anotada, sin contar este mismo pedido.
export function historialDelCliente(pedido, pedidos) {
  const tel = telefonoDePedido(pedido);
  if (!tel) return null;
  let h = null;
  for (const p of pedidos || []) {
    if (p.id === pedido.id || p.estado !== 'finalizado' || !p.venta?.tipoCliente) continue;
    if (telefonoDePedido(p) !== tel) continue;
    const tipo = p.venta.tipoCliente;
    const fecha = String(p.finalizadoAt || p.createdAt || '');
    h ||= { compras: 0, tipos: {}, ultimoTipo: null, ultimaCompra: '' };
    h.compras += 1;
    h.tipos[tipo] = (h.tipos[tipo] || 0) + 1;
    if (fecha >= h.ultimaCompra) { h.ultimaCompra = fecha; h.ultimoTipo = tipo; }
  }
  return h;
}

// { telefono, historial, tipo, motivo } para el pedido, o null si no tiene teléfono (queda como siempre).
// tipo '' = no se puede saber, lo elige una persona.
export function tipoClienteDelPedido(pedido, pedidos) {
  const telefono = telefonoDePedido(pedido);
  if (!telefono) return null;
  const historial = historialDelCliente(pedido, pedidos);
  if (historial) {
    const tipo = SE_MANTIENEN.includes(historial.ultimoTipo) ? historial.ultimoTipo
      : PUBLICIDAD.some(t => historial.tipos[t] > 0) ? 'Clientes - Publicidad'
      : 'Frecuente';
    return { telefono, historial, tipo, motivo: 'ya_compro' };
  }
  if (pedido.publicidad) return { telefono, historial, tipo: 'Nuevo - Publicidad', motivo: 'nuevo_anuncio' };
  if (pedido.origen === 'bot_n8n') return { telefono, historial, tipo: 'Nuevo - Organico', motivo: 'nuevo_organico' };
  return { telefono, historial, tipo: '', motivo: 'nuevo_sin_dato' };
}
