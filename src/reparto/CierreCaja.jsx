import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, increment, onSnapshot, query, where, writeBatch, setDoc, updateDoc } from 'firebase/firestore';
import { useBilleteras, nombreConAlias } from '../billeteras';
import { X, ArrowLeft, Image as ImageIcon, Loader2, AlertTriangle, CheckCircle2, ChevronDown, Copy, Plus, Trash2, RotateCcw, FileText, Pencil } from 'lucide-react';
import CorregirCobroModal from './CorregirCobroModal';
import { METODO_POR_ID, diaLocal, formatARS, formatUSD, labelMetodo, labelPago } from './cobro';
import { repartidorConfig, repartidorDe } from './repartidores';
import { costoMotomensajeriaEstimado, medirCostoMotomensajeriaReal, MINIMO_POR_ENVIO } from './motomensajeria';

// Cierre de caja con cada motomensajero, con la misma forma que el cierre que se armaba a mano y se
// mandaba por WhatsApp:
//
//   💵 Recibido por la moto ......... lo que cobró y quedó en sus manos: efectivo y lo que el
//                                      cliente le transfirió a SU cuenta (los dólares, aparte).
//   🏦 Transferencias directas ...... lo que entró a las cuentas de 028 (alias 1-4), al entregar o
//                                      antes (los que pagaron por el bot). No pasa por la moto.
//   🛵 Envíos para la moto .......... sus viajes (km medidos con Google Maps al entregar) y otros
//                                      gastos que se anotan a mano (ej. una guía de Vía Cargo).
//   💰 Saldo ........................ recibido − envíos − lo que ya te entregó a cuenta
//                                      (+ lo que vos le adelantaste).
//   ⚠️ Pendiente para cerrar exacto . pedidos donde lo cobrado no da el total, transferencias sin foto.
//
// Los cobros salen de `cobroEntrega` (lo carga el motomensajero al tocar "Entregado", ver
// CobroEntregaModal). Los movimientos a mano (ya te entregó plata, le adelantaste, gastos) van en
// `cajaMovimientos` con cierreId null hasta que se cierran.
//
// "Cerrar caja" salda todo lo pendiente de ese motomensajero: cobros rendidos, viajes pagados
// (igual que Inicio, que muestra la misma deuda) y movimientos cerrados, y guarda el cierre en
// `cierresCaja` con el texto para WhatsApp. Solo el depósito lo puede tocar.

const MOVIMIENTOS = {
  entrego: { label: 'Ya te entregó plata', corto: 'Ya entregó', signo: -1, ayuda: 'Plata que la moto te dio a cuenta antes del cierre.' },
  viaje: { label: 'Agregar un viaje', corto: 'Viaje', signo: -1, ayuda: 'Un viaje que hizo y no está en la lista (ej. fue a buscar algo, o fue y no pudo entregar). Se le paga con los demás.' },
  cargo: { label: 'Otro gasto de la moto', corto: 'Gasto', signo: -1, ayuda: 'Algo que le tenés que pagar además de los viajes (ej. una guía de Vía Cargo).' },
  adelanto: { label: 'Le adelantaste plata', corto: 'Adelanto', signo: +1, ayuda: 'Plata que le diste vos antes del cierre.' },
};

const nombreDia = (key, largo = false) => {
  if (!key) return 'Sin fecha';
  const [a, m, d] = key.split('-').map(Number);
  const f = new Date(a, m - 1, d);
  const dia = f.toLocaleDateString('es-AR', { weekday: 'long' });
  const fecha = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
  if (largo) return `${dia} ${fecha}`;
  if (key === diaLocal(new Date().toISOString())) return `Hoy ${fecha}`;
  if (key === diaLocal(new Date(Date.now() - 864e5).toISOString())) return `Ayer ${fecha}`;
  return `${dia} ${fecha}`;
};
const fechaHora = (iso) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const esEntrega = (p) => p.tipoEnvio === 'moto' && (p.estado === 'entregado' || p.estado === 'finalizado') && p.entregadoEn;
const lugar = (p) => (p.direccion?.texto || p.cliente || 'Sin dirección').split(',')[0].trim();
const comoLoRecibio = (medioPago) => medioPago === 'efectivo' ? 'en efectivo' : medioPago === 'repartidor' ? 'por transferencia a la moto' : labelMetodo(medioPago);

// Lo que el cliente ya había transferido a 028 antes de que salga la moto (pedidos del bot).
const pagadoAntes = (p) => {
  if (typeof p.total !== 'number') return 0;
  if (p.medioPago === 'transferencia' && p.comprobante) return p.total;
  if (p.medioPago === 'mitad y mitad' && p.comprobante && p.aTransferir > 0) return p.aTransferir;
  return 0;
};

// El día de un movimiento a mano: el que se eligió al anotarlo, o el día en que se anotó.
const diaMov = (m) => m.dia || diaLocal(m.fecha);
// Lo que se le paga a la moto además de los viajes de las entregas: viajes anotados aparte y gastos.
const esExtra = (m) => m.tipo === 'cargo' || m.tipo === 'viaje';
const tituloExtra = (m) => m.nota || (m.tipo === 'viaje' ? 'Viaje extra' : 'Otro gasto');

// Lo que ya se pagó del saldo de un cierre. Los cierres de antes no anotaban el pago: se toman como
// pagados (se cerraban cuando ya se había pagado).
const pagadoDeCierre = (ci) => ci.pagosSaldo
  ? ci.pagosSaldo.reduce((s, pg) => s + (Number(pg.monto) || 0), 0)
  : Math.abs(Math.round(ci.saldo || 0));
const faltaDeCierre = (ci) => Math.max(0, Math.abs(Math.round(ci.saldo || 0)) - pagadoDeCierre(ci));

// Cómo se pagó el saldo de un cierre.
const MEDIOS_PAGO_SALDO = { efectivo: 'Efectivo', transferencia: 'Transferencia' };
const aNumero = (s) => Math.round(parseFloat(String(s || '').replace(/\./g, '').replace(',', '.')) || 0);
// Las cuentas de Gastos (settings/wallets). Desde el 12/12/2026 cada cierre mueve la plata:
// - Los viajes y gastos de la moto (totalEnvios) salen de Efectivo: se pagan con la plata que juntó la
//   moto, que ya había entrado a Efectivo al finalizar cada pedido, o con efectivo tuyo.
// - Si una parte se pagó por transferencia, esa parte sale (o entra, si la moto te transfirió a vos)
//   de la cuenta elegida en vez de Efectivo.
// Lo que se movió queda en cierre.billeteras, para deshacerlo al borrar o reabrir el cierre. Los
// cierres anteriores no tienen billeteras y no mueven nada.
// Cuentas a las que se puede transferir: los nombres y alias salen de Gastos (settings/billeteras).
const CLAVES_TRANSFERENCIA = ['GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'LEMON', 'AHORROS'];
// Lo que mueve cada pago por transferencia: saldo > 0 (la moto te paga) entra a la cuenta y sale del
// efectivo que tenía la moto; saldo < 0 (le pagás vos) sale de la cuenta en vez de Efectivo.
const deltasDePagos = (pagos, saldo, signo = 1) => {
  const d = {};
  const sumar = (w, m) => { d[w] = (d[w] || 0) + m * signo; };
  (pagos || []).forEach(pg => {
    if (pg.medio !== 'transferencia' || !pg.cuenta || !(pg.monto > 0)) return;
    if (saldo > 0) { sumar('EFECTIVO', -pg.monto); sumar(pg.cuenta, pg.monto); }
    else { sumar('EFECTIVO', pg.monto); sumar(pg.cuenta, -pg.monto); }
  });
  return d;
};
const juntarDeltas = (...lista) => {
  const d = {};
  lista.forEach(x => Object.entries(x || {}).forEach(([w, m]) => { d[w] = (d[w] || 0) + m; }));
  Object.keys(d).forEach(w => { d[w] = Math.round(d[w]); if (!d[w]) delete d[w]; });
  return d;
};
const moverCuentas = async (db, deltas) => {
  const patch = {};
  Object.entries(deltas || {}).forEach(([w, m]) => { if (m && Number.isFinite(m)) patch[w] = increment(m); });
  if (Object.keys(patch).length) await setDoc(doc(db, 'settings', 'wallets'), patch, { merge: true });
};
const negar = (d) => Object.fromEntries(Object.entries(d || {}).map(([w, m]) => [w, -m]));

const detallePagos = (pagos) => pagos.map(pg => `${MEDIOS_PAGO_SALDO[pg.medio] || 'Pago'}${pg.cuenta ? ` (${nombreConAlias(pg.cuenta)})` : ''} ${formatARS(pg.monto)}`).join(' + ');
// Lo que se agrega al texto de WhatsApp del cierre cuando se paga al cerrar.
const textoPagos = (pagos, saldo) => {
  if (!pagos.length || Math.round(saldo) === 0) return '';
  const total = pagos.reduce((s, pg) => s + pg.monto, 0);
  const falta = Math.abs(Math.round(saldo)) - total;
  return `\n\n✅ *${saldo > 0 ? 'Te pagó' : 'Le pagaste'}:* ${detallePagos(pagos)}${falta > 0 ? `\n⏳ *Faltan ${formatARS(falta)}*` : ''}`;
};

// `dia` (YYYY-MM-DD): solo las entregas y movimientos de ese día, para cerrar día por día.
function cuentaPendiente(pedidos, repartidorId, movimientos, dia = null) {
  const suyos = pedidos.filter(p => repartidorDe(p) === repartidorId);
  // Solo las entregas hechas con el cierre de caja (las que tienen el cobro anotado) y que todavía no
  // entraron en un cierre. Los viajes de antes (cientos, nunca marcados como pagados) quedan afuera:
  // siguen en la deuda de Inicio como siempre.
  const abiertas = suyos.filter(p => esEntrega(p) && p.cobroEntrega && !p.cobroEntrega.cierreId && (!dia || diaLocal(p.entregadoEn) === dia))
    .sort((a, b) => new Date(a.entregadoEn) - new Date(b.entregadoEn));
  const cobros = abiertas.filter(p => !p.cobroEntrega.yaPagado);

  const recibido = []; // { p, medioPago, monto } — en manos de la moto, en pesos
  const dolares = [];
  const directo = []; // a cuentas de 028
  abiertas.forEach(p => {
    const antes = pagadoAntes(p);
    if (antes > 0) directo.push({ p, medioPago: p.cuentaCobro || 'antes', monto: antes, antes: true });
    if (p.cobroEntrega.yaPagado) return;
    (p.cobroEntrega.pagos || []).forEach(pg => {
      const fila = { p, medioPago: pg.medioPago, detalle: pg.detalle, monto: Number(pg.monto) || 0 };
      if (pg.medioPago === 'usd') dolares.push(fila);
      else if (METODO_POR_ID[pg.medioPago]?.loTieneElRepartidor) recibido.push(fila);
      else directo.push(fila);
    });
  });

  // El viaje de cada entrega. Si la medición con Google Maps no llegó a guardarse se usa el
  // estimado en línea recta, para que nunca cuente $0.
  const viajes = abiertas
    .filter(p => !p.motomensajeria || p.motomensajeria.pagado === false)
    .map(p => {
      const m = p.motomensajeria || costoMotomensajeriaEstimado(p.direccion) || { km: 0, monto: MINIMO_POR_ENVIO }; // sin coordenadas: el mínimo
      return { p, monto: m.monto || 0, km: m.km || 0, estimado: !p.motomensajeria || m.exacto === false, sinGuardar: !p.motomensajeria };
    });
  const viajePorId = Object.fromEntries(viajes.map(v => [v.p.id, v]));

  const movs = movimientos.filter(m => m.repartidor === repartidorId && (!dia || diaMov(m) === dia));
  const sumaMov = (tipo) => movs.filter(m => m.tipo === tipo).reduce((s, m) => s + (Number(m.monto) || 0), 0);
  const suma = (l) => l.reduce((s, x) => s + x.monto, 0);

  const totalRecibido = suma(recibido);
  const totalViajes = suma(viajes);
  const totalGastos = sumaMov('cargo') + sumaMov('viaje');
  const totalEnvios = totalViajes + totalGastos;
  const yaEntrego = sumaMov('entrego');
  const adelantado = sumaMov('adelanto');
  const saldo = totalRecibido - totalEnvios - yaEntrego + adelantado;

  // Para cerrar exacto: pedidos donde lo cobrado (antes + al entregar) no da el total del pedido.
  const pendientes = [];
  abiertas.forEach(p => {
    const cb = p.cobroEntrega;
    if (!cb.yaPagado && (cb.pagos || []).some(pg => METODO_POR_ID[pg.medioPago]?.transferencia) && !(cb.fotos || []).length) {
      pendientes.push(`${lugar(p)}: la transferencia no tiene foto del comprobante.`);
    }
    if (typeof p.total !== 'number' || cb.yaPagado || (cb.pagos || []).some(pg => pg.medioPago === 'usd')) return;
    const cobrado = pagadoAntes(p) + (cb.pagos || []).reduce((s, pg) => s + (Number(pg.monto) || 0), 0);
    const dif = p.total - cobrado;
    if (Math.abs(dif) >= 100) {
      pendientes.push(dif > 0
        ? `${lugar(p)}: el pedido suma ${formatARS(p.total)} y se cobraron ${formatARS(cobrado)}. Faltan ${formatARS(dif)}.`
        : `${lugar(p)}: el pedido suma ${formatARS(p.total)} y se cobraron ${formatARS(cobrado)}. Son ${formatARS(-dif)} de más.`);
    }
  });

  const sinViaje = viajes.filter(v => v.sinGuardar && Date.now() - new Date(v.p.entregadoEn).getTime() < 2 * 60e3).length;
  const dias = [...new Set([...abiertas.map(p => diaLocal(p.entregadoEn)), ...movs.map(diaMov)])].filter(Boolean);

  return {
    abiertas, cobros, recibido, dolares, directo, viajes, viajePorId, movs,
    totalRecibido, totalDolares: suma(dolares), totalDirecto: suma(directo), totalViajes, totalGastos, totalEnvios,
    yaEntrego, adelantado, saldo, pendientes, sinViaje, dias,
    estimados: viajes.filter(v => v.estimado).length,
  };
}

// El cierre en texto, con el mismo formato que se mandaba por WhatsApp.
function textoWhatsApp(c, nombre) {
  const L = [];
  const porDia = (filas) => {
    const g = {};
    filas.forEach(f => { const k = diaLocal(f.p.entregadoEn); (g[k] = g[k] || []).push(f); });
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  };
  const dias = [...c.dias].sort().map(d => nombreDia(d, true));
  L.push(`📋 *CIERRE ${nombre.toUpperCase()} — ${dias.join(' Y ').toUpperCase()}*`);

  const recibidoPorDia = porDia(c.recibido);
  recibidoPorDia.forEach(([k, filas]) => {
    L.push('', `💵 *Recibido por la moto${recibidoPorDia.length > 1 ? ` — ${nombreDia(k, true)}` : ''}*`);
    filas.forEach(f => L.push(`• ${lugar(f.p)}: ${formatARS(f.monto)} ${comoLoRecibio(f.medioPago)}`));
    L.push(`• *Total: ${formatARS(filas.reduce((s, f) => s + f.monto, 0))}*`);
  });
  if (!c.recibido.length) L.push('', '💵 *Recibido por la moto*', '• Nada');

  if (c.directo.length) {
    L.push('', '🏦 *Transferencias directas a ustedes*');
    c.directo.forEach(f => L.push(`• ${lugar(f.p)}: ${formatARS(f.monto)}${f.antes ? ' (antes del envío)' : ` (${labelPago(f)})`}`));
    L.push(`• *Total: ${formatARS(c.totalDirecto)}*`);
  }

  L.push('', '🛵 *Envíos para la moto*');
  c.viajes.forEach(v => L.push(`• ${lugar(v.p)}: ${formatARS(v.monto)}${v.estimado ? ' (estimado)' : ''}`));
  c.movs.filter(esExtra).forEach(m => L.push(`• ${tituloExtra(m)}: ${formatARS(m.monto)}`));
  L.push(`• *Total: ${formatARS(c.totalEnvios)}*`);

  L.push('', '💰 *Saldo*');
  L.push(`• Recibido por la moto en pesos: ${formatARS(c.totalRecibido)}`);
  L.push(`• Menos envíos${c.totalGastos ? ' y gastos' : ''}: ${formatARS(c.totalEnvios)}`);
  c.movs.filter(m => m.tipo === 'entrego').forEach(m => L.push(`• Menos los ${formatARS(m.monto)} que ya te entregó${m.medio ? ` en ${m.medio}` : ''}${m.nota ? ` (${m.nota})` : ''}`));
  c.movs.filter(m => m.tipo === 'adelanto').forEach(m => L.push(`• Más los ${formatARS(m.monto)} que le adelantaste${m.medio ? ` en ${m.medio}` : ''}${m.nota ? ` (${m.nota})` : ''}`));
  const s = Math.round(c.saldo);
  L.push(s > 0 ? `• *La moto te tiene que entregar: ${formatARS(s)}*` : s < 0 ? `• *Le tenés que pagar a la moto: ${formatARS(-s)}*` : '• *Están a mano*');

  if (c.totalDolares > 0) {
    L.push('', `💵 Además la moto recibió *${formatUSD(c.totalDolares)}* (${c.dolares.map(f => lugar(f.p)).join(', ')}). Aparte, sin convertir.`);
  }
  if (c.pendientes.length) {
    L.push('', '⚠️ *Pendiente para cerrar exacto*');
    c.pendientes.forEach(t => L.push(`• ${t}`));
  }
  return L.join('\n');
}


// En la compu (pantalla ancha) el cierre se arma en dos columnas, con los pasos a la vista y todo el
// detalle desplegado. En el celular queda como siempre.
const CONSULTA_COMPU = '(min-width: 1024px)';
function useEsCompu() {
  const [es, setEs] = useState(() => typeof window !== 'undefined' && window.matchMedia(CONSULTA_COMPU).matches);
  useEffect(() => {
    const m = window.matchMedia(CONSULTA_COMPU);
    const cambio = () => setEs(m.matches);
    m.addEventListener('change', cambio);
    return () => m.removeEventListener('change', cambio);
  }, []);
  return es;
}

// ¿Este pago lo marcó el cierre `ci`? Los cierres viejos no guardaban el cierreId en el viaje: se
// reconoce porque se marcó pagado en el mismo momento del cierre.
const viajeDeEsteCierre = (m, ci) => m && m.pagado && (m.cierreId === ci.id
  || (!m.cierreId && m.pagadaEl && Math.abs(new Date(m.pagadaEl) - new Date(ci.fecha)) < 5 * 60e3));

// Pantalla del cierre de caja. En el depósito es una página propia (/pedidos/reparto/cierre-de-caja,
// con `volverA`); en el celular del motomensajero se abre encima de su recorrido (`onClose`), solo
// para mirar.
export default function CierreCaja({ dm, db, pedidos, repartidores, puedeCerrar = false, onClose, volverA, volverLabel = 'Volver' }) {
  useBilleteras(db);
  const [sel, setSel] = useState(repartidores[0]);
  const yo = repartidorConfig(sel);
  const esRepartidor = !puedeCerrar;
  const esCompu = useEsCompu();

  // Movimientos a mano todavía sin cerrar (de los tres motomensajeros, para el saldo de cada solapa).
  const [movimientos, setMovimientos] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, 'cajaMovimientos'), where('cierreId', '==', null)),
    snap => setMovimientos(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''))),
    () => setMovimientos([])), [db]);

  const cuentas = useMemo(() => Object.fromEntries(repartidores.map(id => [id, cuentaPendiente(pedidos, id, movimientos)])), [pedidos, repartidores, movimientos]);

  // Cerrar día por día: si la moto tiene entregas de varios días sin cerrar, se elige uno (o todos juntos).
  const [diaSel, setDiaSel] = useState(null);
  const diasAbiertos = useMemo(() => [...cuentas[sel].dias].sort(), [cuentas, sel]);
  const dia = diaSel && diasAbiertos.includes(diaSel) ? diaSel : null;
  const cuentasPorDia = useMemo(() => Object.fromEntries(diasAbiertos.map(d => [d, cuentaPendiente(pedidos, sel, movimientos, d)])), [diasAbiertos, pedidos, sel, movimientos]);
  const c = dia ? cuentasPorDia[dia] : cuentas[sel];
  const texto = useMemo(() => textoWhatsApp(c, yo.nombre), [c, yo.nombre]);

  // Todos los cierres (son pocos): el historial de la moto elegida y lo que cada moto todavía debe
  // (o se le debe) de cierres que se cerraron sin pagar.
  const [todosCierres, setTodosCierres] = useState([]);
  useEffect(() => onSnapshot(collection(db, 'cierresCaja'),
    snap => setTodosCierres(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))),
    () => setTodosCierres([])), [db]);
  const cierres = useMemo(() => todosCierres.filter(ci => ci.repartidor === sel).slice(0, 30), [todosCierres, sel]);
  const sinPagar = useMemo(() => todosCierres.filter(ci => ci.repartidor === sel && faltaDeCierre(ci) > 0), [todosCierres, sel]);
  const deudaCierres = (id) => todosCierres.filter(ci => ci.repartidor === id).reduce((s, ci) => s + Math.sign(ci.saldo || 0) * faltaDeCierre(ci), 0);

  const [aviso, setAviso] = useState('');
  const avisar = (t) => { setAviso(t); setTimeout(() => setAviso(''), 3500); };
  const copiar = async (t) => {
    try { await navigator.clipboard.writeText(t); avisar('Copiado. Pegalo en WhatsApp.'); }
    catch { avisar('No se pudo copiar.'); }
  };

  // --- movimientos a mano ---
  const [nuevoMov, setNuevoMov] = useState(null); // { tipo, monto, nota }
  const guardarMov = async () => {
    const monto = parseFloat(String(nuevoMov?.monto || '').replace(/\./g, '').replace(',', '.')) || 0;
    if (!monto) return;
    try {
      await addDoc(collection(db, 'cajaMovimientos'), { repartidor: sel, tipo: nuevoMov.tipo, monto, nota: nuevoMov.nota.trim(), fecha: new Date().toISOString(), cierreId: null, ...(dia ? { dia } : {}), ...(!esExtra(nuevoMov) ? { medio: nuevoMov.medio || 'efectivo' } : {}) });
      setNuevoMov(null);
    } catch (e) { avisar('No se pudo guardar: ' + e.message); }
  };
  const borrarMov = async (m) => {
    if (!window.confirm(`¿Borrar "${MOVIMIENTOS[m.tipo]?.label}: ${formatARS(m.monto)}"?`)) return;
    try { await deleteDoc(doc(db, 'cajaMovimientos', m.id)); } catch (e) { avisar('No se pudo borrar: ' + e.message); }
  };

  // --- cerrar ---
  const [confirmando, setConfirmando] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const hayAlgo = c.abiertas.length > 0 || c.movs.length > 0;

  const aplicar = async (ops) => {
    for (let i = 0; i < ops.length; i += 450) {
      const batch = writeBatch(db);
      ops.slice(i, i + 450).forEach(([ref, cambios]) => batch.update(ref, cambios));
      await batch.commit();
    }
  };

  // Cómo se pagó el saldo: lo que va en efectivo y lo que va por transferencia (al cerrar o después).
  const [formaPago, setFormaPago] = useState({ efectivo: '', transferencia: '' });
  const pagosDeForma = (fp) => Object.keys(MEDIOS_PAGO_SALDO).map(medio => ({ medio, monto: aNumero(fp[medio]), ...(medio === 'transferencia' && fp.cuenta ? { cuenta: fp.cuenta } : {}) })).filter(pg => pg.monto > 0);
  // Desde el depósito, una transferencia tiene que decir de qué cuenta es (para mover ese saldo).
  const faltaCuenta = (fp) => !esRepartidor && aNumero(fp?.transferencia) > 0 && !fp?.cuenta;

  // `pagos`: lo que ya se pagó del saldo al cerrar ([{ medio, monto }]). Vacío: el cierre queda
  // "sin pagar" hasta que se anote.
  const cerrarCaja = async (pagos = []) => {
    if (cerrando || !hayAlgo) return;
    const pagado = pagos.length > 0;
    setCerrando(true);
    try {
      const nowIso = new Date().toISOString();
      const cierreRef = doc(collection(db, 'cierresCaja'));
      const billeteras = juntarDeltas({ EFECTIVO: -c.totalEnvios }, deltasDePagos(Math.round(c.saldo) !== 0 ? pagos : [], c.saldo));
      await aplicar([
        ...c.abiertas.map(p => {
          const v = c.viajePorId[p.id];
          const cambios = { 'cobroEntrega.rendido': true, 'cobroEntrega.rendidoEn': nowIso, 'cobroEntrega.cierreId': cierreRef.id };
          // Si el viaje nunca se llegó a medir, queda guardado el estimado con el que se pagó.
          if (v && v.sinGuardar) cambios.motomensajeria = { km: v.km, monto: v.monto, exacto: false, pagado: true, pagadaEl: nowIso, cierreId: cierreRef.id };
          else if (v) Object.assign(cambios, { 'motomensajeria.pagado': true, 'motomensajeria.pagadaEl': nowIso, 'motomensajeria.cierreId': cierreRef.id });
          return [doc(db, 'pedidos', p.id), cambios];
        }),
        ...c.movs.map(m => [doc(db, 'cajaMovimientos', m.id), { cierreId: cierreRef.id }]),
      ]);
      await setDoc(cierreRef, {
        repartidor: sel, fecha: nowIso,
        recibido: c.totalRecibido, directo: c.totalDirecto, usd: c.totalDolares,
        viajes: c.totalViajes, cantidadViajes: c.viajes.length, gastos: c.totalGastos,
        yaEntrego: c.yaEntrego, adelantado: c.adelantado, saldo: c.saldo,
        pedidos: c.abiertas.map(p => p.id), texto: texto + textoPagos(pagos, c.saldo), dia: dia || null, dias: [...c.dias].sort(),
        pagosSaldo: Math.round(c.saldo) !== 0 ? pagos.map(pg => ({ ...pg, fecha: nowIso, alCerrar: true })) : [],
        billeteras,
      });
      await moverCuentas(db, billeteras);
      if (c.viajes.length) {
        await setDoc(doc(db, 'settings', yo.docUltimoPago), { monto: c.totalViajes, cantidadEnvios: c.viajes.length, fecha: nowIso });
      }
      setConfirmando(false);
      setDiaSel(null);
      avisar(pagado || Math.round(c.saldo) === 0 ? 'Caja cerrada. Quedó guardada en el historial.' : 'Caja cerrada. Quedó arriba como «sin pagar» hasta que anotes el pago.');
    } catch (e) {
      avisar('No se pudo cerrar la caja: ' + e.message);
    } finally {
      setCerrando(false);
    }
  };

  // --- borrar un cierre del historial ---
  // "Volver a abrir": las entregas, viajes y movimientos de ese cierre vuelven a quedar pendientes
  // (para corregir algo y cerrarlo de nuevo). "Borrar del todo": solo desaparece del historial; lo que
  // tenía no vuelve a la caja (sirve para un cierre de prueba).
  const [borrando, setBorrando] = useState(null); // id del cierre con el cartel abierto
  const [trabajando, setTrabajando] = useState(false);
  const reabrirCierre = async (ci) => {
    setTrabajando(true);
    try {
      const ids = new Set([...(ci.pedidos || []), ...pedidos.filter(p => p.cobroEntrega?.cierreId === ci.id).map(p => p.id)]);
      const ops = [];
      ids.forEach(id => {
        const p = pedidos.find(x => x.id === id);
        if (!p?.cobroEntrega) return;
        const cambios = { 'cobroEntrega.rendido': false, 'cobroEntrega.rendidoEn': null, 'cobroEntrega.cierreId': null };
        if (viajeDeEsteCierre(p.motomensajeria, ci)) Object.assign(cambios, { 'motomensajeria.pagado': false, 'motomensajeria.pagadaEl': null, 'motomensajeria.cierreId': null });
        ops.push([doc(db, 'pedidos', id), cambios]);
      });
      const movs = await getDocs(query(collection(db, 'cajaMovimientos'), where('cierreId', '==', ci.id)));
      movs.docs.forEach(d => ops.push([d.ref, { cierreId: null }]));
      await aplicar(ops);
      await deleteDoc(doc(db, 'cierresCaja', ci.id));
      await moverCuentas(db, negar(ci.billeteras));
      setBorrando(null);
      avisar('Cierre borrado. Sus entregas volvieron a la caja de arriba.');
    } catch (e) {
      avisar('No se pudo borrar: ' + e.message);
    } finally {
      setTrabajando(false);
    }
  };
  const borrarCierre = async (ci) => {
    setTrabajando(true);
    try {
      await deleteDoc(doc(db, 'cierresCaja', ci.id));
      await moverCuentas(db, negar(ci.billeteras));
      setBorrando(null);
      avisar('Cierre borrado del historial.');
    } catch (e) {
      avisar('No se pudo borrar: ' + e.message);
    } finally {
      setTrabajando(false);
    }
  };

  // --- anotar el pago del saldo de un cierre que se cerró sin pagar ---
  const [pagando, setPagando] = useState(null); // { id, efectivo, transferencia }
  const anotarPago = async (ci) => {
    const nuevos = pagosDeForma(pagando || {});
    const monto = nuevos.reduce((s, pg) => s + pg.monto, 0);
    if (!monto) return;
    try {
      const fecha = new Date().toISOString();
      const d = ci.billeteras ? deltasDePagos(nuevos, ci.saldo) : {};
      await updateDoc(doc(db, 'cierresCaja', ci.id), { pagosSaldo: [...(ci.pagosSaldo || []), ...nuevos.map(pg => ({ ...pg, fecha }))], ...(ci.billeteras ? { billeteras: juntarDeltas(ci.billeteras, d) } : {}) });
      await moverCuentas(db, d);
      setPagando(null);
      avisar(monto >= faltaDeCierre(ci) ? 'Listo, ese cierre quedó pagado.' : `Anotado. Faltan ${formatARS(faltaDeCierre(ci) - monto)}.`);
    } catch (e) { avisar('No se pudo anotar: ' + e.message); }
  };
  const borrarPago = async (ci, i) => {
    const pg = ci.pagosSaldo[i];
    if (!window.confirm(`¿Borrar el pago de ${formatARS(pg.monto)}?`)) return;
    try {
      const d = ci.billeteras ? deltasDePagos([pg], ci.saldo, -1) : {};
      await updateDoc(doc(db, 'cierresCaja', ci.id), { pagosSaldo: ci.pagosSaldo.filter((_, j) => j !== i), ...(ci.billeteras ? { billeteras: juntarDeltas(ci.billeteras, d) } : {}) });
      await moverCuentas(db, d);
    }
    catch (e) { avisar('No se pudo borrar: ' + e.message); }
  };
  // Corregir el monto de un pago ya anotado (ej. se anotó que pagó más de lo que pagó). Queda el
  // monto de antes y la hora de la corrección. En 0 se borra el pago. Lo que falte se ve como deuda.
  const [editandoPago, setEditandoPago] = useState(null); // { ciId, i, monto }
  const guardarPagoEditado = async (ci) => {
    const { i } = editandoPago;
    const pg = ci.pagosSaldo[i];
    const monto = aNumero(editandoPago.monto);
    const lista = monto > 0
      ? ci.pagosSaldo.map((x, j) => j === i ? { ...x, monto, montoAntes: x.montoAntes ?? x.monto, corregidoEn: new Date().toISOString() } : x)
      : ci.pagosSaldo.filter((_, j) => j !== i);
    try {
      const d = ci.billeteras ? juntarDeltas(deltasDePagos([pg], ci.saldo, -1), deltasDePagos(monto > 0 ? [{ ...pg, monto }] : [], ci.saldo)) : {};
      await updateDoc(doc(db, 'cierresCaja', ci.id), { pagosSaldo: lista, ...(ci.billeteras ? { billeteras: juntarDeltas(ci.billeteras, d) } : {}) });
      await moverCuentas(db, d);
      setEditandoPago(null);
      const falta = Math.max(0, Math.abs(Math.round(ci.saldo || 0)) - lista.reduce((s, x) => s + (x.monto || 0), 0));
      avisar(monto === pg.monto ? 'Sin cambios.' : falta > 0 ? `Corregido. Quedan ${formatARS(falta)} sin pagar.` : 'Corregido.');
    } catch (e) { avisar('No se pudo corregir: ' + e.message); }
  };
  const diasDeCierre = (ci) => ci.dia ? nombreDia(ci.dia) : (ci.dias || []).map(d => nombreDia(d)).join(', ');
  const textoDeuda = (ci) => {
    const f = formatARS(faltaDeCierre(ci));
    if ((ci.saldo || 0) > 0) return esRepartidor ? `Te falta entregar ${f}` : `Te debe ${f}`;
    return esRepartidor ? `Te deben ${f}` : `Le debés ${f}`;
  };
  // Los dos casilleros: cuánto en efectivo y cuánto por transferencia, con la suma contra lo que se debe.
  const camposPago = (valor, cambiar, total) => {
    const suma = pagosDeForma(valor).reduce((s, pg) => s + pg.monto, 0);
    return (
      <div className="space-y-2">
        {Object.entries(MEDIOS_PAGO_SALDO).map(([medio, label], i) => (
          <label key={medio} className="flex items-center gap-2">
            <span className={`w-28 text-[13.5px] font-bold ${tx}`}>{medio === 'efectivo' ? '💵' : '🏦'} {label}</span>
            <input value={valor[medio]} onChange={e => cambiar({ ...valor, [medio]: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" placeholder="$ 0" autoFocus={i === 0}
              className={`flex-1 min-w-0 h-11 px-3 rounded-xl border outline-none font-bold tabular-nums ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
          </label>
        ))}
        {!esRepartidor && aNumero(valor.transferencia) > 0 && (
          <label className="flex items-center gap-2">
            <span className={`w-28 text-[13px] font-bold ${faltaCuenta(valor) ? 'text-amber-500' : suave}`}>¿Qué cuenta?</span>
            <select value={valor.cuenta || ''} onChange={e => cambiar({ ...valor, cuenta: e.target.value })}
              className={`flex-1 min-w-0 h-11 px-3 rounded-xl border outline-none font-bold ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'} ${faltaCuenta(valor) ? 'border-amber-500/60' : ''}`}>
              <option value="">Elegí la cuenta de la transferencia</option>
              {CLAVES_TRANSFERENCIA.map(w => <option key={w} value={w}>{nombreConAlias(w)}</option>)}
            </select>
          </label>
        )}
        <p className={`text-[12.5px] font-bold ${suma === total ? 'text-emerald-500' : suma > total ? 'text-rose-500' : suave}`}>
          {suma === total ? `✓ Suma ${formatARS(suma)}, justo lo que había que pagar` : suma > total ? `Suma ${formatARS(suma)}: son ${formatARS(suma - total)} de más` : `Suma ${formatARS(suma)} de ${formatARS(total)}${suma > 0 ? ` · quedan ${formatARS(total - suma)} pendientes` : ''}`}
        </p>
      </div>
    );
  };

  // El formulario para anotar un pago (va en el cartel de arriba y en el historial).
  const formPago = (ci) => pagando?.id === ci.id ? (
    <div className="mt-2 space-y-2">
      {camposPago(pagando, v => setPagando({ ...v, id: ci.id }), faltaDeCierre(ci))}
      <div className="flex gap-2">
        <button onClick={() => anotarPago(ci)} disabled={!pagosDeForma(pagando).length || faltaCuenta(pagando)} className="flex-1 h-10 rounded-xl font-black text-white bg-emerald-500 text-[13.5px] disabled:opacity-50">Anotar pago</button>
        <button onClick={() => setPagando(null)} className={`h-10 px-3 rounded-xl font-bold text-[13px] ${botonGris}`}>Cancelar</button>
      </div>
    </div>
  ) : (
    <button onClick={() => setPagando({ id: ci.id, efectivo: String(faltaDeCierre(ci)), transferencia: '' })}
      className="mt-2 h-10 px-3.5 rounded-xl font-black text-white bg-emerald-500 text-[13.5px] inline-flex items-center gap-1.5">
      <CheckCircle2 size={16}/> {(ci.saldo || 0) > 0 ? (esRepartidor ? 'Ya lo entregué' : 'Ya me pagó') : (esRepartidor ? 'Ya me pagaron' : 'Ya le pagué')}
    </button>
  );

  const [viendo, setViendo] = useState(null);
  const verComprobantes = async (p) => {
    setViendo({ cargando: true, fotos: [] });
    try {
      const snaps = await Promise.all((p.cobroEntrega?.fotos || []).map(id => getDoc(doc(db, 'comprobantesEntrega', id))));
      setViendo({ cargando: false, fotos: snaps.filter(s => s.exists()).map(s => s.data().imagen) });
    } catch (e) {
      setViendo({ cargando: false, fotos: [], error: e.message });
    }
  };
  // --- corregir cómo pagó una entrega (solo el depósito) ---
  const [corrigiendo, setCorrigiendo] = useState(null); // el pedido
  const guardarCorreccion = async ({ pagos, yaPagado }) => {
    const p = corrigiendo;
    await updateDoc(doc(db, 'pedidos', p.id), {
      'cobroEntrega.pagos': pagos,
      'cobroEntrega.yaPagado': yaPagado,
      'cobroEntrega.correcciones': arrayUnion({
        antes: p.cobroEntrega?.pagos || [], antesYaPagado: !!p.cobroEntrega?.yaPagado,
        despues: pagos, despuesYaPagado: yaPagado, por: 'depósito (cierre de caja)', en: new Date().toISOString(),
      }),
    });
    setCorrigiendo(null);
    avisar('Corregido. La cuenta ya se recalculó.');
  };
  // Cómo pagó, en corto, para el renglón de los viajes.
  const comoPago = (p) => p?.cobroEntrega?.yaPagado ? 'ya estaba pagado'
    : (p?.cobroEntrega?.pagos || []).map(pg => `${labelPago(pg)} ${pg.medioPago === 'usd' ? formatUSD(pg.monto) : formatARS(pg.monto)}`).join(' + ') || 'sin cobro anotado';
  // --- viajes que quedaron «estimados» ---
  // La medición por calle se hace en el celular de la moto al tocar «Entregado»; si ahí falla (sin
  // señal, cerró la página, Google no respondió) el viaje queda con el estimado en línea recta, que
  // da menos km. Acá, en el depósito, se vuelven a medir solos al abrir el cierre.
  const medidos = useRef(new Set());
  const [errorMedir, setErrorMedir] = useState({}); // { idPedido: motivo }
  const medirViaje = async (v) => {
    try {
      const valor = await medirCostoMotomensajeriaReal(v.p.direccion);
      if (!valor) throw new Error('Google no encontró una ruta');
      await updateDoc(doc(db, 'pedidos', v.p.id), v.p.motomensajeria
        ? { 'motomensajeria.km': valor.km, 'motomensajeria.monto': valor.monto, 'motomensajeria.exacto': true }
        : { motomensajeria: { ...valor, pagado: false } });
      setErrorMedir(e => { const n = { ...e }; delete n[v.p.id]; return n; });
    } catch (e) {
      setErrorMedir(prev => ({ ...prev, [v.p.id]: e.message || 'error' }));
    }
  };
  const viajesDeLaMoto = cuentas[sel].viajes;
  useEffect(() => {
    if (!puedeCerrar) return;
    const faltan = viajesDeLaMoto.filter(v => v.estimado && !v.p.motomensajeria?.ajuste && !medidos.current.has(v.p.id)
      && typeof v.p.direccion?.lat === 'number' && Date.now() - new Date(v.p.entregadoEn).getTime() > 2 * 60e3);
    if (!faltan.length) return;
    faltan.forEach(v => medidos.current.add(v.p.id));
    (async () => { for (const v of faltan) await medirViaje(v); })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viajesDeLaMoto, puedeCerrar]);

  // --- ajustar lo que se le paga por un viaje (solo el depósito) ---
  const [ajustando, setAjustando] = useState(null); // { v, monto, nota }
  const guardarAjuste = async () => {
    const { v, nota } = ajustando;
    const monto = aNumero(ajustando.monto);
    if (monto < 0 || monto === Math.round(v.monto)) return;
    const m = v.p.motomensajeria;
    const ajuste = { nota: (nota || '').trim(), en: new Date().toISOString() };
    try {
      await updateDoc(doc(db, 'pedidos', v.p.id), m
        ? { 'motomensajeria.monto': monto, 'motomensajeria.montoOriginal': m.montoOriginal ?? m.monto ?? 0, 'motomensajeria.ajuste': ajuste }
        : { motomensajeria: { km: v.km, monto, montoOriginal: v.monto, exacto: false, pagado: false, ajuste } });
      setAjustando(null);
      avisar('Viaje ajustado. La cuenta ya se recalculó.');
    } catch (e) { avisar('No se pudo ajustar: ' + e.message); }
  };
  const ajustado = (p) => {
    const m = p?.motomensajeria;
    return m?.ajuste ? ` · ajustado (era ${formatARS(m.montoOriginal)}${m.ajuste.nota ? `: ${m.ajuste.nota}` : ''})` : '';
  };
  const corregido = (p) => (p?.cobroEntrega?.correcciones?.length ? ' · corregido por el depósito' : '');

  const [abiertoCierre, setAbiertoCierre] = useState(null);
  const [detalle, setDetalle] = useState(null); // qué parte del detalle está desplegada
  const [mensajeAbierto, setMensajeAbierto] = useState(null); // renglón con el pedido desplegado

  const tx = dm ? 'text-zinc-100' : 'text-zinc-900';
  const suave = dm ? 'text-zinc-400' : 'text-zinc-500';
  const tarjeta = `rounded-xl border ${dm ? 'bg-[#0A0A0A] border-white/[0.05]' : 'bg-white border-zinc-200'}`;
  const linea = `border-t ${dm ? 'border-white/[0.06]' : 'border-zinc-200'}`;
  const botonGris = dm ? 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200';

  const saldo = Math.round(c.saldo);
  const quien = esRepartidor ? 'Vos' : yo.nombre;
  const titular = saldo === 0 ? 'Están a mano'
    : saldo > 0 ? (esRepartidor ? 'Tenés que entregar' : `${yo.nombre} te tiene que dar`)
      : (esRepartidor ? 'Te tienen que pagar' : `Le tenés que pagar a ${yo.nombre}`);
  const colorSaldo = saldo > 0 ? 'text-emerald-500' : saldo < 0 ? 'text-indigo-400' : suave;

  const recibidoPorDia = useMemo(() => {
    const g = {};
    c.recibido.forEach(f => { const k = diaLocal(f.p.entregadoEn); (g[k] = g[k] || []).push(f); });
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  }, [c.recibido]);

  // Un renglón de la cuenta: "texto ......... $monto". Con `pedido`, abajo aparece "Ver pedido",
  // que despliega el mensaje con el que se cargó el pedido en la web (el mismo de Pedidos reparto).
  const fila = (key, izq, der, { signo, fuerte, ayuda, borrar, p, pedido, corregir, ajustar, medir } = {}) => {
    const abierto = pedido && mensajeAbierto === key;
    return (
      <div key={key} className="py-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className={`min-w-0 ${fuerte ? `text-[15px] font-black ${tx}` : `text-[14px] ${tx}`}`}>
            {izq}
            {ayuda && <span className={`block text-[12px] font-normal ${suave}`}>{ayuda}</span>}
            {(pedido || p?.cobroEntrega?.fotos?.length > 0 || borrar || corregir || ajustar || medir) && (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
                {pedido && (
                  <button onClick={() => setMensajeAbierto(abierto ? null : key)} className={`inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-400 ${esCompu ? `px-2 py-0.5 rounded-md ${dm ? 'bg-white/[0.05] hover:bg-white/[0.1]' : 'bg-zinc-100 hover:bg-zinc-200'}` : ''}`}>
                    <FileText size={13}/> {abierto ? 'Ocultar pedido' : 'Ver pedido'}
                  </button>
                )}
                {p?.cobroEntrega?.fotos?.length > 0 && (
                  <button onClick={() => verComprobantes(p)} className={`inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-400 ${esCompu ? `px-2 py-0.5 rounded-md ${dm ? 'bg-white/[0.05] hover:bg-white/[0.1]' : 'bg-zinc-100 hover:bg-zinc-200'}` : ''}`}><ImageIcon size={13}/> Ver comprobante</button>
                )}
                {corregir && (
                  <button onClick={() => setCorrigiendo(corregir)} className={`inline-flex items-center gap-0.5 text-[12px] font-bold text-amber-500 ${esCompu ? `px-2 py-0.5 rounded-md ${dm ? 'bg-white/[0.05] hover:bg-white/[0.1]' : 'bg-zinc-100 hover:bg-zinc-200'}` : ''}`}><Pencil size={12}/> Corregir pago</button>
                )}
                {ajustar && (
                  <button onClick={() => setAjustando({ v: ajustar, monto: String(Math.round(ajustar.monto)), nota: ajustar.p.motomensajeria?.ajuste?.nota || '' })} className={`inline-flex items-center gap-0.5 text-[12px] font-bold text-emerald-500 ${esCompu ? `px-2 py-0.5 rounded-md ${dm ? 'bg-white/[0.05] hover:bg-white/[0.1]' : 'bg-zinc-100 hover:bg-zinc-200'}` : ''}`}><Pencil size={12}/> Ajustar plata del viaje</button>
                )}
                {medir && (
                  <button onClick={() => medirViaje(medir)} className={`inline-flex items-center gap-0.5 text-[12px] font-bold text-amber-500 ${esCompu ? `px-2 py-0.5 rounded-md ${dm ? 'bg-white/[0.05] hover:bg-white/[0.1]' : 'bg-zinc-100 hover:bg-zinc-200'}` : ''}`}><RotateCcw size={12}/> Volver a medir</button>
                )}
                {borrar && <button onClick={borrar} title="Borrar" className="text-rose-400"><Trash2 size={13}/></button>}
              </span>
            )}
          </span>
          <span className={`flex-shrink-0 tabular-nums ${fuerte ? `text-[17px] font-black ${tx}` : `text-[14px] font-bold ${tx}`}`}>
            {signo && <span className={suave}>{signo} </span>}{der}
          </span>
        </div>
        {abierto && (
          <div className={`mt-2 rounded-xl p-3 text-[13px] ${dm ? 'bg-white/[0.04] text-zinc-300' : 'bg-zinc-50 text-zinc-700'}`}>
            <p className="whitespace-pre-wrap leading-relaxed">{pedido.mensaje?.trim() || 'Este pedido no tiene mensaje cargado.'}</p>
            <div className={`flex flex-wrap gap-x-4 gap-y-0.5 mt-2 pt-2 border-t text-[12px] ${dm ? 'border-white/[0.06]' : 'border-zinc-200'} ${suave}`}>
              {pedido.direccion?.texto && <span>📍 {pedido.direccion.texto}</span>}
              {typeof pedido.total === 'number' && <span>Total del pedido: <b className={tx}>{formatARS(pedido.total)}</b></span>}
              {pedido.medioPago && <span>Le dijo al bot: {pedido.medioPago}</span>}
              {pedido.entregadoEn && <span>Entregado: {fechaHora(pedido.entregadoEn)}</span>}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Una parte del detalle, plegada: el título con su total, y al tocar se abre la lista.
  const plegable = (id, titulo, explicacion, totalTxt, contenido) => {
    const abierto = esCompu || detalle === id;
    return (
      <div className={tarjeta}>
        <button onClick={() => !esCompu && setDetalle(abierto ? null : id)} className={`w-full flex items-center gap-3 p-4 text-left ${esCompu ? 'cursor-default' : ''}`}>
          <span className="flex-1 min-w-0">
            <span className={`block text-[15px] ${esCompu ? 'font-semibold tracking-tight' : 'font-black'} ${tx}`}>{titulo}</span>
            <span className={`block text-[12.5px] mt-0.5 ${esCompu ? 'text-zinc-500' : suave}`}>{explicacion}</span>
          </span>
          <span className={`tabular-nums ${esCompu ? 'text-[20px] font-bold tracking-tight' : 'text-[15px] font-black'} ${tx}`}>{totalTxt}</span>
          {!esCompu && <ChevronDown size={18} className={`flex-shrink-0 transition-transform ${suave} ${abierto ? 'rotate-180' : ''}`}/>}
        </button>
        {abierto && <div className={`px-4 pb-3 pt-1 ${linea}`}>{contenido}</div>}
      </div>
    );
  };

  const volver = volverA ? (
    <Link to={volverA} className={`h-10 pl-2 pr-3 -ml-2 rounded-xl flex items-center gap-1.5 text-[14px] font-bold ${dm ? 'text-zinc-300 hover:bg-white/[0.06]' : 'text-zinc-600 hover:bg-zinc-100'}`}>
      <ArrowLeft size={19}/> <span className="hidden sm:inline">{volverLabel}</span><span className="sm:hidden">Volver</span>
    </Link>
  ) : (
    <button onClick={onClose} className={`h-10 pl-2 pr-3 -ml-2 rounded-xl flex items-center gap-1.5 text-[14px] font-bold ${dm ? 'text-zinc-300 hover:bg-white/[0.06]' : 'text-zinc-600 hover:bg-zinc-100'}`}>
      <ArrowLeft size={19}/> {volverLabel}
    </button>
  );

  // Las partes de la pantalla. En el celular van una abajo de la otra; en la compu, en dos columnas
  // (detalle e historial a la izquierda; la cuenta y el cierre a la derecha, siempre a la vista).
  const bloqueCuenta = (<>
            {/* 2. La cuenta, a la vista */}
            {!hayAlgo ? (
              <div className={`${tarjeta} p-6 text-center`}>
                <CheckCircle2 size={34} className="mx-auto text-emerald-500"/>
                <p className={`text-lg font-black mt-2 ${tx}`}>No hay nada para cerrar{esRepartidor ? '' : ` con ${yo.nombre}`}</p>
                <p className={`text-[13.5px] mt-1 ${suave}`}>Cuando {esRepartidor ? 'entregues' : 'entregue'} pedidos y {esRepartidor ? 'anotes' : 'anote'} cómo pagaron, aparecen acá.</p>
              </div>
            ) : (
              <div className={`rounded-2xl border p-5 ${dm ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200'}`}>
                <p className={`text-[13px] font-bold ${suave}`}>
                  {c.abiertas.length} {c.abiertas.length === 1 ? 'entrega' : 'entregas'} · {[...c.dias].sort().map(d => nombreDia(d)).join(', ')}
                </p>
                <p className={`text-[15px] font-black mt-2 ${colorSaldo}`}>{titular}</p>
                <p className={`text-[44px] leading-none font-bold tracking-tight tabular-nums mt-1 ${saldo === 0 ? tx : colorSaldo}`}>{formatARS(Math.abs(saldo))}</p>
                {c.totalDolares > 0 && <p className={`text-lg font-black mt-1.5 ${tx}`}>+ {formatUSD(c.totalDolares)} en dólares <span className={`text-[13px] font-bold ${suave}`}>(aparte)</span></p>}

                <div className={`mt-4 pt-3 ${linea}`}>
                  <p className={`text-[11px] font-black uppercase tracking-widest mb-1 ${suave}`}>Cómo sale la cuenta</p>
                  {fila('r', `${quien} cobró en mano`, formatARS(c.totalRecibido), { ayuda: 'Efectivo y transferencias a su cuenta' })}
                  {fila('v', `Menos ${c.viajes.length === 1 ? 'el viaje' : `los ${c.viajes.length} viajes`}${c.totalGastos ? ' y gastos' : ''}`, formatARS(c.totalEnvios), { signo: '−', ayuda: 'Lo que le pagás por llevar los pedidos' })}
                  {c.movs.filter(m => m.tipo === 'entrego').map(m => fila(m.id, 'Menos lo que ya te dio', formatARS(m.monto), { signo: '−', ayuda: [MEDIOS_PAGO_SALDO[m.medio], m.nota || fechaHora(m.fecha)].filter(Boolean).join(' · '), borrar: puedeCerrar ? () => borrarMov(m) : null }))}
                  {c.movs.filter(m => m.tipo === 'adelanto').map(m => fila(m.id, 'Más lo que le adelantaste', formatARS(m.monto), { signo: '+', ayuda: [MEDIOS_PAGO_SALDO[m.medio], m.nota || fechaHora(m.fecha)].filter(Boolean).join(' · '), borrar: puedeCerrar ? () => borrarMov(m) : null }))}
                  <div className={`mt-1 pt-1 ${linea}`}>
                    {fila('s', saldo > 0 ? (esRepartidor ? 'Tenés que entregar' : 'Te tiene que dar') : saldo < 0 ? (esRepartidor ? 'Te tienen que pagar' : 'Le tenés que pagar') : 'Están a mano', formatARS(Math.abs(saldo)), { signo: '=', fuerte: true })}
                  </div>
                </div>
              </div>
            )}

            {/* Lo que hay que revisar antes de cerrar */}
            {hayAlgo && c.pendientes.length > 0 && (
              <div className={`rounded-2xl border p-4 ${dm ? 'border-amber-500/30 bg-amber-500/[0.06]' : 'border-amber-200 bg-amber-50'}`}>
                <p className="text-[14px] font-black text-amber-500 flex items-center gap-1.5"><AlertTriangle size={16}/> Revisá esto antes de cerrar</p>
                {c.pendientes.map((t, i) => <p key={i} className={`text-[13.5px] mt-1 ${dm ? 'text-amber-200/90' : 'text-amber-800'}`}>• {t}</p>)}
              </div>
            )}
            {hayAlgo && c.sinViaje > 0 && (
              <p className="text-[13px] font-bold text-amber-500 flex gap-1.5 px-1"><AlertTriangle size={15} className="flex-shrink-0 mt-0.5"/> {c.sinViaje === 1 ? '1 viaje se está' : `${c.sinViaje} viajes se están`} midiendo todavía. Esperá unos segundos antes de cerrar.</p>
            )}

  </>);
  const bloqueDetalle = (<>
            {/* 3. El detalle, pedido por pedido (plegado) */}
            {hayAlgo && <>
              {!esCompu && <p className={`text-[11px] font-black uppercase tracking-widest px-1 pt-2 ${suave}`}>Detalle · tocá para ver pedido por pedido</p>}

              {plegable('cobro', `💵 Lo que cobró ${esRepartidor ? 'en mano' : 'la moto'}`, esCompu ? 'Plata que quedó en manos de la moto: efectivo o transferencias a SU cuenta. Te la tiene que dar.' : 'Efectivo y lo que le transfirieron a su cuenta',
                formatARS(c.totalRecibido), <>
                  {recibidoPorDia.length === 0 && c.dolares.length === 0 && <p className={`text-[14px] py-1.5 ${suave}`}>No cobró nada en mano.</p>}
                  {recibidoPorDia.map(([k, filas]) => (
                    <div key={k}>
                      {recibidoPorDia.length > 1 && <p className={`text-[11px] font-black uppercase tracking-widest mt-2 ${suave}`}>{nombreDia(k)}</p>}
                      {filas.map((f, i) => fila(`${f.p.id}${i}`, lugar(f.p), formatARS(f.monto), { ayuda: comoLoRecibio(f.medioPago) + corregido(f.p), p: f.p, pedido: f.p, corregir: puedeCerrar ? f.p : null }))}
                    </div>
                  ))}
                  {c.dolares.map((f, i) => fila(`usd${i}`, lugar(f.p), formatUSD(f.monto), { ayuda: 'en dólares (va aparte)' + corregido(f.p), p: f.p, pedido: f.p, corregir: puedeCerrar ? f.p : null }))}
                </>)}

              {plegable('viajes', '🛵 Viajes que le pagás', `${esCompu ? 'Se descuentan de lo que te tiene que dar. ' : ''}$1.000 por km (Google Maps), mínimo $3.500${c.totalGastos ? ' · más gastos' : ''}`,
                formatARS(c.totalEnvios), <>
                  {c.viajes.map(v => fila(v.p.id, lugar(v.p), formatARS(v.monto), { ayuda: `${Math.round(v.km * 10) / 10} km${v.estimado ? (errorMedir[v.p.id] ? ` · estimado, no se pudo medir (${errorMedir[v.p.id].slice(0, 90)})` : ' · estimado (midiendo de nuevo…)') : ''}${ajustado(v.p)} · cobró: ${comoPago(v.p)}${corregido(v.p)}`, pedido: v.p, corregir: puedeCerrar ? v.p : null, ajustar: puedeCerrar ? v : null, medir: puedeCerrar && v.estimado && errorMedir[v.p.id] ? v : null }))}
                  {c.movs.filter(esExtra).map(m => fila(m.id, tituloExtra(m), formatARS(m.monto), { ayuda: m.tipo === 'viaje' ? `viaje aparte${m.km ? ` · ${Math.round(m.km * 10) / 10} km` : ''}${m.automatico ? ' · lo anotó la moto al no poder entregar' : ' · anotado a mano'}` : 'gasto anotado a mano', borrar: puedeCerrar ? () => borrarMov(m) : null }))}
                  {puedeCerrar && (
                    <button onClick={() => setNuevoMov({ tipo: 'viaje', monto: '', nota: '' })} className="mt-1 inline-flex items-center gap-1 text-[13px] font-bold text-indigo-400"><Plus size={14}/> Agregar un viaje</button>
                  )}
                </>)}

              {c.directo.length > 0 && plegable('directo', '🏦 Entró directo a tus cuentas', esCompu ? 'Solo para controlar: esta plata ya está en tus cuentas (Alias 3 u otro medio), no entra en la cuenta con la moto.' : 'Alias 3 u otro medio. No pasa por la moto: no se suma, es para controlar',
                formatARS(c.totalDirecto), <>
                  {c.directo.map((f, i) => fila(`d${i}`, lugar(f.p), formatARS(f.monto), { ayuda: f.antes ? 'pagó antes del envío' : labelPago(f) + corregido(f.p), p: f.antes ? null : f.p, pedido: f.p, corregir: puedeCerrar && !f.antes ? f.p : null }))}
                </>)}
            </>}

  </>);
  const bloqueAcciones = (<>
            {/* 4. Acciones */}
            {puedeCerrar && (nuevoMov ? (
              <div className={`${tarjeta} p-4 space-y-3`}>
                <p className={`text-[15px] font-black ${tx}`}>¿Qué querés anotar?</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {Object.entries(MOVIMIENTOS).map(([id, m]) => (
                    <button key={id} onClick={() => setNuevoMov(v => ({ ...v, tipo: id }))}
                      className={`min-h-12 px-2 py-1.5 rounded-xl border text-[13px] font-bold leading-tight ${nuevoMov.tipo === id ? 'bg-indigo-500 border-transparent text-white' : (dm ? 'border-white/[0.08] text-zinc-300' : 'border-zinc-200 text-zinc-700')}`}>
                      {m.label}
                    </button>
                  ))}
                </div>
                <p className={`text-[12.5px] ${suave}`}>{MOVIMIENTOS[nuevoMov.tipo].ayuda}</p>
                {!esExtra(nuevoMov) && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {Object.entries(MEDIOS_PAGO_SALDO).map(([medio, label]) => (
                      <button key={medio} onClick={() => setNuevoMov(v => ({ ...v, medio }))}
                        className={`h-10 rounded-xl border text-[13px] font-bold ${(nuevoMov.medio || 'efectivo') === medio ? 'bg-indigo-500 border-transparent text-white' : (dm ? 'border-white/[0.08] text-zinc-300' : 'border-zinc-200 text-zinc-700')}`}>
                        {medio === 'efectivo' ? '💵' : '🏦'} {label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex gap-2">
                  <input value={nuevoMov.monto} onChange={e => setNuevoMov(v => ({ ...v, monto: e.target.value.replace(/[^\d.,]/g, '') }))} inputMode="decimal" placeholder="$ Monto" autoFocus
                    className={`w-32 h-11 px-3 rounded-xl border outline-none font-bold ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
                  <input value={nuevoMov.nota} onChange={e => setNuevoMov(v => ({ ...v, nota: e.target.value }))} placeholder={nuevoMov.tipo === 'viaje' ? 'A dónde fue (ej: Palermo, no atendieron)' : nuevoMov.tipo === 'cargo' ? 'Ej: guía Vía Cargo' : 'Nota (opcional)'}
                    className={`flex-1 min-w-0 h-11 px-3 rounded-xl border outline-none ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setNuevoMov(null)} className={`flex-1 h-11 rounded-xl font-bold ${botonGris}`}>Cancelar</button>
                  <button onClick={guardarMov} className="flex-1 h-11 rounded-xl font-black text-white bg-indigo-500">Anotar</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setNuevoMov({ tipo: 'entrego', monto: '', nota: '' })}
                className={`w-full min-h-12 py-2 rounded-xl border border-dashed text-[14px] font-bold flex items-center justify-center gap-1.5 ${dm ? 'border-white/[0.15] text-zinc-300' : 'border-zinc-300 text-zinc-600'}`}>
                <Plus size={16}/> Anotar un viaje, un gasto, plata que ya te dio o un adelanto
              </button>
            ))}

            {puedeCerrar && hayAlgo && (!confirmando ? (
              <div>
                <button onClick={() => { setConfirmando(true); setFormaPago({ efectivo: saldo ? String(Math.abs(saldo)) : '', transferencia: '' }); }}
                  className="w-full h-14 rounded-2xl font-black text-base text-white bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] transition-all flex items-center justify-center gap-2">
                  <CheckCircle2 size={20}/> Cerrar la caja de {yo.nombre}{dia ? ` del ${nombreDia(dia)}` : ''}
                </button>
                <p className={`text-[12.5px] text-center mt-1.5 ${suave}`}>
                  {dia ? 'Cierra solo ese día; los otros días siguen abiertos.' : diasAbiertos.length > 1 ? `Cierra los ${diasAbiertos.length} días juntos. Para cerrar uno solo, elegilo arriba.` : (esCompu ? 'Queda todo en cero y se guarda en «Cierres anteriores».' : 'Queda todo en cero y se guarda abajo, en el historial.')}
                </p>
              </div>
            ) : (
              <div className={`${tarjeta} p-4`}>
                <p className={`text-[15px] font-black ${tx}`}>
                  ¿Cerrar la caja de {yo.nombre}{dia ? ` del ${nombreDia(dia)}` : ''}?
                </p>
                <p className={`text-[13px] mt-1 ${suave}`}>Se guarda el cierre y {dia ? 'ese día' : 'la caja'} vuelve a cero. {c.viajes.length} {c.viajes.length === 1 ? 'viaje queda pagado' : 'viajes quedan pagados'} (también en Inicio). {c.totalEnvios > 0 ? `Los ${formatARS(c.totalEnvios)} de viajes y gastos salen de Efectivo en Gastos (o de la cuenta de la transferencia). ` : ''}Si te equivocás, lo podés borrar del historial y la plata vuelve.</p>
                {saldo !== 0 ? (
                  <>
                    <p className={`text-[14px] font-bold mt-3 mb-2 ${tx}`}>
                      {saldo > 0 ? `¿Cómo te pagó ${yo.nombre} los ${formatARS(saldo)}?` : `¿Cómo le pagaste los ${formatARS(-saldo)} a ${yo.nombre}?`}{c.totalDolares > 0 ? ` (los ${formatUSD(c.totalDolares)} van aparte)` : ''}
                    </p>
                    {camposPago(formaPago, setFormaPago, Math.abs(saldo))}
                    <div className="grid grid-cols-2 gap-2 mt-3">
                      <button onClick={() => cerrarCaja(pagosDeForma(formaPago))} disabled={cerrando || !pagosDeForma(formaPago).length || faltaCuenta(formaPago)} className="min-h-12 py-1.5 rounded-xl font-black text-white bg-emerald-500 disabled:opacity-50 flex items-center justify-center gap-1.5 text-[14px] leading-tight">
                        {cerrando ? <Loader2 size={18} className="animate-spin"/> : <CheckCircle2 size={18}/>} Cerrar y anotar pago
                      </button>
                      <button onClick={() => cerrarCaja([])} disabled={cerrando} className={`min-h-12 py-1.5 px-2 rounded-xl font-black disabled:opacity-60 text-[14px] leading-tight border-2 ${dm ? 'border-amber-500/40 text-amber-300' : 'border-amber-300 text-amber-700'}`}>
                        Cerrar, {saldo > 0 ? 'me paga después' : 'le pago después'}
                      </button>
                    </div>
                    <p className={`text-[12px] mt-1.5 ${suave}`}>Si te pagó una parte, poné solo esa: lo que falta queda arriba como sin pagar. Si no te pagó nada, tocá «después».</p>
                    <button onClick={() => setConfirmando(false)} className={`w-full mt-2 h-10 rounded-xl font-bold text-[13px] ${botonGris}`}>Cancelar, todavía no cierro</button>
                  </>
                ) : (
                  <div className="flex gap-2 mt-3">
                    <button onClick={() => setConfirmando(false)} className={`flex-1 h-12 rounded-xl font-bold ${botonGris}`}>Todavía no</button>
                    <button onClick={() => cerrarCaja([])} disabled={cerrando} className="flex-1 h-12 rounded-xl font-black text-white bg-emerald-500 disabled:opacity-60 flex items-center justify-center gap-2">
                      {cerrando ? <Loader2 size={18} className="animate-spin"/> : <CheckCircle2 size={18}/>} Sí, cerrar
                    </button>
                  </div>
                )}
              </div>
            ))}
            {aviso && <p className={`text-center text-sm font-bold ${aviso.startsWith('No') ? 'text-rose-500' : 'text-emerald-500'}`}>{aviso}</p>}

  </>);
  const bloqueHistorial = (<>
            {/* 5. Historial */}
            {cierres.length > 0 && (
              <div className="space-y-2 pt-4">
                {esCompu ? <h3 className={`text-[15px] font-semibold tracking-tight px-0.5 ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Cierres anteriores{repartidores.length > 1 ? ` · ${yo.nombre}` : ''}</h3>
                : <p className={`text-[11px] font-black uppercase tracking-widest px-1 ${suave}`}>Historial de cierres{repartidores.length > 1 ? ` · ${yo.nombre}` : ''}</p>}
              {esCompu && puedeCerrar && <p className="text-[13px] px-0.5 -mt-1.5 text-zinc-500">Tocá un cierre para ver el detalle, corregir un pago (lápiz) o borrarlo y volver a abrirlo.</p>}
                {cierres.map(ci => {
                  const s = Math.round(ci.saldo || 0);
                  const abierto = abiertoCierre === ci.id;
                  const n = ci.pedidos?.length || 0;
                  const falta = faltaDeCierre(ci);
                  return (
                    <div key={ci.id} className={tarjeta}>
                      <button onClick={() => setAbiertoCierre(abierto ? null : ci.id)} className="w-full flex items-center gap-3 p-3.5 text-left">
                        <span className="flex-1 min-w-0">
                          <span className={`block text-[14px] font-bold capitalize ${tx}`}>{diasDeCierre(ci) || fechaHora(ci.fecha)}</span>
                          <span className={`block text-[12px] ${suave}`}>{n} {n === 1 ? 'entrega' : 'entregas'}{ci.usd ? ` · ${formatUSD(ci.usd)}` : ''}{diasDeCierre(ci) ? ` · cerrado ${fechaHora(ci.fecha)}` : ''}</span>
                        </span>
                        <span className="text-right">
                          <span className={`block text-[13.5px] font-black tabular-nums ${falta > 0 ? 'text-amber-500' : s > 0 ? 'text-emerald-500' : s < 0 ? 'text-indigo-400' : suave}`}>
                            {falta > 0 ? textoDeuda(ci) : s === 0 ? 'A mano' : s > 0 ? `${esRepartidor ? 'Entregaste' : 'Te dio'} ${formatARS(s)}` : `${esRepartidor ? 'Te pagaron' : 'Le pagaste'} ${formatARS(-s)}`}
                          </span>
                          {s !== 0 && <span className={`block text-[11px] font-bold ${falta > 0 ? 'text-amber-500' : 'text-emerald-500'}`}>{falta > 0 ? '⏳ Sin pagar' : '✓ Pagado'}</span>}
                        </span>
                        <ChevronDown size={16} className={`flex-shrink-0 transition-transform ${suave} ${abierto ? 'rotate-180' : ''}`}/>
                      </button>
                      {abierto && (
                        <div className={`px-3.5 pb-3.5 pt-2 ${linea}`}>
                          {ci.texto ? (
                            <pre className={`text-[12.5px] whitespace-pre-wrap font-sans leading-relaxed ${suave}`}>{ci.texto}</pre>
                          ) : (
                            <div className={`text-[13px] space-y-0.5 ${suave}`}>
                              <p>Cobró: {formatARS(ci.recibido ?? ((ci.efectivo || 0) + (ci.transferidoASuCuenta || 0)))}{ci.usd ? ` · Dólares: ${formatUSD(ci.usd)}` : ''}</p>
                              <p>Viajes: {formatARS(ci.viajes)} ({ci.cantidadViajes})</p>
                            </div>
                          )}
                          {ci.pagosSaldo?.length > 0 && (
                            <div className={`mt-2 pt-2 ${linea}`}>
                              <p className={`text-[11px] font-black uppercase tracking-widest ${suave}`}>Pagos anotados</p>
                              {ci.pagosSaldo.map((pg, i) => editandoPago?.ciId === ci.id && editandoPago.i === i ? (
                                <div key={i} className={`mt-1.5 rounded-xl border p-2.5 ${dm ? 'border-amber-500/30 bg-amber-500/[0.06]' : 'border-amber-200 bg-amber-50'}`}>
                                  <p className={`text-[12px] font-bold ${suave}`}>¿Cuánto te pagó de verdad? (anotado: {formatARS(pg.monto)}) — 0 lo borra</p>
                                  <div className="flex gap-2 mt-1.5">
                                    <input value={editandoPago.monto} onChange={e => setEditandoPago(x => ({ ...x, monto: e.target.value.replace(/[^\d.,]/g, '') }))} inputMode="decimal" autoFocus
                                      className={`flex-1 min-w-0 h-10 px-3 rounded-lg border outline-none font-black tabular-nums ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
                                    <button onClick={() => guardarPagoEditado(ci)} className="h-10 px-3 rounded-lg text-sm font-black bg-amber-500 text-white">Guardar</button>
                                    <button onClick={() => setEditandoPago(null)} className={`h-10 px-3 rounded-lg text-sm font-bold ${botonGris}`}>Cancelar</button>
                                  </div>
                                </div>
                              ) : (
                                <p key={i} className={`flex items-center gap-2 text-[13px] mt-0.5 ${tx}`}>
                                  <span className="flex-1">{MEDIOS_PAGO_SALDO[pg.medio] ? <b>{pg.medio === 'efectivo' ? '💵' : '🏦'} {MEDIOS_PAGO_SALDO[pg.medio]} · </b> : null}{fechaHora(pg.fecha)}{pg.alCerrar ? ' (al cerrar)' : ''}{pg.montoAntes != null ? ` · corregido (era ${formatARS(pg.montoAntes)})` : ''}</span>
                                  <b className="tabular-nums">{formatARS(pg.monto)}</b>
                                  {puedeCerrar && <button onClick={() => setEditandoPago({ ciId: ci.id, i, monto: String(pg.monto) })} title="Corregir monto" className="text-amber-500"><Pencil size={13}/></button>}
                                  {puedeCerrar && <button onClick={() => borrarPago(ci, i)} title="Borrar pago" className="text-rose-400"><Trash2 size={13}/></button>}
                                </p>
                              ))}
                            </div>
                          )}
                          {puedeCerrar && falta > 0 && formPago(ci)}
                          {borrando === ci.id ? (
                            <div className={`mt-3 rounded-xl border p-3 ${dm ? 'border-rose-500/30 bg-rose-500/[0.06]' : 'border-rose-200 bg-rose-50'}`}>
                              <p className={`text-[14px] font-black ${tx}`}>¿Borrar este cierre?</p>
                              <div className="grid sm:grid-cols-2 gap-2 mt-2.5">
                                <button onClick={() => reabrirCierre(ci)} disabled={trabajando}
                                  className={`rounded-xl border p-3 text-left disabled:opacity-50 ${dm ? 'border-white/[0.1] bg-[#141414]' : 'border-zinc-200 bg-white'}`}>
                                  <span className={`flex items-center gap-1.5 text-[14px] font-black ${tx}`}><RotateCcw size={15}/> Borrar y volver a abrir</span>
                                  <span className={`block text-[12px] mt-0.5 ${suave}`}>Sus entregas vuelven a la caja de arriba, para corregir algo y cerrarla de nuevo.</span>
                                </button>
                                <button onClick={() => borrarCierre(ci)} disabled={trabajando}
                                  className={`rounded-xl border p-3 text-left disabled:opacity-50 ${dm ? 'border-white/[0.1] bg-[#141414]' : 'border-zinc-200 bg-white'}`}>
                                  <span className="flex items-center gap-1.5 text-[14px] font-black text-rose-500"><Trash2 size={15}/> Borrar del todo</span>
                                  <span className={`block text-[12px] mt-0.5 ${suave}`}>Desaparece del historial y sus entregas no vuelven (ej. un cierre de prueba).</span>
                                </button>
                              </div>
                              <button onClick={() => setBorrando(null)} disabled={trabajando} className={`w-full mt-2 h-10 rounded-xl text-[13px] font-bold ${botonGris}`}>
                                {trabajando ? <Loader2 size={16} className="animate-spin mx-auto"/> : 'No, dejarlo'}
                              </button>
                            </div>
                          ) : (
                            <div className="flex gap-2 mt-3">
                              {ci.texto && <button onClick={() => copiar(ci.texto)} className={`h-9 px-3 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 ${botonGris}`}><Copy size={14}/> Copiar</button>}
                              {puedeCerrar && <button onClick={() => setBorrando(ci.id)} className={`h-9 px-3 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 ${dm ? 'text-rose-400 bg-rose-500/[0.08]' : 'text-rose-600 bg-rose-50'}`}><Trash2 size={14}/> Borrar</button>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
  </>);
  // Título de cada paso (solo en la compu).
  const pasoCompu = (n, titulo, sub) => (
    <div className="px-0.5 pt-1 pb-0.5">
      <h3 className={`text-[15px] font-semibold tracking-tight ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>{titulo}</h3>
      {sub && <p className="text-[13px] mt-0.5 leading-snug text-zinc-500">{sub}</p>}
    </div>
  );

  return (
    <div className={`fixed inset-0 z-[200] flex flex-col ${dm ? 'bg-[#030303] text-zinc-100' : 'bg-slate-50 text-zinc-900'}`} style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>
      <div className={`border-b flex-shrink-0 ${dm ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200'}`} style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="max-w-2xl lg:max-w-6xl mx-auto flex items-center gap-2 px-4 lg:px-8 h-14">
          {volver}
          <p className="font-black text-lg tracking-tight flex-1 text-center sm:text-left">{esRepartidor ? 'Mi caja' : 'Cierre de caja'}</p>
          {hayAlgo ? (
            <button onClick={() => copiar(texto)} className={`h-9 px-3 rounded-lg text-sm font-bold flex items-center gap-1.5 ${botonGris}`}>
              <Copy size={15}/> <span className="hidden sm:inline">Copiar para WhatsApp</span><span className="sm:hidden">Copiar</span>
            </button>
          ) : <span className="w-16"/>}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto" style={{ paddingBottom: 'calc(2rem + env(safe-area-inset-bottom))' }}>
        <div className="max-w-2xl lg:max-w-6xl mx-auto px-4 lg:px-8 py-4 lg:py-6 space-y-3">

          {!esRepartidor && esCompu && pasoCompu(1, 'Motos', 'Elegí una para ver su cuenta. Debajo de cada nombre, lo que está pendiente con ella.')}
          {!esRepartidor && !esCompu && (
            <p className={`text-[13.5px] leading-snug px-1 ${suave}`}>
              Cuánta plata te tiene que dar cada moto (lo que cobró) y cuánto le tenés que pagar vos (sus viajes).
              Se arma solo con lo que anota el repartidor al tocar «Entregado».
            </p>
          )}

          {/* 1. Elegir la moto */}
          {repartidores.length > 1 && (
            <div className="grid grid-cols-3 gap-2">
              {repartidores.map(id => {
                const s = Math.round(cuentas[id].saldo);
                const nada = cuentas[id].abiertas.length === 0 && cuentas[id].movs.length === 0;
                const activo = id === sel;
                return (
                  <button key={id} onClick={() => { setSel(id); setDiaSel(null); setConfirmando(false); setNuevoMov(null); setDetalle(null); setBorrando(null); setPagando(null); }}
                    className={`rounded-xl border p-3 lg:p-4 text-left transition-all ${activo
                      ? (dm ? 'border-indigo-400/50 bg-[#0E0E14] ring-1 ring-indigo-400/30' : 'border-indigo-400 bg-white shadow-sm')
                      : (dm ? 'border-white/[0.05] bg-[#0A0A0A] hover:bg-[#101010]' : 'border-zinc-200 bg-white/60')}`}>
                    <span className={`flex items-center gap-1.5 ${esCompu ? `text-[13px] font-medium ${dm ? 'text-zinc-300' : 'text-zinc-600'}` : `text-[14px] font-black ${tx}`}`}><span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: repartidorConfig(id).color }}/>{repartidorConfig(id).nombre}</span>
                    <span className={`block ${esCompu ? 'text-[20px] font-bold tracking-tight mt-1.5' : 'text-[12.5px] font-bold mt-1'} tabular-nums ${nada ? suave : s > 0 ? 'text-emerald-500' : s < 0 ? 'text-indigo-400' : suave}`}>
                      {nada ? 'Nada pendiente' : s === 0 ? 'A mano' : s > 0 ? `Te da ${formatARS(s)}` : `Le pagás ${formatARS(-s)}`}
                    </span>
                    {deudaCierres(id) !== 0 && (
                      <span className="block text-[11.5px] font-bold mt-0.5 text-amber-500 tabular-nums">
                        {deudaCierres(id) > 0 ? `Debe ${formatARS(deudaCierres(id))} de cierres` : `Le debés ${formatARS(-deudaCierres(id))}`}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Cierres que se cerraron sin pagar: acá se anota cuando se pagan */}
          {sinPagar.length > 0 && (
            <div className={`rounded-2xl border-2 p-4 ${dm ? 'border-amber-500/40 bg-amber-500/[0.06]' : 'border-amber-300 bg-amber-50'}`}>
              <p className="text-[15px] font-black text-amber-500 flex items-center gap-1.5"><AlertTriangle size={17}/> {esRepartidor ? 'Cierres sin saldar' : `Cierres de ${yo.nombre} sin pagar`}</p>
              <p className={`text-[12.5px] mt-0.5 ${dm ? 'text-amber-200/80' : 'text-amber-800'}`}>Se cerraron pero la plata todavía no se pagó. Cuando se pague, tocá el botón verde.</p>
              {sinPagar.map(ci => (
                <div key={ci.id} className={`mt-3 pt-3 border-t ${dm ? 'border-amber-500/20' : 'border-amber-200'}`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={`text-[14px] font-bold ${tx}`}>Cierre {diasDeCierre(ci) || fechaHora(ci.fecha)}</span>
                    <span className={`text-[15px] font-black tabular-nums ${tx}`}>{textoDeuda(ci)}</span>
                  </div>
                  {pagadoDeCierre(ci) > 0 && <p className={`text-[12px] ${suave}`}>Ya pagó {formatARS(pagadoDeCierre(ci))} de {formatARS(Math.abs(Math.round(ci.saldo)))}{ci.pagosSaldo?.some(pg => pg.medio) ? ` (${detallePagos(ci.pagosSaldo)})` : ''}</p>}
                  {puedeCerrar && formPago(ci)}
                </div>
              ))}
            </div>
          )}

          {/* Elegir el día: para cerrar día por día cuando se juntan varios */}
          {diasAbiertos.length > 1 && (
            <div className={`${tarjeta} p-3`}>
              <div className="flex items-center justify-between gap-2 px-1 mb-2">
                <p className={`text-[12px] font-black uppercase tracking-widest ${suave}`}>¿Qué día querés cerrar?</p>
                <p className={`text-[12px] font-bold ${suave}`}>{diasAbiertos.length} días abiertos</p>
              </div>
              {(() => {
                const chip = (d) => {
                  const cc = d ? cuentasPorDia[d] : cuentas[sel];
                  const s = Math.round(cc.saldo);
                  const activo = d === dia;
                  return (
                    <button key={d || 'todos'} onClick={() => { setDiaSel(d); setConfirmando(false); setDetalle(null); }}
                      className={`rounded-xl px-3 py-2 text-left transition-all active:scale-[0.98] ${d ? '' : 'col-span-full flex items-center justify-between gap-2'} ${activo
                        ? 'bg-indigo-500 text-white shadow-sm'
                        : (dm ? 'bg-white/[0.04] hover:bg-white/[0.08]' : 'bg-zinc-50 hover:bg-zinc-100')}`}>
                      <span className={`block text-[13.5px] font-black capitalize ${activo ? 'text-white' : tx}`}>{d ? nombreDia(d) : 'Todos los días juntos'}</span>
                      <span className={`block text-[12px] font-bold tabular-nums ${activo ? 'text-white/85' : s > 0 ? 'text-emerald-500' : s < 0 ? 'text-indigo-400' : suave}`}>
                        {cc.abiertas.length} {cc.abiertas.length === 1 ? 'entrega' : 'entregas'} · {s === 0 ? 'a mano' : s > 0 ? `te da ${formatARS(s)}` : `le pagás ${formatARS(-s)}`}
                      </span>
                    </button>
                  );
                };
                return <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">{chip(null)}{diasAbiertos.map(chip)}</div>;
              })()}
            </div>
          )}

          {esCompu ? (
            <div className="grid grid-cols-[minmax(0,1fr)_400px] gap-6 items-start">
              <div className="space-y-3 min-w-0">
                {hayAlgo && pasoCompu(2, 'Entregas', 'Si algo está mal, corregilo en el renglón: «Corregir pago» si la moto anotó mal cómo cobró, «Ajustar plata del viaje» si le pagás otro monto.')}
                {bloqueDetalle}
                {bloqueHistorial}
              </div>
              <div className="space-y-3 sticky top-0 max-h-[calc(100dvh-7rem)] overflow-y-auto pb-2">
                {pasoCompu(hayAlgo ? 3 : 2, 'Cuenta', hayAlgo ? 'Se arma sola con las entregas. Cuando arreglen la plata, cerrá la caja.' : null)}
                {bloqueCuenta}
                {bloqueAcciones}
              </div>
            </div>
          ) : (<>
            {bloqueCuenta}
            {bloqueDetalle}
            {bloqueAcciones}
            {bloqueHistorial}
          </>)}
        </div>
      </div>

      {ajustando && (
        <div className="fixed inset-0 z-[350] flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={() => setAjustando(null)}>
          <div onClick={e => e.stopPropagation()} className={`w-full sm:max-w-sm sm:rounded-3xl rounded-t-3xl border-t sm:border p-5 ${dm ? 'bg-[#161616] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>
            <p className={`text-lg font-black ${tx}`}>Ajustar la plata del viaje</p>
            <p className={`text-[13px] ${suave}`}>{lugar(ajustando.v.p)} · {Math.round(ajustando.v.km * 10) / 10} km · hoy cuenta {formatARS(ajustando.v.monto)}</p>
            <label className={`block text-[12px] font-bold mt-3 mb-1 ${suave}`}>¿Cuánto le pagás por este viaje?</label>
            <input value={ajustando.monto} onChange={e => setAjustando(a => ({ ...a, monto: e.target.value.replace(/[^\d.,]/g, '') }))} inputMode="decimal" autoFocus
              className={`w-full h-12 px-3 rounded-xl border outline-none font-black text-lg tabular-nums ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
            <input value={ajustando.nota} onChange={e => setAjustando(a => ({ ...a, nota: e.target.value }))} placeholder="Por qué (opcional): ej. esperó 30 min, lluvia"
              className={`w-full h-11 px-3 mt-2 rounded-xl border outline-none text-sm ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200'}`} />
            <p className={`text-[12px] mt-2 ${suave}`}>Poné 0 si ese viaje no se paga. Queda anotado cuánto era antes.</p>
            <div className="flex gap-2 mt-3">
              <button onClick={() => setAjustando(null)} className={`flex-1 h-12 rounded-xl font-bold ${botonGris}`}>Cancelar</button>
              <button onClick={guardarAjuste} disabled={ajustando.monto === '' || aNumero(ajustando.monto) === Math.round(ajustando.v.monto)} className="flex-1 h-12 rounded-xl font-black text-white bg-emerald-500 disabled:opacity-50">Guardar</button>
            </div>
          </div>
        </div>
      )}
      {corrigiendo && (
        <CorregirCobroModal dm={dm} pedido={corrigiendo} lugar={lugar(corrigiendo)} onGuardar={guardarCorreccion} onCancelar={() => setCorrigiendo(null)} />
      )}
      {viendo && (
        <div className="fixed inset-0 z-[400] bg-black/90 flex flex-col" onClick={() => setViendo(null)}>
          <div className="flex justify-end p-3" style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top))' }}>
            <button className="p-2 text-white"><X size={26}/></button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 pb-8 space-y-4 flex flex-col items-center">
            {viendo.cargando && <Loader2 size={32} className="animate-spin text-white mt-20"/>}
            {viendo.error && <p className="text-rose-300 mt-20">No se pudo cargar: {viendo.error}</p>}
            {!viendo.cargando && !viendo.error && viendo.fotos.length === 0 && <p className="text-zinc-300 mt-20">No se encontró la foto.</p>}
            {viendo.fotos.map((f, i) => <img key={i} src={f} alt="Comprobante" className="max-w-full rounded-xl" onClick={e => e.stopPropagation()} />)}
          </div>
        </div>
      )}
    </div>
  );
}
