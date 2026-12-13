import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeFirestore, getFirestore, collection, query, orderBy, onSnapshot, addDoc, updateDoc, deleteDoc, setDoc, getDoc, doc, runTransaction, deleteField, arrayUnion, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import {
  ClipboardList, Plus, Clock, AlertTriangle, XCircle, CheckCircle, ChevronRight,
  ChevronDown, ChevronUp, History, Save, Moon, Sun, PartyPopper, Search, Trash2, Download,
  Bike, Car, MapPin, PackageCheck, PackageX, Store, Archive, Pencil, Loader2, Mail, ScanBarcode, CalendarClock
} from 'lucide-react';
import AddressAutocomplete from './reparto/AddressAutocomplete';
import { armarPrefillFinalizar, rankearItemsEnStock } from './pedidos/autocompletarVenta';
import { REPARTIDORES, repartidorDe, nombreRepartidor, repartidorConfig, horaDeTurno, turnoActivo } from './reparto/repartidores';
import { ZONAS } from './reparto/zonas';
import { rid, useCodigosBarra, derivarProductosConocidos, registrarCodigoBarra, agregarAEscaneo, asignarRenglonACodigo, marcarCodigoNoDescuenta, useOperativo } from './escaneo/datos';
import { CajaEscaneo, RegistrarCodigoModal, FilaEscaneada, ElegirRenglonModal } from './escaneo/componentes';
import AccesosRapidos from './navegacion/AccesosRapidos';
import { hoyLocal, esProgramado, esFechaValida, fechaSalidaCorta, cambiosAlProgramar } from './pedidos/fechaSalida';
import { sacarDeLaLista, lineasDeStock, refDeItem, claveRef, esItemThc, CAMPO_THC } from './pedidos/stockOperativo';
import { tipoClienteDelPedido } from './pedidos/clientes';

// --- Firebase: mismo patrón que FacturasPage.jsx — página 100% independiente de App.jsx,
// reutiliza la instancia si ya fue inicializada (no debería pasar acá porque esta página vive
// en su propia ruta/chunk, pero cubre el caso igual). ---
const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
};

const fbApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
let db;
try {
  // Caché persistente (IndexedDB), mismo criterio que el dashboard principal (App.jsx) y las
  // pantallas de reparto — sin esto, /pedidos queda en blanco apenas se corta la señal, justo la
  // pantalla que usa depósito todo el día desde el celular. Con la caché, el último estado
  // conocido de los pedidos queda disponible al instante sin internet, y las escrituras (marcar
  // armado, finalizar un pedido) quedan en cola y se mandan solas apenas vuelve la conexión.
  // persistentMultipleTabManager permite que esta pestaña y otra del sistema compartan la caché
  // sin pisarse si están abiertas a la vez en el mismo navegador.
  db = initializeFirestore(fbApp, {
    experimentalForceLongPolling: true,
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch {
  db = getFirestore(fbApp);
}
if (!db) db = getFirestore(fbApp);

// --- Utilidades (copiadas de App.jsx: esta página no importa nada de ahí a propósito) ---
const formatMoney = n => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n || 0);

const getTodayDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

// Día (YYYY-MM-DD, en hora local) en que se subió el pedido. createdAt se guarda en UTC: tomarle los
// primeros 10 caracteres mandaría a "mañana" todo pedido subido después de las 21:00 en Argentina,
// por eso se pasa por Date y se lee en hora local.
const fechaDeSubida = (pedido) => {
  const d = new Date(pedido?.createdAt);
  if (isNaN(d.getTime())) return getTodayDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const safeDateStr = (dateStr, options) => {
  if (!dateStr) return 'Sin fecha';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'Fecha inv.';
  return d.toLocaleDateString(undefined, options);
};
const safeTimeStr = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};
const safeDateTime = (dateStr) => {
  if (!dateStr) return 0;
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? 0 : d.getTime();
};
// Buscador de pedidos (Armado y Finalizado). Junta todo lo que alguien puede querer escribir:
// el mensaje original, lo escaneado, los productos de la venta, vendedor, medio de pago y las
// fechas (subida, armado, finalizado, salida programada) en varios formatos: "20/11", "20/11/2026",
// "2026-11-20" y el día de la semana ("viernes"). Sin acentos ni mayúsculas, así "cápsula" y
// "capsula" encuentran lo mismo. Varias palabras = tienen que estar todas ("dozo 20/11").
const sinAcentos = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const fechasParaBuscar = (valor) => {
  const ms = safeDateTime(valor);
  if (!ms) return '';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0'), mm = String(d.getMonth() + 1).padStart(2, '0'), yy = d.getFullYear();
  const dia = d.toLocaleDateString('es-AR', { weekday: 'long' });
  return `${dd}/${mm} ${dd}/${mm}/${yy} ${d.getDate()}/${d.getMonth() + 1} ${yy}-${mm}-${dd} ${dia}`;
};
const textoBusquedaPedido = (p) => sinAcentos([
  p.mensaje,
  ...(p.escaneoItems || []).map(it => `${it.product || ''} ${it.variant || ''}`),
  ...(p.venta?.items || []).map(it => `${it.producto || ''} ${it.variante || ''}`),
  p.venta?.vendedor, p.venta?.medioPago,
  fechasParaBuscar(p.createdAt), fechasParaBuscar(p.armadoAt), fechasParaBuscar(p.finalizadoAt),
  p.programadoPara ? fechasParaBuscar(p.programadoPara + 'T12:00:00') : '',
].filter(Boolean).join(' '));
const coincideBusqueda = (p, q) => {
  const palabras = sinAcentos(q).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = textoBusquedaPedido(p);
  return palabras.every(w => texto.includes(w));
};

// Cuadro de búsqueda (el mismo en Armado y Finalizado).
function BuscadorPedidos({ value, onChange, dm, placeholder }) {
  return (
    <div className="relative mb-4">
      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
        <Search size={16} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
      </div>
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className={`h-11 border rounded-xl pl-9 pr-3.5 w-full text-sm outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:ring-1 focus:ring-blue-100'}`} />
    </div>
  );
}

const timeAgoStr = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'recién';
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.floor(hours / 24)} d`;
};
const minutesSince = (dateStr) => {
  if (!dateStr) return 0;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 0;
  return Math.floor((Date.now() - d.getTime()) / 60000);
};

// Correo (Vía Cargo) es un canal propio del tablero, pero no se guarda igual que los otros: los
// pedidos que arma el bot quedan con tipoEnvio 'retiro' + datosCorreo, porque el paquete sale del
// depósito igual que un retiro. Los que se clasifican a mano acá no tienen datosCorreo, así que
// se marcan con tipoEnvio 'correo'. Cualquiera de las dos formas cuenta como correo.
// Los de correo salen del depósito en moto, igual que un envío de moto: el depósito carga la
// dirección del correo/sucursal a la que va (cambia según el caso, por eso no hay una fija), elige con
// qué motomensajero sale y al tocar "Listo" entra a su recorrido. Desde ahí el pedido queda con
// tipoEnvio 'moto' (así lo ven /reparto-tarde, /reparto-noche y el depósito sin tocar nada de esas
// pantallas) y despachoInterno 'moto_a_via_cargo', que es lo que lo sigue identificando como correo.
const esPedidoCorreo = (p) => p?.datosCorreo != null || p?.tipoEnvio === 'correo' || p?.despachoInterno === 'moto_a_via_cargo';

// Lee SOLO la primera palabra del mensaje para decidir el tipo de envío — nunca se parsea nada
// más del texto. Si no arranca con "moto"/"uber"/"retiro"/"correo", tipoEnvio queda null y el
// pedido cae en "Sin clasificar" hasta que alguien lo asigne a mano; nunca se adivina.
const parseTipoEnvio = (mensaje) => {
  const primera = (mensaje || '').trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-záéíóúñ]/g, '') || '';
  if (primera === 'moto') return 'moto';
  if (primera === 'uber') return 'uber';
  if (primera === 'correo') return 'correo';
  if (primera === 'retiro') return 'retiro';
  return null;
};

const PAYMENT_METHOD_LABELS = { alias1: 'Alias 1', alias2: 'Alias 2', alias3: 'Alias 3', alias4: 'Alias 4', efectivo: 'Efectivo', mixto: 'Pago mixto' };
const PEDIDO_TIPO_CLIENTE_OPTIONS = [
  { value: '', label: '-- Elegir --' },
  { value: 'Frecuente', label: 'Frecuente' },
  { value: 'Nuevo - Organico', label: 'Nuevo - Orgánico' },
  { value: 'Nuevo - Publicidad', label: 'Nuevo - Publicidad' },
  { value: 'Clientes - Publicidad', label: 'Clientes - Publicidad' },
  { value: 'Revendedor', label: 'Revendedor' },
  { value: 'Dropdeal', label: 'Dropdeal' },
];
const PEDIDO_TIPO_CLIENTE_LABELS = Object.fromEntries(PEDIDO_TIPO_CLIENTE_OPTIONS.map(o => [o.value, o.label]));
const PEDIDO_MEDIO_PAGO_OPTIONS = [
  { value: '', label: '-- Elegir --' },
  { value: 'alias1', label: 'Alias 1' },
  { value: 'alias2', label: 'Alias 2' },
  { value: 'alias3', label: 'Alias 3' },
  { value: 'alias4', label: 'Alias 4' },
  { value: 'efectivo', label: 'Efectivo' },
];
// Mismos nombres canónicos que normalizeSellerName en App.jsx (Ventas).
const PEDIDO_VENDEDOR_OPTIONS = [
  { value: '', label: '-- Elegir --' },
  { value: '028 Import', label: '028 Import' },
  { value: 'Delfina', label: 'Delfina' },
  { value: 'Bautista', label: 'Bauti' },
  { value: 'Jeronimo', label: 'Jero' },
];
// Precio del envío seguro — igual que PRECIO_ENVIO_SEGURO en functions/bot/envios.js, que es el
// que le cobra el bot al cliente. Si allá cambia, hay que cambiarlo acá.
const ENVIO_SEGURO_PRECIO = 1990;

// Umbrales (minutos) para resaltar un pedido pendiente/armado que lleva mucho tiempo sin moverse.
const PEDIDO_ALERTA_MIN = 15;
const PEDIDO_URGENTE_MIN = 90;

// Endpoint que factura desde la web — mismo camino y mismo resultado que factura por WhatsApp
// (functions/index.js → emitirFacturaWeb, que llama al mismo núcleo que usa el bot). La clave tiene
// que ser IDÉNTICA a FACTURA_WEB_KEY del lado del servidor; no es seguridad real (corre en el
// navegador), solo evita que la URL quede abierta a cualquiera que la encuentre.
const FACTURA_ENDPOINT = 'https://us-central1-gestion-028.cloudfunctions.net/emitirFacturaWeb';
const FACTURA_WEB_KEY = '028_Pedidos_Factura_2026';

// Sin clave a proposito: la usa el deposito desde el celular. Aca vivia un login (clave 1717,
// guardada bajo la llave '028_user') que
// esta pantalla nunca llego a mostrar — codigo muerto que ademas escribia la misma llave con la que
// se abria el panel de Gestion 028. El panel ahora tiene clave y llave propias (ver ADMIN_AUTH_KEY
// en App.jsx), asi que desde aca no se puede llegar a los numeros del negocio.

function EmptyState({ dm, icon: Icon, text }) {
  return (
    <div className={`rounded-3xl border-2 border-dashed p-10 flex flex-col items-center justify-center gap-3 text-center ${dm ? 'border-white/[0.08] bg-white/[0.02]' : 'border-zinc-200 bg-zinc-50'}`}>
      <Icon size={32} className={dm ? 'text-zinc-600' : 'text-zinc-300'} />
      <p className={`text-sm font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-500'}`}>{text}</p>
    </div>
  );
}

// Autocompletar de producto contra el stock real (colección "batches"). Escribís y va filtrando
// por coincidencia de texto en producto+variante; tocás una opción para "confirmarla" (o, si lo
// que escribiste matchea exacto y sin ambigüedad el nombre de un solo producto, queda confirmado
// solo). Mientras no haya un producto confirmado, no se puede finalizar — así nunca se guarda un
// texto libre que no corresponda a stock real.
function ProductAutocomplete({ dm, items, value, onChange, selected, onSelect }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    const onClickOutside = (e) => { if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Dos formas de buscar, y las dos hacen falta:
  //   - Lo que se escribe a mano se filtra por texto contenido, como siempre ("peach" → todos los
  //     que tengan peach).
  //   - Cuando el campo viene autocompletado con el nombre del pedido, ese texto casi nunca está
  //     contenido tal cual en el stock (el bot dice "ELFBAR ICE KING - Watermelon Ice" y el lote
  //     "Elfbar ice - Watermelon ice"), así que no aparecía NADA en la lista y había que borrar y
  //     tipear de nuevo. Para eso se usa el mismo ranking por palabras del autocompletado.
  const query = value.trim().toLowerCase();
  const porTexto = query.length === 0 ? [] : items.filter(it => it.label.toLowerCase().includes(query));
  const matches = (porTexto.length > 0 ? porTexto : rankearItemsEnStock(value, items).map(c => c.it)).slice(0, 8);

  return (
    <div className="relative" ref={wrapperRef}>
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
          <Search size={16} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
        </div>
        <input
          value={value}
          onChange={e => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder="Escribí para buscar en el stock..."
          className={`h-12 border rounded-xl pl-9 pr-3.5 w-full text-base outline-none transition-all ${
            selected ? (dm ? 'border-emerald-500/60' : 'border-emerald-400') : (dm ? 'border-white/[0.07]' : 'border-zinc-200')
          } ${dm ? 'bg-[#101010] text-zinc-100 placeholder-zinc-600 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white text-zinc-900 focus:ring-1 focus:ring-blue-100'}`}
        />
      </div>
      {open && matches.length > 0 && (
        <div className={`absolute z-10 mt-1 w-full rounded-xl border shadow-xl max-h-56 overflow-y-auto custom-scrollbar ${dm ? 'bg-[#181818] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>
          {matches.map(it => (
            <button key={it.itemId} type="button" onClick={() => { onSelect(it); setOpen(false); }}
              className={`w-full text-left px-3.5 py-2.5 text-sm transition-colors ${dm ? 'hover:bg-white/[0.06] text-zinc-200' : 'hover:bg-zinc-50 text-zinc-800'}`}>
              <div className="font-semibold">{it.label}</div>
              <div className={`text-[11px] ${it.currentStock > 0 ? (dm ? 'text-zinc-500' : 'text-zinc-400') : 'text-red-400'}`}>
                {it.currentStock > 0 ? `${it.currentStock} en stock` : 'Sin stock'}
              </div>
            </button>
          ))}
        </div>
      )}
      {open && query.length > 0 && matches.length === 0 && (
        <div className={`absolute z-10 mt-1 w-full rounded-xl border shadow-xl p-3 text-xs text-center ${dm ? 'bg-[#181818] border-white/[0.1] text-zinc-500' : 'bg-white border-zinc-200 text-zinc-400'}`}>
          Sin resultados en el stock
        </div>
      )}
      {selected && (
        <div className={`mt-1.5 text-[11px] font-semibold flex items-center gap-1 ${dm ? 'text-emerald-400' : 'text-emerald-600'}`}>
          <CheckCircle size={12}/> {selected.currentStock} unidad{selected.currentStock !== 1 ? 'es' : ''} disponible{selected.currentStock !== 1 ? 's' : ''}
        </div>
      )}
    </div>
  );
}

// Mini cartel centrado para confirmar una acción antes de dispararla — se usa para el "Listo" de
// Pendiente, así no se marca un pedido como armado sin querer sin haberlo empaquetado de verdad.
function ConfirmMiniModal({ dm, text, confirmLabel = 'Sí, ya lo empaqueté', onConfirm, onCancel }) {
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 animate-in fade-in duration-150"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
      onClick={onCancel}>
      <div onClick={e => e.stopPropagation()}
        className={`w-full max-w-xs rounded-2xl border p-5 shadow-2xl animate-in zoom-in-95 duration-150 ${dm ? 'bg-[#161616] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>
        <p className={`text-sm font-bold text-center leading-snug mb-4 ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>{text}</p>
        <div className="flex flex-col gap-2">
          <button onClick={onConfirm}
            className="w-full h-12 rounded-xl font-black text-sm text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400 flex items-center justify-center gap-2">
            <CheckCircle size={16}/> {confirmLabel}
          </button>
          <button onClick={onCancel}
            className={`w-full h-10 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-700'}`}>
            Todavía no
          </button>
        </div>
      </div>
    </div>
  );
}

// Escaneo de un pedido MIENTRAS se arma: se abre con el botón "Escanear productos" de cada pendiente,
// separado de "Listo". Antes el escaneo se pedía recién al tocar "Listo", pero a esa altura el
// paquete ya estaba cerrado y no había nada que escanear — así que se escanea antes, producto por
// producto a medida que entra en la bolsa, y "Listo" queda solo para avisar que está armado.
//
// Usa las mismas piezas que /escaner (un código nuevo pide una vez qué producto es y queda aprendido
// para siempre). Al guardar deja dos cosas: el registro en `salidasDeposito` con id fijo por pedido
// (`pedido_<id>`, así volver a escanear lo corrige en vez de duplicarlo) y la marca en el propio
// pedido (`escaneadoAt` + `escaneoItems`), que es lo que muestra el "Escaneado" en la tarjeta y
// permite reabrirlo con lo ya escaneado precargado.
function EscanearEmpaqueModal({ dm, pedido, db, codigosBarra, productosConocidos, onCerrar }) {
  const [sesion, setSesion] = useState(() => (pedido.escaneoItems || []).map(it => ({
    uid: rid(), codigo: it.codigo || null, product: it.product, variant: it.variant, cantidad: it.cantidad, costo: '',
    ...(it.operativo ? { operativo: it.operativo } : {}), ...(it.noDescuenta ? { noDescuenta: true } : {}),
  })));
  const [codigoSinRegistrar, setCodigoSinRegistrar] = useState(null);
  const [eligiendo, setEligiendo] = useState(null); // { uid } para una fila, o { nuevo: true } para agregar sin código
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  // La lista de stock de /operativo: de qué renglón descuenta cada producto (ver functions/stock-escaneo.js).
  const op = useOperativo(db);
  const lineas = useMemo(() => op ? lineasDeStock(op, { sinThc: true }) : [], [op]);
  const textoDeRef = (ref) => {
    const l = ref && lineas.find(x => claveRef(x.ref) === claveRef(ref));
    return l ? `${l.modelo} · ${l.sabor}${l.cantidad !== null ? ` (quedan ${l.cantidad})` : ''}` : null;
  };

  const handleScan = (codigoCrudo) => {
    const codigo = codigoCrudo.trim();
    if (!codigo) return;
    const conocido = codigosBarra[codigo];
    if (conocido) { agregarAEscaneo(setSesion, { codigo, product: conocido.product, variant: conocido.variant, noDescuenta: !!conocido.noDescuenta }); return; }
    setCodigoSinRegistrar(codigo);
  };

  // Sin renglón elegido es porque tocó «No está en la lista de stock»: queda así, sin volver a preguntar.
  const registrarCodigo = async ({ product, variant, operativo }) => {
    const noDescuenta = !operativo;
    await registrarCodigoBarra(db, { codigo: codigoSinRegistrar, product, variant, operativo, noDescuenta });
    agregarAEscaneo(setSesion, { codigo: codigoSinRegistrar, product, variant, noDescuenta });
    setCodigoSinRegistrar(null);
  };

  const cambiarFila = (uid, patch) => setSesion(s => s.map(it => it.uid === uid ? { ...it, ...patch } : it));
  const quitarFila = (uid) => setSesion(s => s.filter(it => it.uid !== uid));

  // Elegido un renglón de la lista: para una fila (y su código, así la próxima vez ya lo sabe) o uno nuevo sin código.
  const elegirRenglon = async (l) => {
    const objetivo = eligiendo;
    setEligiendo(null);
    if (objetivo?.nuevo) {
      setSesion(s => {
        const igual = s.find(it => !it.codigo && it.operativo && claveRef(it.operativo) === claveRef(l.ref));
        if (igual) return s.map(it => it === igual ? { ...it, cantidad: (parseInt(it.cantidad) || 0) + 1 } : it);
        return [...s, { uid: rid(), codigo: null, product: l.modelo, variant: l.sabor, cantidad: 1, costo: '', operativo: l.ref }];
      });
      return;
    }
    const fila = sesion.find(it => it.uid === objetivo?.uid);
    if (!fila) return;
    cambiarFila(fila.uid, { operativo: l.ref, noDescuenta: false });
    if (fila.codigo) { try { await asignarRenglonACodigo(db, fila.codigo, l.ref); } catch { /* queda en el pedido igual */ } }
  };

  // De qué renglón descuenta cada fila: el elegido, el de su código o el único que coincide por nombre.
  // THC no se descuenta (Marcos, 02/12): si se escanea igual, queda anotado pero no toca el stock.
  const esThcFila = (it) => !!op && (esItemThc(op, it) || refDeItem(op, it, codigosBarra)?.campo === CAMPO_THC);
  const refDeFila = (it) => (op && !it.noDescuenta && !esThcFila(it)) ? refDeItem(op, it, codigosBarra) : null;
  const sinRenglon = op ? sesion.filter(it => !it.noDescuenta && !esThcFila(it) && !refDeFila(it)) : [];

  const guardar = async () => {
    if (sesion.length === 0 || guardando) return;
    if (sinRenglon.length) { setError('Hay productos sin sabor elegido: tocá «elegir» en cada uno y elegí el sabor, o «No está en la lista de stock».'); return; }
    setGuardando(true);
    setError('');
    try {
      const ahora = new Date().toISOString();
      const items = sesion.map(it => {
        const ref = refDeFila(it);
        return { codigo: it.codigo || null, product: it.product, variant: it.variant, cantidad: parseInt(it.cantidad) || 0,
          ...(ref ? { operativo: ref } : {}), ...((it.noDescuenta || esThcFila(it)) ? { noDescuenta: true } : {}) };
      });
      await setDoc(doc(db, 'salidasDeposito', `pedido_${pedido.id}`), {
        pedidoId: pedido.id,
        clienteTexto: pedido.cliente || (pedido.mensaje || '').split('\n')[0].slice(0, 60),
        items,
        createdAt: ahora,
      });
      await updateDoc(doc(db, 'pedidos', pedido.id), { escaneadoAt: ahora, escaneoItems: items, esTodoThc: false });
      onCerrar();
    } catch (e) {
      setError('No se pudo guardar el escaneo: ' + e.message);
    } finally {
      setGuardando(false);
    }
  };

  // «Es todo THC»: el pedido no se escanea ni descuenta nada (para los que el sistema no reconoce solo,
  // por ejemplo los cargados a mano). Se puede desmarcar.
  const marcarTodoThc = async (valor) => {
    if (guardando) return;
    setGuardando(true);
    setError('');
    try {
      await updateDoc(doc(db, 'pedidos', pedido.id), { esTodoThc: valor });
      if (valor) onCerrar();
    } catch (e) {
      setError('No se pudo guardar: ' + e.message);
    } finally {
      setGuardando(false);
    }
  };

  // En un portal: la tarjeta del pedido lo recortaba (no quedaba centrado en la pantalla).
  return createPortal(
    <div className="fixed inset-0 z-[300] flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(2px)' }}>
      <div style={{ maxHeight: 'min(92dvh, 92vh)' }} className={`w-full sm:max-w-md sm:rounded-3xl rounded-t-3xl border-t sm:border p-5 flex flex-col min-h-0 ${dm ? 'bg-[#161616] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>
        <p className={`text-lg font-black ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Escaneá lo que va en este pedido</p>
        <p className={`text-xs mt-1 mb-4 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>Escaneá cada producto a medida que lo metés en la bolsa. Al guardar se descuenta solo de la lista de stock de /operativo. Los de THC no hace falta escanearlos.</p>

        <CajaEscaneo dm={dm} onScan={handleScan} disabled={!!codigoSinRegistrar || !!eligiendo} />

        <div className="flex-1 min-h-0 overflow-y-auto my-3 space-y-2">
          {sesion.length === 0 ? (
            <p className={`text-xs text-center py-6 ${dm ? 'text-zinc-600' : 'text-zinc-400'}`}>Todavía no escaneaste nada.</p>
          ) : sesion.map(it => {
            const ref = refDeFila(it);
            const texto = textoDeRef(ref);
            return (
              <FilaEscaneada key={it.uid} dm={dm} item={it} mostrarCosto={false}
                onCambiar={p => cambiarFila(it.uid, p)} onQuitar={() => quitarFila(it.uid)}>
                {op && (esThcFila(it) ? (
                  <p className="text-[11.5px] font-semibold text-zinc-500">THC: no descuenta del stock</p>
                ) : it.noDescuenta ? (
                  <button type="button" onClick={() => setEligiendo({ uid: it.uid })} className="text-[11.5px] font-semibold text-left text-zinc-500">
                    No está en la lista de stock: no descuenta · <span className="underline">cambiar</span>
                  </button>
                ) : ref ? (
                  <button type="button" onClick={() => setEligiendo({ uid: it.uid })} className="text-[11.5px] font-semibold text-left text-emerald-500">
                    Descuenta de: {texto || 'un sabor que ya no está en la lista'} · <span className="underline">cambiar</span>
                  </button>
                ) : (
                  <button type="button" onClick={() => setEligiendo({ uid: it.uid })} className={`text-[11.5px] font-bold text-left ${dm ? 'text-amber-300' : 'text-amber-700'}`}>
                    ⚠️ ¿De qué sabor de la lista es? · <span className="underline">elegir</span> (o «no está en la lista»)
                  </button>
                ))}
              </FilaEscaneada>
            );
          })}
        </div>

        <button type="button" onClick={() => setEligiendo({ nuevo: true })} disabled={!op}
          className={`w-full h-11 mb-2 rounded-xl font-bold text-sm border disabled:opacity-40 ${dm ? 'border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}>
          + Agregar un producto sin código
        </button>

        {pedido.esTodoThc ? (
          <button type="button" onClick={() => marcarTodoThc(false)} disabled={guardando}
            className={`w-full min-h-11 mb-2 px-3 py-1.5 rounded-xl font-bold text-sm border-2 disabled:opacity-40 ${dm ? 'border-emerald-500/50 text-emerald-300 bg-emerald-500/[0.08]' : 'border-emerald-300 text-emerald-700 bg-emerald-50'}`}>
            ✓ Marcado como todo THC: no hace falta escanear · tocá para desmarcar
          </button>
        ) : sesion.length === 0 && (
          <button type="button" onClick={() => marcarTodoThc(true)} disabled={guardando}
            className={`w-full min-h-11 mb-2 px-3 py-1.5 rounded-xl font-bold text-sm border-2 disabled:opacity-40 ${dm ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/[0.08]' : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'}`}>
            🌿 Este pedido es todo THC — no escanear
            <span className={`block text-[11px] font-semibold ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>No descuenta nada del stock. Si lleva algo de nicotina, escaneá solo eso.</span>
          </button>
        )}

        {error && <p className="text-xs font-semibold text-red-500 mb-2">{error}</p>}

        <button onClick={guardar} disabled={sesion.length === 0 || guardando || !op}
          className="w-full h-14 rounded-2xl font-black text-base text-white bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
          {guardando ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle size={18} />} Guardar escaneo
        </button>
        <button onClick={onCerrar} disabled={guardando}
          className={`w-full h-10 mt-1.5 rounded-xl font-bold text-sm disabled:opacity-40 ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-700'}`}>
          Cerrar sin guardar
        </button>
      </div>

      {codigoSinRegistrar && (
        <RegistrarCodigoModal dm={dm} codigo={codigoSinRegistrar} productosConocidos={productosConocidos} lineas={lineas}
          onGuardar={registrarCodigo} onCancelar={() => setCodigoSinRegistrar(null)} />
      )}
      {eligiendo && (
        <ElegirRenglonModal dm={dm} lineas={lineas}
          titulo={eligiendo.nuevo ? 'Agregar un producto sin código' : '¿De qué sabor de la lista es?'}
          detalle={eligiendo.nuevo ? 'Elegí el sabor de la lista de stock de /operativo. Se suma 1; después podés cambiar la cantidad.' : 'Elegí el renglón de la lista de stock de /operativo del que se descuenta. Si tiene código, queda aprendido.'}
          onElegir={elegirRenglon}
          onNoDescuenta={eligiendo.nuevo ? null : () => {
            const fila = sesion.find(it => it.uid === eligiendo.uid);
            cambiarFila(eligiendo.uid, { noDescuenta: true }); setEligiendo(null);
            if (fila?.codigo) marcarCodigoNoDescuenta(db, fila.codigo).catch(() => {});
          }}
          onCancelar={() => setEligiendo(null)} />
      )}
    </div>,
    document.body
  );
}

// "Listo" pide el escaneo (Marcos, 01/12): lo escaneado es lo que se descuenta de la lista de stock de
// /operativo (functions/stock-escaneo.js), así que sin escanear no se puede marcar armado. Si un producto no
// tiene código o la lectora no anda, en el escaneo está «Agregar un producto sin código».
// THC no se escanea (Marcos, 02/12): un pedido que es todo THC se puede marcar «Listo» directo.
const esSoloThc = (pedido, op) => {
  const items = Array.isArray(pedido.items) ? pedido.items.filter(it => it && it.producto) : [];
  return !!op && items.length > 0 && items.every(it => esItemThc(op, it));
};
const faltaEscanear = (pedido, op) => !pedido.esTodoThc && !esSoloThc(pedido, op) && (!pedido.escaneadoAt || !(pedido.escaneoItems || []).some(it => (parseInt(it.cantidad) || 0) > 0));
const textoConfirmarArmado = () => '¿Confirmás que armaste y empaquetaste este pedido?';
const labelConfirmarArmado = () => 'Sí, ya lo empaqueté';

function AvisoEscanearPrimero({ dm }) {
  return (
    <p className={`text-[12.5px] font-bold text-center ${dm ? 'text-amber-300' : 'text-amber-700'}`}>
      Para marcar «Listo», primero escaneá los productos (los de THC no hace falta). Si alguno no tiene código, agregalo desde el escaneo.
    </p>
  );
}

// Botón "Escanear productos" de cada pendiente. Si el pedido ya se escaneó, muestra cuántos productos
// tiene y al tocarlo lo reabre con lo escaneado precargado, para corregir o sumar.
function BotonEscanear({ pedido, dm, db, codigosBarra, productosConocidos }) {
  const [abierto, setAbierto] = useState(false);
  const escaneado = !!pedido.escaneadoAt;
  const unidades = (pedido.escaneoItems || []).reduce((s, it) => s + (parseInt(it.cantidad) || 0), 0);
  return (
    <>
      <button onClick={() => setAbierto(true)}
        className={`w-full h-12 rounded-2xl font-bold text-sm border-2 transition-all active:scale-[0.97] flex items-center justify-center gap-2 ${escaneado
          ? (dm ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-emerald-300 bg-emerald-50 text-emerald-700')
          : (dm ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20' : 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100')}`}>
        {escaneado
          ? <><CheckCircle size={16} /> Escaneado · {unidades} producto{unidades === 1 ? '' : 's'} — tocá para editar</>
          : <><ScanBarcode size={16} /> Escanear productos</>}
      </button>
      {abierto && (
        <EscanearEmpaqueModal dm={dm} pedido={pedido} db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
          onCerrar={() => setAbierto(false)} />
      )}
    </>
  );
}

// Lista de lo que se escaneó para este pedido (pedido.escaneoItems), venga del botón "Escanear
// productos" de acá o de la pestaña Salida de /escaner con el pedido elegido. Se muestra en el
// pendiente, en el armado y en el finalizado, para poder ver qué salió en el paquete.
function ProductosEscaneados({ pedido, dm }) {
  const items = (pedido.escaneoItems || []).filter(it => (parseInt(it.cantidad) || 0) > 0);
  if (items.length === 0) return null;
  const unidades = items.reduce((s, it) => s + (parseInt(it.cantidad) || 0), 0);
  return (
    <div className={`rounded-xl border p-3 ${dm ? 'border-emerald-500/25 bg-emerald-500/[0.06]' : 'border-emerald-200 bg-emerald-50/60'}`}>
      <p className={`text-xs font-bold flex items-center gap-1.5 mb-1.5 ${dm ? 'text-emerald-300' : 'text-emerald-700'}`}>
        <ScanBarcode size={13}/> Escaneado · {unidades} producto{unidades === 1 ? '' : 's'}
        {pedido.escaneadoAt && <span className="font-medium opacity-70">· {safeDateStr(pedido.escaneadoAt, { day: '2-digit', month: 'short' })} {safeTimeStr(pedido.escaneadoAt)}</span>}
      </p>
      <ul className="space-y-0.5">
        {items.map((it, idx) => (
          <li key={idx} className={`text-sm flex gap-2 ${dm ? 'text-zinc-200' : 'text-zinc-800'}`}>
            <span className="font-black tabular-nums">{parseInt(it.cantidad) || 0}×</span>
            <span>{it.product}{it.variant ? <span className="opacity-60"> — {it.variant}</span> : null}</span>
          </li>
        ))}
      </ul>
      <StockDescontado pedido={pedido} dm={dm} />
    </div>
  );
}

// Qué hizo el servidor con la lista de stock de /operativo por este pedido (functions/stock-escaneo.js).
function StockDescontado({ pedido, dm }) {
  const se = pedido.stockEscaneo;
  if (!se) return pedido.escaneadoAt && pedido.escaneadoAt >= '2026-12-02T11:00:00Z'
    ? <p className={`text-[11.5px] mt-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>Descontando de la lista de stock…</p> : null;
  const texto = (m) => m.estado === 'borrado' ? `−${-m.delta} ${m.sabor}: se terminó y se sacó de la lista${m.faltaron ? ` (faltaban ${m.faltaron})` : ''}`
    : m.estado === 'descontado' ? `−${-m.delta} ${m.sabor}`
    : m.estado === 'sin_cantidad' ? `${m.sabor}: no tiene cantidad en la lista, no se tocó`
    : m.estado === 'no_estaba' ? `⚠️ ${m.sabor}: ya no estaba en la lista`
    : m.estado === 'sumado' || m.estado === 'repuesto' ? `+${m.delta} ${m.sabor} volvió a la lista`
    : `${m.sabor}: ${m.estado}`;
  return (
    <div className="mt-1.5 space-y-0.5">
      {(se.movimientos || []).map((m, i) => (
        <p key={i} className={`text-[11.5px] font-semibold ${m.estado === 'no_estaba' ? (dm ? 'text-amber-300' : 'text-amber-700') : (dm ? 'text-zinc-400' : 'text-zinc-500')}`}>Stock: {texto(m)}</p>
      ))}
      {(se.sinRenglon || []).length > 0 && (
        <p className={`text-[11.5px] font-bold ${dm ? 'text-amber-300' : 'text-amber-700'}`}>⚠️ No se descontó (no está en la lista de stock): {se.sinRenglon.join(', ')}</p>
      )}
    </div>
  );
}

// Cartel de facturación al finalizar un pedido con Alias 1 / Alias 2 — mismo criterio que WhatsApp
// (solo esos dos medios de pago tienen emisor dado de alta en ARCA). Tiene DOBLE confirmación a
// propósito antes de emitir de verdad: "¿facturás?" y, recién si dice que sí, un segundo cartel que
// explica que no se puede deshacer — para no emitir una factura real por un toque de más.
function FacturaModal({ dm, prompt, step, resultado, onNo, onSiPrimero, onVolver, onConfirmarEmision, onCerrar }) {
  if (!prompt) return null;
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 animate-in fade-in duration-150"
      style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(2px)' }}>
      <div className={`w-full max-w-sm rounded-2xl border p-5 shadow-2xl animate-in zoom-in-95 duration-150 ${dm ? 'bg-[#161616] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>

        {step === 'preguntar' && (
          <>
            <p className={`text-base font-bold text-center leading-snug mb-1.5 ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>
              🧾 ¿Emitís Factura C por {formatMoney(prompt.monto)} a Consumidor Final?
            </p>
            <p className={`text-xs text-center mb-4 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>El pedido ya quedó finalizado — esto es aparte.</p>
            <div className="flex flex-col gap-2">
              <button onClick={onSiPrimero}
                className="w-full h-12 rounded-xl font-black text-sm text-white transition-all active:scale-[0.97] bg-[#6366f1] hover:bg-[#4f46e5]">
                Sí, facturar
              </button>
              <button onClick={onNo}
                className={`w-full h-10 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-700'}`}>
                No, sin factura
              </button>
            </div>
          </>
        )}

        {step === 'confirmar' && (
          <>
            <p className={`text-base font-bold text-center leading-snug mb-1.5 ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>
              Vas a emitir una Factura C por {formatMoney(prompt.monto)}
            </p>
            <p className="text-xs text-center text-red-400 font-semibold mb-4">Una vez emitida no se puede anular ni editar desde acá. ¿Confirmás?</p>
            <div className="flex flex-col gap-2">
              <button onClick={onConfirmarEmision}
                className="w-full h-12 rounded-xl font-black text-sm text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400">
                Sí, emitir factura
              </button>
              <button onClick={onVolver}
                className={`w-full h-10 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-700'}`}>
                Volver
              </button>
            </div>
          </>
        )}

        {step === 'cargando' && (
          <div className="py-6 flex flex-col items-center gap-3">
            <div className="w-8 h-8 rounded-full animate-spin" style={{ border: '2.5px solid #6366f1', borderTopColor: 'transparent' }} />
            <p className={`text-sm font-semibold ${dm ? 'text-zinc-300' : 'text-zinc-600'}`}>Emitiendo factura con ARCA...</p>
          </div>
        )}

        {step === 'resultado' && resultado && (resultado.ok ? (
          <>
            <p className="text-base font-black text-center text-emerald-500 mb-3">🧾 Factura C emitida</p>
            <div className={`text-xs rounded-xl border p-3 space-y-1.5 mb-4 ${dm ? 'border-white/[0.07] bg-white/[0.02] text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'}`}>
              <div className="flex justify-between gap-3"><span className="opacity-60">Número</span><span className="font-bold">{resultado.nroComprobante}</span></div>
              <div className="flex justify-between gap-3"><span className="opacity-60">CAE</span><span className="font-bold">{resultado.cae}</span></div>
              <div className="flex justify-between gap-3"><span className="opacity-60">Vence</span><span className="font-bold">{resultado.vencimientoCAE}</span></div>
            </div>
            <button onClick={onCerrar}
              className="w-full h-12 rounded-xl font-black text-sm text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400">
              Listo
            </button>
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-center text-red-400 mb-1">No se pudo emitir la factura</p>
            <p className={`text-xs text-center mb-4 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>{resultado.error || 'Error desconocido.'}</p>
            <div className="flex flex-col gap-2">
              <button onClick={onConfirmarEmision}
                className="w-full h-12 rounded-xl font-black text-sm text-white transition-all active:scale-[0.97] bg-[#6366f1] hover:bg-[#4f46e5]">
                Reintentar
              </button>
              <button onClick={onCerrar}
                className={`w-full h-10 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-700'}`}>
                Cerrar (la venta ya quedó registrada)
              </button>
            </div>
          </>
        ))}
      </div>
    </div>
  );
}

// Mensaje del pedido con edición inline — llega tal cual como lo mandaron por WhatsApp, así que a
// veces hace falta corregir un dato a mano (dirección mal escrita, precio, lo que sea) sin tener
// que cancelar el pedido y pedirlo de nuevo. Lápiz para entrar en modo edición; "Confirmar" no
// guarda directo, primero pide confirmación con el mismo mini cartel que se usa para el resto de
// las acciones de la página, para no pisar el mensaje original por un toque de más.
function EditableMensaje({ pedido, dm, textClassName }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(pedido.mensaje || '');
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startEdit = () => { setDraft(pedido.mensaje || ''); setError(''); setEditing(true); };
  const cancelEdit = () => { setEditing(false); setDraft(pedido.mensaje || ''); setError(''); };

  const handleGuardar = async () => {
    setShowConfirm(false);
    const nuevo = draft.trim();
    if (!nuevo || nuevo === pedido.mensaje) { setEditing(false); return; }
    setSaving(true);
    try {
      await updateDoc(doc(db, 'pedidos', pedido.id), { mensaje: nuevo });
      setEditing(false);
    } catch (e) {
      setError('Error al guardar: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <div className="flex items-start gap-1.5">
        <p className={`flex-1 ${textClassName}`}>{pedido.mensaje}</p>
        <button onClick={startEdit} title="Editar mensaje"
          className={`p-1.5 -m-1 rounded-lg flex-shrink-0 transition-colors active:scale-90 ${dm ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.08]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
          <Pencil size={16}/>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={4} autoFocus disabled={saving}
        className={`w-full rounded-xl border p-3 text-sm font-medium resize-none outline-none transition-all focus:ring-2 focus:ring-indigo-500/30 ${dm ? 'bg-[#1a1a1a] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'}`} />
      {error && <p className="text-xs font-semibold text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button onClick={() => setShowConfirm(true)} disabled={saving || !draft.trim()}
          className="flex-1 h-10 rounded-xl font-bold text-sm text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50">
          Confirmar
        </button>
        <button onClick={cancelEdit} disabled={saving}
          className={`flex-1 h-10 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] disabled:opacity-50 ${dm ? 'border-white/[0.1] text-zinc-400 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50'}`}>
          Cancelar
        </button>
      </div>
      {showConfirm && (
        <ConfirmMiniModal dm={dm} text="¿Confirmás guardar los cambios en el mensaje de este pedido?"
          confirmLabel="Sí, guardar cambios" onConfirm={handleGuardar} onCancel={() => setShowConfirm(false)} />
      )}
    </div>
  );
}

// Desplegable con lo comercial de los pedidos del bot: envío, pago, total y la foto del
// comprobante (el backend la copia a Storage y la sirve por serveComprobante).
const $ars = (n) => '$' + Number(n || 0).toLocaleString('es-AR');
const IMAGEN_WEB = ['image/jpeg', 'image/png', 'image/webp'];

// La cuenta que cobró cada pedido por transferencia: el bot guarda el alias activo al cargarlo.
const CUENTA_POR_ALIAS = {
  alias1: 'Lucio Felix Bunge (Galicia)',
  alias2: 'Marcos Agustin Gieco (Galicia)',
  alias3: 'Tame Lake S.A. (financiera)',
  alias4: 'Lucio Bunge (Cuenta Recaudadora)',
};

// Exporta los pedidos del bot pagados por transferencia a CSV, con la cuenta que cobró cada uno,
// para conciliar contra el banco (incluido el registro aparte de la financiera). Separador ; y
// BOM, que es lo que espera Excel en es-AR.
function exportarTransferenciasCSV(pedidos) {
  const filas = (pedidos || [])
    .filter((p) => p.cuentaCobro)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

  const esc = (v) => {
    const t = String(v == null ? '' : v).replace(/"/g, '""');
    return /[";\n]/.test(t) ? `"${t}"` : t;
  };
  const cab = ['Fecha', 'Cliente', 'Telefono', 'Cuenta', 'Comprobante', 'Monto informado', 'Total del pedido', 'Estado'];
  const cuerpo = filas.map((p) => [
    (p.createdAt || '').slice(0, 10),
    p.cliente || '',
    p.telefono || '',
    CUENTA_POR_ALIAS[p.cuentaCobro] || p.cuentaCobro,
    (p.comprobante && p.comprobante.numero) || '',
    (p.comprobante && p.comprobante.monto) || '',
    p.total != null ? p.total : '',
    p.estado || '',
  ].map(esc).join(';'));

  const csv = '\ufeff' + [cab.join(';'), ...cuerpo].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `transferencias-028-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  return filas.length;
}

const ENVIO_NOMBRE = { moto: 'Moto mensajeria', uber: 'Envio flash (Uber)' };

function DetalleComercial({ pedido, dm }) {
  const [abierto, setAbierto] = useState(false);
  const [zoom, setZoom] = useState(false);

  const img = pedido.comprobanteImagen;
  const comp = pedido.comprobante;
  const dc = pedido.datosCorreo;
  // Los pedidos cargados a mano no tienen nada de esto: no se muestra el bloque.
  if (pedido.total == null && !pedido.medioPago && !img) return null;

  const fila = (label, valor) => valor == null || valor === '' ? null : (
    <div className="flex justify-between gap-3 py-1">
      <span className={dm ? 'text-zinc-500' : 'text-zinc-500'}>{label}</span>
      <span className={`text-right font-semibold ${dm ? 'text-zinc-200' : 'text-zinc-800'}`}>{valor}</span>
    </div>
  );

  return (
    <div className={`rounded-2xl border ${dm ? 'border-white/[0.07] bg-white/[0.02]' : 'border-zinc-200 bg-zinc-50'}`}>
      <button onClick={() => setAbierto(a => !a)}
        className={`w-full flex items-center justify-between px-4 py-3 text-sm font-bold ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>
        <span>Envio, pago y comprobante</span>
        {abierto ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
      </button>

      {abierto && (
        <div className="px-4 pb-4 text-sm">
          {fila('Tipo de envio', dc ? `Correo (Via Cargo) a ${dc.aSucursal ? 'sucursal' : 'domicilio'}` : ENVIO_NOMBRE[pedido.tipoEnvio])}
          {dc ? fila('Valor del envio', `${$ars(dc.valor)} (lo paga al recibir)`) : fila('Valor del envio', pedido.valorEnvio != null ? $ars(pedido.valorEnvio) : null)}
          {pedido.envioSeguro && fila('Envio seguro', $ars(pedido.montoEnvioSeguro))}
          {pedido.montoDescuento > 0 && fila('Descuento efectivo', '-' + $ars(pedido.montoDescuento))}
          {pedido.cuponWeb && fila(`Cupón de la web ${pedido.cuponWeb.codigo}`, '-' + $ars(pedido.cuponWeb.monto))}
          {fila('Total', pedido.total != null ? $ars(pedido.total) : null)}
          {fila('Medio de pago', pedido.medioPago)}
          {fila('Cobro en', CUENTA_POR_ALIAS[pedido.cuentaCobro])}
          {comp && fila('Comprobante N°', comp.numero)}
          {comp && fila('Monto informado', typeof comp.monto === 'number' ? $ars(comp.monto) : comp.monto)}
          {comp && fila('A nombre de', comp.nombre)}
          {dc && fila('DNI', dc.dni)}
          {dc && fila('Localidad', `${dc.localidad} (CP ${dc.cp})`)}
          {pedido.publicidad && fila('Llegó por', `Anuncio${pedido.publicidad.red ? ' de ' + pedido.publicidad.red.charAt(0).toUpperCase() + pedido.publicidad.red.slice(1) : ''}${pedido.publicidad.titulo ? ` «${pedido.publicidad.titulo}»` : ''}`)}

          {/* Un PDF (o una foto HEIC) no se puede mostrar con <img>: se abre en otra pestaña. */}
          {img && img.url && (IMAGEN_WEB.includes(img.contentType) ? (
            <button onClick={() => setZoom(true)} className="block w-full mt-3" title="Ver en grande">
              <img src={img.url} alt="Comprobante de pago" loading="lazy"
                className="w-full max-h-64 object-contain rounded-xl bg-black/20" />
            </button>
          ) : (
            <a href={img.url} target="_blank" rel="noopener noreferrer"
              className={`block w-full mt-3 py-2.5 rounded-xl text-center font-bold ${dm ? 'bg-white/[0.06] text-zinc-200' : 'bg-zinc-100 text-zinc-800'}`}>
              {img.contentType === 'application/pdf' ? 'Ver comprobante (PDF)' : 'Ver comprobante'}
            </a>
          ))}
        </div>
      )}

      {zoom && img && img.url && (
        <div onClick={() => setZoom(false)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out">
          <img src={img.url} alt="Comprobante de pago" className="max-w-full max-h-full object-contain rounded-xl" />
        </div>
      )}
    </div>
  );
}

// Dirección de un pedido de moto con edición inline — hoy se carga una sola vez al pasar a
// "armado" y de ahí no había forma de tocarla desde /pedidos: si el cliente pasa el piso o el
// timbre después de armado, o quedó mal escrita, no quedaba otra que cancelar el pedido y pedirlo
// de nuevo. Mismo patrón que EditableMensaje (lápiz → edición → confirmar con mini cartel), pero
// reutilizando los mismos tres campos que ya carga MotoPendienteCard la primera vez: dirección con
// autocompletado de Google (nunca a mano), referencias y zona.
function EditableDireccion({ pedido, dm }) {
  const [editing, setEditing] = useState(false);
  const [direccionTexto, setDireccionTexto] = useState(pedido.direccion?.texto || '');
  const [direccionData, setDireccionData] = useState(null); // solo se llena si se elige una nueva de Google
  const [referencias, setReferencias] = useState(pedido.direccion?.referencias || '');
  const [zona, setZona] = useState(pedido.direccion?.zona || '');
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startEdit = () => {
    setDireccionTexto(pedido.direccion?.texto || '');
    setDireccionData(null);
    setReferencias(pedido.direccion?.referencias || '');
    setZona(pedido.direccion?.zona || '');
    setError('');
    setEditing(true);
  };
  const cancelEdit = () => { setEditing(false); setError(''); };

  // Si no se tocó el campo de dirección (direccionData sigue null), se guardan las coordenadas
  // que ya tenía el pedido — así se puede corregir solo referencias/zona sin obligar a re-tipear
  // la dirección entera. Si sí se eligió una dirección nueva de la lista de Google, esa manda.
  const handleGuardar = async () => {
    setShowConfirm(false);
    setSaving(true);
    try {
      const nuevaDireccion = direccionData
        ? { ...direccionData, referencias: referencias.trim() || null, zona: zona || null }
        : { ...pedido.direccion, texto: direccionTexto, referencias: referencias.trim() || null, zona: zona || null };
      await updateDoc(doc(db, 'pedidos', pedido.id), { direccion: nuevaDireccion });
      setEditing(false);
    } catch (e) {
      setError('Error al guardar: ' + e.message);
    } finally {
      setSaving(false);
    }
  };

  if (!pedido.direccion) return null;

  if (!editing) {
    return (
      <div className={`rounded-xl border p-3 flex items-start gap-2.5 ${dm ? 'bg-white/[0.03] border-white/[0.07]' : 'bg-zinc-50 border-zinc-200'}`}>
        <MapPin size={15} className={`flex-shrink-0 mt-0.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}/>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-semibold ${dm ? 'text-zinc-200' : 'text-zinc-800'}`}>{pedido.direccion.texto}</p>
          {pedido.direccion.referencias && <p className={`text-xs mt-0.5 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>{pedido.direccion.referencias}</p>}
        </div>
        <button onClick={startEdit} title="Editar dirección"
          className={`p-1.5 -m-1 rounded-lg flex-shrink-0 transition-colors active:scale-90 ${dm ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.08]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
          <Pencil size={15}/>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label className={`text-xs font-semibold flex items-center gap-1.5 ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}><MapPin size={13}/> Dirección</label>
        <AddressAutocomplete dm={dm} value={direccionTexto}
          onChange={text => { setDireccionTexto(text); setDireccionData(null); }}
          onSelect={data => {
            setDireccionTexto(data.texto);
            setDireccionData(data);
            if (data.zonaSugerida) setZona(data.zonaSugerida);
          }} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Referencias (opcional)</label>
        <input value={referencias} onChange={e => setReferencias(e.target.value)} placeholder="Piso, depto, timbre, portón negro..."
          className={`h-11 border rounded-xl px-3 w-full text-sm outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:ring-1 focus:ring-blue-100'}`} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Zona</label>
        <div className="relative">
          <select value={zona} onChange={e => setZona(e.target.value)}
            className={`h-11 appearance-none w-full border rounded-xl px-3 pr-9 text-sm outline-none cursor-pointer transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}>
            <option value="">-- Sin zona --</option>
            {ZONAS.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
          </select>
          <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none"><ChevronDown size={14} className={dm ? 'text-zinc-500' : 'text-zinc-400'} /></div>
        </div>
      </div>
      {error && <p className="text-xs font-semibold text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button onClick={() => setShowConfirm(true)} disabled={saving || !direccionTexto.trim()}
          className="flex-1 h-10 rounded-xl font-bold text-sm text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50">
          Confirmar
        </button>
        <button onClick={cancelEdit} disabled={saving}
          className={`flex-1 h-10 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] disabled:opacity-50 ${dm ? 'border-white/[0.1] text-zinc-400 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50'}`}>
          Cancelar
        </button>
      </div>
      {showConfirm && (
        <ConfirmMiniModal dm={dm} text="¿Confirmás guardar los cambios en la dirección de este pedido?"
          confirmLabel="Sí, guardar cambios" onConfirm={handleGuardar} onCancel={() => setShowConfirm(false)} />
      )}
    </div>
  );
}

// Tarjeta grande y centrada con el pedido que toca resolver AHORA (el más viejo de la cola,
// salvo que el usuario haya tocado otro en la fila de abajo). Es el corazón de la pantalla:
// un solo pedido a la vez, bien grande, con un botón enorme para no errarle.
// Se monta de nuevo cada vez que cambia el pedido en foco (el padre le pasa key={pedido.id}),
// así el "entered" arranca en false y dispara la animación de crecimiento apenas se pinta.
// «No hay stock»: el depósito marca qué producto del pedido no está y el bot de WhatsApp se lo avisa
// al cliente con lo que sí hay (functions/bot/sinstock.js). El pedido guarda
//   sinStock = { faltantes: [{ producto, variante, cantidad }], nota, marcadoEn, avisadoEn?, resueltoEn? }
//   avisoSinStock = 'pendiente' (el bot lo busca cada minuto) | 'enviado' | 'sin_whatsapp' | 'descartado'
const nombreItem = (it) => `${Number(it.cantidad) > 1 ? `${it.cantidad}x ` : ''}${it.producto}${it.variante ? ` ${it.variante}` : ''}`;
function SinStock({ pedido, dm }) {
  const [abierto, setAbierto] = useState(false);
  const [elegidos, setElegidos] = useState([]); // índices de pedido.items
  const [otro, setOtro] = useState('');
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);
  const items = Array.isArray(pedido.items) ? pedido.items.filter(it => it && it.producto) : [];
  const ss = pedido.sinStock;
  const activo = ss && !ss.resueltoEn && (ss.faltantes || []).length > 0;
  const porWhatsapp = !!(pedido.telefono && pedido.idConversacion);

  const limpiar = () => { setAbierto(false); setElegidos([]); setOtro(''); setNota(''); };
  const guardar = async () => {
    const faltantes = [
      ...elegidos.map(i => items[i]).filter(Boolean).map(it => ({ producto: it.producto, variante: it.variante || '', cantidad: Number(it.cantidad) || 1 })),
      ...(otro.trim() ? [{ producto: otro.trim(), variante: '', cantidad: 1 }] : []),
    ];
    if (!faltantes.length) return;
    setGuardando(true);
    try {
      // En la misma operación: el pedido queda marcado y ese sabor se saca de la lista de stock de
      // /operativo, así el bot no se lo ofrece a otro cliente y la web de venta lo oculta (ver pedidos/stockOperativo.js).
      await runTransaction(db, async (tx) => {
        const refOp = doc(db, 'settings', 'operativo');
        const op = (await tx.get(refOp)).data() || {};
        const { cambios, resultado } = sacarDeLaLista(op, faltantes);
        if (Object.keys(cambios).length) tx.update(refOp, cambios);
        tx.update(doc(db, 'pedidos', pedido.id), {
          sinStock: { faltantes, nota: nota.trim(), marcadoEn: new Date().toISOString(), stockOperativo: resultado },
          avisoSinStock: porWhatsapp ? 'pendiente' : 'sin_whatsapp',
        });
      });
      limpiar();
    } catch (e) {
      alert('No se pudo guardar: ' + e.message);
    } finally {
      setGuardando(false);
    }
  };
  const resolver = async () => {
    if (!window.confirm('¿Ya se resolvió? Se saca el cartel de «sin stock» de este pedido.')) return;
    try { await updateDoc(doc(db, 'pedidos', pedido.id), { 'sinStock.resueltoEn': new Date().toISOString(), 'sinStock.resueltoPor': 'deposito' }); }
    catch (e) { alert('No se pudo guardar: ' + e.message); }
  };

  if (activo) {
    const estado = pedido.avisoSinStock;
    const hora = ss.avisadoEn ? new Date(ss.avisadoEn).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '';
    return (
      <div className={`rounded-2xl border-2 p-3.5 ${dm ? 'border-amber-500/40 bg-amber-500/[0.07]' : 'border-amber-300 bg-amber-50'}`}>
        <p className="text-[13px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5"><PackageX size={15}/> Sin stock</p>
        <p className={`text-[15px] font-bold mt-1 ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>{ss.faltantes.map(nombreItem).join(' · ')}</p>
        {ss.nota && <p className={`text-[13px] mt-0.5 ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>{ss.nota}</p>}
        <p className={`text-[12.5px] font-bold mt-2 ${estado === 'enviado' ? 'text-emerald-500' : dm ? 'text-amber-300' : 'text-amber-700'}`}>
          {estado === 'enviado' ? `✓ El bot ya le avisó al cliente${hora ? ` (${hora})` : ''}. Esperá su respuesta.`
            : estado === 'sin_whatsapp' ? '⚠️ Este pedido no vino por WhatsApp: avisale vos al cliente.'
            : estado === 'descartado' ? '⚠️ El bot no le avisó (el aviso venció). Avisale vos al cliente.'
            : '⏳ El bot todavía no le avisó al cliente.'}
        </p>
        {(ss.stockOperativo || []).map((r, i) => (
          <p key={i} className={`text-[12.5px] font-bold mt-1 ${['puesto', 'ya_estaba', 'sacado'].includes(r.estado) ? 'text-emerald-500' : dm ? 'text-amber-300' : 'text-amber-700'}`}>
            {r.estado === 'sacado' ? `✓ Se sacó de la lista de stock de /operativo: ${r.linea}`
              : r.estado === 'puesto' ? `✓ En /operativo quedó en 0: ${r.linea}`
              : r.estado === 'ya_estaba' ? `✓ En /operativo ya estaba en 0: ${r.linea}`
              : `⚠️ No encontré seguro «${r.faltante}» en la lista de stock de /operativo: sacalo a mano.`}
          </p>
        ))}
        <button type="button" onClick={resolver}
          className={`mt-2.5 w-full h-10 rounded-xl text-sm font-bold border ${dm ? 'border-white/[0.12] text-zinc-200 hover:bg-white/[0.05]' : 'border-zinc-300 text-zinc-700 hover:bg-white'}`}>
          Ya se resolvió
        </button>
      </div>
    );
  }

  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)}
        className={`self-start h-9 px-3 rounded-xl text-[13px] font-bold border flex items-center gap-1.5 transition-all active:scale-[0.97] ${dm ? 'border-amber-500/30 text-amber-300 hover:bg-amber-500/10' : 'border-amber-300 text-amber-700 hover:bg-amber-50'}`}>
        <PackageX size={15}/> No hay stock
      </button>
    );
  }

  const hayAlgo = elegidos.length > 0 || !!otro.trim();
  return (
    <div className={`rounded-2xl border-2 p-3.5 flex flex-col gap-2.5 ${dm ? 'border-amber-500/40 bg-amber-500/[0.05]' : 'border-amber-300 bg-amber-50'}`}>
      <p className={`text-[15px] font-black ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>¿Qué producto no hay?</p>
      {items.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {items.map((it, i) => {
            const sel = elegidos.includes(i);
            return (
              <button key={i} type="button" onClick={() => setElegidos(v => sel ? v.filter(x => x !== i) : [...v, i])}
                className={`min-h-11 px-3 py-2 rounded-xl border text-left text-[14px] font-bold flex items-center gap-2 transition-all ${sel
                  ? 'bg-amber-500 border-transparent text-white'
                  : (dm ? 'bg-[#101010] border-white/[0.08] text-zinc-200' : 'bg-white border-zinc-200 text-zinc-800')}`}>
                <span className={`w-5 h-5 rounded-md border-2 flex items-center justify-center flex-shrink-0 ${sel ? 'border-white' : (dm ? 'border-zinc-600' : 'border-zinc-300')}`}>{sel && <CheckCircle size={13}/>}</span>
                {nombreItem(it)}
              </button>
            );
          })}
        </div>
      )}
      <input value={otro} onChange={e => setOtro(e.target.value)}
        placeholder={items.length ? 'Otro (escribilo): ej. Ice King Peach' : 'Escribí qué producto no hay: ej. Ice King Peach'}
        className={`h-11 border rounded-xl px-3 w-full text-[15px] outline-none ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100 placeholder-zinc-600' : 'bg-white border-zinc-200 text-zinc-900'}`} />
      <input value={nota} onChange={e => setNota(e.target.value)} placeholder="Nota para el cliente (opcional): ej. queda 1 sola"
        className={`h-11 border rounded-xl px-3 w-full text-[14px] outline-none ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100 placeholder-zinc-600' : 'bg-white border-zinc-200 text-zinc-900'}`} />
      <p className="text-[12px] leading-snug text-zinc-500">
        {porWhatsapp
          ? 'El bot de WhatsApp le avisa al cliente y le ofrece lo que sí hay. Ese sabor se saca de la lista de stock de /operativo.'
          : 'Este pedido no vino por WhatsApp: el bot no puede avisarle, queda marcado para que le avises vos.'}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={guardar} disabled={!hayAlgo || guardando}
          className="flex-1 h-11 rounded-xl font-black text-sm text-white bg-amber-500 hover:bg-amber-400 disabled:opacity-40 transition-all active:scale-[0.97]">
          {guardando ? 'Guardando...' : 'Avisar que no hay'}
        </button>
        <button type="button" onClick={limpiar} disabled={guardando}
          className={`h-11 px-3 rounded-xl font-bold text-sm ${dm ? 'text-zinc-400 hover:text-zinc-200' : 'text-zinc-500 hover:text-zinc-800'}`}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

// Botón para programar el día en que SALE el pedido (ver pedidos/fechaSalida.js). Con una fecha
// futura el pedido se va a la pestaña Programados y vuelve solo a la cola ese día; al anotar la
// venta, la fecha del formulario arranca en esa. Se puede cambiar o quitar en cualquier momento.
function ProgramarSalida({ pedido, dm }) {
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(pedido.programadoPara || '');
  const [guardando, setGuardando] = useState(false);
  const tiene = esFechaValida(pedido.programadoPara);

  const guardar = async (valor) => {
    setGuardando(true);
    try {
      const cambios = cambiosAlProgramar(pedido, valor);
      await updateDoc(doc(db, 'pedidos', pedido.id), { ...cambios, programadoPara: valor || deleteField() });
      setAbierto(false);
    } catch (e) {
      alert('No se pudo guardar la fecha: ' + e.message);
    } finally {
      setGuardando(false);
    }
  };

  if (!abierto) {
    return (
      <button type="button" onClick={() => { setFecha(pedido.programadoPara || ''); setAbierto(true); }}
        className={`w-full h-11 rounded-xl font-bold text-sm border flex items-center justify-center gap-2 transition-all active:scale-[0.97] ${
          tiene
            ? (dm ? 'border-indigo-500/30 text-indigo-300 bg-indigo-500/[0.08] hover:bg-indigo-500/[0.14]' : 'border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100')
            : (dm ? 'border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50')
        }`}>
        <CalendarClock size={15}/> {tiene ? `Sale el ${fechaSalidaCorta(pedido.programadoPara)} · cambiar` : 'Programar para otro día'}
      </button>
    );
  }

  return (
    <div className={`rounded-xl border p-3 flex flex-col gap-2.5 ${dm ? 'border-white/[0.1] bg-white/[0.03]' : 'border-zinc-200 bg-zinc-50'}`}>
      <label className={`text-xs font-semibold flex items-center gap-1.5 ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>
        <CalendarClock size={13}/> ¿Qué día sale este pedido?
      </label>
      <input type="date" value={fecha} min={hoyLocal()} onChange={e => setFecha(e.target.value)}
        className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 [color-scheme:dark]' : 'bg-white border-zinc-200 text-zinc-900'}`} />
      <p className="text-[11px] leading-snug text-zinc-500">
        Hasta ese día sale de la cola y queda en Programados. La venta se anota con esta fecha.
      </p>
      <div className="flex gap-2">
        <button type="button" disabled={!esFechaValida(fecha) || guardando} onClick={() => guardar(fecha)}
          className="flex-1 h-11 rounded-xl font-bold text-sm text-white bg-[#6366f1] hover:bg-[#4f46e5] disabled:opacity-40 transition-all active:scale-[0.97]">
          {guardando ? 'Guardando...' : 'Guardar fecha'}
        </button>
        {tiene && (
          <button type="button" disabled={guardando} onClick={() => guardar(null)}
            className={`h-11 px-3 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] ${dm ? 'border-white/[0.1] text-zinc-400 hover:text-zinc-200' : 'border-zinc-200 text-zinc-500 hover:text-zinc-800'}`}>
            Quitar
          </button>
        )}
        <button type="button" disabled={guardando} onClick={() => setAbierto(false)}
          className={`h-11 px-3 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-500 hover:text-zinc-800'}`}>
          Cerrar
        </button>
      </div>
    </div>
  );
}

function FocusCard({ pedido, dm, eyebrow, actionLabel, actionColor, onAction, onCancel, hideCancel = false, requireConfirm = false, extraAction, conEscaneo = false, sinUrgencia = false, db, codigosBarra, productosConocidos }) {
  const opEscaneo = useOperativo(conEscaneo ? db : null); // para saber si es todo THC (no pide escaneo)
  const [entered, setEntered] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // En Programados la demora no es un problema: el pedido espera a su día a propósito.
  const mins = sinUrgencia ? 0 : minutesSince(pedido.createdAt);
  const isUrgente = mins >= PEDIDO_URGENTE_MIN;
  const isAlerta = mins >= PEDIDO_ALERTA_MIN && mins < PEDIDO_URGENTE_MIN;
  return (
    <div style={{ transformOrigin: 'center top' }} className={`rounded-3xl border-2 p-5 flex flex-col gap-4 transition-all duration-300 ease-out ${entered ? 'opacity-100 scale-100' : 'opacity-0 scale-90'} ${
        isUrgente ? (dm ? 'bg-red-500/[0.08] border-red-500/50' : 'bg-red-50 border-red-300')
        : isAlerta ? (dm ? 'bg-amber-500/[0.06] border-amber-500/40' : 'bg-amber-50 border-amber-300')
        : (dm ? 'bg-[#141414] border-white/[0.1]' : 'bg-white border-zinc-200 shadow-sm')
      }`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] font-black uppercase tracking-widest ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>{eyebrow}</span>
        <div className="flex items-center gap-2.5 flex-shrink-0">
          {isUrgente && (
            <span className="text-[10px] font-black uppercase tracking-wider text-red-400 flex items-center gap-1 animate-pulse">
              <AlertTriangle size={12}/> Urgente
            </span>
          )}
          <span className={`flex items-center gap-1 text-xs font-bold ${isUrgente ? 'text-red-400' : isAlerta ? 'text-amber-400' : (dm ? 'text-zinc-500' : 'text-zinc-400')}`}>
            <Clock size={13}/> {timeAgoStr(pedido.createdAt)}
          </span>
          {pedido.tipoEnvio === 'moto' && (
            <span className={`flex items-center gap-1 text-xs font-bold ${dm ? 'text-indigo-400' : 'text-indigo-600'}`}>
              <Bike size={13}/> Moto · {nombreRepartidor(repartidorDe(pedido))}
            </span>
          )}
          {pedido.tipoEnvio === 'uber' && (
            <span className={`flex items-center gap-1 text-xs font-bold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
              <Car size={13}/> Uber
            </span>
          )}
          {esPedidoCorreo(pedido) && (
            <span className={`flex items-center gap-1 text-xs font-bold ${dm ? 'text-sky-400' : 'text-sky-600'}`}>
              <Mail size={13}/> Correo
            </span>
          )}
          {pedido.tipoEnvio === 'retiro' && !esPedidoCorreo(pedido) && (
            <span className={`flex items-center gap-1 text-xs font-bold ${dm ? 'text-amber-400' : 'text-amber-600'}`}>
              <Store size={13}/> Retiro
            </span>
          )}
        </div>
      </div>

      {conEscaneo && <SinStock pedido={pedido} dm={dm} />}

      <EditableMensaje pedido={pedido} dm={dm}
        textClassName={`text-xl leading-snug whitespace-pre-wrap font-bold ${dm ? 'text-zinc-50' : 'text-zinc-900'}`} />

      {/* Solo pedidos de moto ya armados tienen dirección cargada (Uber/Retiro no la piden) —
          EditableDireccion mismo se devuelve null si pedido.direccion no existe. */}
      <EditableDireccion pedido={pedido} dm={dm} />

      <DetalleComercial pedido={pedido} dm={dm} />

      <ProductosEscaneados pedido={pedido} dm={dm} />

      <div className="flex flex-col gap-2 mt-1">
        {conEscaneo && <BotonEscanear pedido={pedido} dm={dm} db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos} />}
        {conEscaneo && faltaEscanear(pedido, opEscaneo) && <AvisoEscanearPrimero dm={dm} />}
        <button onClick={() => (conEscaneo || requireConfirm) ? setShowConfirm(true) : onAction()} disabled={conEscaneo && faltaEscanear(pedido, opEscaneo)}
          className={`w-full h-16 rounded-2xl font-black text-lg text-white transition-all active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed ${actionColor}`}>
          {actionLabel}
        </button>
        <ProgramarSalida pedido={pedido} dm={dm} />
        {!hideCancel && (
          <button onClick={onCancel}
            className={`w-full h-11 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] ${dm ? 'border-red-500/30 text-red-400 hover:bg-red-500/10' : 'border-red-200 text-red-600 hover:bg-red-50'}`}>
            Cancelar pedido
          </button>
        )}
        {extraAction && (
          <button onClick={extraAction.onClick}
            className={`w-full h-11 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] ${dm ? 'border-white/[0.1] text-zinc-500 hover:text-red-400 hover:border-red-500/30 hover:bg-red-500/10' : 'border-zinc-200 text-zinc-500 hover:text-red-500 hover:border-red-200 hover:bg-red-50'}`}>
            {extraAction.label}
          </button>
        )}
      </div>
      {showConfirm && (
        <ConfirmMiniModal dm={dm} text={textoConfirmarArmado(conEscaneo, pedido)} confirmLabel={labelConfirmarArmado(conEscaneo, pedido)}
          onConfirm={() => { setShowConfirm(false); onAction(); }} onCancel={() => setShowConfirm(false)} />
      )}
    </div>
  );
}

// Misma tarjeta de foco que FocusCard, pero para pedidos de moto en "pendiente": antes de poder
// marcar "Listo" hace falta cargar la dirección (con el autocompletado de Google, nunca a mano),
// referencias opcionales y la zona — recién con eso completo se habilita el botón, que además de
// pasar a "armado" guarda la dirección en el pedido para que entre al recorrido de reparto.
function MotoPendienteCard({ pedido, dm, onListo, onCancel, db, codigosBarra, productosConocidos }) {
  const [entered, setEntered] = useState(false);
  const [direccionTexto, setDireccionTexto] = useState('');
  const [direccionData, setDireccionData] = useState(null); // { texto, lat, lng, placeId }
  const [referencias, setReferencias] = useState('');
  const [zona, setZona] = useState('');
  const [zonaEsSugerida, setZonaEsSugerida] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  // Con qué motomensajero sale. Se elige acá, al armarlo, que es el momento en que alguien tiene el
  // paquete en la mano y sabe para qué salida va. Arranca en el que ya venía asignado (el bot o
  // /pedidos pueden traerlo marcado) y si no, en el primero que sale.
  const [repartidorSel, setRepartidorSel] = useState(() => repartidorDe(pedido));
  // Horarios de cada turno y si la moto de la noche está prendida (/operativo).
  const [operativo, setOperativo] = useState(null);
  useEffect(() => onSnapshot(doc(db, 'settings', 'operativo'), snap => setOperativo(snap.exists() ? snap.data() : {}), () => setOperativo({})), [db]);
  const [guardandoTurno, setGuardandoTurno] = useState(false);
  // El turno se guarda apenas se toca: así el pedido ya figura en ese turno en la cola, en el reparto
  // y para el seguimiento del cliente, aunque todavía no esté armado. `turnoManual` marca que lo
  // eligió alguien del depósito (ver repartidorDe).
  const elegirTurno = async (repId) => {
    if (repId === repartidorSel) return;
    const anterior = repartidorSel;
    setRepartidorSel(repId);
    setGuardandoTurno(true);
    try {
      await updateDoc(doc(db, 'pedidos', pedido.id), {
        repartidor: repId,
        tandaSalida: repartidorConfig(repId).tanda,
        horaSalida: horaDeTurno(operativo, repId),
        turnoManual: true,
      });
    } catch (e) {
      setRepartidorSel(anterior);
      alert('No se pudo cambiar el turno: ' + e.message);
    } finally {
      setGuardandoTurno(false);
    }
  };

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const mins = minutesSince(pedido.createdAt);
  const isUrgente = mins >= PEDIDO_URGENTE_MIN;
  const isAlerta = mins >= PEDIDO_ALERTA_MIN && mins < PEDIDO_URGENTE_MIN;
  // La zona ya no es obligatoria para poder confirmar: si la dirección cae afuera de las 8 zonas
  // definidas, no tiene sentido forzar a elegir una igual — se deja pasar sin zona (el recorrido la
  // trata como "fría" por defecto, ver recorridoEngine.js).
  const puedeConfirmar = !!direccionData && !saving && !faltaEscanear(pedido, operativo);

  const handleListo = async () => {
    if (!puedeConfirmar) return;
    setSaving(true);
    try {
      await onListo({ ...direccionData, referencias: referencias.trim() || null, zona: zona || null }, repartidorSel);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ transformOrigin: 'center top' }} className={`rounded-3xl border-2 p-5 flex flex-col gap-4 transition-all duration-300 ease-out ${entered ? 'opacity-100 scale-100' : 'opacity-0 scale-90'} ${
        isUrgente ? (dm ? 'bg-red-500/[0.08] border-red-500/50' : 'bg-red-50 border-red-300')
        : isAlerta ? (dm ? 'bg-amber-500/[0.06] border-amber-500/40' : 'bg-amber-50 border-amber-300')
        : (dm ? 'bg-[#141414] border-white/[0.1]' : 'bg-white border-zinc-200 shadow-sm')
      }`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] font-black uppercase tracking-widest ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
          Próximo a armar
        </span>
        <div className="flex items-center gap-2.5 flex-shrink-0">
          <span className={`flex items-center gap-1 text-xs font-bold ${isUrgente ? 'text-red-400' : isAlerta ? 'text-amber-400' : (dm ? 'text-zinc-500' : 'text-zinc-400')}`}>
            <Clock size={13}/> {timeAgoStr(pedido.createdAt)}
          </span>
          {/* Acá se muestra el elegido en los botones de abajo, no el guardado: es lo que va a pasar
              cuando se toque "Listo". */}
          <span className={`flex items-center gap-1 text-xs font-bold ${dm ? 'text-indigo-400' : 'text-indigo-600'}`}>
            <Bike size={13}/> Moto · {nombreRepartidor(repartidorSel)}
          </span>
        </div>
      </div>

      <SinStock pedido={pedido} dm={dm} />

      <EditableMensaje pedido={pedido} dm={dm}
        textClassName={`text-lg leading-snug whitespace-pre-wrap font-bold ${dm ? 'text-zinc-50' : 'text-zinc-900'}`} />

      <DetalleComercial pedido={pedido} dm={dm} />

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label className={`text-xs font-semibold flex items-center gap-1.5 ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}><MapPin size={13}/> {esPedidoCorreo(pedido) ? 'Dirección del correo / sucursal a la que lo lleva la moto' : 'Dirección'}</label>
          <AddressAutocomplete dm={dm} value={direccionTexto}
            onChange={text => { setDireccionTexto(text); setDireccionData(null); }}
            onSelect={data => {
              setDireccionTexto(data.texto);
              setDireccionData(data);
              // Sugerencia automática de zona (ya viene calculada del lado de AddressAutocomplete,
              // probando todos los componentes de la dirección) — sigue siendo editable, no se
              // bloquea: en barrios que la propia configuración de zonas divide por una calle límite
              // (Devoto, Paternal, Boedo, Saavedra, Florida, Munro) no hay sugerencia y queda igual
              // que antes, para elegir a mano.
              setZona(data.zonaSugerida || '');
              setZonaEsSugerida(!!data.zonaSugerida);
            }} />
          {direccionData && <p className={`text-[11px] font-semibold flex items-center gap-1 ${dm ? 'text-emerald-400' : 'text-emerald-600'}`}><CheckCircle size={12}/> Dirección confirmada</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Referencias (opcional)</label>
          <input value={referencias} onChange={e => setReferencias(e.target.value)} placeholder="Piso, depto, timbre, portón negro..."
            className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:ring-1 focus:ring-blue-100'}`} />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Zona (opcional si la dirección queda afuera de estas 8)</label>
          <div className="relative">
            <select value={zona} onChange={e => { setZona(e.target.value); setZonaEsSugerida(false); }}
              className={`h-12 appearance-none w-full border rounded-xl px-3.5 pr-9 text-base outline-none cursor-pointer transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}>
              <option value="">-- Elegir zona --</option>
              {ZONAS.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}
            </select>
            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none"><ChevronDown size={14} className={dm ? 'text-zinc-500' : 'text-zinc-400'} /></div>
          </div>
          {zonaEsSugerida && (
            <p className={`text-[11px] font-medium ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>Sugerida según la dirección — revisá que sea correcta</p>
          )}
        </div>

        {/* En qué turno sale (tarde / tarde-noche / noche). Se guarda al tocarlo; al tocar "Listo" el
            pedido entra directo al recorrido de ese turno (y solo ese motomensajero lo ve). Si después
            hay que cambiarlo, se puede pasar a otro desde el panel de reparto. La noche solo aparece
            si está prendida en /operativo (o si el pedido ya estaba en ella). */}
        <div className="flex flex-col gap-1.5">
          <label className={`text-xs font-semibold flex items-center gap-1.5 ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
            <Bike size={13}/> ¿En qué turno sale?
            {guardandoTurno && <Loader2 size={12} className="animate-spin" />}
          </label>
          <div className="flex gap-2">
            {REPARTIDORES.filter(r => r.id === repartidorSel || turnoActivo(operativo, r.id)).map(r => {
              const sel = r.id === repartidorSel;
              return (
                <button key={r.id} type="button" onClick={() => elegirTurno(r.id)} disabled={guardandoTurno}
                  className={`flex-1 h-14 rounded-xl border font-bold transition-all active:scale-[0.98] disabled:opacity-70 ${
                    sel
                      ? 'text-white border-transparent'
                      : (dm ? 'bg-[#101010] border-white/[0.07] text-zinc-400' : 'bg-white border-zinc-200 text-zinc-500')
                  }`}
                  style={sel ? { background: r.color } : undefined}>
                  <span className="block text-[15px] leading-tight">{r.nombre}</span>
                  <span className="block text-[11px] font-semibold opacity-80 leading-tight">sale {horaDeTurno(operativo, r.id)}</span>
                </button>
              );
            })}
          </div>
          {!turnoActivo(operativo, 'moto3') && repartidorSel !== 'moto3' && (
            <p className={`text-[11px] ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>La moto de la noche está apagada en /operativo.</p>
          )}
        </div>
      </div>

      <ProductosEscaneados pedido={pedido} dm={dm} />

      <div className="flex flex-col gap-2 mt-1">
        <BotonEscanear pedido={pedido} dm={dm} db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos} />
        {faltaEscanear(pedido, operativo) && <AvisoEscanearPrimero dm={dm} />}
        <button onClick={() => setShowConfirm(true)} disabled={!puedeConfirmar}
          className="w-full h-16 rounded-2xl font-black text-lg text-white transition-all active:scale-[0.97] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed">
          {saving ? 'Guardando...' : `Listo · ${nombreRepartidor(repartidorSel)}`}
        </button>
        <ProgramarSalida pedido={pedido} dm={dm} />
        <button onClick={onCancel}
          className={`w-full h-11 rounded-xl font-bold text-sm border transition-all active:scale-[0.97] ${dm ? 'border-red-500/30 text-red-400 hover:bg-red-500/10' : 'border-red-200 text-red-600 hover:bg-red-50'}`}>
          Cancelar pedido
        </button>
      </div>
      {showConfirm && (
        <ConfirmMiniModal dm={dm} text={textoConfirmarArmado(true, pedido)} confirmLabel={labelConfirmarArmado(true, pedido)}
          onConfirm={() => { setShowConfirm(false); handleListo(); }} onCancel={() => setShowConfirm(false)} />
      )}
    </div>
  );
}

// Lista vertical con el resto de la cola, apilada debajo del foco: tocás uno y pasa a ser el
// foco grande de arriba. Así se puede saltar a un pedido puntual sin depender del orden FIFO.
function NextRow({ list, dm, onFocus }) {
  if (list.length === 0) return null;
  return (
    <div className="space-y-2">
      <span className={`text-[10px] font-black uppercase tracking-widest px-1 ${dm ? 'text-zinc-600' : 'text-zinc-400'}`}>
        Siguientes ({list.length}) · <span className="lg:hidden">tocá uno para pasarlo arriba</span><span className="hidden lg:inline">hacé clic para pasarlo arriba</span>
      </span>
      <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 lg:gap-2.5">
        {list.map(p => {
          const mins = minutesSince(p.createdAt);
          const urgent = mins >= PEDIDO_URGENTE_MIN;
          const alert = mins >= PEDIDO_ALERTA_MIN && mins < PEDIDO_URGENTE_MIN;
          return (
            <button key={p.id} onClick={() => onFocus(p.id)}
              className={`w-full rounded-2xl border p-3.5 text-left transition-all active:scale-[0.98] lg:hover:shadow-lg lg:hover:-translate-y-0.5 ${
                urgent ? (dm ? 'bg-red-500/[0.06] border-red-500/30 lg:hover:border-red-500/50' : 'bg-red-50/70 border-red-200 lg:hover:border-red-300')
                : alert ? (dm ? 'bg-amber-500/[0.05] border-amber-500/25 lg:hover:border-amber-500/45' : 'bg-amber-50/70 border-amber-200 lg:hover:border-amber-300')
                : (dm ? 'bg-[#101010] border-white/[0.07] hover:border-white/[0.15]' : 'bg-white border-zinc-200 hover:border-zinc-300')
              }`}>
              <div className={`text-[10px] font-bold mb-1 flex items-center gap-2 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
                <span className="flex items-center gap-1"><Clock size={10}/>{timeAgoStr(p.createdAt)}</span>
                {p.tipoEnvio === 'moto' && (
                  <span className={`flex items-center gap-1 ${dm ? 'text-indigo-400' : 'text-indigo-600'}`}>
                    <Bike size={10}/> Moto · {nombreRepartidor(repartidorDe(p))}
                  </span>
                )}
                {p.tipoEnvio === 'uber' && (
                  <span className={`flex items-center gap-1 ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
                    <Car size={10}/> Uber
                  </span>
                )}
                {esPedidoCorreo(p) && (
                  <span className={`flex items-center gap-1 ${dm ? 'text-sky-400' : 'text-sky-600'}`}>
                    <Mail size={10}/> Correo
                  </span>
                )}
                {p.tipoEnvio === 'retiro' && !esPedidoCorreo(p) && (
                  <span className={`flex items-center gap-1 ${dm ? 'text-amber-400' : 'text-amber-600'}`}>
                    <Store size={10}/> Retiro
                  </span>
                )}
                {p.escaneadoAt && (
                  <span className={`flex items-center gap-1 ${dm ? 'text-emerald-400' : 'text-emerald-600'}`}>
                    <ScanBarcode size={10}/> Escaneado
                  </span>
                )}
              </div>
              <div className={`text-xs leading-snug line-clamp-3 ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>{p.mensaje}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Pedidos que llegaron sin "moto"/"uber" como primera palabra: hay que asignarles el tipo a mano
// antes de que puedan avanzar — nunca se adivina. Lista compacta, una acción rápida por pedido.
function SinClasificarSection({ list, dm, onClasificar }) {
  if (list.length === 0) return null;
  return (
    <div className="space-y-2">
      <span className={`text-[10px] font-black uppercase tracking-widest px-1 flex items-center gap-1.5 ${dm ? 'text-amber-400' : 'text-amber-600'}`}>
        <AlertTriangle size={12}/> Sin clasificar ({list.length}) · elegí cómo se envía
      </span>
      <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-2.5">
        {list.map(p => (
          <div key={p.id} className={`rounded-2xl border p-3.5 ${dm ? 'bg-amber-500/[0.05] border-amber-500/25' : 'bg-amber-50/70 border-amber-200'}`}>
            <div className={`text-xs leading-snug line-clamp-3 mb-2.5 ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>{p.mensaje}</div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => onClasificar(p, 'moto')}
                className={`h-11 rounded-xl font-bold text-sm transition-all active:scale-[0.97] flex items-center justify-center gap-1.5 text-white bg-[#6366f1] hover:bg-[#4f46e5]`}>
                <Bike size={16}/> Moto
              </button>
              <button onClick={() => onClasificar(p, 'uber')}
                className={`h-11 rounded-xl font-bold text-sm transition-all active:scale-[0.97] flex items-center justify-center gap-1.5 ${dm ? 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]' : 'bg-zinc-800 text-white hover:bg-zinc-700'}`}>
                <Car size={16}/> Uber
              </button>
              <button onClick={() => onClasificar(p, 'retiro')}
                className="h-11 rounded-xl font-bold text-sm transition-all active:scale-[0.97] flex items-center justify-center gap-1.5 text-white bg-amber-500 hover:bg-amber-400">
                <Store size={16}/> Retiro
              </button>
              <button onClick={() => onClasificar(p, 'correo')}
                className="h-11 rounded-xl font-bold text-sm transition-all active:scale-[0.97] flex items-center justify-center gap-1.5 text-white bg-sky-500 hover:bg-sky-400">
                <Mail size={16}/> Correo
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Solo se usa en la vista de PC: un tipo de envío (moto o uber) con su propio foco + cola de
// siguientes, para que en pantallas grandes moto y uber queden en bloques separados en vez de
// mezclados en una sola cola (en celular sigue todo junto, sin este componente).
function PendienteGrupo({ titulo, icon: Icon, list, dm, focusId, onFocus, onListoMoto, onListoUber, onCancel, db, codigosBarra, productosConocidos }) {
  // Las 3 columnas (Moto/Uber/Retiro) quedan siempre visibles en PC, aunque una esté vacía — así
  // el orden de las 3 no salta según qué tipo tenga pedidos en el momento.
  if (list.length === 0) {
    return (
      <div className="space-y-3">
        <span className={`text-[11px] font-black uppercase tracking-widest px-1 flex items-center gap-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
          <Icon size={13}/> {titulo} (0)
        </span>
        <EmptyState dm={dm} icon={Icon} text={`Sin pedidos de ${titulo} pendientes.`} />
      </div>
    );
  }
  const focus = list.find(p => p.id === focusId) || list[0];
  const rest = list.filter(p => p.id !== focus.id);
  return (
    <div className="space-y-3">
      <span className={`text-[11px] font-black uppercase tracking-widest px-1 flex items-center gap-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
        <Icon size={13}/> {titulo} ({list.length})
      </span>
      {(focus.tipoEnvio === 'moto' || esPedidoCorreo(focus)) ? (
        <MotoPendienteCard key={focus.id} pedido={focus} dm={dm} db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
          onListo={(direccion, repartidorId) => onListoMoto(focus, direccion, repartidorId)} onCancel={() => onCancel(focus)} />
      ) : (
        <FocusCard key={focus.id} pedido={focus} dm={dm} eyebrow="Próximo a armar" actionLabel="Listo" conEscaneo
          db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
          actionColor="bg-emerald-500 hover:bg-emerald-400"
          onAction={() => onListoUber(focus)} onCancel={() => onCancel(focus)} />
      )}
      <NextRow list={rest} dm={dm} onFocus={onFocus} />
    </div>
  );
}

// Una tarjeta de Finalizado — extraída de adentro del .map para poder reusarla en cada grupo de
// FinalizadoGrupo (antes vivía inline, duplicada por canal habría sido un embole de mantener).
// Cuánta plata entra a cada billetera por una venta cerrada desde /pedidos. Es la ÚNICA cuenta: la
// usa "finalizar" para acreditar y "Editar venta" para devolver lo acreditado, así las dos nunca
// pueden calcular distinto. Reglas (detalladas en handleConfirmarFinalizar): Alias 4 y los pedidos de
// moto entran completos, envío incluido; efectivo entra solo por el producto; el resto de los alias
// entra con el producto más la ganancia del envío. El envío se reparte a prorrata entre los pagos.
// Una línea de venta puede ser Normal, Falla o Robo — mismo criterio que el bot de WhatsApp y que
// Gestión: falla y robo descuentan el stock pero no son venta real (precio 0, no suman a la plata ni a
// la facturación) y guardan el costo de esas unidades como pérdida (failedValue / stolenValue).
const TIPOS_LINEA = [
  { valor: 'normal', label: 'Normal' },
  { valor: 'falla', label: 'Falla' },
  { valor: 'robo', label: 'Robo' },
];
const esPerdida = (it) => it.tipo === 'falla' || it.tipo === 'robo';

const BILLETERA_POR_MEDIO = { alias1: 'GALICIA', alias2: 'GALICIA_GIECO', alias3: 'MERCADO_PAGO', alias4: 'CUENTA_RECAUDADORA', efectivo: 'EFECTIVO' };
const NOMBRE_BILLETERA = { GALICIA: 'Galicia (Alias 1)', GALICIA_GIECO: 'Galicia Gieco (Alias 2)', MERCADO_PAGO: 'Mercado Pago (Alias 3)', CUENTA_RECAUDADORA: 'Recaudadora (Alias 4)', EFECTIVO: 'Efectivo' };
function acreditacionesPorBilletera({ pagos, totalProductos, envioCobrado, costoEnvio, esMoto }) {
  const gananciaEnvio = (envioCobrado && costoEnvio) ? (envioCobrado - costoEnvio) : 0;
  const totalConEnvio = totalProductos + envioCobrado;
  const out = {};
  for (const pago of pagos || []) {
    const billetera = BILLETERA_POR_MEDIO[pago.medioPago];
    if (!billetera) continue;
    const fraccion = totalConEnvio > 0 ? pago.monto / totalConEnvio : 0;
    const parteProducto = pago.monto - envioCobrado * fraccion;
    const monto = (pago.medioPago === 'alias4' || esMoto) ? pago.monto
      : pago.medioPago === 'efectivo' ? parteProducto
      : parteProducto + Math.max(0, gananciaEnvio * fraccion);
    out[billetera] = (out[billetera] || 0) + monto;
  }
  return out;
}

function FinalizadoCard({ p, dm, isExpanded, onToggleExpand, onEliminar, onEditar }) {
  return (
    <div className={`rounded-2xl border p-4 transition-colors ${dm ? 'bg-[#141414] border-white/[0.07] lg:hover:border-white/[0.14]' : 'bg-white border-zinc-200 lg:hover:border-zinc-300'}`}>
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className={`text-xs font-bold flex items-center gap-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
          <Clock size={12}/>{timeAgoStr(p.createdAt)}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {p.venta && (
            <button onClick={() => onEditar(p)} disabled={!!p.venta.factura?.cae}
              title={p.venta.factura?.cae ? 'Ya tiene factura emitida: no se puede editar' : 'Corregir alias, productos, envío o fecha'}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold transition-colors active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed ${dm ? 'text-indigo-300 hover:bg-indigo-500/10' : 'text-indigo-600 hover:bg-indigo-50'}`}>
              <Pencil size={12}/> Editar
            </button>
          )}
          <button onClick={() => onEliminar(p)} title="Borrar para siempre"
            className={`p-1.5 rounded-lg transition-colors active:scale-90 ${dm ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
            <Trash2 size={14}/>
          </button>
        </div>
      </div>
      <p className={`text-base leading-snug whitespace-pre-wrap font-semibold ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>{p.mensaje}</p>
      <div className="mt-2"><ProductosEscaneados pedido={p} dm={dm} /></div>
      <button onClick={() => onToggleExpand(p.id)}
        className={`flex items-center gap-1 text-xs font-bold mt-2 py-1 ${dm ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-400 hover:text-zinc-700'}`}>
        {isExpanded ? 'Ver menos' : 'Ver datos de la venta'} {isExpanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
      </button>
      {isExpanded && p.venta && (
        <div className={`mt-2 rounded-xl border p-3.5 text-sm space-y-2 ${dm ? 'border-white/[0.07] bg-white/[0.02]' : 'border-zinc-200 bg-zinc-50'}`}>
          <div className="flex justify-between gap-3"><span className="opacity-60">Tipo de cliente</span><span className="font-bold text-right">{PEDIDO_TIPO_CLIENTE_LABELS[p.venta.tipoCliente] || p.venta.tipoCliente}</span></div>
          {/* venta.items = varios productos (formato nuevo); si no está, es un pedido
              viejo con un solo producto guardado directo en venta.producto/unidades/precio. */}
          {(p.venta.items || [{ producto: p.venta.producto, unidades: p.venta.unidades, precio: p.venta.precio }]).map((it, idx) => (
            <div key={idx} className={idx > 0 ? `pt-2 mt-1 border-t space-y-2 ${dm ? 'border-white/[0.06]' : 'border-zinc-200'}` : 'space-y-2'}>
              <div className="flex justify-between gap-3"><span className="opacity-60">Producto</span><span className="font-bold text-right">{it.producto}{it.tipo === 'falla' && <span className="ml-1.5 text-[10px] font-black uppercase text-red-400">Falla</span>}{it.tipo === 'robo' && <span className="ml-1.5 text-[10px] font-black uppercase text-orange-400">Robo</span>}</span></div>
              {it.unidades != null && <div className="flex justify-between gap-3"><span className="opacity-60">Unidades</span><span className="font-bold">{it.unidades}</span></div>}
              <div className="flex justify-between gap-3"><span className="opacity-60">{it.unidades != null ? 'Precio unitario' : 'Precio'}</span><span className="font-bold">{formatMoney(it.precio)}</span></div>
              {it.unidades != null && <div className="flex justify-between gap-3"><span className="opacity-60">Total</span><span className="font-bold">{formatMoney(it.precio * it.unidades)}</span></div>}
            </div>
          ))}
          {p.venta.items && p.venta.items.length > 1 && (
            <div className={`flex justify-between gap-3 pt-2 mt-1 border-t ${dm ? 'border-white/[0.06]' : 'border-zinc-200'}`}>
              <span className="opacity-60">Total general</span>
              <span className="font-bold">{formatMoney(p.venta.items.reduce((s, it) => s + (it.precio || 0) * (it.unidades || 1), 0))}</span>
            </div>
          )}
          {/* venta.pagos = desglose real cuando el pago se dividió entre varios medios; si no está
              o es de un solo medio, se muestra igual que siempre en una sola línea. */}
          {p.venta.pagos && p.venta.pagos.length > 1 ? (
            <div className="space-y-1">
              <span className="opacity-60">Medios de pago</span>
              {p.venta.pagos.map((pg, idx) => (
                <div key={idx} className="flex justify-between gap-3 pl-2">
                  <span className="opacity-60">{PAYMENT_METHOD_LABELS[pg.medioPago] || pg.medioPago}</span>
                  <span className="font-bold">{formatMoney(pg.monto)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex justify-between gap-3"><span className="opacity-60">Medio de pago</span><span className="font-bold">{PAYMENT_METHOD_LABELS[p.venta.medioPago] || p.venta.medioPago}</span></div>
          )}
          {p.venta.vendedor && <div className="flex justify-between gap-3"><span className="opacity-60">Vendedor</span><span className="font-bold">{p.venta.vendedor}</span></div>}
          {p.venta.envioCliente != null && <div className="flex justify-between gap-3"><span className="opacity-60">Envío cobrado</span><span className="font-bold">{formatMoney(p.venta.envioCliente)}</span></div>}
          {p.venta.costoEnvio != null && <div className="flex justify-between gap-3"><span className="opacity-60">Costo envío</span><span className="font-bold">{formatMoney(p.venta.costoEnvio)}</span></div>}
          <div className={`flex justify-between gap-3 pt-2 mt-1 border-t ${dm ? 'border-white/[0.06]' : 'border-zinc-200'}`}><span className="opacity-60">Finalizado</span><span className="font-bold">{safeDateStr(p.finalizadoAt, { day: '2-digit', month: 'short' })} · {safeTimeStr(p.finalizadoAt)}</span></div>
        </div>
      )}
      {isExpanded && <div className="mt-2"><DetalleComercial pedido={p} dm={dm} /></div>}
    </div>
  );
}

// Un grupo de Finalizado por canal (Moto/Uber/Retiro) — mismo criterio visual que PendienteGrupo:
// encabezado con ícono + nombre + cantidad, para poder mirar cada canal por separado.
function FinalizadoGrupo({ titulo, icon: Icon, list, dm, expandedId, onToggleExpand, onEliminar, onEditar }) {
  if (list.length === 0) {
    return (
      <div className="space-y-3">
        <span className={`text-[11px] font-black uppercase tracking-widest px-1 flex items-center gap-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
          <Icon size={13}/> {titulo} (0)
        </span>
        <EmptyState dm={dm} icon={Icon} text={`Sin pedidos de ${titulo} finalizados.`} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <span className={`text-[11px] font-black uppercase tracking-widest px-1 flex items-center gap-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>
        <Icon size={13}/> {titulo} ({list.length})
      </span>
      <div className="space-y-3">
        {list.map(p => (
          <FinalizadoCard key={p.id} p={p} dm={dm} isExpanded={expandedId === p.id} onToggleExpand={onToggleExpand} onEliminar={onEliminar} onEditar={onEditar} />
        ))}
      </div>
    </div>
  );
}

export default function PedidosPage() {
  const [dm, setDm] = useState(() => localStorage.getItem('028_dark_mode') === 'true');
  const [pedidos, setPedidos] = useState([]);
  const [batches, setBatches] = useState([]); // stock real, solo lectura acá (se descuenta al finalizar)
  const [aliasActivo, setAliasActivo] = useState(''); // el de /operativo, para el medio de pago de los pedidos cargados a mano
  // Códigos de barra aprendidos y sus nombres de producto/variante — para el escaneo obligatorio
  // antes de marcar un pendiente como armado (ver EscanearEmpaqueModal). Mismas fuentes que usa
  // /escaner: codigosBarra en vivo, productosConocidos derivado del stock real que ya se carga acá.
  const codigosBarra = useCodigosBarra(db);
  const productosConocidos = useMemo(() => derivarProductosConocidos(batches), [batches]);
  const [section, setSection] = useState('pendiente'); // 'pendiente' | 'armado' | 'finalizado'
  const [focusPendienteId, setFocusPendienteId] = useState(null);
  const [focusArmadoId, setFocusArmadoId] = useState(null);
  const [expandedFinalizadoId, setExpandedFinalizadoId] = useState(null);
  const [showNewPedidoForm, setShowNewPedidoForm] = useState(false);
  const [newPedidoText, setNewPedidoText] = useState('');
  const [savingPedido, setSavingPedido] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelMotivo, setCancelMotivo] = useState('');
  const [finalizarTarget, setFinalizarTarget] = useState(null);
  // true mientras el formulario de "Cargar venta" está corrigiendo una venta YA cerrada (Editar en
  // Finalizado). Guarda también lo que se le había acreditado a cada billetera, para mostrar en el
  // formulario cuánta plata se va a mover entre cuentas antes de guardar.
  const [editandoVenta, setEditandoVenta] = useState(null);
  const [finalizarForm, setFinalizarForm] = useState({ tipoCliente: '', vendedor: '', envioCliente: '', costoEnvio: '', fecha: getTodayDate() });
  // Líneas de producto de la venta que se está por cerrar — arranca con una sola, pero se puede
  // sumar más (a veces se vende más de una marca/producto en el mismo pedido). Cada línea tiene su
  // propio autocompletar de stock, cantidad y precio, independiente de las demás.
  const nuevaLineaProducto = () => ({ uid: Math.random().toString(36).slice(2), producto: '', selectedProductItem: null, unidades: '1', precio: '', tipo: 'normal' });
  const [finalizarItems, setFinalizarItems] = useState(() => [nuevaLineaProducto()]);
  // Medios de pago de la venta que se está por cerrar — arranca con uno solo (el caso de siempre:
  // todo por el mismo medio). Si el cliente pagó parte por un lado y parte por otro (ej. mitad
  // transferencia, mitad efectivo), se suma otra línea y cada una lleva su propio monto; entre
  // todas tienen que sumar el total del pedido. Solo una puede ser Alias 1/2 (los únicos con
  // emisor dado de alta en ARCA) — facturar dos veces la misma venta no está soportado.
  const nuevoPago = () => ({ uid: Math.random().toString(36).slice(2), medioPago: '', monto: '' });
  const [finalizarPagos, setFinalizarPagos] = useState(() => [nuevoPago()]);
  const [savingFinalizar, setSavingFinalizar] = useState(false);
  // Envío seguro: sí/no, con su precio fijo. No se mezcla con "Envío cobrado" (ese es el envío a
  // secas) — al guardar se suman los dos, así el total es el que pagó el cliente.
  const [finalizarEnvioSeguro, setFinalizarEnvioSeguro] = useState(false);
  // Total que debería dar la venta según el pedido (lo que el bot le cobró al cliente, o el "TOTAL A
  // PAGAR" del mensaje). Null cuando el pedido no lo dice. Sirve para el control de arriba del
  // formulario: si lo que se está cargando no coincide, se marca en rojo antes de guardar.
  const [finalizarTotalEsperado, setFinalizarTotalEsperado] = useState(null);
  // Qué campos llenó el sistema solo, para marcarlos en pantalla y que se vea qué revisar.
  const [finalizarOrigen, setFinalizarOrigen] = useState({ items: null, envio: false, pago: false, vendedor: false, sinMatch: 0 });
  // Lo que se sabe del cliente por su teléfono (pedidos/clientes.js): { telefono, historial, tipo, motivo }.
  const [finalizarCliente, setFinalizarCliente] = useState(null);
  const [showCancelados, setShowCancelados] = useState(false);
  const [pedidosBorrados, setPedidosBorrados] = useState([]);
  const [showBorrados, setShowBorrados] = useState(false);
  const [borrarEntregadoTarget, setBorrarEntregadoTarget] = useState(null);
  const [borrarEntregadoMotivo, setBorrarEntregadoMotivo] = useState('');
  const [savingBorrarEntregado, setSavingBorrarEntregado] = useState(false);
  // Facturación al finalizar (solo Alias 1 / Alias 2, igual que WhatsApp) — prompt guarda los datos
  // de la venta recién cerrada; step recorre 'preguntar' → 'confirmar' (doble confirmación antes de
  // emitir de verdad) → 'cargando' → 'resultado'.
  const [facturaPrompt, setFacturaPrompt] = useState(null); // { pedidoId, saleIds, monto, emisorId }
  const [facturaStep, setFacturaStep] = useState('preguntar');
  const [facturaResultado, setFacturaResultado] = useState(null);
  const [, setTick] = useState(0);
  const [toast, setToast] = useState(null);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => { localStorage.setItem('028_dark_mode', dm); }, [dm]);

  // Refresca "hace X min" cada 30s.
  useEffect(() => {
    const iv = setInterval(() => setTick(t => t + 1), 30000);
    return () => clearInterval(iv);
  }, []);

  // Escucha siempre, esté o no autenticado, para que los datos ya estén listos al ingresar la clave.
  useEffect(() => {
    const q = query(collection(db, 'pedidos'), orderBy('createdAt', 'desc'));
    return onSnapshot(q,
      snap => setPedidos(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => console.error('pedidos:', err)
    );
  }, []);

  // Registro de pedidos "Entregado" que se borraron sin cargar la venta — colección aparte de
  // "pedidos" (esos documentos ya se eliminaron de ahí), así queda un historial que nadie puede
  // borrar sin querer desde acá mismo.
  useEffect(() => {
    const q = query(collection(db, 'pedidos_borrados'), orderBy('borradoAt', 'desc'));
    return onSnapshot(q,
      snap => setPedidosBorrados(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => console.error('pedidos_borrados:', err)
    );
  }, []);

  // Stock real (mismos lotes que usa Gestión), para el autocompletar de producto al finalizar.
  useEffect(() => {
    const q = query(collection(db, 'batches'), orderBy('createdAt', 'desc'));
    return onSnapshot(q,
      snap => setBatches(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => console.error('batches:', err)
    );
  }, []);

  // Alias del día (el que está marcado en /operativo, el mismo que el bot le pasa al cliente para
  // que pague). Se usa para autocompletar el medio de pago de los pedidos cargados a mano: el
  // mensaje dice "transferencia" pero no a qué cuenta, y la del día es la que se le pasó.
  useEffect(() => {
    return onSnapshot(doc(db, 'settings', 'operativo'),
      snap => setAliasActivo(snap.exists() ? (snap.data().aliasActivo || '') : ''),
      () => setAliasActivo('')
    );
  }, []);

  // Lista plana de "producto + variante" vendibles, una fila por ítem de cada lote.
  const sellableItems = useMemo(() => {
    const out = [];
    for (const b of batches) {
      for (const it of (b.items || [])) {
        if (!it.product) continue;
        if (!it.currentStock || it.currentStock <= 0) continue; // sin stock: no aparece en el buscador
        out.push({
          batchId: b.id,
          batchName: b.name || 'S/N',
          itemId: it.id,
          product: it.product,
          variant: it.variant || '',
          costArs: it.costArs || 0,
          currentStock: it.currentStock || 0,
          label: it.variant ? `${it.product} - ${it.variant}` : it.product,
        });
      }
    }
    return out;
  }, [batches]);

  const pendientes = useMemo(() =>
    pedidos.filter(p => p.estado === 'pendiente' && !esProgramado(p)).sort((a, b) => safeDateTime(a.createdAt) - safeDateTime(b.createdAt)),
    [pedidos]);
  // Sin clasificar: no arrancó con "moto" ni "uber" — bloquea el flujo normal hasta que se asigne
  // a mano. Clasificados: el resto de la cola, que sí sigue el flujo de foco + siguientes de siempre.
  const pendientesSinClasificar = useMemo(() => pendientes.filter(p => p.tipoEnvio == null), [pendientes]);
  const pendientesClasificados = useMemo(() => pendientes.filter(p => p.tipoEnvio != null), [pendientes]);
  // Mismos clasificados, separados por tipo — se usan solo en la vista de PC para mostrar moto,
  // uber y retiro en bloques separados en vez de mezclados en una sola cola (en celular sigue
  // todo junto).
  const pendientesMoto = useMemo(() => pendientesClasificados.filter(p => p.tipoEnvio === 'moto' && !esPedidoCorreo(p)), [pendientesClasificados]);
  const pendientesUber = useMemo(() => pendientesClasificados.filter(p => p.tipoEnvio === 'uber'), [pendientesClasificados]);
  const pendientesRetiro = useMemo(() => pendientesClasificados.filter(p => p.tipoEnvio === 'retiro' && !esPedidoCorreo(p)), [pendientesClasificados]);
  const pendientesCorreo = useMemo(() => pendientesClasificados.filter(esPedidoCorreo), [pendientesClasificados]);
  // "Armado" en este tablero principal es el flujo de Uber y Retiro (y pedidos viejos sin
  // tipoEnvio, para no dejar huérfano nada que ya estuviera armado antes de este cambio) — los de
  // moto pasan a manejarse desde la pantalla de Reparto una vez armados, hasta que se entregan.
  const armados = useMemo(() =>
    pedidos.filter(p => p.estado === 'armado' && p.tipoEnvio !== 'moto' && !esProgramado(p)).sort((a, b) => safeDateTime(a.createdAt) - safeDateTime(b.createdAt)),
    [pedidos]);
  // Entregado: llegó al cliente (lo marcó el motomensajero) pero todavía no se cargó la venta —
  // quedan acá "destacados" hasta que alguien de Gestión los cierra con el mismo formulario de
  // siempre. Los más viejos entregados primero, para no dejar ninguno esperando de más.
  const entregados = useMemo(() =>
    pedidos.filter(p => p.estado === 'entregado').sort((a, b) => safeDateTime(a.entregadoEn) - safeDateTime(b.entregadoEn)),
    [pedidos]);
  // Programados: pendientes o armados (de cualquier canal, moto incluida) con fecha de salida futura.
  // El más próximo primero.
  const programados = useMemo(() =>
    pedidos.filter(p => (p.estado === 'pendiente' || p.estado === 'armado') && esProgramado(p))
      .sort((a, b) => a.programadoPara.localeCompare(b.programadoPara) || safeDateTime(a.createdAt) - safeDateTime(b.createdAt)),
    [pedidos]);
  const finalizados = useMemo(() =>
    pedidos.filter(p => p.estado === 'finalizado').sort((a, b) => safeDateTime(b.finalizadoAt || b.createdAt) - safeDateTime(a.finalizadoAt || a.createdAt)),
    [pedidos]);
  // Buscador de Finalizado: con cien pedidos cerrados encontrar uno puntual era solo scrollear —
  // filtra por el texto del mensaje original y, si tiene venta cargada, también por vendedor,
  // producto y medio de pago, para poder buscar "delfina" o "elfbar ice" y no solo lo que el
  // cliente escribió por WhatsApp.
  const [finalizadoSearch, setFinalizadoSearch] = useState('');
  const finalizadosFiltrados = useMemo(() => {
    if (!finalizadoSearch.trim()) return finalizados;
    return finalizados.filter(p => coincideBusqueda(p, finalizadoSearch));
  }, [finalizados, finalizadoSearch]);
  // Buscador de Armado: mismo criterio (producto, fecha, cualquier palabra del mensaje).
  const [armadoSearch, setArmadoSearch] = useState('');
  const armadosFiltrados = useMemo(() => {
    if (!armadoSearch.trim()) return armados;
    return armados.filter(p => coincideBusqueda(p, armadoSearch));
  }, [armados, armadoSearch]);
  // Mismo criterio que pendientesMoto/Uber/Retiro: separados por tipo de envío, para que Finalizado
  // se pueda mirar por canal igual que Pendiente. "Sin tipo" son pedidos viejos de antes de que
  // existiera tipoEnvio — se muestra solo si hay alguno, no es un canal real.
  const finalizadosMoto = useMemo(() => finalizadosFiltrados.filter(p => p.tipoEnvio === 'moto' && !esPedidoCorreo(p)), [finalizadosFiltrados]);
  const finalizadosUber = useMemo(() => finalizadosFiltrados.filter(p => p.tipoEnvio === 'uber'), [finalizadosFiltrados]);
  const finalizadosRetiro = useMemo(() => finalizadosFiltrados.filter(p => p.tipoEnvio === 'retiro' && !esPedidoCorreo(p)), [finalizadosFiltrados]);
  const finalizadosCorreo = useMemo(() => finalizadosFiltrados.filter(esPedidoCorreo), [finalizadosFiltrados]);
  const finalizadosSinTipo = useMemo(() => finalizadosFiltrados.filter(p => p.tipoEnvio == null), [finalizadosFiltrados]);
  const cancelados = useMemo(() =>
    pedidos.filter(p => p.estado === 'cancelado').sort((a, b) => safeDateTime(b.canceladoAt || b.createdAt) - safeDateTime(a.canceladoAt || a.createdAt)),
    [pedidos]);

  // Sin clave — esta pantalla (y /pedidos/reparto y /reparto) queda sin login a propósito, la usan
  // Jero/depósito directo desde el celular. El resto del sistema sigue pidiendo clave.

  const handleCrear = async () => {
    const mensaje = newPedidoText.trim();
    if (!mensaje) return;
    setSavingPedido(true);
    try {
      await addDoc(collection(db, 'pedidos'), { mensaje, estado: 'pendiente', tipoEnvio: parseTipoEnvio(mensaje), createdAt: new Date().toISOString() });
      setNewPedidoText('');
      setShowNewPedidoForm(false);
      showToast('Pedido creado');
    } catch (e) {
      showToast('Error al crear el pedido: ' + e.message, 'error');
    } finally {
      setSavingPedido(false);
    }
  };

  // Clasificación manual de un pedido "Sin clasificar" — nunca se infiere, siempre lo elige alguien.
  const handleClasificar = async (pedido, tipo) => {
    try {
      await updateDoc(doc(db, 'pedidos', pedido.id), { tipoEnvio: tipo });
    } catch (e) {
      showToast('Error al clasificar: ' + e.message, 'error');
    }
  };

  const handleMarcarArmado = async (pedido) => {
    try {
      await updateDoc(doc(db, 'pedidos', pedido.id), { estado: 'armado', armadoAt: new Date().toISOString() });
      setFocusPendienteId(null);
    } catch (e) {
      showToast('Error: ' + e.message, 'error');
    }
  };

  // Igual que handleMarcarArmado, pero para moto: además de pasar a "armado", guarda la dirección
  // recién cargada (dirección + referencias + zona) — con eso el pedido ya puede entrar al
  // recorrido de reparto en la pantalla de Reparto.
  // `repartidorId` es el motomensajero que eligió el depósito en la tarjeta (ver MotoPendienteCard):
  // el pedido entra directo a SU recorrido y solo él lo ve en su pantalla.
  const handleMarcarArmadoMoto = async (pedido, direccion, repartidorId) => {
    try {
      const esCorreo = esPedidoCorreo(pedido);
      await updateDoc(doc(db, 'pedidos', pedido.id), {
        estado: 'armado',
        armadoAt: new Date().toISOString(),
        direccion,
        repartidor: repartidorId || repartidorDe(pedido),
        // El turno elegido manda: la tanda queda igual que el reparto (para el cupo del bot y el
        // seguimiento del cliente).
        ...(repartidorId && repartidorId !== pedido.repartidor ? { tandaSalida: repartidorConfig(repartidorId).tanda, turnoManual: true } : {}),
        ...(esCorreo ? { tipoEnvio: 'moto', despachoInterno: 'moto_a_via_cargo' } : {}),
      });
      setFocusPendienteId(null);
      showToast(`${esCorreo ? 'Correo armado' : 'Pedido armado'}, ya entra al recorrido de ${nombreRepartidor(repartidorId || repartidorDe(pedido))}`);
    } catch (e) {
      showToast('Error: ' + e.message, 'error');
    }
  };

  const handleConfirmarCancelar = async () => {
    if (!cancelTarget) return;
    try {
      await updateDoc(doc(db, 'pedidos', cancelTarget.id), {
        estado: 'cancelado',
        motivoCancelacion: cancelMotivo.trim() || null,
        canceladoAt: new Date().toISOString(),
      });
      setCancelTarget(null);
      setCancelMotivo('');
      setFocusPendienteId(null);
      setFocusArmadoId(null);
      showToast('Pedido cancelado');
    } catch (e) {
      showToast('Error: ' + e.message, 'error');
    }
  };

  // Borra el registro del pedido de Firestore para siempre (solo se usa desde el historial de
  // Cancelados o desde Finalizado, para limpiar pruebas — no toca stock, ventas ni billeteras,
  // eso ya quedó hecho cuando se finalizó/canceló; esto solo borra el registro del pedido en sí).
  const handleEliminarPedido = async (pedido) => {
    if (!window.confirm('¿Borrar este pedido para siempre? No se puede deshacer.')) return;
    try {
      await deleteDoc(doc(db, 'pedidos', pedido.id));
      showToast('Pedido borrado');
    } catch (e) {
      showToast('Error al borrar: ' + e.message, 'error');
    }
  };

  const handleAbrirBorrarEntregado = (pedido) => {
    setBorrarEntregadoMotivo('');
    setBorrarEntregadoTarget(pedido);
  };

  // Borra un pedido de "Entregado" que nunca se va a anotar como venta — a diferencia de
  // handleEliminarPedido (borrado silencioso, sin rastro, para limpiar pruebas), acá SIEMPRE queda
  // una copia completa en pedidos_borrados antes de borrar el original, con motivo y quién lo pidió
  // implícito por quedar guardado. Ese registro no tiene forma de borrarse desde la app.
  const handleConfirmarBorrarEntregado = async () => {
    if (!borrarEntregadoTarget || savingBorrarEntregado) return;
    setSavingBorrarEntregado(true);
    try {
      const { id, ...datosPedido } = borrarEntregadoTarget;
      await addDoc(collection(db, 'pedidos_borrados'), {
        ...datosPedido,
        pedidoIdOriginal: id,
        motivoBorrado: borrarEntregadoMotivo.trim() || null,
        borradoAt: new Date().toISOString(),
      });
      await deleteDoc(doc(db, 'pedidos', id));
      setBorrarEntregadoTarget(null);
      setBorrarEntregadoMotivo('');
      setFocusArmadoId(null);
      showToast('Pedido borrado — queda anotado en el registro de borrados');
    } catch (e) {
      showToast('Error al borrar: ' + e.message, 'error');
    } finally {
      setSavingBorrarEntregado(false);
    }
  };

  // El formulario se abre ya lleno con lo que dice el pedido (ver armarPrefillFinalizar): los
  // productos buscados y confirmados contra el stock real, unidades, precio unitario, envío, medio
  // de pago y vendedor. Queda todo editable y marcado, para revisar en vez de tipear de cero.
  const handleAbrirFinalizar = (pedido) => {
    // La venta se anota en el día en que se subió el pedido, no en el día en que se carga: con una
    // pila de pedidos entregados esperando, cargarlos hoy los metería a todos en la fecha de hoy y
    // movería la facturación de días anteriores. Si el pedido no trae fecha, se usa hoy.
    // Si el pedido tiene día de salida programado, la venta va a ese día.
    const prefill = armarPrefillFinalizar(pedido, sellableItems, esFechaValida(pedido.programadoPara) ? pedido.programadoPara : fechaDeSubida(pedido), aliasActivo);
    // Tipo de cliente según sus compras anteriores (pedidos/clientes.js): frecuente, de publicidad, o nuevo
    // orgánico / por anuncio. Sin teléfono, o nuevo cargado a mano, queda como siempre para elegir.
    const cliente = tipoClienteDelPedido(pedido, pedidos);
    setFinalizarCliente(cliente);
    setFinalizarForm(cliente ? { ...prefill.form, tipoCliente: cliente.tipo } : prefill.form);
    setFinalizarItems(prefill.items);
    setFinalizarPagos(prefill.pagos);
    setFinalizarEnvioSeguro(prefill.envioSeguro);
    setFinalizarTotalEsperado(prefill.totalEsperado);
    setFinalizarOrigen(prefill.origen);
    setFinalizarTarget(pedido);
  };

  // Tocar cualquier campo de una línea apaga su cartelito "Auto": a partir de ahí lo cargó una
  // persona, y la marca tiene que decir la verdad para que sirva de algo.
  const actualizarFinalizarItem = (uid, patch) => setFinalizarItems(items => items.map(it => it.uid === uid ? { ...it, ...patch, auto: false } : it));
  const agregarFinalizarItem = () => setFinalizarItems(items => [...items, nuevaLineaProducto()]);
  const quitarFinalizarItem = (uid) => setFinalizarItems(items => items.length > 1 ? items.filter(it => it.uid !== uid) : items);

  // Cantidad total pedida por itemId de stock, sumando TODAS las líneas — así si el mismo producto
  // queda repartido en dos líneas (o alguien lo carga dos veces sin querer), la validación de stock
  // es sobre el total real que se va a descontar, no por línea aislada.
  const finalizarQtyPorItemId = useMemo(() => {
    const m = {};
    for (const it of finalizarItems) {
      if (!it.selectedProductItem) continue;
      const id = it.selectedProductItem.itemId;
      m[id] = (m[id] || 0) + (parseInt(it.unidades) || 0);
    }
    return m;
  }, [finalizarItems]);

  const finalizarItemEsValido = (it) => {
    const qty = parseInt(it.unidades) || 0;
    if (!it.selectedProductItem || qty <= 0 || (!esPerdida(it) && it.precio === '')) return false;
    return (finalizarQtyPorItemId[it.selectedProductItem.itemId] || 0) <= it.selectedProductItem.currentStock;
  };
  const finalizarTotalGeneral = finalizarItems.reduce((sum, it) => esPerdida(it) ? sum : sum + (parseFloat(it.precio) || 0) * (parseInt(it.unidades) || 0), 0);
  const finalizarMontoEnvioSeguro = finalizarEnvioSeguro ? ENVIO_SEGURO_PRECIO : 0;
  // Total a repartir entre los medios de pago: productos + envío cobrado + envío seguro si lo pagó.
  const finalizarEnvioCobrado = (finalizarForm.envioCliente !== '' ? (parseFloat(finalizarForm.envioCliente) || 0) : 0) + finalizarMontoEnvioSeguro;
  // En moto el envío no deja margen: lo que se le cobra al cliente es exactamente lo que se le paga
  // al motomensajero. Por eso ahí va un solo campo y el costo sale de ese mismo número — pedirlo dos
  // veces solo abría la puerta a que quedaran distintos por un tipeo y ensuciaran la ganancia.
  const finalizarEsMoto = finalizarTarget?.tipoEnvio === 'moto';
  const finalizarEnvioSolo = finalizarForm.envioCliente !== '' ? (parseFloat(finalizarForm.envioCliente) || 0) : 0;
  const finalizarTotalConEnvio = finalizarTotalGeneral + finalizarEnvioCobrado;
  // Diferencia contra lo que dice el pedido (null si el pedido no trae total). Se tolera un par de
  // pesos: el formulario guarda precio por unidad, así que un combo que no se divide exacto entre
  // sus unidades (3 por $170.000) deja una diferencia de redondeo que no vale marcar en rojo.
  const finalizarDiferencia = finalizarTotalEsperado != null ? finalizarTotalConEnvio - finalizarTotalEsperado : null;
  const finalizarCuadra = finalizarDiferencia == null || Math.abs(finalizarDiferencia) <= 2;
  // Lo que la moto anotó que cobró al entregar (cierre de caja), más lo que el cliente ya había
  // transferido antes. Si no coincide con lo que se carga, casi siempre es un pedido con productos
  // de más o de menos: se avisa antes de guardar para no meter en Ventas y en las cuentas plata que
  // no entró. null si no hay cobro anotado o si hubo dólares (no se pueden comparar en pesos).
  const finalizarCobroMoto = (() => {
    const p = finalizarTarget;
    const cb = p?.tipoEnvio === 'moto' ? p.cobroEntrega : null;
    if (!cb) return null;
    if ((cb.pagos || []).some(pg => pg.medioPago === 'usd')) return null;
    const antes = typeof p.total !== 'number' ? 0
      : (p.medioPago === 'transferencia' && p.comprobante) ? p.total
      : (p.medioPago === 'mitad y mitad' && p.comprobante && p.aTransferir > 0) ? p.aTransferir : 0;
    if (cb.yaPagado) return antes > 0 ? antes : null;
    return antes + (cb.pagos || []).reduce((s, pg) => s + (Number(pg.monto) || 0), 0);
  })();
  const finalizarCuadraMoto = finalizarCobroMoto == null || Math.abs(finalizarCobroMoto - finalizarTotalConEnvio) <= 2;

  const actualizarFinalizarPago = (uid, patch) => setFinalizarPagos(pagos => pagos.map(p => p.uid === uid ? { ...p, ...patch } : p));
  const agregarFinalizarPago = () => setFinalizarPagos(pagos => [...pagos, nuevoPago()]);
  const quitarFinalizarPago = (uid) => setFinalizarPagos(pagos => pagos.length > 1 ? pagos.filter(p => p.uid !== uid) : pagos);

  // Con un solo medio de pago no hace falta cargar el monto (es el total del pedido, como siempre).
  // Con dos o más, cada uno necesita su monto y entre todos tienen que sumar el total exacto — y
  // como máximo uno puede ser Alias 1/2, porque facturar dos veces la misma venta no está soportado.
  const finalizarPagosDivididos = finalizarPagos.length > 1;
  // Solo al editar una venta cerrada: cuánto se resta y cuánto se suma en cada billetera al guardar
  // (lo que se había acreditado contra lo que se acreditaría con los datos de ahora), para ver el
  // movimiento de plata antes de apretar Guardar.
  const movimientoBilleteras = (() => {
    if (!editandoVenta) return [];
    const nuevo = acreditacionesPorBilletera({
      pagos: finalizarPagos.map(p => ({ medioPago: p.medioPago, monto: finalizarPagosDivididos ? (parseFloat(p.monto) || 0) : finalizarTotalConEnvio })),
      totalProductos: finalizarTotalGeneral,
      envioCobrado: finalizarEnvioCobrado,
      costoEnvio: finalizarEsMoto ? finalizarEnvioSolo : (finalizarForm.costoEnvio !== '' ? (parseFloat(finalizarForm.costoEnvio) || 0) : 0),
      esMoto: finalizarEsMoto,
    });
    const antes = editandoVenta.acreditadoAntes || {};
    return [...new Set([...Object.keys(antes), ...Object.keys(nuevo)])]
      .map(b => ({ billetera: b, delta: Math.round((nuevo[b] || 0) - (antes[b] || 0)) }))
      .filter(m => m.delta !== 0);
  })();
  const finalizarPagosSuma = finalizarPagos.reduce((s, p) => s + (parseFloat(p.monto) || 0), 0);
  const finalizarPagosAliasFacturables = finalizarPagos.filter(p => p.medioPago === 'alias1' || p.medioPago === 'alias2').length;
  const finalizarPagosValido = finalizarPagos.length > 0 && finalizarPagos.every(p => p.medioPago) &&
    (!finalizarPagosDivididos || (
      finalizarPagos.every(p => (parseFloat(p.monto) || 0) > 0) &&
      Math.abs(finalizarPagosSuma - finalizarTotalConEnvio) < 1 &&
      finalizarPagosAliasFacturables <= 1
    ));
  const finalizarValido = finalizarForm.tipoCliente && finalizarForm.vendedor && finalizarForm.fecha &&
    finalizarItems.length > 0 && finalizarItems.every(finalizarItemEsValido) && finalizarPagosValido;

  // Al finalizar no solo se cierra el pedido: se anota como venta real (mismo efecto que cargarla
  // a mano en Ventas) — descuenta stock del lote y, si el medio de pago es un alias, acredita la
  // billetera correspondiente, igual que hace el resto del sistema. Ahora puede haber más de un
  // producto: se crea una venta por línea (todas con el mismo ticketId, para que quede agrupado
  // como un solo pedido en Ventas) y se descuenta cada lote una sola vez al final, acumulando los
  // descuentos localmente por si dos líneas tocan el mismo lote.
  const validacion = (msg) => { const e = new Error(msg); e.esValidacion = true; return e; };

  // Abre el mismo formulario de "Cargar venta", pero lleno con la venta ya cerrada, para corregir lo
  // que haga falta (alias, productos, unidades, precios, envío, fecha, vendedor). Las ventas
  // facturadas no se tocan: la factura ya se presentó en ARCA y quedaría distinta de la venta.
  const handleAbrirEditarVenta = async (pedido) => {
    const venta = pedido.venta;
    if (!venta) return;
    if (venta.factura?.cae) { showToast('Este pedido ya tiene factura emitida en ARCA: no se puede editar desde acá.', 'error'); return; }
    try {
      const ventas = [];
      for (const it of venta.items || []) {
        if (!it.saleId) continue;
        const snap = await getDoc(doc(db, 'sales', it.saleId));
        if (snap.exists()) ventas.push(snap.data());
      }
      if (ventas.length === 0) { showToast('No encontré las ventas de este pedido (puede que se hayan borrado desde Gestión).', 'error'); return; }
      const lineas = ventas.map(v => {
        const enLote = (batches.find(b => b.id === v.batchId)?.items || []).find(x => x.id === v.itemId);
        const label = v.variant ? `${v.productName} - ${v.variant}` : v.productName;
        return {
          uid: rid(),
          producto: label,
          // El stock disponible incluye lo de esta misma venta, que vuelve al lote al guardar.
          selectedProductItem: { batchId: v.batchId, batchName: v.batchName, itemId: v.itemId, product: v.productName, variant: v.variant || '', costArs: v.costArsAtSale || 0, currentStock: (enLote?.currentStock || 0) + (v.quantity || 0), label },
          unidades: String(v.quantity || 1),
          tipo: v.isFalla ? 'falla' : v.isRobo ? 'robo' : 'normal',
          precio: (v.isFalla || v.isRobo) ? '' : String(v.unitPrice || 0),
        };
      });
      const pagos = (venta.pagos && venta.pagos.length > 0 ? venta.pagos : [{ medioPago: venta.medioPago || '', monto: '' }])
        .map(pg => ({ uid: rid(), medioPago: pg.medioPago === 'mixto' ? '' : pg.medioPago, monto: venta.pagos && venta.pagos.length > 1 ? String(pg.monto) : '' }));
      const fechaVenta = new Date(ventas[0].date);
      const fecha = isNaN(fechaVenta.getTime()) ? fechaDeSubida(pedido)
        : `${fechaVenta.getFullYear()}-${String(fechaVenta.getMonth() + 1).padStart(2, '0')}-${String(fechaVenta.getDate()).padStart(2, '0')}`;
      const envioSinSeguro = (venta.envioCliente || 0) - (venta.montoEnvioSeguro || 0);
      const totalProductos = (venta.items || []).reduce((sum, it) => sum + (it.precio || 0) * (it.unidades || 1), 0);
      setFinalizarForm({
        tipoCliente: venta.tipoCliente || 'Frecuente',
        vendedor: venta.vendedor || '028 Import',
        envioCliente: envioSinSeguro > 0 ? String(envioSinSeguro) : '',
        costoEnvio: venta.costoEnvio != null ? String(venta.costoEnvio) : '',
        fecha,
      });
      setFinalizarItems(lineas);
      setFinalizarPagos(pagos);
      setFinalizarEnvioSeguro(!!venta.envioSeguro);
      setFinalizarTotalEsperado(null);
      setFinalizarOrigen({ items: null, envio: false, pago: false, vendedor: false, sinMatch: 0 });
      setEditandoVenta({ acreditadoAntes: acreditadoDeVenta(pedido, venta, totalProductos) });
      setFinalizarCliente(null);
      setFinalizarTarget(pedido);
    } catch (e) {
      showToast('No se pudo abrir la venta para editar: ' + e.message, 'error');
    }
  };

  // Lo que se le sumó a cada billetera al cerrar esta venta. Las ventas cerradas desde ahora lo
  // guardan tal cual (venta.acreditado); las anteriores se recalculan con la misma regla de hoy.
  const acreditadoDeVenta = (pedido, venta, totalProductos) => venta.acreditado || acreditacionesPorBilletera({
    pagos: venta.pagos && venta.pagos.length > 0 ? venta.pagos : [{ medioPago: venta.medioPago, monto: totalProductos + (venta.envioCliente || 0) }],
    totalProductos,
    envioCobrado: venta.envioCliente || 0,
    costoEnvio: venta.costoEnvio || 0,
    esMoto: pedido.tipoEnvio === 'moto',
  });

  // Deshace TODO lo que hizo "finalizar": devuelve el stock a cada lote, borra las ventas, resta de
  // cada billetera lo acreditado y vuelve el pedido a Entregado (moto) o Armado. Una sola
  // transacción: o se revierte completo o no se toca nada. La venta vieja queda copiada en
  // historialEdiciones del pedido, para poder ver después qué se cambió y cuándo.
  const revertirVentaDePedido = async (pedidoId) => {
    await runTransaction(db, async (t) => {
      const pedidoRef = doc(db, 'pedidos', pedidoId);
      const pedidoSnap = await t.get(pedidoRef);
      if (!pedidoSnap.exists()) throw validacion('El pedido ya no existe.');
      const pedido = pedidoSnap.data();
      const venta = pedido.venta;
      if (pedido.estado !== 'finalizado' || !venta) throw validacion('Este pedido ya no está finalizado. Recargá la página.');
      if (venta.factura?.cae) throw validacion('Este pedido ya tiene factura emitida en ARCA: no se puede editar.');

      // --- lecturas ---
      const ventas = [];
      for (const it of venta.items || []) {
        if (!it.saleId) continue;
        const snap = await t.get(doc(db, 'sales', it.saleId));
        if (snap.exists()) ventas.push({ id: it.saleId, ...snap.data() });
      }
      const lotes = {};
      for (const batchId of [...new Set(ventas.map(v => v.batchId).filter(Boolean))]) {
        const snap = await t.get(doc(db, 'batches', batchId));
        if (snap.exists()) lotes[batchId] = (snap.data().items || []).map(x => ({ ...x }));
      }
      const walletsRef = doc(db, 'settings', 'wallets');
      const walletsSnap = await t.get(walletsRef);

      // --- escrituras ---
      for (const v of ventas) {
        const item = lotes[v.batchId]?.find(x => x.id === v.itemId);
        if (item) item.currentStock = (item.currentStock || 0) + (v.quantity || 0);
        t.delete(doc(db, 'sales', v.id));
      }
      for (const [batchId, items] of Object.entries(lotes)) t.update(doc(db, 'batches', batchId), { items });

      const totalProductos = (venta.items || []).reduce((sum, it) => sum + (it.precio || 0) * (it.unidades || 1), 0);
      const acreditado = acreditadoDeVenta(pedido, venta, totalProductos);
      if (Object.keys(acreditado).length > 0) {
        const actual = walletsSnap.exists() ? walletsSnap.data() : {};
        const patch = {};
        for (const [billetera, monto] of Object.entries(acreditado)) patch[billetera] = (actual[billetera] || 0) - monto;
        t.set(walletsRef, patch, { merge: true });
      }

      t.update(pedidoRef, {
        estado: pedido.entregadoEn ? 'entregado' : 'armado',
        venta: deleteField(),
        finalizadoAt: deleteField(),
        historialEdiciones: arrayUnion({ editadoAt: new Date().toISOString(), ventaAnterior: venta }),
      });
    });
  };

  const cerrarFormularioVenta = () => { setFinalizarTarget(null); setEditandoVenta(null); };

  const handleConfirmarFinalizar = async () => {
    if (!finalizarTarget || !finalizarValido || savingFinalizar) return;
    if (!finalizarCuadraMoto && !window.confirm(`La moto anotó que cobró ${formatMoney(finalizarCobroMoto)} y estás cargando ${formatMoney(finalizarTotalConEnvio)} (${formatMoney(Math.abs(finalizarTotalConEnvio - finalizarCobroMoto))} de ${finalizarTotalConEnvio > finalizarCobroMoto ? 'más' : 'menos'}).\n\nRevisá que no sobre ni falte ningún producto. ¿Guardar igual?`)) return;
    setSavingFinalizar(true);
    try {
      // Editar venta = deshacer la venta anterior completa y cargar esta en su lugar, por el mismo
      // camino de siempre. Si la carga nueva falla después de revertir (ej. sin stock del producto
      // nuevo), el pedido queda sin venta y con el formulario abierto: se corrige y se guarda de
      // nuevo, y como editandoVenta ya está en null, ese reintento no vuelve a revertir nada.
      if (editandoVenta) {
        await revertirVentaDePedido(finalizarTarget.id);
        setEditandoVenta(null);
      }
      const shippingCostArs = finalizarEsMoto
        ? finalizarEnvioSolo
        : (finalizarForm.costoEnvio !== '' ? (parseFloat(finalizarForm.costoEnvio) || 0) : 0);
      // El envío seguro viaja junto al envío cobrado: es plata que pagó el cliente por encima de los
      // productos y entra a la cuenta por el mismo camino. Queda anotado aparte en pedido.venta para
      // poder distinguirlo después.
      const clientShippingCharge = finalizarEnvioCobrado;
      const shippingProfit = (clientShippingCharge && shippingCostArs) ? (clientShippingCharge - shippingCostArs) : 0;
      const isReseller = finalizarForm.tipoCliente === 'Revendedor';
      const nowIso = new Date().toISOString();
      // Fecha de la venta (para los reportes): la que se eligió en el formulario, no necesariamente
      // hoy. Se guarda con la hora actual para no romper el orden dentro del día — mismo criterio
      // que usa Gestión al cargar una venta a mano.
      const [fechaY, fechaM, fechaD] = (finalizarForm.fecha || getTodayDate()).split('-').map(Number);
      const dateStr = new Date(fechaY, fechaM - 1, fechaD, new Date().getHours(), new Date().getMinutes()).toISOString();
      const ticketId = `PED-${Date.now()}`;

      // Un solo medio de pago: se guarda tal cual en cada línea de venta, como siempre. Dividido
      // entre varios: cada línea de venta queda marcada "mixto" (ninguna línea de producto es "de"
      // un medio de pago en particular) y el desglose real vive en venta.pagos, más abajo.
      const pagosLimpios = finalizarPagos.map(p => ({ medioPago: p.medioPago, monto: finalizarPagosDivididos ? (parseFloat(p.monto) || 0) : finalizarTotalConEnvio }));
      const medioPagoUnico = pagosLimpios.length === 1 ? pagosLimpios[0].medioPago : 'mixto';

      // Las ventas y el descuento de stock van en UNA transacción: o se guarda todo, o no se
      // guarda nada. Antes se escribía de a una y un corte de internet a mitad de camino dejaba
      // ventas cargadas con el pedido sin cerrar (y volver a finalizarlo las duplicaba). Además el
      // stock se lee acá adentro, fresco del servidor, no del listado que tiene la pantalla: si el
      // chatbot o la pestaña Ventas se llevaron la última unidad mientras se completaba el
      // formulario, la transacción lo detecta y no deja pasar la venta.
      const { ventaItems, totalSaleRawGeneral } = await runTransaction(db, async (t) => {
        // --- 1) LECTURAS (Firestore exige que todas vayan antes de cualquier escritura) ---
        const batchIds = [...new Set(finalizarItems.map(it => it.selectedProductItem.batchId))];
        const batchDocs = {};
        for (const bId of batchIds) {
          const snap = await t.get(doc(db, 'batches', bId));
          if (!snap.exists()) {
            const err = new Error('El lote de uno de los productos ya no existe. Recargá la página.');
            err.esValidacion = true;
            throw err;
          }
          batchDocs[bId] = (snap.data().items || []).map(x => ({ ...x }));
        }

        // --- 2) VALIDACIÓN contra lo recién leído, no contra el listado de la pantalla ---
        const necesita = {};
        finalizarItems.forEach(it => {
          const id = it.selectedProductItem.itemId;
          necesita[id] = (necesita[id] || 0) + (parseInt(it.unidades) || 0);
        });
        for (const it of finalizarItems) {
          const { batchId, itemId } = it.selectedProductItem;
          const item = batchDocs[batchId].find(x => x.id === itemId);
          if (!item) {
            const err = new Error('Uno de los productos ya no está en su lote. Recargá la página y volvé a cargarlo.');
            err.esValidacion = true;
            throw err;
          }
          const need = necesita[itemId] || 0;
          if ((item.currentStock || 0) < need) {
            const err = new Error(`Stock insuficiente de ${item.product}. Quedan ${item.currentStock || 0} y pediste ${need}.`);
            err.esValidacion = true;
            throw err;
          }
        }

        // --- 3) ESCRITURAS ---
        let totalGeneral = 0;
        const items = [];
        for (const it of finalizarItems) {
          const qty = parseInt(it.unidades) || 0;
          const esFalla = it.tipo === 'falla';
          const esRobo = it.tipo === 'robo';
          const unitPrice = (esFalla || esRobo) ? 0 : (parseFloat(it.precio) || 0);
          const totalSaleRaw = unitPrice * qty;
          const costoPerdido = (it.selectedProductItem.costArs || 0) * qty;
          totalGeneral += totalSaleRaw;

          // doc(collection(...)) sin id reserva una referencia nueva sin escribir nada — es la
          // forma de hacer un "addDoc" adentro de una transacción, que solo acepta referencias.
          // Como se crea acá adentro, un reintento genera ids nuevos y no deja ventas huérfanas.
          const saleRef = doc(collection(db, 'sales'));
          t.set(saleRef, {
            batchId: it.selectedProductItem.batchId,
            batchName: it.selectedProductItem.batchName,
            itemId: it.selectedProductItem.itemId,
            productName: it.selectedProductItem.product,
            variant: it.selectedProductItem.variant,
            quantity: qty,
            unitPrice,
            totalSaleRaw,
            costArsAtSale: it.selectedProductItem.costArs || 0,
            shippingCostArs,
            clientShippingCharge,
            shippingProfit,
            medioPago: medioPagoUnico,
            source: 'Pedidos',
            operationType: isReseller ? 'MAYORISTA' : 'VENTA',
            isReseller,
            isNewClient: finalizarForm.tipoCliente,
            clientName: '',
            ticketId,
            isFalla: esFalla,
            failedValue: esFalla ? costoPerdido : 0,
            isRobo: esRobo,
            stolenValue: esRobo ? costoPerdido : 0,
            seller: finalizarForm.vendedor,
            createdAt: nowIso,
            date: dateStr,
          });

          const item = batchDocs[it.selectedProductItem.batchId].find(x => x.id === it.selectedProductItem.itemId);
          item.currentStock = Math.max(0, (item.currentStock || 0) - qty);

          items.push({ producto: it.selectedProductItem.label, unidades: qty, precio: unitPrice, saleId: saleRef.id, tipo: esFalla ? 'falla' : esRobo ? 'robo' : 'normal' });
        }

        for (const bId of batchIds) {
          t.update(doc(db, 'batches', bId), { items: batchDocs[bId] });
        }

        return { ventaItems: items, totalSaleRawGeneral: totalGeneral };
      });

      // 3) Billeteras (solo alias1-4) — una acreditación por cada medio de pago cargado, cada una
      // con SU monto: si se dividió el pago entre dos alias, cada billetera recibe solo lo que le
      // corresponde. Cuenta Recaudadora (alias4) es la única a la que nunca se le resta nada: entra
      // la plata tal cual se cobró por ese medio, envío incluido (no solo la ganancia neta del envío
      // como en las demás). El envío se reparte a prorrata entre los medios de pago según su monto.
      //
      // Pedidos de MOTO (esta sección "Entregado", los que reparten los motomensajeros) son la otra excepción:
      // acá entra el envío COMPLETO igual que en Alias 4, no solo la ganancia — porque esa plata se
      // junta toda en la cuenta y al motomensajero se le paga aparte, juntando varios días, en vez de que él
      // se quede con el envío directo como en otros canales. Uber y Retiro (la sección "Armado") NO
      // cambian: siguen entrando solo con la ganancia del envío, como siempre.
      const acreditado = acreditacionesPorBilletera({
        pagos: pagosLimpios,
        totalProductos: totalSaleRawGeneral,
        envioCobrado: clientShippingCharge,
        costoEnvio: shippingCostArs,
        esMoto: finalizarTarget.tipoEnvio === 'moto',
      });
      if (Object.keys(acreditado).length > 0) {
        const walletsRef = doc(db, 'settings', 'wallets');
        await runTransaction(db, async (t) => {
          const wSnap = await t.get(walletsRef);
          const actual = wSnap.exists() ? wSnap.data() : {};
          const patch = {};
          for (const [billetera, monto] of Object.entries(acreditado)) patch[billetera] = (actual[billetera] || 0) + monto;
          t.set(walletsRef, patch, { merge: true });
        });
      }

      // 4) Cierre del pedido, con referencia a las ventas recién creadas
      const pedidoIdCerrado = finalizarTarget.id;
      await updateDoc(doc(db, 'pedidos', pedidoIdCerrado), {
        estado: 'finalizado',
        finalizadoAt: nowIso,
        venta: {
          tipoCliente: finalizarForm.tipoCliente,
          items: ventaItems,
          medioPago: medioPagoUnico,
          pagos: pagosLimpios,
          vendedor: finalizarForm.vendedor,
          envioCliente: clientShippingCharge || null,
          costoEnvio: shippingCostArs || null,
          envioSeguro: finalizarEnvioSeguro,
          montoEnvioSeguro: finalizarMontoEnvioSeguro || null,
          // Lo que efectivamente se sumó a cada billetera: "Editar venta" lo resta tal cual al corregir.
          acreditado,
        },
      });

      setFinalizarTarget(null);
      setFinalizarItems([nuevaLineaProducto()]);
      setFinalizarPagos([nuevoPago()]);
      setFocusArmadoId(null);

      // Igual que por WhatsApp: con Alias 1 o Alias 2 (los únicos con emisor dado de alta en ARCA)
      // se pregunta si se factura la venta, pero solo por LA PARTE pagada con ese alias — no por el
      // total del pedido. Como máximo un medio de pago puede ser Alias 1/2 (se valida al completar
      // el formulario), así que alcanza con encontrarlo.
      const pagoFacturable = pagosLimpios.find(p => p.medioPago === 'alias1' || p.medioPago === 'alias2');
      if (pagoFacturable) {
        setFacturaStep('preguntar');
        setFacturaResultado(null);
        setFacturaPrompt({
          pedidoId: pedidoIdCerrado,
          saleIds: ventaItems.map(it => it.saleId),
          monto: pagoFacturable.monto,
          emisorId: pagoFacturable.medioPago,
        });
      } else {
        showToast('Pedido finalizado y venta registrada');
      }
    } catch (e) {
      // Si falló la validación de stock de la transacción, el mensaje ya está escrito para el
      // usuario. En ese caso no se guardó nada: el pedido sigue abierto y el formulario queda como
      // estaba, así que se puede corregir la cantidad y volver a finalizar sin duplicar ventas.
      showToast(e?.esValidacion ? e.message : 'Error al finalizar: ' + e.message, 'error');
    } finally {
      setSavingFinalizar(false);
    }
  };

  // El pedido ya quedó finalizado antes de llegar a este cartel — declinar factura solo deja
  // asentado en cada venta que se decidió no facturarla, mismo campo que usa el flujo de WhatsApp.
  const handleFacturaNo = async () => {
    const p = facturaPrompt;
    if (!p) return;
    try {
      await Promise.all(p.saleIds.map(id => updateDoc(doc(db, 'sales', id), { invoiceStatus: 'sin_factura' })));
    } catch { /* no bloquea el cierre: la venta ya está registrada igual */ }
    setFacturaPrompt(null);
    showToast('Pedido finalizado y venta registrada');
  };

  const handleFacturaSiPrimero = () => setFacturaStep('confirmar');
  const handleFacturaVolver = () => setFacturaStep('preguntar');

  // Recién acá se llama de verdad a ARCA — después de las dos confirmaciones.
  const handleFacturaConfirmarEmision = async () => {
    const p = facturaPrompt;
    if (!p) return;
    setFacturaStep('cargando');
    try {
      const res = await fetch(FACTURA_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Factura-Key': FACTURA_WEB_KEY },
        body: JSON.stringify({ saleIds: p.saleIds, monto: p.monto, emisorId: p.emisorId }),
      });
      const data = await res.json();
      if (data.ok) {
        await updateDoc(doc(db, 'pedidos', p.pedidoId), {
          'venta.factura': { cae: data.cae, nroComprobante: data.nroComprobante, vencimientoCAE: data.vencimientoCAE },
        }).catch(() => {});
      }
      setFacturaResultado(data);
    } catch (e) {
      setFacturaResultado({ ok: false, error: 'No se pudo conectar con el servidor: ' + e.message });
    } finally {
      setFacturaStep('resultado');
    }
  };

  const handleFacturaCerrar = () => {
    setFacturaPrompt(null);
    setFacturaStep('preguntar');
    setFacturaResultado(null);
    showToast('Pedido finalizado y venta registrada');
  };

  // En celular, hoja que sube desde abajo (patrón táctil de siempre). En PC (lg+) esa misma hoja
  // pegada al borde inferior de una pantalla ancha se ve rota — pasa a ser un diálogo centrado,
  // con todas las esquinas redondeadas y un ancho acotado en vez de ocupar todo el borde.
  // sheetShellClassWide es para los modales con más contenido (formulario de finalizar, historial
  // de cancelados), que aprovechan un poco más de ancho en PC.
  const sheetShellBase = `w-full rounded-t-3xl lg:rounded-3xl border-t lg:border overflow-hidden max-h-[92vh] lg:max-h-[85vh] flex flex-col animate-in fade-in slide-in-from-bottom-4 lg:slide-in-from-bottom-0 lg:zoom-in-95 duration-200 ${dm ? 'border-white/[0.08]' : 'bg-white border-zinc-200'}`;
  const sheetShellClass = `${sheetShellBase} lg:max-w-lg lg:shadow-2xl`;
  const sheetShellClassWide = `${sheetShellBase} lg:max-w-2xl lg:shadow-2xl`;
  const sheetShellStyle = dm ? { background: 'linear-gradient(150deg,#111,#1a1a1a)', boxShadow: '0 -8px 60px rgba(0,0,0,0.6)' } : { boxShadow: '0 -8px 60px rgba(0,0,0,0.15)' };
  const sheetOverlayClass = 'fixed inset-0 z-[200] flex items-end lg:items-center justify-center lg:p-6 animate-in fade-in duration-200';
  const sheetHandle = (
    <div className="flex justify-center pt-2.5 pb-1 flex-shrink-0 lg:hidden">
      <div className={`w-10 h-1 rounded-full ${dm ? 'bg-white/15' : 'bg-zinc-300'}`}/>
    </div>
  );

  return (
    <div className={`min-h-screen ${dm ? 'bg-[#050505] text-zinc-100' : 'bg-slate-50 text-zinc-900'}`}
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}>

      {/* Header — el menú de AccesosRapidos es la única puerta a las otras pantallas. */}
      <div className={`sticky top-0 z-20 border-b backdrop-blur-xl ${dm ? 'bg-[#101010]/90 border-white/[0.06]' : 'bg-white/90 border-zinc-200'}`}
        style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="max-w-lg mx-auto px-4 lg:max-w-none lg:mx-0 lg:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: '#6366f1' }}>
              <ClipboardList size={16} className="text-white" />
            </div>
            <p className="font-black text-sm tracking-tight truncate">Pedidos</p>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {/* En PC no hay FAB flotante (eso es un patrón táctil de celular) — el botón de nuevo
                pedido vive acá, en el header, junto al resto de las acciones. */}
            <button onClick={() => setShowNewPedidoForm(true)}
              className="hidden lg:flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-xs font-bold text-white transition-all hover:opacity-90 active:scale-[0.97] mr-1"
              style={{ background: '#6366f1' }}>
              <Plus size={15}/> Nuevo pedido
            </button>
            <button onClick={() => { const n = exportarTransferenciasCSV(pedidos); if (!n) alert('No hay transferencias para exportar todavia.'); }}
              className={`p-2.5 rounded-lg transition-colors ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}
              title="Exportar transferencias a Excel (separadas por cuenta)">
              <Download size={17}/>
            </button>
            <Link to="/pedidos/reparto" className={`p-2.5 rounded-lg transition-colors ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`} title="Reparto en moto">
              <Bike size={17}/>
            </Link>
            <button onClick={() => setShowCancelados(true)} className={`p-2.5 rounded-lg transition-colors relative ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`} title="Cancelados">
              <History size={17}/>
            </button>
            <button onClick={() => setShowBorrados(true)} className={`p-2.5 rounded-lg transition-colors relative ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`} title="Registro de borrados">
              <Archive size={17}/>
            </button>
            <AccesosRapidos dm={dm} actual="pedidos" />
            <button onClick={() => setDm(v => !v)} className={`p-2.5 rounded-lg transition-colors ${dm ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
              {dm ? <Sun size={17}/> : <Moon size={17}/>}
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 lg:max-w-none lg:mx-0 lg:px-6 py-4 space-y-4" style={{ paddingBottom: 'calc(6rem + env(safe-area-inset-bottom))' }}>

        {/* Selector de sección */}
        <div className={`flex gap-1.5 p-1 rounded-xl overflow-x-auto scrollbar-none ${dm ? 'bg-zinc-900/60' : 'bg-zinc-100'}`}>
          {[
            { key: 'pendiente', label: 'Pendiente', count: pendientes.length },
            { key: 'armado', label: 'Armado', count: armados.length },
            { key: 'entregado', label: 'Entregado', count: entregados.length },
            { key: 'finalizado', label: 'Finalizado', count: finalizados.length },
            // Solo aparece si hay alguno (o si se está mirando), para no sumar una pestaña vacía.
            ...((programados.length > 0 || section === 'programado') ? [{ key: 'programado', label: 'Programados', count: programados.length }] : []),
          ].map(s => (
            <button key={s.key} onClick={() => setSection(s.key)}
              className={`flex-1 min-w-0 h-11 rounded-lg text-xs font-bold transition-all active:scale-[0.97] px-1 sm:px-2 ${section === s.key ? (dm ? 'bg-white/[0.1] text-zinc-100' : 'bg-white text-zinc-900 shadow-sm') : `text-zinc-500 ${dm ? 'lg:hover:text-zinc-300' : 'lg:hover:text-zinc-700'}`}`}>
              {/* En teléfono las cuatro pestañas con el número al lado no entran y la última queda
                  cortada contra el borde: ahí el número va debajo. Desde sm vuelve al renglón. */}
              <span className="block truncate leading-tight sm:hidden">{s.label}</span>
              {s.count > 0 && <span className="block text-[10px] font-semibold opacity-70 leading-tight sm:hidden">{s.count}</span>}
              <span className="hidden sm:inline whitespace-nowrap">{s.label}{s.count > 0 ? ` (${s.count})` : ''}</span>
            </button>
          ))}
        </div>

        {/* PENDIENTE: primero lo sin clasificar (bloquea todo lo demás), después el más viejo ya
            clasificado en foco grande + fila con el resto. Moto usa la tarjeta con dirección. */}
        {section === 'pendiente' && (
          <>
            <SinClasificarSection list={pendientesSinClasificar} dm={dm} onClasificar={handleClasificar} />

            {/* Celular: una sola cola mezclada, como siempre. */}
            <div className="lg:hidden">
              {pendientesClasificados.length === 0
                ? (pendientesSinClasificar.length === 0 && <EmptyState dm={dm} icon={PartyPopper} text="No hay pedidos pendientes." />)
                : (() => {
                    const focus = pendientesClasificados.find(p => p.id === focusPendienteId) || pendientesClasificados[0];
                    const rest = pendientesClasificados.filter(p => p.id !== focus.id);
                    return (
                      <>
                        {(focus.tipoEnvio === 'moto' || esPedidoCorreo(focus)) ? (
                          <MotoPendienteCard key={focus.id} pedido={focus} dm={dm} db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                            onListo={(direccion, repartidorId) => handleMarcarArmadoMoto(focus, direccion, repartidorId)} onCancel={() => setCancelTarget(focus)} />
                        ) : (
                          <FocusCard key={focus.id} pedido={focus} dm={dm} eyebrow="Próximo a armar" actionLabel="Listo" conEscaneo
                            db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                            actionColor="bg-emerald-500 hover:bg-emerald-400"
                            onAction={() => handleMarcarArmado(focus)} onCancel={() => setCancelTarget(focus)} />
                        )}
                        <NextRow list={rest} dm={dm} onFocus={setFocusPendienteId} />
                      </>
                    );
                  })()}
            </div>

            {/* PC: moto, uber, retiro y correo cada uno en su propia columna. */}
            <div className="hidden lg:grid lg:grid-cols-2 xl:grid-cols-4 lg:gap-6 lg:items-start">
              {/* Las 4 columnas quedan siempre visibles, aunque estén vacías — nunca se
                  reemplazan por un cartel único de "no hay pedidos". */}
              <PendienteGrupo titulo="Moto" icon={Bike} list={pendientesMoto} dm={dm}
                db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                focusId={focusPendienteId} onFocus={setFocusPendienteId}
                onListoMoto={(p, direccion, repartidorId) => handleMarcarArmadoMoto(p, direccion, repartidorId)}
                onListoUber={handleMarcarArmado} onCancel={setCancelTarget} />
              <PendienteGrupo titulo="Uber" icon={Car} list={pendientesUber} dm={dm}
                db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                focusId={focusPendienteId} onFocus={setFocusPendienteId}
                onListoMoto={(p, direccion, repartidorId) => handleMarcarArmadoMoto(p, direccion, repartidorId)}
                onListoUber={handleMarcarArmado} onCancel={setCancelTarget} />
              <PendienteGrupo titulo="Retiro" icon={Store} list={pendientesRetiro} dm={dm}
                db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                focusId={focusPendienteId} onFocus={setFocusPendienteId}
                onListoMoto={(p, direccion, repartidorId) => handleMarcarArmadoMoto(p, direccion, repartidorId)}
                onListoUber={handleMarcarArmado} onCancel={setCancelTarget} />
              <PendienteGrupo titulo="Correo" icon={Mail} list={pendientesCorreo} dm={dm}
                db={db} codigosBarra={codigosBarra} productosConocidos={productosConocidos}
                focusId={focusPendienteId} onFocus={setFocusPendienteId}
                onListoMoto={(p, direccion, repartidorId) => handleMarcarArmadoMoto(p, direccion, repartidorId)}
                onListoUber={handleMarcarArmado} onCancel={setCancelTarget} />
            </div>
          </>
        )}

        {/* ARMADO: mismo patrón, acción = Finalizar. Solo Uber (y pedidos viejos sin tipoEnvio) —
            los de moto armados se manejan desde /pedidos/reparto hasta que se entregan. */}
        {section === 'armado' && (
          armados.length === 0
            ? <EmptyState dm={dm} icon={PartyPopper} text="No hay pedidos armados esperando." />
            : (() => {
                const buscador = <BuscadorPedidos value={armadoSearch} onChange={setArmadoSearch} dm={dm}
                  placeholder="Buscar por producto, fecha (20/11) o cualquier palabra..." />;
                if (armadosFiltrados.length === 0) return (
                  <>{buscador}<EmptyState dm={dm} icon={Search} text="Ningún pedido armado coincide con la búsqueda." /></>
                );
                const focus = armadosFiltrados.find(p => p.id === focusArmadoId) || armadosFiltrados[0];
                const rest = armadosFiltrados.filter(p => p.id !== focus.id);
                return (
                  <>
                  {buscador}
                  <div className="lg:flex lg:items-start lg:gap-6">
                    <div className="lg:w-[560px] lg:flex-shrink-0">
                      <FocusCard key={focus.id} pedido={focus} dm={dm} eyebrow="Próximo a finalizar" actionLabel="Finalizar"
                        actionColor="bg-[#6366f1] hover:bg-[#2563eb]"
                        onAction={() => handleAbrirFinalizar(focus)} onCancel={() => setCancelTarget(focus)} />
                    </div>
                    <div className="lg:flex-1 mt-4 lg:mt-0">
                      <NextRow list={rest} dm={dm} onFocus={setFocusArmadoId} />
                    </div>
                  </div>
                  </>
                );
              })()
        )}

        {/* ENTREGADO: llegó al cliente (lo marcó Norman) pero falta cargar la venta — mismo
            formulario de cierre de siempre, sin opción de cancelar (ya se entregó). */}
        {section === 'entregado' && (
          entregados.length === 0
            ? <EmptyState dm={dm} icon={PackageCheck} text="No hay entregas esperando que se cargue la venta." />
            : (() => {
                const focus = entregados.find(p => p.id === focusArmadoId) || entregados[0];
                const rest = entregados.filter(p => p.id !== focus.id);
                return (
                  <div className="lg:flex lg:items-start lg:gap-6">
                    <div className="lg:w-[560px] lg:flex-shrink-0">
                      <FocusCard key={focus.id} pedido={focus} dm={dm} eyebrow="Entregado · falta cargar la venta" actionLabel="Cargar venta"
                        actionColor="bg-emerald-500 hover:bg-emerald-400" hideCancel
                        onAction={() => handleAbrirFinalizar(focus)}
                        extraAction={{ label: 'Borrar (queda registrado)', onClick: () => handleAbrirBorrarEntregado(focus) }} />
                    </div>
                    <div className="lg:flex-1 mt-4 lg:mt-0">
                      <NextRow list={rest} dm={dm} onFocus={setFocusArmadoId} />
                    </div>
                  </div>
                );
              })()
        )}

        {/* PROGRAMADOS: pedidos que salen otro día. Se pueden anotar ya (la venta queda con su fecha
            de salida) o esperar: el día que llega vuelven solos a Pendiente / Armado / reparto. */}
        {section === 'programado' && (
          programados.length === 0
            ? <EmptyState dm={dm} icon={CalendarClock} text="No hay pedidos programados para otro día." />
            : (
              <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3 lg:items-start">
                {programados.map(p => (
                  <FocusCard key={p.id} pedido={p} dm={dm} sinUrgencia
                    eyebrow={`Sale el ${fechaSalidaCorta(p.programadoPara)} · ${p.estado === 'armado' ? 'ya armado' : 'sin armar'}`}
                    actionLabel="Anotar venta" actionColor="bg-[#6366f1] hover:bg-[#2563eb]"
                    onAction={() => handleAbrirFinalizar(p)} onCancel={() => setCancelTarget(p)} />
                ))}
              </div>
            )
        )}

        {/* FINALIZADO: sin acciones, separado por canal igual que Pendiente (Moto/Uber/Retiro en
            columnas propias en PC) — así se puede repasar cada canal por separado. */}
        {section === 'finalizado' && (
          finalizados.length === 0
            ? <EmptyState dm={dm} icon={ClipboardList} text="Todavía no finalizaste ningún pedido." />
            : (
              <>
                <div className="relative mb-1">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
                    <Search size={16} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
                  </div>
                  <input value={finalizadoSearch} onChange={e => setFinalizadoSearch(e.target.value)}
                    placeholder="Buscar por producto, fecha (20/11), palabra, vendedor o medio de pago..."
                    className={`h-11 border rounded-xl pl-9 pr-3.5 w-full text-sm outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:ring-1 focus:ring-blue-100'}`} />
                </div>
                {finalizadoSearch.trim() && finalizadosFiltrados.length === 0 ? (
                  <EmptyState dm={dm} icon={Search} text="Ningún pedido finalizado coincide con la búsqueda." />
                ) : (
                <>
                <div className="space-y-6 lg:hidden">
                  <FinalizadoGrupo titulo="Moto" icon={Bike} list={finalizadosMoto} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Uber" icon={Car} list={finalizadosUber} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Retiro" icon={Store} list={finalizadosRetiro} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Correo" icon={Mail} list={finalizadosCorreo} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                </div>

                <div className="hidden lg:grid lg:grid-cols-2 xl:grid-cols-4 lg:gap-6 lg:items-start">
                  <FinalizadoGrupo titulo="Moto" icon={Bike} list={finalizadosMoto} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Uber" icon={Car} list={finalizadosUber} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Retiro" icon={Store} list={finalizadosRetiro} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                  <FinalizadoGrupo titulo="Correo" icon={Mail} list={finalizadosCorreo} dm={dm}
                    expandedId={expandedFinalizadoId} onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                </div>
                </>
                )}

                {/* Pedidos de antes de que existiera tipoEnvio — no es un canal real, solo aparece
                    si quedó alguno viejo colgado, para no perderlo. */}
                {finalizadosSinTipo.length > 0 && (
                  <div className="mt-6 space-y-3">
                    <span className={`text-[11px] font-black uppercase tracking-widest px-1 ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>Sin tipo ({finalizadosSinTipo.length})</span>
                    <div className="space-y-3 lg:space-y-0 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-3 lg:items-start">
                      {finalizadosSinTipo.map(p => (
                        <FinalizadoCard key={p.id} p={p} dm={dm} isExpanded={expandedFinalizadoId === p.id}
                          onToggleExpand={id => setExpandedFinalizadoId(cur => cur === id ? null : id)} onEliminar={handleEliminarPedido} onEditar={handleAbrirEditarVenta} />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )
        )}
      </div>

      {/* FAB nuevo pedido: fijo abajo a la derecha, al alcance del pulgar — solo en celular, en PC
          ese botón ya vive en el header (patrón de escritorio, no un FAB flotante). */}
      <button onClick={() => setShowNewPedidoForm(true)}
        className="lg:hidden fixed right-4 z-30 w-16 h-16 rounded-full bg-[#6366f1] hover:bg-[#2563eb] text-white shadow-2xl shadow-indigo-600/40 flex items-center justify-center transition-all active:scale-90"
        style={{ bottom: 'calc(1.5rem + env(safe-area-inset-bottom))' }} title="Nuevo pedido" aria-label="Nuevo pedido">
        <Plus size={28}/>
      </button>

      {toast && (
        <div className={`fixed bottom-24 left-1/2 -translate-x-1/2 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2.5 z-50 border max-w-[90vw] ${toast.type === 'error' ? 'bg-red-600/95 border-red-500 text-white' : 'bg-zinc-900/95 border-white/10 text-white'}`}>
          {toast.type === 'error' ? <XCircle size={16}/> : <CheckCircle size={16} className="text-emerald-400"/>}
          <span className="text-sm font-medium">{toast.message}</span>
        </div>
      )}

      {/* Modal: nuevo pedido */}
      {showNewPedidoForm && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => { setShowNewPedidoForm(false); setNewPedidoText(''); }}>
          <div onClick={e => e.stopPropagation()} className={sheetShellClass} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Nuevo pedido</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">Escribí el mensaje tal cual como llegó</p>
            </div>
            <div className="p-5 overflow-y-auto custom-scrollbar">
              <textarea
                autoFocus
                value={newPedidoText}
                onChange={e => setNewPedidoText(e.target.value)}
                placeholder="Pegá o escribí acá el mensaje del pedido..."
                className={`w-full min-h-[45vh] rounded-xl border p-3.5 text-base outline-none resize-y leading-relaxed ${dm ? 'bg-zinc-800/50 border-zinc-700/40 text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/40 focus:ring-1 focus:ring-indigo-500/10' : 'bg-zinc-50 border-zinc-200 text-zinc-900 placeholder-zinc-400 focus:border-indigo-400/50 focus:ring-1 focus:ring-indigo-300/10'}`}
              />
            </div>
            <div className="p-5 pt-3 border-t flex-shrink-0 flex flex-col lg:flex-row-reverse gap-2" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
              <button onClick={handleCrear} disabled={!newPedidoText.trim() || savingPedido}
                className="w-full lg:w-auto lg:px-8 h-14 rounded-xl font-black text-base bg-[#6366f1] hover:bg-[#2563eb] disabled:opacity-40 disabled:cursor-not-allowed text-white transition-all active:scale-[0.98] flex items-center justify-center gap-2">
                <Save size={18}/> Guardar pedido
              </button>
              <button onClick={() => { setShowNewPedidoForm(false); setNewPedidoText(''); }}
                className={`w-full lg:w-auto lg:px-6 h-11 lg:h-14 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200 lg:hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-700 lg:hover:bg-zinc-100'}`}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: motivo de cancelación */}
      {cancelTarget && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => { setCancelTarget(null); setCancelMotivo(''); }}>
          <div onClick={e => e.stopPropagation()} className={sheetShellClass} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Cancelar pedido</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">Contame por qué se cancela</p>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
              <p className={`text-sm rounded-xl border p-3 whitespace-pre-wrap ${dm ? 'border-white/[0.07] bg-white/[0.02] text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'}`}>
                {cancelTarget.mensaje}
              </p>
              <div className="flex flex-col gap-1.5">
                <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Motivo (opcional)</label>
                <input
                  autoFocus
                  value={cancelMotivo}
                  onChange={e => setCancelMotivo(e.target.value)}
                  placeholder="Ej: el cliente se arrepintió"
                  className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                />
              </div>
            </div>
            <div className="p-5 pt-3 border-t flex-shrink-0 flex flex-col lg:flex-row-reverse gap-2" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
              <button onClick={handleConfirmarCancelar}
                className="w-full lg:w-auto lg:px-8 h-14 rounded-xl font-black text-base bg-red-500 hover:bg-red-400 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-all active:scale-[0.98] flex items-center justify-center gap-2">
                <XCircle size={18}/> Confirmar cancelación
              </button>
              <button onClick={() => { setCancelTarget(null); setCancelMotivo(''); }}
                className={`w-full lg:w-auto lg:px-6 h-11 lg:h-14 rounded-xl font-bold text-sm transition-all ${dm ? 'text-zinc-400 hover:text-zinc-200 lg:hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-700 lg:hover:bg-zinc-100'}`}>
                Volver
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: borrar un pedido de Entregado (deja registro en pedidos_borrados) */}
      {borrarEntregadoTarget && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => { if (!savingBorrarEntregado) { setBorrarEntregadoTarget(null); setBorrarEntregadoMotivo(''); } }}>
          <div onClick={e => e.stopPropagation()} className={sheetShellClass} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Borrar pedido entregado</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">No se va a cargar la venta — queda anotado en el registro de borrados, no se puede deshacer</p>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
              <p className={`text-sm rounded-xl border p-3 whitespace-pre-wrap ${dm ? 'border-white/[0.07] bg-white/[0.02] text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'}`}>
                {borrarEntregadoTarget.mensaje}
              </p>
              <div className="flex flex-col gap-1.5">
                <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Motivo (opcional)</label>
                <input
                  autoFocus
                  value={borrarEntregadoMotivo}
                  onChange={e => setBorrarEntregadoMotivo(e.target.value)}
                  placeholder="Ej: pedido duplicado, error de carga..."
                  className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                />
              </div>
            </div>
            <div className="p-5 pt-3 border-t flex-shrink-0 flex flex-col lg:flex-row-reverse gap-2" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
              <button onClick={handleConfirmarBorrarEntregado} disabled={savingBorrarEntregado}
                className="w-full lg:w-auto lg:px-8 h-14 rounded-xl font-black text-base bg-red-500 hover:bg-red-400 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-all active:scale-[0.98] flex items-center justify-center gap-2">
                <Trash2 size={18}/> {savingBorrarEntregado ? 'Borrando...' : 'Confirmar borrado'}
              </button>
              <button onClick={() => { setBorrarEntregadoTarget(null); setBorrarEntregadoMotivo(''); }} disabled={savingBorrarEntregado}
                className={`w-full lg:w-auto lg:px-6 h-11 lg:h-14 rounded-xl font-bold text-sm transition-all disabled:opacity-40 ${dm ? 'text-zinc-400 hover:text-zinc-200 lg:hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-700 lg:hover:bg-zinc-100'}`}>
                Volver
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: cierre del pedido (formulario de venta) */}
      {finalizarTarget && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => { if (!savingFinalizar) cerrarFormularioVenta(); }}>
          <div onClick={e => e.stopPropagation()} className={sheetShellClassWide} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>{editandoVenta ? 'Editar venta' : 'Finalizar pedido'}</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">{editandoVenta
                ? 'Corregí lo que haga falta. Al guardar se deshace la venta anterior (vuelve el stock y la plata) y se carga esta en su lugar.'
                : 'Cargá los datos de la venta para cerrar el pedido'}</p>
              {editandoVenta && (
                <div className={`mt-2.5 rounded-xl border px-3 py-2 text-xs ${dm ? 'border-indigo-500/25 bg-indigo-500/[0.06] text-indigo-200' : 'border-indigo-200 bg-indigo-50 text-indigo-800'}`}>
                  <span className="font-bold">Movimiento de plata al guardar: </span>
                  {movimientoBilleteras.length === 0
                    ? 'ninguno, las billeteras quedan igual.'
                    : movimientoBilleteras.map((m, i) => (
                      <span key={m.billetera} className="font-semibold">
                        {i > 0 ? ' · ' : ''}{NOMBRE_BILLETERA[m.billetera] || m.billetera} {m.delta > 0 ? '+' : '−'}{formatMoney(Math.abs(m.delta))}
                      </span>
                    ))}
                </div>
              )}
            </div>
            <div className="p-5 space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-x-4 lg:gap-y-4 overflow-y-auto custom-scrollbar">
              <div className="lg:col-span-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Mensaje original del pedido</span>
                <p className={`text-sm rounded-xl border p-3 mt-1.5 whitespace-pre-wrap ${dm ? 'border-white/[0.07] bg-white/[0.02] text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'}`}>
                  {finalizarTarget.mensaje}
                </p>
              </div>

              {/* Control contra el total del pedido: es la red para no guardar una venta por un
                  número distinto al que pagó el cliente. Arriba de todo porque es lo que hay que
                  mirar antes de apretar Guardar. */}
              <div className={`lg:col-span-2 rounded-xl border p-3 ${
                finalizarTotalEsperado == null ? (dm ? 'border-white/[0.07] bg-white/[0.02]' : 'border-zinc-200 bg-zinc-50')
                  : finalizarCuadra ? (dm ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-emerald-200 bg-emerald-50')
                  : (dm ? 'border-amber-500/40 bg-amber-500/[0.06]' : 'border-amber-200 bg-amber-50')
              }`}>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-xs">
                    {finalizarTotalEsperado != null ? (
                      <>
                        <span className={dm ? 'text-zinc-400' : 'text-zinc-600'}>Según el pedido: </span>
                        <span className="font-bold">{formatMoney(finalizarTotalEsperado)}</span>
                        <span className={dm ? 'text-zinc-600' : 'text-zinc-400'}> · </span>
                        <span className={dm ? 'text-zinc-400' : 'text-zinc-600'}>cargando: </span>
                        <span className="font-bold">{formatMoney(finalizarTotalConEnvio)}</span>
                      </>
                    ) : (
                      <>
                        <span className={dm ? 'text-zinc-400' : 'text-zinc-600'}>Total que vas a cargar: </span>
                        <span className="font-bold">{formatMoney(finalizarTotalConEnvio)}</span>
                        <span className={`${dm ? 'text-zinc-500' : 'text-zinc-500'}`}> — este pedido no dice el total, revisalo con el mensaje</span>
                      </>
                    )}
                  </div>
                  {finalizarTotalEsperado != null && (
                    <span className={`text-xs font-black flex items-center gap-1 ${finalizarCuadra ? (dm ? 'text-emerald-400' : 'text-emerald-600') : (dm ? 'text-amber-400' : 'text-amber-600')}`}>
                      {finalizarCuadra ? <><CheckCircle size={13}/> Coincide</> : <>Diferencia de {formatMoney(Math.abs(finalizarDiferencia))} {finalizarDiferencia > 0 ? 'de más' : 'de menos'}</>}
                    </span>
                  )}
                </div>
                {finalizarCobroMoto != null && (
                  <p className={`text-xs mt-1.5 font-bold flex items-center gap-1 ${finalizarCuadraMoto ? (dm ? 'text-emerald-400' : 'text-emerald-600') : (dm ? 'text-rose-400' : 'text-rose-600')}`}>
                    {finalizarCuadraMoto ? <CheckCircle size={13}/> : <AlertTriangle size={13}/>}
                    La moto anotó que cobró {formatMoney(finalizarCobroMoto)}
                    {finalizarCuadraMoto ? ': coincide' : ` · estás cargando ${formatMoney(Math.abs(finalizarTotalConEnvio - finalizarCobroMoto))} de ${finalizarTotalConEnvio > finalizarCobroMoto ? 'más' : 'menos'}. Revisá los productos.`}
                  </p>
                )}
                {/* Qué llenó el sistema y qué quedó para revisar */}
                <p className={`text-[11px] mt-1.5 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>
                  {finalizarOrigen.items === 'bot' ? 'Se completó con los datos que cargó el bot.'
                    : finalizarOrigen.items === 'mensaje' ? 'Se completó leyendo el mensaje del pedido.'
                    : 'Este pedido no tenía datos para completar: cargalo a mano.'}
                  {finalizarOrigen.sinMatch > 0 && ` ${finalizarOrigen.sinMatch === 1 ? 'Un producto no se encontró' : `${finalizarOrigen.sinMatch} productos no se encontraron`} en el stock: elegilo a mano abajo.`}
                  {!finalizarOrigen.pago && finalizarTarget.medioPago === 'al recibir' && ' El cliente paga al recibir: elegí si fue efectivo o transferencia.'}
                  {finalizarOrigen.aliasAdivinado && ' El mensaje no dice a qué cuenta transfirió: se puso el alias que está activo en Agente IA, confirmalo.'}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Fecha de la venta</label>
                <input type="date" value={finalizarForm.fecha} onChange={e => setFinalizarForm({ ...finalizarForm, fecha: e.target.value })}
                  className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`} />
                <p className={`text-[11px] ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>Por defecto es hoy — cambiala solo si la venta es de otro día.</p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Tipo de cliente</label>
                <div className="relative">
                  <select value={finalizarForm.tipoCliente} onChange={e => setFinalizarForm({ ...finalizarForm, tipoCliente: e.target.value })}
                    className={`h-12 appearance-none w-full border rounded-xl px-3.5 pr-9 text-base outline-none cursor-pointer transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}>
                    {PEDIDO_TIPO_CLIENTE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                    <ChevronDown size={14} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
                  </div>
                </div>
                {finalizarCliente && (
                  <p className={`text-[11px] font-semibold ${(finalizarCliente.historial || finalizarCliente.motivo === 'nuevo_anuncio') ? (dm ? 'text-emerald-400' : 'text-emerald-600') : (dm ? 'text-amber-300' : 'text-amber-700')}`}>
                    {finalizarCliente.historial
                      ? `Auto · Ya compró ${finalizarCliente.historial.compras} ${finalizarCliente.historial.compras === 1 ? 'vez' : 'veces'} (la última como ${PEDIDO_TIPO_CLIENTE_LABELS[finalizarCliente.historial.ultimoTipo] || finalizarCliente.historial.ultimoTipo}).`
                      : finalizarCliente.motivo === 'nuevo_anuncio'
                        ? 'Auto · Cliente nuevo: no figura en compras anteriores y llegó por un anuncio.'
                        : finalizarCliente.motivo === 'nuevo_organico'
                          ? 'Auto · Cliente nuevo: no figura en ninguna compra desde septiembre y no llegó por un anuncio. Si ya compró antes, cambialo a Frecuente.'
                          : 'Cliente nuevo: no figura en compras anteriores. Elegí si llegó orgánico o por publicidad.'}
                  </p>
                )}
              </div>

              {/* Medio(s) de pago: arranca con uno solo, como siempre. "Dividir" suma otra línea con
                  su propio monto para cuando el cliente pagó parte por un lado y parte por otro
                  (ej. mitad transferencia, mitad efectivo, o mitad en un alias y mitad en otro). */}
              <div className="flex flex-col gap-2 lg:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
                    {finalizarPagosDivididos ? 'Medios de pago' : 'Medio de pago'}
                  </label>
                  {finalizarPagosDivididos && (
                    <span className={`text-[11px] font-bold ${Math.abs(finalizarPagosSuma - finalizarTotalConEnvio) < 1 ? (dm ? 'text-emerald-400' : 'text-emerald-600') : (dm ? 'text-red-400' : 'text-red-500')}`}>
                      {formatMoney(finalizarPagosSuma)} / {formatMoney(finalizarTotalConEnvio)}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  {finalizarPagos.map(pg => (
                    <div key={pg.uid} className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <select value={pg.medioPago} onChange={e => actualizarFinalizarPago(pg.uid, { medioPago: e.target.value })}
                          className={`h-12 appearance-none w-full border rounded-xl px-3.5 pr-9 text-base outline-none cursor-pointer transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}>
                          {PEDIDO_MEDIO_PAGO_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                          <ChevronDown size={14} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
                        </div>
                      </div>
                      {finalizarPagosDivididos && (
                        <div className="relative w-32 flex-shrink-0">
                          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"><span className={`text-sm font-medium ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>$</span></div>
                          <input type="number" inputMode="decimal" value={pg.monto} onChange={e => actualizarFinalizarPago(pg.uid, { monto: e.target.value })}
                            onWheel={e => e.target.blur()}
                            className={`h-12 border rounded-xl pl-6 pr-2 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                          />
                        </div>
                      )}
                      {finalizarPagos.length > 1 && (
                        <button type="button" onClick={() => quitarFinalizarPago(pg.uid)}
                          className={`p-2.5 -m-1 rounded-lg transition-colors active:scale-90 flex-shrink-0 ${dm ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
                          <Trash2 size={14}/>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <button type="button" onClick={agregarFinalizarPago}
                  className={`w-full h-10 rounded-xl font-bold text-xs border border-dashed transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 ${dm ? 'border-white/[0.15] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.3]' : 'border-zinc-300 text-zinc-500 hover:text-zinc-700 hover:border-zinc-400'}`}>
                  <Plus size={13}/> Dividir entre otro medio de pago
                </button>
                {finalizarPagosAliasFacturables > 1 && (
                  <p className="text-[11px] font-semibold text-red-400">Como máximo uno de los medios puede ser Alias 1 o Alias 2 — no se puede facturar dos veces la misma venta.</p>
                )}
              </div>

              <div className="flex flex-col gap-1.5 lg:col-span-2">
                <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Vendedor</label>
                <div className="relative">
                  <select value={finalizarForm.vendedor} onChange={e => setFinalizarForm({ ...finalizarForm, vendedor: e.target.value })}
                    className={`h-12 appearance-none w-full border rounded-xl px-3.5 pr-9 text-base outline-none cursor-pointer transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}>
                    {PEDIDO_VENDEDOR_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
                    <ChevronDown size={14} className={dm ? 'text-zinc-500' : 'text-zinc-400'} />
                  </div>
                </div>
              </div>

              {/* Productos: una o más líneas — "+ Agregar producto" suma otra cuando el pedido trae
                  más de una marca/producto junto. Cada línea se valida y descuenta stock por separado. */}
              <div className="flex flex-col gap-3 lg:col-span-2">
                {finalizarItems.map((it, idx) => {
                  const unidadesNum = parseInt(it.unidades) || 0;
                  const excedeStock = !!it.selectedProductItem && unidadesNum > 0 &&
                    (finalizarQtyPorItemId[it.selectedProductItem.itemId] || 0) > it.selectedProductItem.currentStock;
                  return (
                    <div key={it.uid} className={`p-3 rounded-xl border space-y-3 ${dm ? 'bg-white/[0.02] border-white/[0.06]' : 'bg-zinc-50 border-zinc-200'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`text-[10px] font-black uppercase tracking-widest ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>Producto {finalizarItems.length > 1 ? idx + 1 : ''}</span>
                          {/* "Auto" = lo puso el sistema leyendo el pedido; se apaga en cuanto lo tocás. */}
                          {it.auto && (
                            <span className={`text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-full ${dm ? 'bg-indigo-500/15 text-indigo-300' : 'bg-indigo-50 text-indigo-600'}`}>Auto</span>
                          )}
                          {!it.selectedProductItem && it.producto.trim() !== '' && (
                            <span className={`text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-full ${dm ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-700'}`}>Elegilo del stock</span>
                          )}
                        </div>
                        {finalizarItems.length > 1 && (
                          <button type="button" onClick={() => quitarFinalizarItem(it.uid)}
                            className={`p-1.5 -m-1 rounded-lg transition-colors active:scale-90 ${dm ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
                            <Trash2 size={14}/>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Busca en el stock real</label>
                        <ProductAutocomplete
                          dm={dm}
                          items={sellableItems}
                          value={it.producto}
                          selected={it.selectedProductItem}
                          onChange={text => {
                            const exact = sellableItems.find(si => si.label.toLowerCase() === text.trim().toLowerCase());
                            actualizarFinalizarItem(it.uid, { producto: text, selectedProductItem: exact || null });
                          }}
                          onSelect={item => actualizarFinalizarItem(it.uid, { producto: item.label, selectedProductItem: item })}
                        />
                      </div>

                      <div className="flex gap-1.5">
                        {TIPOS_LINEA.map(op => {
                          const activo = (it.tipo || 'normal') === op.valor;
                          return (
                            <button key={op.valor} type="button" onClick={() => actualizarFinalizarItem(it.uid, { tipo: op.valor })}
                              className={`flex-1 h-9 rounded-lg text-xs font-bold border transition-all active:scale-[0.97] ${activo
                                ? (op.valor === 'normal' ? (dm ? 'bg-white/[0.1] border-white/[0.15] text-zinc-100' : 'bg-zinc-800 border-zinc-800 text-white')
                                  : op.valor === 'falla' ? 'bg-red-500 border-red-500 text-white' : 'bg-orange-500 border-orange-500 text-white')
                                : (dm ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-500 hover:text-zinc-700')}`}>
                              {op.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Unidades</label>
                          <input type="number" inputMode="numeric" min="1" value={it.unidades} onChange={e => actualizarFinalizarItem(it.uid, { unidades: e.target.value })}
                            onWheel={e => e.target.blur()}
                            className={`h-12 border rounded-xl px-3.5 w-full text-base outline-none transition-all ${
                              excedeStock ? 'border-red-500/60' : (dm ? 'border-white/[0.07]' : 'border-zinc-200')
                            } ${dm ? 'bg-[#101010] text-zinc-100 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white text-zinc-900 focus:ring-1 focus:ring-blue-100'}`}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Precio unitario</label>
                          <div className="relative">
                            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none"><span className={`text-base font-medium ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>$</span></div>
                            <input type="number" inputMode="decimal" value={esPerdida(it) ? '' : it.precio} onChange={e => actualizarFinalizarItem(it.uid, { precio: e.target.value })}
                              disabled={esPerdida(it)} placeholder={esPerdida(it) ? 'no se cobra' : ''}
                              onWheel={e => e.target.blur()}
                              className={`h-12 border rounded-xl pl-8 pr-3.5 w-full text-base outline-none transition-all disabled:opacity-40 ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                            />
                          </div>
                        </div>
                      </div>
                      {excedeStock && (
                        <p className="text-xs font-semibold text-red-400">Solo hay {it.selectedProductItem.currentStock} en stock{finalizarQtyPorItemId[it.selectedProductItem.itemId] !== unidadesNum ? ' (contando lo que ya pediste de esto en otra línea)' : ''}</p>
                      )}
                      {esPerdida(it) && unidadesNum > 0 && it.selectedProductItem && (
                        <p className={`text-xs font-semibold ${it.tipo === 'falla' ? 'text-red-400' : 'text-orange-400'}`}>
                          {it.tipo === 'falla' ? 'Falla' : 'Robo'}: sale del stock pero no suma a la venta — pérdida de {formatMoney((it.selectedProductItem.costArs || 0) * unidadesNum)} al costo
                        </p>
                      )}
                      {!esPerdida(it) && it.precio !== '' && unidadesNum > 0 && (
                        <p className={`text-xs font-semibold ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>Total: {formatMoney((parseFloat(it.precio) || 0) * unidadesNum)}</p>
                      )}
                    </div>
                  );
                })}

                <button type="button" onClick={agregarFinalizarItem}
                  className={`w-full h-11 rounded-xl font-bold text-sm border border-dashed transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 ${dm ? 'border-white/[0.15] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.3]' : 'border-zinc-300 text-zinc-500 hover:text-zinc-700 hover:border-zinc-400'}`}>
                  <Plus size={15}/> Agregar producto
                </button>

                {finalizarItems.length > 1 && (
                  <div className={`flex justify-between items-center px-1 text-sm font-bold ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>
                    <span className="opacity-60 font-semibold">Total general</span>
                    <span>{formatMoney(finalizarTotalGeneral)}</span>
                  </div>
                )}
              </div>

              <div className={`p-3 rounded-lg border space-y-3 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-3 lg:col-span-2 ${dm ? 'bg-[#0D0D0D] border-[#1F1F1F]' : 'bg-zinc-50 border-zinc-200'}`}>
                <div className={`flex flex-col gap-1.5 ${finalizarEsMoto ? 'lg:col-span-2' : ''}`}>
                  <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
                    {finalizarEsMoto ? 'Envío (opcional)' : 'Envío cobrado (opcional)'}
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none"><span className={`text-base font-medium ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>$</span></div>
                    <input type="number" inputMode="decimal" value={finalizarForm.envioCliente} onChange={e => setFinalizarForm({ ...finalizarForm, envioCliente: e.target.value })}
                      onWheel={e => e.target.blur()}
                      className={`h-12 border rounded-xl pl-8 pr-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                    />
                  </div>
                </div>
                {finalizarEsMoto ? (
                  <p className={`text-[11px] lg:col-span-2 -mt-1 ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>
                    En moto se cobra y se paga lo mismo, así que este número va como cobrado y como costo.
                  </p>
                ) : (
                <div className="flex flex-col gap-1.5">
                  <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>Costo envío (opcional)</label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none"><span className={`text-base font-medium ${dm ? 'text-zinc-500' : 'text-zinc-400'}`}>$</span></div>
                    <input type="number" inputMode="decimal" value={finalizarForm.costoEnvio} onChange={e => setFinalizarForm({ ...finalizarForm, costoEnvio: e.target.value })}
                      onWheel={e => e.target.blur()}
                      className={`h-12 border rounded-xl pl-8 pr-3.5 w-full text-base outline-none transition-all ${dm ? 'bg-[#101010] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`}
                    />
                  </div>
                </div>
                )}

                {/* Envío seguro: sí/no. Es plata aparte del envío (la cobra el bot cuando el cliente
                    lo acepta), así que no se mezcla con el campo de arriba — se suma al total. */}
                <div className="flex flex-col gap-1.5 lg:col-span-2">
                  <label className={`text-xs font-semibold ${dm ? 'text-zinc-400' : 'text-zinc-600'}`}>
                    ¿Pagó envío seguro? ({formatMoney(ENVIO_SEGURO_PRECIO)})
                  </label>
                  <div className="flex gap-2">
                    {[{ v: true, t: 'Sí' }, { v: false, t: 'No' }].map(op => (
                      <button key={op.t} type="button" onClick={() => setFinalizarEnvioSeguro(op.v)}
                        className={`flex-1 h-12 rounded-xl font-bold text-base border transition-all active:scale-[0.98] ${
                          finalizarEnvioSeguro === op.v
                            ? 'bg-[#6366f1] border-[#6366f1] text-white'
                            : (dm ? 'bg-[#101010] border-white/[0.07] text-zinc-400' : 'bg-white border-zinc-200 text-zinc-500')
                        }`}>
                        {op.t}
                      </button>
                    ))}
                  </div>
                  {finalizarEnvioSeguro && (
                    <p className={`text-[11px] ${dm ? 'text-zinc-500' : 'text-zinc-500'}`}>
                      Se suman {formatMoney(ENVIO_SEGURO_PRECIO)} al envío cobrado: en total entran {formatMoney(finalizarEnvioCobrado)}.
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="p-5 pt-3 border-t flex-shrink-0 flex flex-col lg:flex-row-reverse gap-2" style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}>
              <button onClick={handleConfirmarFinalizar} disabled={!finalizarValido || savingFinalizar}
                className="w-full lg:w-auto lg:px-8 h-14 rounded-xl font-black text-base bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-all active:scale-[0.98] flex items-center justify-center gap-2">
                <CheckCircle size={18}/> {savingFinalizar ? 'Guardando...' : (editandoVenta ? 'Guardar cambios' : 'Guardar y finalizar')}
              </button>
              <button onClick={cerrarFormularioVenta} disabled={savingFinalizar}
                className={`w-full lg:w-auto lg:px-6 h-11 lg:h-14 rounded-xl font-bold text-sm transition-all disabled:opacity-40 ${dm ? 'text-zinc-400 hover:text-zinc-200 lg:hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-700 lg:hover:bg-zinc-100'}`}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: historial de cancelados */}
      {showCancelados && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => setShowCancelados(false)}>
          <div onClick={e => e.stopPropagation()} className={`${sheetShellClassWide} max-h-[88vh] lg:max-h-[80vh]`} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex items-center justify-between flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <div>
                <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Pedidos cancelados</h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">{cancelados.length} en total</p>
              </div>
              <button onClick={() => setShowCancelados(false)} className={`p-2.5 -m-1 rounded-lg transition-all active:scale-90 ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/10' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
                <XCircle size={20}/>
              </button>
            </div>
            <div className="p-4 space-y-3 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-3 lg:items-start overflow-y-auto custom-scrollbar" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
              {cancelados.length === 0 && <div className="p-8 text-center text-sm font-medium opacity-40 italic lg:col-span-2">No hay pedidos cancelados.</div>}
              {cancelados.map(p => (
                <div key={p.id} className={`rounded-xl border p-3.5 transition-colors ${dm ? 'border-white/[0.07] bg-white/[0.02] lg:hover:border-white/[0.14]' : 'border-zinc-200 bg-zinc-50 lg:hover:border-zinc-300'}`}>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <span className="text-[10px] font-bold text-zinc-500">{safeDateStr(p.canceladoAt, { day: '2-digit', month: 'short' })} · {safeTimeStr(p.canceladoAt)}</span>
                    <button onClick={() => handleEliminarPedido(p)} title="Borrar para siempre"
                      className={`p-1.5 -m-1 rounded-lg transition-colors active:scale-90 ${dm ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
                      <Trash2 size={14}/>
                    </button>
                  </div>
                  <p className={`text-sm whitespace-pre-wrap ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>{p.mensaje}</p>
                  <div className={`mt-2 text-xs rounded-lg px-2.5 py-1.5 inline-block ${dm ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-600'}`}>
                    Motivo: {p.motivoCancelacion || 'Sin especificar'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: registro de pedidos borrados desde Entregado — solo lectura, no hay forma de
          borrar entradas de acá (es justamente el rastro de lo que se borró en otro lado). */}
      {showBorrados && (
        <div className={sheetOverlayClass}
          style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }}
          onClick={() => setShowBorrados(false)}>
          <div onClick={e => e.stopPropagation()} className={`${sheetShellClassWide} max-h-[88vh] lg:max-h-[80vh]`} style={sheetShellStyle}>
            {sheetHandle}
            <div className={`px-5 pb-4 border-b flex items-center justify-between flex-shrink-0 ${dm ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
              <div>
                <h3 className={`font-bold text-base ${dm ? 'text-zinc-100' : 'text-zinc-900'}`}>Registro de borrados</h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">{pedidosBorrados.length} en total · pedidos de Entregado que se borraron sin cargar la venta</p>
              </div>
              <button onClick={() => setShowBorrados(false)} className={`p-2.5 -m-1 rounded-lg transition-all active:scale-90 ${dm ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/10' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
                <XCircle size={20}/>
              </button>
            </div>
            <div className="p-4 space-y-3 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-3 lg:items-start overflow-y-auto custom-scrollbar" style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}>
              {pedidosBorrados.length === 0 && <div className="p-8 text-center text-sm font-medium opacity-40 italic lg:col-span-2">No hay pedidos borrados.</div>}
              {pedidosBorrados.map(p => (
                <div key={p.id} className={`rounded-xl border p-3.5 ${dm ? 'border-white/[0.07] bg-white/[0.02]' : 'border-zinc-200 bg-zinc-50'}`}>
                  <span className="text-[10px] font-bold text-zinc-500">{safeDateStr(p.borradoAt, { day: '2-digit', month: 'short' })} · {safeTimeStr(p.borradoAt)}</span>
                  <p className={`text-sm whitespace-pre-wrap mt-1.5 ${dm ? 'text-zinc-300' : 'text-zinc-700'}`}>{p.mensaje}</p>
                  <div className={`mt-2 text-xs rounded-lg px-2.5 py-1.5 inline-block ${dm ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-600'}`}>
                    Motivo: {p.motivoBorrado || 'Sin especificar'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <FacturaModal dm={dm} prompt={facturaPrompt} step={facturaStep} resultado={facturaResultado}
        onNo={handleFacturaNo} onSiPrimero={handleFacturaSiPrimero} onVolver={handleFacturaVolver}
        onConfirmarEmision={handleFacturaConfirmarEmision} onCerrar={handleFacturaCerrar} />
    </div>
  );
}
