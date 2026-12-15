// Billeteras de la caja de Gastos: cómo se llama cada una y a qué alias está asociada.
// Se edita desde Gastos (botón de cada billetera) y se guarda en settings/billeteras, así la usan
// todas las pantallas que suman plata (Ventas, /pedidos, cierre de caja, el chatbot) y también el
// backend del bot (functions/index.js lee el mismo documento).
// La clave interna de cada billetera (MERCADO_PAGO, CUENTA_RECAUDADORA…) NO cambia nunca: es la que
// guarda el saldo en settings/wallets y la que figura en los movimientos viejos. Lo que se edita es
// solo el nombre que se muestra y qué alias suma a cada una.
import { useSyncExternalStore } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';

export const CLAVES_BILLETERAS = ['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD', 'SIN_CUENTA'];
// Billeteras a las que se les puede asociar un alias (las cuentas en pesos que reciben transferencias).
export const BILLETERAS_CON_ALIAS = ['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA'];
export const ALIASES = ['alias1', 'alias2', 'alias3', 'alias4'];
export const NOMBRE_ALIAS = { alias1: 'Alias 1', alias2: 'Alias 2', alias3: 'Alias 3', alias4: 'Alias 4' };

// Valores por defecto (mientras no se haya guardado nada en settings/billeteras). Desde el 15/12/2026:
// la billetera MERCADO_PAGO se llama «LB Finanzas» y recibe el Alias 4; el Alias 3 va a Cuenta Recaudadora.
export const BILLETERAS_DEFAULT = {
  nombres: {
    LEMON: 'Lemon', AHORROS: 'Ahorros', GALICIA: 'Galicia', GALICIA_GIECO: 'Galicia Gieco',
    MERCADO_PAGO: 'LB Finanzas', CUENTA_RECAUDADORA: 'Cuenta Recaudadora', EFECTIVO: 'Efectivo',
    USDT: 'USDT', USD: 'USD', SIN_CUENTA: 'Sin cuenta',
  },
  aliasDe: { alias1: 'GALICIA', alias2: 'GALICIA_GIECO', alias3: 'CUENTA_RECAUDADORA', alias4: 'MERCADO_PAGO' },
};

let estado = BILLETERAS_DEFAULT;
const oyentes = new Set();
let escuchando = false;

const normalizar = (d) => ({
  nombres: { ...BILLETERAS_DEFAULT.nombres, ...(d?.nombres || {}) },
  aliasDe: { ...BILLETERAS_DEFAULT.aliasDe, ...(d?.aliasDe || {}) },
});

// Empieza a escuchar settings/billeteras (una sola vez por pestaña).
export function escucharBilleteras(db) {
  if (escuchando) return;
  escuchando = true;
  onSnapshot(doc(db, 'settings', 'billeteras'), (snap) => {
    estado = normalizar(snap.exists() ? snap.data() : null);
    oyentes.forEach(fn => fn());
  }, () => { escuchando = false; });
}

export function useBilleteras(db) {
  if (db) escucharBilleteras(db);
  return useSyncExternalStore(
    (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); },
    () => estado,
  );
}

// Nombre que se muestra de una billetera.
export const nombreBilletera = (acc) => estado.nombres[acc] || acc;
// Billetera a la que suma un medio de pago (alias1..4 o efectivo). null si no suma a ninguna.
export const billeteraDeMedio = (medio) => {
  if (medio === 'efectivo') return 'EFECTIVO';
  const w = estado.aliasDe[medio];
  return w && CLAVES_BILLETERAS.includes(w) ? w : null;
};
// Alias asociados a una billetera, por ejemplo ['alias2'].
export const aliasDeBilletera = (acc) => ALIASES.filter(a => estado.aliasDe[a] === acc);
// «Galicia Gieco (Alias 2)»: nombre con los alias asociados, para listas y selects.
export const nombreConAlias = (acc) => {
  const al = aliasDeBilletera(acc).map(a => NOMBRE_ALIAS[a]);
  return al.length ? `${nombreBilletera(acc)} (${al.join(', ')})` : nombreBilletera(acc);
};

// Guarda nombre y alias asociados de una billetera. Los alias elegidos pasan a sumar a esta
// billetera; los que estaban acá y se destildaron quedan sin billetera (sus ventas no suman a
// ninguna cuenta hasta que se los asocie a otra).
export async function guardarBilletera(db, acc, { nombre, aliases }) {
  const aliasDe = { ...estado.aliasDe };
  for (const a of ALIASES) {
    if (aliases.includes(a)) aliasDe[a] = acc;
    else if (aliasDe[a] === acc) aliasDe[a] = null;
  }
  const nombres = { ...estado.nombres, [acc]: (nombre || '').trim() || BILLETERAS_DEFAULT.nombres[acc] || acc };
  await setDoc(doc(db, 'settings', 'billeteras'), { nombres, aliasDe, actualizadoEn: new Date().toISOString() });
}

// Hasta el 15/12/2026 el Alias 3 sumaba a MERCADO_PAGO y el Alias 4 a CUENTA_RECAUDADORA. Para
// devolver la plata de una venta vieja (al borrarla) o mostrar a qué cuenta entró, se usa el
// mapeo que regía el día de la venta.
const CAMBIO_ALIAS_3_4 = '2026-12-15T03:00:00.000Z';
const MAPEO_VIEJO = { alias1: 'GALICIA', alias2: 'GALICIA_GIECO', alias3: 'MERCADO_PAGO', alias4: 'CUENTA_RECAUDADORA', efectivo: 'EFECTIVO' };
export const billeteraDeMedioEn = (medio, fecha) => {
  if (fecha && String(fecha) < CAMBIO_ALIAS_3_4) return MAPEO_VIEJO[medio] || null;
  return billeteraDeMedio(medio);
};
