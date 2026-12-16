import React, { useState, useEffect, useMemo, useRef, useId, useCallback } from 'react';
import {
  Plus, Trash2, Save, TrendingUp, TrendingDown, Info, DollarSign, Package, UserCircle,
  ShoppingCart, Wallet, Activity, LogOut, Moon, Sun, AlertTriangle, Calendar, Award, FolderOpen, ChevronRight, ChevronDown, ChevronUp, ChevronLeft, Box, Users, BarChart3, CheckCircle, Clock, Settings, Truck, Home, Percent, Flame, WifiOff, Download, XCircle, Search, ArrowUpDown, Star, Copy, Sparkles, Send, Minimize2, RotateCcw, Target, RefreshCw, Receipt, Minus, ArrowDownLeft, ArrowUpRight, Landmark, CreditCard, ArrowLeftRight, Pencil, Check, ClipboardList, GripVertical,
  UserCog, HandCoins, CalendarClock, History, Bike, Eye, EyeOff, Bot, ScanBarcode
} from 'lucide-react';

import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Bar, ComposedChart, Line, ReferenceLine, Cell } from 'recharts';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link } from 'react-router-dom';
import { DndContext, pointerWithin, rectIntersection, closestCenter, getFirstCollision, PointerSensor, TouchSensor, useSensor, useSensors, DragOverlay, useDroppable } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, rectSortingStrategy, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS as DndCSS } from '@dnd-kit/utilities';

import ProjectionChart from './ProjectionChart';
import BotEstadisticas from './BotEstadisticas';
import MetricasBotInicio from './inicio/MetricasBotInicio';
import AnunciosWhatsApp from './metaads/AnunciosWhatsApp';
import MetricSlider from './MetricSlider';
import { buildDailySeries, buildRatioSeries, computeProjection, PROJECTION_CUTOFF_DATE } from './projectionEngine';
import { REPARTIDORES, repartidorConfig, repartidorDe } from './reparto/repartidores';
import { useCodigosBarra, registrarCodigoBarra } from './escaneo/datos';

import { initializeApp } from "firebase/app";
import {
  initializeFirestore, collection, addDoc, deleteDoc, doc, updateDoc, setDoc,
  onSnapshot, query, orderBy, where, getDocs, deleteField, runTransaction, increment, writeBatch,
  persistentLocalCache, persistentMultipleTabManager
} from 'firebase/firestore';
import { useBilleteras, nombreBilletera, billeteraDeMedio, billeteraDeMedioEn, aliasDeBilletera, guardarBilletera, NOMBRE_ALIAS, ALIASES, BILLETERAS_CON_ALIAS } from './billeteras';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

let db;
try {
  const app = initializeApp(firebaseConfig);
  db = initializeFirestore(app, {
    experimentalForceLongPolling: true,
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (error) {
  console.error("Error inicializando Firebase:", error);
}

// --- UTILIDADES ---
const formatMoney = (val) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(val || 0);
const formatUsd = (val) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(val || 0);
const formatCompact = (val) => new Intl.NumberFormat('es-AR', { notation: "compact", compactDisplay: "short", maximumFractionDigits: 1 }).format(val || 0);
const formatPercent = (val) => new Intl.NumberFormat('es-AR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format((val || 0) / 100);
// Nombre de cada billetera: se edita desde Gastos y se guarda en settings/billeteras (ver billeteras.js).
const accountLabel = (acc) => nombreBilletera(acc);
// Cuentas en dólares (vs. el resto, que son en pesos). Se usa para detectar transferencias
// que en realidad son una compra/venta de dólares y requieren cotización.
const FOREIGN_ACCOUNTS = ['USD', 'USDT'];
const isForeignAcc = (acc) => FOREIGN_ACCOUNTS.includes(acc);
const formatByAcc = (acc, val) => isForeignAcc(acc) ? formatUsd(val) : formatMoney(val);
const BATCH_CATEGORIES = ['THC', 'APPLE', 'PERFUMES', 'NICOTINA'];

// Clave del panel de Gestión 028 — la única pantalla donde están los números del negocio (ventas,
// ganancias, billeteras, deudas, sueldos). Antes era la clave 1717 guardada bajo '028_user', la
// MISMA que pedían Agente IA, Pedidos y Reparto: quien entraba a cualquiera de esas
// pantallas quedaba habilitado acá también con solo escribir la dirección del panel. Ahora esas
// pantallas no piden nada (las usa el depósito y los repartidores desde el celular) y esta guarda
// su permiso aparte, bajo su propia llave: nada de lo que se toque allá abre esto. La llave es
// distinta a la anterior a propósito — los celulares que ya tenían '028_user' guardado de antes no
// heredan el acceso y tienen que escribir la clave nueva.
const ADMIN_AUTH_KEY = '028_admin';
const ADMIN_AUTH_PWD = '171728';

// --- COMPROBANTES DE PAGO (pestaña propia) ---
// Cada pedido que carga el bot guarda el comprobante que mandó el cliente: los datos que informó
// (número, monto, a nombre de quién) en pedido.comprobante, y la foto o PDF en pedido.comprobanteImagen
// —el backend la copia a Storage y la sirve por la Cloud Function serveComprobante, así que el link no
// vence—. En /pedidos se ve uno por uno y solo mientras el pedido sigue en pantalla; esta pestaña los
// junta todos, mes por mes, para poder controlarlos y bajarlos sin sacar capturas.
const CUENTA_COBRO_LABELS = {
  alias1: 'Galicia · Lucio Bunge (Alias 1)',
  alias2: 'Galicia · Marcos Agustín Gieco (Alias 2)',
  alias3: 'Tame Lake (Alias 3)',
  alias4: 'LB Finanzas · Lucio Bunge (Alias 4)',
};
// Lo que el navegador puede mostrar con <img>. Un PDF (o una foto de iPhone en HEIC) se abre aparte.
const COMPROBANTE_IMAGEN_WEB = ['image/jpeg', 'image/png', 'image/webp'];
const COMPROBANTE_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' };
// Un pedido entra en la pestaña si tiene la foto guardada o si el cliente informó algún dato del
// comprobante. Los pedidos en efectivo y los cargados a mano no tienen nada de esto y quedan afuera.
const tieneComprobante = (p) => !!(p?.comprobanteImagen || (p?.comprobante && (p.comprobante.numero || p.comprobante.monto || p.comprobante.nombre)));
// El monto informado lo escribe el cliente, así que puede llegar como número o como texto
// ("$52.000", "52000 pesos"). Se intenta leer como número para poder sumarlo; si no se puede, se
// muestra tal cual vino y no suma.
const montoInformadoDe = (p) => {
  const m = p?.comprobante?.monto;
  if (typeof m === 'number') return Number.isFinite(m) ? m : null;
  if (!m) return null;
  const limpio = String(m).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  const n = parseFloat(limpio);
  return Number.isFinite(n) ? n : null;
};
const nombreArchivoComprobante = (p) => {
  const fecha = (p.createdAt || '').slice(0, 10) || 'sin-fecha';
  const quien = String(p.cliente || p.telefono || p.id).replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 40);
  const nro = p.comprobante?.numero ? `-${String(p.comprobante.numero).replace(/[^\w-]/g, '')}` : '';
  return `${fecha}-${quien}${nro}.${COMPROBANTE_EXT[p.comprobanteImagen?.contentType] || 'jpg'}`;
};

// Excel de los comprobantes que se están viendo (respeta el mes y el día elegidos). xlsx y jszip se
// importan recién acá, cuando se toca el botón: son librerías pesadas y no tienen por qué estar en
// el paquete que se descarga al abrir el panel.
async function exportarComprobantesExcel(lista) {
  const XLSX = await import('xlsx');
  const filas = lista.map((p) => ({
    'Fecha': (p.createdAt || '').slice(0, 10),
    'Hora': p.createdAt ? new Date(p.createdAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '',
    'Cliente': p.cliente || '',
    'Teléfono': p.telefono || '',
    'N° de comprobante': p.comprobante?.numero || '',
    'A nombre de': p.comprobante?.nombre || '',
    'Monto informado': montoInformadoDe(p) ?? (p.comprobante?.monto || ''),
    'Total del pedido': p.total != null ? p.total : '',
    'Cuenta que cobró': CUENTA_COBRO_LABELS[p.cuentaCobro] || p.cuentaCobro || '',
    'Tipo de envío': p.tipoEnvio || '',
    'Estado del pedido': p.estado || '',
    'Link al comprobante': p.comprobanteImagen?.url || '',
  }));
  const ws = XLSX.utils.json_to_sheet(filas);
  ws['!cols'] = [{ wch: 11 }, { wch: 7 }, { wch: 26 }, { wch: 16 }, { wch: 20 }, { wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 28 }, { wch: 14 }, { wch: 14 }, { wch: 70 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Comprobantes');
  XLSX.writeFile(wb, `comprobantes-028-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ZIP con las fotos/PDF de los comprobantes que se están viendo. Devuelve cuántas entraron y
// cuántas fallaron; si no entró ninguna, avisa para arriba con un error (el que llama lo explica).
async function descargarComprobantesZIP(lista) {
  const { default: JSZip } = await import('jszip');
  const conFoto = lista.filter((p) => p.comprobanteImagen?.url);
  if (conFoto.length === 0) throw new Error('ninguno de estos comprobantes tiene la foto guardada');
  const zip = new JSZip();
  let guardados = 0;
  await Promise.all(conFoto.map(async (p) => {
    try {
      const res = await fetch(p.comprobanteImagen.url);
      if (!res.ok) return;
      zip.file(nombreArchivoComprobante(p), await res.blob());
      guardados++;
    } catch { /* si falla uno, el ZIP sigue con el resto */ }
  }));
  if (guardados === 0) throw new Error('el navegador no pudo bajar las fotos');
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `comprobantes-028-${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { guardados, fallados: conFoto.length - guardados };
}

// Fecha desde la que el gasto diario de Meta Ads se descuenta automáticamente de la billetera LEMON
// como un Gasto más (ver sync de Meta Ads → Gastos). No es retroactivo a propósito: el historial y
// el saldo de Lemon anteriores a esta fecha no se tocan.
const META_ADS_AUTO_EXPENSE_CUTOFF_DATE = '2026-08-19';
const toDateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// --- TARJETAS DE INICIO: metadata + orden por defecto (editable en "Personalizar Inicio") ---
const HOME_CARD_META = {
  facturacion:       { title: 'Facturación',          sector: 'sector1' },
  gananciaBruta:      { title: 'Ganancia Bruta',        sector: 'sector1' },
  gananciaNeta:       { title: 'Ganancia Neta',         sector: 'sector1' },
  gananciaEnvio:      { title: 'Ganancia Envío',        sector: 'sector1' },
  gastosTotales:      { title: 'Gastos Totales',        sector: 'sector1' },
  gastosEmpresa:      { title: 'Gastos Empresa',        sector: 'sector1' },
  gastoMetaAds:       { title: 'Gasto Meta Ads',        sector: 'sector1' },
  inversion:          { title: 'Inversión',             sector: 'sector1' },
  productosFallados:  { title: 'Productos Fallados',    sector: 'sector1' },
  productosRobados:   { title: 'Productos Robados',     sector: 'sector1' },
  promedioVentas:     { title: 'Promedio de Ventas',    sector: 'sector1' },
  productosVendidos:  { title: 'Productos Vendidos',    sector: 'sector1' },
  pedidosTotales:     { title: 'Pedidos',               sector: 'sector1' },
  ticketPromedio:     { title: 'Ticket Promedio',       sector: 'sector1' },
  precioPorUnidad:    { title: 'Precio por Unidad',     sector: 'sector1' },
  clientesNuevos:     { title: 'Clientes Nuevos',       sector: 'sector2' },
  clientesOrganicos:  { title: 'Clientes Orgánicos',    sector: 'sector2' },
  clientesPorAds:     { title: 'Clientes por Ads',      sector: 'sector2' },
  clientesFijosAds:   { title: 'Clientes Fijos Ads',    sector: 'sector2' },
  ventasRevendedor:   { title: 'Ventas Revendedor',     sector: 'sector2' },
  alias1:             { title: 'Alias 1',               sector: 'sector3' },
  alias2:             { title: 'Alias 2',               sector: 'sector3' },
  alias3:             { title: 'Alias 3',               sector: 'sector3' },
  alias4:             { title: 'Alias 4',               sector: 'sector3' },
  efectivo:           { title: 'Efectivo',              sector: 'sector3' },
  inversionActiva:    { title: 'Inversión Activa',      sector: 'sector3' },
};

const DEFAULT_HOME_CARD_ORDER = {
  sector1: ['facturacion','gananciaBruta','gananciaNeta','gananciaEnvio','gastosTotales','gastosEmpresa','gastoMetaAds','inversion','productosFallados','productosRobados','promedioVentas','productosVendidos','pedidosTotales','ticketPromedio','precioPorUnidad'],
  sector2: ['clientesNuevos','clientesOrganicos','clientesPorAds','clientesFijosAds','ventasRevendedor'],
  sector3: ['alias1','alias2','alias3','alias4','efectivo','inversionActiva'],
};

// Valores por defecto de las secciones de Inicio (nombre + orden). El usuario puede crear,
// renombrar y (si están vacías) borrar secciones desde el modo Editar — homeSectorOrder y
// homeSectorLabels son estado persistido, esto es solo el punto de partida / lo que devuelve
// "Restablecer orden".
const DEFAULT_HOME_SECTOR_LABELS = { sector1: 'Plata', sector2: 'Clientes', sector3: 'Cuentas' };
const DEFAULT_HOME_SECTOR_ORDER = ['sector1', 'sector2', 'sector3'];
// Lo que hay en cada sección de fábrica, debajo de su nombre. Si el usuario la renombra, no se muestra
// (ya no se sabe qué puso adentro).
const DEFAULT_HOME_SECTOR_DESCRIPTIONS = {
  sector1: 'Lo que entró, lo que se gastó y lo que quedó en el período.',
  sector2: 'Quiénes compraron y de dónde llegaron.',
  sector3: 'Cuánto entró por cada cuenta y lo que vale el stock.',
};
// Bloques grandes de Inicio (a diferencia de las tarjetas chicas de arriba, que ya se podían
// reordenar): también se pueden arrastrar entre sí en modo Editar, pero en su propia lista aparte
// — no se mezclan con las tarjetas chicas ni entre secciones, son dos sistemas de arrastre
// independientes (así lo pidió el usuario, para no terminar con un gráfico ancho metido adentro
// de la grilla de tarjetas).
const HOME_BLOCK_META = {
  evolucion:      { label: 'Evolución del Período' },
  botWhatsapp:    { label: 'Bot de WhatsApp' },
  equipoClientes: { label: 'Equipo, Nuevos Clientes y Último Costo' },
  topProductos:   { label: 'Top Productos' },
  fallosRobos:    { label: 'Fallas y Robos' },
  cotizaciones:   { label: 'Cotización del Dólar' },
};
const DEFAULT_HOME_BLOCK_ORDER = ['evolucion', 'botWhatsapp', 'equipoClientes', 'topProductos', 'fallosRobos', 'cotizaciones'];
// Las 7 casas que devuelve DolarApi.com — todas seleccionables en el bloque de Inicio.
const COTIZACIONES_DISPLAY = [
  { key: 'oficial',          label: 'Oficial',      color: '#22c55e' },
  { key: 'blue',             label: 'Blue',         color: '#3b82f6' },
  { key: 'bolsa',            label: 'MEP (Bolsa)',  color: '#38bdf8' },
  { key: 'contadoconliqui',  label: 'CCL',          color: '#a78bfa' },
  { key: 'tarjeta',          label: 'Tarjeta',      color: '#f472b6' },
  { key: 'mayorista',        label: 'Mayorista',    color: '#84cc16' },
  { key: 'cripto',           label: 'Cripto',       color: '#f59e0b' },
];
// Config de activación del arrastre, como constante estable (no un literal inline dentro del
// componente, para que useSensor/useSensors de dnd-kit no la recreen en cada render). Activa por
// distancia, no por tiempo: apenas se mueve el dedo/mouse un poquito (para no confundir un click
// con un arrastre) la tarjeta ya se puede mover, sin esperar ningún "mantener apretado".
const HOME_DND_ACTIVATION_CONSTRAINT = { distance: 4 };

// Zona de una sección de Inicio en modo edición: envuelve la grilla con useDroppable(id=sectorKey)
// para que, si la sección queda vacía (recién creada, o le sacaste todas las tarjetas), siga
// siendo un destino válido donde soltar una tarjeta — si no, sin ninguna tarjeta adentro no hay
// nada registrado como droppable ahí y sería imposible arrastrar algo hacia esa sección.
const HomeSectorDropZone = ({ id, darkMode, isEmpty, children }) => {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef}>
      {isEmpty ? (
        <div className={`flex items-center justify-center h-14 rounded-2xl border-2 border-dashed text-[11px] font-semibold transition-colors ${
          isOver
            ? (darkMode ? 'border-indigo-400 text-indigo-300 bg-indigo-500/10' : 'border-indigo-400 text-indigo-500 bg-indigo-50')
            : (darkMode ? 'border-white/10 text-zinc-600' : 'border-zinc-200 text-zinc-400')
        }`}>
          Arrastrá una tarjeta acá
        </div>
      ) : children}
    </div>
  );
};

// Día calendario LOCAL (no UTC) de una fecha con hora — "sales"/"pedidos" guardan la hora real en
// que se cargó/entregó, así que algo cerrado de noche en Argentina (UTC-3) cae en el día calendario
// SIGUIENTE si se lee con .toISOString()/.slice(0,10) (que es UTC). Usar esto en vez de esa técnica
// en cualquier agrupado "por día" evita que esas cargas nocturnas terminen contadas en el día que no
// es — y mantiene el resultado igual al de "Período de Análisis", que sí compara el instante real
// contra el día local.
const localDayKey = (dateLike) => {
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const safeDateStr = (dateStr, options) => {
  if (!dateStr) return 'Sin fecha';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'Fecha inv.';
  return d.toLocaleDateString(undefined, options);
};

const safeDateTime = (dateStr) => {
  if (!dateStr) return 0;
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? 0 : d.getTime();
};

const safeTimeStr = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};

const PAYMENT_METHOD_LABELS = { alias1: 'Alias 1', alias2: 'Alias 2', alias3: 'Alias 3', alias4: 'Alias 4', efectivo: 'Efectivo', mixto: 'Pago mixto' };
const PAYMENT_METHOD_OPTIONS = [
  { value: '', label: 'Sin especificar' },
  { value: 'alias1', label: 'Alias 1' },
  { value: 'alias2', label: 'Alias 2' },
  { value: 'alias3', label: 'Alias 3' },
  { value: 'alias4', label: 'Alias 4' },
  { value: 'efectivo', label: 'Efectivo' },
];

const normalizeConsignmentDateInput = (dateStr) => {
  const raw = String(dateStr || '').trim();
  if (!raw) return '';

  const slash = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (slash) {
    const [, d, m, y] = slash;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }

  return raw;
};

const formatConsignmentDueDate = (dateStr) => {
  const normalized = normalizeConsignmentDateInput(dateStr);
  const iso = String(normalized || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return normalized || 'Sin fecha';
};

const formatConsignmentDueDateShort = (dateStr) => {
  const normalized = normalizeConsignmentDateInput(dateStr);
  const iso = String(normalized || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!iso) return normalized || 'Sin límite';

  const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12, 0, 0);
  return date.toLocaleDateString('es-AR', { day: '2-digit', month: 'short' }).replace('.', '');
};

const exportToCSV = (filename, rows) => {
  const csvContent = "data:text/csv;charset=utf-8," + rows.map(e => e.map(item => `"${String(item).replace(/"/g, '""')}"`).join(",")).join("\n");
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

const getTodayDate = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

// Muestra un "YYYY-MM-DD" plano (tal cual lo da un <input type="date">, ej. nextPaymentDate de
// Equipo 028) sin el corrimiento de un día que da pasarlo directo a new Date()/safeDateStr — un
// string date-only se interpreta en UTC, y en Argentina (UTC-3) eso puede mostrar el día anterior.
const formatLocalDateStr = (dateStr, options) => {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  const date = new Date(y, m - 1, d, 12, 0, 0);
  if (isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, options);
};

const getPreviousDayStr = (dateStr) => {
  const [y, m, d] = dateStr.split('-');
  const date = new Date(y, m - 1, d, 12, 0, 0);
  date.setDate(date.getDate() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// --- NORMALIZADOR DE VENDEDORES ---
const normalizeSellerName = (name) => {
  if (!name) return "028 Import";
  const lower = name.toLowerCase().trim();
  if (lower === "marcos" || lower === "028import" || lower === "028 import") return "028 Import";
  if (lower === "b" || lower === "buono") return "Buono";
  if (lower === "d" || lower === "delfina") return "Delfina";
  if (lower === "j" || lower === "jero" || lower === "jeronimo") return "Jeronimo";
  if (lower === "ba" || lower === "bautista") return "Bautista";
  return name;
};


const PRODUCT_GROUPS = [
  { name: 'Elfbar BC Pro',   keywords: ['elfbar bc pro', 'elfbar bcpro', 'elfbar bc'] },
  { name: 'Elfbar Duke',     keywords: ['elfbar duke'] },
  { name: 'Elfbar Te',       keywords: ['elfbar te'] },
  { name: 'Elfbar EB Create', keywords: ['elfbar eb create', 'elfbar ebcreate', 'elfbar eb'] },
  { name: 'Elfbar Ice',      keywords: ['elfbar ice'] },
  { name: 'Elfbar',          keywords: ['elfbar'] },
  { name: 'Blow Real Honey', keywords: ['blow'] },
  { name: 'Sumo',            keywords: ['sumo'] },
  { name: 'Phenom',          keywords: ['phenom'] },
  { name: 'Strike',          keywords: ['strike'] },
  { name: 'Dozo',            keywords: ['dozo'] },
  { name: 'Ignite V400',     keywords: ['ignite v4', 'v400'] },
];

// El rango de tildes va escrito con codigos de escape (no con el caracter de tilde pegado
// directo en el codigo, como estaba antes): son caracteres de teclado normales, asi que un
// formateador automatico o un copiar/pegar entre editores no los puede corromper en silencio.
// Misma tecnica que ya usan normalizeText (Ventas) y normalizeStockString (Conciliador de
// Stock), mas abajo en este mismo archivo.
const stripAccents = (str) => str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const normalizeProductName = (name) => {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const group = PRODUCT_GROUPS.find(g => g.keywords.some(kw => lower.includes(kw)));
  if (group) return group.name;
  // Unifica variantes que solo difieren en tilde, mayúscula o un plural simple (ej: Cápsulas / capsula / Cápsula)
  let key = stripAccents(lower).replace(/\s+/g, ' ').trim();
  if (key.length > 3 && key.endsWith('es')) key = key.slice(0, -2);
  else if (key.length > 3 && key.endsWith('s')) key = key.slice(0, -1);
  if (!key) return trimmed;
  return key.charAt(0).toUpperCase() + key.slice(1);
};

// --- EQUIPO 028 (pagos a empleados) ---
// Tipo de pago de cada empleado: 'salario' (sueldo fijo mensual, ej. Gieco), 'comision' (solo gana
// por comisión de ventas, ej. Delfina) o 'mixto' (sueldo + comisión, ej. Bautista y Jeronimo).
// 'motomensajeria' es distinto a los otros tres: no devenga sueldo ni comisión sobre ventas, se le
// debe un monto puntual por cada entrega (ver MotoPagosPanel) — se excluye a propósito de
// teamSummary y nunca pasa por TeamMemberCard, solo se identifica acá para el nombre que se muestra.
const TEAM_PAYMENT_TYPE_LABELS = { salario: 'Sueldo fijo', comision: 'Comisión', mixto: 'Sueldo + Comisión', motomensajeria: 'Motomensajería · por entrega' };
const TEAM_DEFAULT_MEMBERS = [
  { name: 'Bautista', paymentType: 'mixto' },
  { name: 'Jeronimo', paymentType: 'mixto' },
  { name: 'Delfina',  paymentType: 'comision' },
  { name: 'Gieco',    paymentType: 'salario' },
];
// Mismos porcentajes de comisión que ya se usan en "Rendimiento del Equipo" (Inicio) para calcular
// cuánto le corresponde a cada uno sobre lo que vendió — acá se usan para saber cuánto se le debe
// de comisión en Equipo 028, en vez de depender de un saldo cargado a mano. Si un empleado no está
// acá (nombre no coincide con ninguna venta), su comisión pendiente sigue siendo un saldo manual.
const TEAM_COMMISSION_RATES = { Delfina: 0.06, Jeronimo: 0.05, Bautista: 0.05 };
// Cuántos meses (inclusive el actual) pasaron desde que un empleado empieza a devengar sueldo —
// ej. si arrancó en julio y hoy es agosto, son 2 meses ya "abiertos" (cada mes que arranca genera
// la obligación completa del sueldo de ese mes, no se prorratea por día).
const monthsElapsedInclusive = (startDateStr) => {
  if (!startDateStr) return 0;
  const [sy, sm] = startDateStr.split('-').map(Number);
  if (!sy || !sm) return 0;
  const today = new Date();
  const diff = (today.getFullYear() * 12 + (today.getMonth() + 1)) - (sy * 12 + sm) + 1;
  return Math.max(0, diff);
};

const isNewClientStatus = (value) => {
  if (value === true) return true;
  const normalized = String(value ?? '').trim().toLowerCase();
  return ['si', 'nuevo', 'nuevo - organico', 'nuevo - orgánico', 'nuevo - publicidad'].includes(normalized);
};

const getClientStatusLabel = (value) => {
  if (value === true || String(value ?? '').trim().toLowerCase() === 'si') return 'Nuevo - Orgánico';
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'nuevo - publicidad') return 'Nuevo - Publicidad';
  if (normalized === 'clientes - publicidad') return 'Clientes - Publicidad';
  if (normalized === 'nuevo - organico' || normalized === 'nuevo - orgánico' || normalized == 'nuevo') return 'Nuevo - Orgánico';
  if (normalized === 'revendedor') return 'Revendedor';
  if (normalized === 'dropdeal') return 'Dropdeal';
  return 'Frecuente';
};

const getClientSearchLabel = (value) => {
  const label = getClientStatusLabel(value);
  if (label === 'Nuevo - Publicidad') return 'cliente nuevo publicidad primera compra ads anuncios';
  if (label === 'Clientes - Publicidad') return 'cliente fijo publicidad recurrente ads anuncios';
  if (label === 'Nuevo - Orgánico') return 'cliente nuevo organico orgánico primera compra';
  if (label === 'Revendedor') return 'cliente revendedor distribuidor mayorista reventa';
  if (label === 'Dropdeal') return 'cliente dropdeal marketplace';
  return 'cliente frecuente recurrente';
};

// --- COMPONENTES UI ---
const Card = ({ children, className = '', darkMode }) => (
  <div className={`rounded-2xl transition-colors duration-200 ${
    darkMode ? 'bg-[#0E0E0E] text-zinc-100' : 'bg-white text-zinc-900'
  } ${className}`}>
    {children}
  </div>
);

const MetricCard = ({ title, value, subtitle, icon: Icon, trend, color = 'zinc', darkMode }) => {
  const colorStyles = {
    blue: darkMode ? 'bg-blue-900/10 hover:bg-blue-900/20' : 'bg-blue-50/80 hover:bg-blue-100/50',
    emerald: darkMode ? 'bg-emerald-900/10 hover:bg-emerald-900/20' : 'bg-emerald-50/80 hover:bg-emerald-100/50',
    rose: darkMode ? 'bg-rose-900/10 hover:bg-rose-900/20' : 'bg-rose-50/80 hover:bg-rose-100/50',
    amber: darkMode ? 'bg-amber-900/10 hover:bg-amber-900/20' : 'bg-amber-50/80 hover:bg-amber-100/50',
    violet: darkMode ? 'bg-violet-900/10 hover:bg-violet-900/20' : 'bg-violet-50/80 hover:bg-violet-100/50',
    indigo: darkMode ? 'bg-indigo-900/10 hover:bg-indigo-900/20' : 'bg-indigo-50/80 hover:bg-indigo-100/50',
    zinc: darkMode ? 'bg-[#0E0E0E]' : 'bg-white',
  };

  const iconColors = {
    blue: darkMode ? 'text-blue-400 bg-blue-500/20' : 'text-blue-600 bg-blue-200/50',
    emerald: darkMode ? 'text-emerald-400 bg-emerald-500/20' : 'text-emerald-700 bg-emerald-200/50',
    rose: darkMode ? 'text-rose-400 bg-rose-500/20' : 'text-rose-600 bg-rose-200/50',
    amber: darkMode ? 'text-amber-400 bg-amber-500/20' : 'text-amber-600 bg-amber-200/50',
    violet: darkMode ? 'text-violet-400 bg-violet-500/20' : 'text-violet-600 bg-violet-200/50',
    indigo: darkMode ? 'text-indigo-400 bg-indigo-500/20' : 'text-indigo-600 bg-indigo-200/50',
    zinc: darkMode ? 'text-zinc-400 bg-zinc-800' : 'text-zinc-600 bg-zinc-100',
  };

  return (
    <div className={`flex flex-col p-3 sm:p-4 rounded-xl shadow-sm transition-colors duration-200 group overflow-hidden min-w-0 ${colorStyles[color]} ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>
       <div className="flex items-center justify-between mb-2 sm:mb-3 gap-1">
          <span className={`text-[10px] sm:text-xs font-bold uppercase tracking-wider truncate ${darkMode ? 'opacity-60' : 'text-zinc-600'}`}>{title}</span>
          <div className={`p-1 sm:p-1.5 rounded-md transition-colors flex-shrink-0 ${iconColors[color]}`}>
              <Icon size={14} strokeWidth={2.5} />
          </div>
       </div>
       <div className="min-w-0">
          <div className="text-sm sm:text-lg lg:text-xl font-bold tracking-tighter leading-tight break-all">{value}</div>
          <div className="flex items-center justify-between mt-1.5 sm:mt-2 gap-2">
             <span className={`text-[10px] sm:text-xs font-medium truncate ${darkMode ? 'opacity-50' : 'text-zinc-500'}`}>{subtitle}</span>
             {trend}
          </div>
       </div>
    </div>
  );
};

const Button = ({ onClick, children, variant = 'primary', className = '', disabled = false, darkMode }) => {
  const baseStyle = "h-10 px-4 rounded-xl font-semibold transition-all duration-200 flex items-center justify-center gap-2 text-sm disabled:opacity-40 disabled:cursor-not-allowed";
  const variants = {
    primary: "bg-[#6366f1] text-white hover:bg-[#2563eb] font-bold",
    danger: darkMode ? "bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/20" : "bg-red-50 text-red-600 hover:bg-red-100 border border-red-200",
    success: "bg-emerald-500 text-white hover:bg-emerald-400 font-bold",
    stock: "bg-fuchsia-600 text-white hover:bg-fuchsia-500 font-bold",
    outline: darkMode ? "border border-white/[0.08] text-zinc-300 bg-transparent hover:bg-white/[0.04] hover:border-white/[0.14]" : "border border-zinc-200 text-zinc-700 bg-transparent hover:bg-zinc-50"
  };
  return <button onClick={onClick} disabled={disabled} className={`${baseStyle} ${variants[variant]} ${className}`}>{children}</button>;
};

const Input = ({ label, symbol, darkMode, list, ...props }) => (
  <div className="flex flex-col gap-1.5 w-full">
    {label && <label className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>{label}</label>}
    <div className="relative">
      {symbol && <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"><span className={`text-sm font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{symbol}</span></div>}
      {props.type === 'search' && <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none"><Search size={16} className={`${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}/></div>}
      <input list={list} className={`h-10 border rounded-xl px-3 w-full text-sm outline-none transition-all duration-200 ${darkMode ? 'bg-[#0E0E0E] border-white/[0.07] text-zinc-100 placeholder-zinc-600 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'} ${symbol || props.type === 'search' ? 'pl-9' : ''}`} {...props} />
    </div>
  </div>
);

const Select = ({ label, options = [], darkMode, ...props }) => (
  <div className="flex flex-col gap-1.5 w-full">
    {label && <label className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>{label}</label>}
    <div className="relative">
      <select className={`h-10 appearance-none w-full border rounded-xl px-3 pr-8 text-sm outline-none cursor-pointer transition-all duration-200 ${darkMode ? 'bg-[#0E0E0E] border-white/[0.07] text-zinc-100 focus:border-[#6366f1]/50 focus:ring-1 focus:ring-[#6366f1]/10' : 'bg-white border-zinc-200 text-zinc-900 focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}`} {...props}>
        {options.map((opt, idx) => <option key={idx} value={opt.value}>{opt.label}</option>)}
      </select>
      <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
          <ChevronDown size={14} className={darkMode ? "text-zinc-500" : "text-zinc-400"} />
      </div>
    </div>
  </div>
);

const CustomSelect = ({ label, options = [], value, onChange, darkMode, placeholder = "-- Elegir --" }) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  const selectedOption = options.find(opt => opt.value === value);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) setIsOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="flex flex-col gap-1.5 w-full relative" ref={dropdownRef}>
      {label && <label className={`text-xs font-semibold ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>{label}</label>}
      
      <div
        onClick={() => setIsOpen(!isOpen)}
        className={`min-h-10 flex items-center justify-between border rounded-xl px-3 py-2 text-sm outline-none cursor-pointer transition-all duration-200 select-none
          ${darkMode ? 'bg-[#0E0E0E] border-white/[0.07] text-zinc-100 hover:border-white/[0.14]' : 'bg-white border-zinc-200 text-zinc-900 hover:border-zinc-300'}
          ${isOpen ? (darkMode ? 'border-[#6366f1]/50 ring-1 ring-[#6366f1]/10' : 'border-blue-400 ring-1 ring-blue-100') : ''}`}
      >
        <div className={!selectedOption ? (darkMode ? 'text-zinc-500' : 'text-zinc-400') : 'truncate flex-1'}>
          {selectedOption ? (selectedOption.renderLabel || selectedOption.label) : placeholder}
        </div>
        <ChevronDown size={14} className={`transition-transform duration-200 ml-2 flex-shrink-0 ${isOpen ? 'rotate-180 text-indigo-500' : (darkMode ? 'text-zinc-500' : 'text-zinc-400')}`} />
      </div>

      {isOpen && (
        <div className={`absolute top-[100%] mt-1.5 z-50 w-full max-h-64 overflow-y-auto rounded-2xl shadow-2xl custom-scrollbar animate-in fade-in slide-in-from-top-1 p-1.5
          ${darkMode ? 'bg-[#0E0E0E] border border-white/[0.08]' : 'bg-white border border-zinc-200'}`}
        >
          {options.length === 0 ? (
            <div className={`p-3 text-xs text-center font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>No hay opciones disponibles</div>
          ) : (
            <div className="flex flex-col gap-1"> 
              {options.map((opt, idx) => (
                <div
                  key={idx}
                  onClick={() => {
                    if (!opt.disabled) {
                      onChange({ target: { value: opt.value } });
                      setIsOpen(false);
                    }
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-sm transition-all duration-200 border shadow-sm
                    ${opt.disabled
                      ? (darkMode ? 'opacity-30 cursor-not-allowed bg-[#0E0E0E] border-white/[0.04]' : 'opacity-40 cursor-not-allowed bg-white border-zinc-100')
                      : (darkMode ? 'cursor-pointer bg-[#0E0E0E] border-white/[0.06] hover:border-white/[0.14] hover:bg-white/[0.03]' : 'cursor-pointer bg-white border-zinc-150 hover:border-zinc-300 hover:bg-zinc-50')}
                    ${value === opt.value && !opt.disabled ? (darkMode ? 'border-[#6366f1]/40 bg-[#6366f1]/8' : 'border-blue-300 bg-blue-50') : ''}`}
                >
                  {opt.renderDropdown ? opt.renderDropdown : <span className={value === opt.value ? 'font-bold' : ''}>{opt.label}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// --- GRÁFICOS RECHARTS Y BARRAS MODERNAS ---
const CustomTooltip = ({ active, payload, label, darkMode }) => {
  if (active && payload && payload.length) {
    return (
      <div className={`p-3 rounded-lg shadow-xl border ${darkMode ? 'bg-zinc-800 border-zinc-700 text-white' : 'bg-white border-zinc-200 text-zinc-900'}`}>
        <p className="text-xs font-semibold mb-1 opacity-70">{label}</p>
        {payload.map((entry, index) => (
          <p key={index} className="text-sm font-bold" style={{ color: entry.color }}>
            {entry.name}: {entry.name === 'Unidades' ? `${entry.value} un.` : new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(entry.value)}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

const SalesAreaChart = ({ sales, mode, customRange, darkMode, isCompareMode = false }) => {
  const [metric, setMetric] = useState('revenue');
  const formatCompact = (val) => new Intl.NumberFormat('es-AR', { notation: "compact", compactDisplay: "short", maximumFractionDigits: 1 }).format(val);

  const chartData = useMemo(() => {
    const map = {};
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

    const generateDays = (daysBack) => {
        const today = new Date();
        for (let i = daysBack - 1; i >= 0; i--) {
            const d = new Date(today);
            d.setDate(d.getDate() - i);
            const yStr = d.getFullYear();
            const mStr = String(d.getMonth() + 1).padStart(2, '0');
            const dayStr = String(d.getDate()).padStart(2, '0');
            const key = `${yStr}-${mStr}-${dayStr}`;
            map[key] = { key, name: `${dayStr}/${mStr}`, fullLabel: `${dayStr} de ${monthNames[d.getMonth()]}`, Ingresos: 0, Unidades: 0, Ganancia: 0, 'Ganancia Envío': 0 };
        }
    };

    // Si el rango elegido es un solo día (Hoy, Ayer, o un rango personalizado con la misma fecha
    // de inicio y fin), se arma el gráfico por HORA en vez de por día — así se ve a qué hora del
    // día se vendió más, en vez de un único punto sin ningún detalle.
    const isSingleDay = mode === 'today' || mode === 'yesterday' ||
      (mode === 'custom' && !!customRange?.start && customRange.start === customRange.end);

    if (isSingleDay) {
      let targetDate;
      if (mode === 'today') targetDate = new Date();
      else if (mode === 'yesterday') { targetDate = new Date(); targetDate.setDate(targetDate.getDate() - 1); }
      else targetDate = new Date(customRange.start + 'T00:00:00');

      const y = targetDate.getFullYear();
      const m = String(targetDate.getMonth() + 1).padStart(2, '0');
      const day = String(targetDate.getDate()).padStart(2, '0');
      // Si el día elegido es hoy, no tiene sentido dibujar horas futuras que todavía no pasaron.
      const isToday = targetDate.toDateString() === new Date().toDateString();
      const maxHour = isToday ? new Date().getHours() : 23;
      for (let h = 0; h <= maxHour; h++) {
        const hh = String(h).padStart(2, '0');
        const key = `${y}-${m}-${day}-${hh}`;
        map[key] = { key, name: `${hh}:00`, fullLabel: `${hh}:00 hs`, Ingresos: 0, Unidades: 0, Ganancia: 0, 'Ganancia Envío': 0 };
      }
    }
    else if (mode === 'week') { generateDays(7); }
    else if (mode === '15days') { generateDays(15); }
    else if (mode === '30days') { generateDays(30); }
    else if (mode === 'custom') {
      const start = new Date(customRange.start + 'T00:00:00');
      const end = new Date(customRange.end + 'T00:00:00');
      if (!isNaN(start.getTime()) && !isNaN(end.getTime()) && start <= end) {
        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          const key = `${y}-${m}-${day}`;
          map[key] = { key, name: `${day}/${m}`, fullLabel: `${day} de ${monthNames[d.getMonth()]}`, Ingresos: 0, Unidades: 0, Ganancia: 0, 'Ganancia Envío': 0 };
        }
      }
    }
    else if (mode !== 'all') {
      const [yStr, mStr] = mode.split('-');
      const y = parseInt(yStr);
      const m = parseInt(mStr);
      const daysInMonth = new Date(y, m, 0).getDate();
      for (let i = 1; i <= daysInMonth; i++) {
        const dayStr = String(i).padStart(2, '0');
        const key = `${yStr}-${mStr}-${dayStr}`;
        map[key] = { key, name: `${dayStr}/${mStr}`, fullLabel: `${i} de ${monthNames[m - 1]}`, Ingresos: 0, Unidades: 0, Ganancia: 0, 'Ganancia Envío': 0 };
      }
    } else {
      if (!sales || sales.length === 0) return [];
      const dates = sales.map(s => s.date ? new Date(s.date) : new Date());
      const minDate = new Date(Math.min(...dates.map(d => isNaN(d.getTime()) ? new Date().getTime() : d.getTime())));
      const maxDate = new Date(Math.max(...dates.map(d => isNaN(d.getTime()) ? new Date().getTime() : d.getTime())));

      for (let d = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate()); d <= maxDate; d.setDate(d.getDate() + 1)) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const key = `${y}-${m}-${day}`;
        map[key] = { key, name: `${day}/${m}`, fullLabel: `${day} de ${monthNames[d.getMonth()]}`, Ingresos: 0, Unidades: 0, Ganancia: 0, 'Ganancia Envío': 0 };
      }
    }

    sales.forEach(s => {
      if(!s.date) return;
      const d = new Date(s.date);
      if(isNaN(d.getTime())) return;
      const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const key = isSingleDay ? `${dayKey}-${String(d.getHours()).padStart(2, '0')}` : dayKey;
      if (map[key]) {
        const saleShippingProfit = s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
        map[key].Ingresos += s.totalSaleRaw || 0;
        map[key].Unidades += s.quantity || 0;
        map[key].Ganancia += (s.totalSaleRaw || 0) - ((s.costArsAtSale || 0) * (s.quantity || 0)) + saleShippingProfit;
        map[key]['Ganancia Envío'] += saleShippingProfit;
      }
    });

    return Object.values(map).sort((a, b) => a.key.localeCompare(b.key));
  }, [sales, mode, customRange]);

  if (chartData.length === 0) return <div className="h-[250px] flex items-center justify-center text-sm font-medium opacity-50">No hay transacciones en este periodo.</div>;

  const themeColor = isCompareMode ? (darkMode ? '#f43f5e' : '#e11d48') : '#6366f1';
  const gridColor = darkMode ? '#1c1c1f' : '#f0f0f2';
  const textColor = darkMode ? '#71717a' : '#a1a1aa';

  return (
    <div className="w-full flex flex-col space-y-4">
      <div className="flex justify-end mb-1">
          <div className={`flex items-center p-1 rounded-lg border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
              <button onClick={() => setMetric('revenue')} className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${metric === 'revenue' ? (darkMode ? 'bg-zinc-800 text-white shadow-sm' : 'bg-white text-zinc-900 shadow-sm') : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}>Ingresos</button>
              <button onClick={() => setMetric('quantity')} className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${metric === 'quantity' ? (darkMode ? 'bg-zinc-800 text-white shadow-sm' : 'bg-white text-zinc-900 shadow-sm') : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}>Unidades</button>
              <button onClick={() => setMetric('profit')} className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${metric === 'profit' ? (darkMode ? 'bg-zinc-800 text-white shadow-sm' : 'bg-white text-zinc-900 shadow-sm') : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}>Ganancia</button>
              <button onClick={() => setMetric('shipping')} className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${metric === 'shipping' ? (darkMode ? 'bg-zinc-800 text-white shadow-sm' : 'bg-white text-zinc-900 shadow-sm') : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}>Ganancia Envío</button>
          </div>
      </div>
      
      <div className="w-full h-[260px]">
        {/* debounce: sin esto, el gráfico se redibuja entero (ejes, curva, gradiente) en cada
            micro-cambio de ancho mientras el contenedor se está animando — por ejemplo, mientras
            se abre/cierra la barra lateral — y eso es justo lo que se sentía "lageado". Con
            debounce, espera a que el ancho se termine de asentar y redibuja una sola vez. */}
        <ResponsiveContainer width="100%" height="100%" debounce={200}>
          <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={`colorMetric-${isCompareMode ? 'vs' : 'base'}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={themeColor} stopOpacity={0.22}/>
                <stop offset="100%" stopColor={themeColor} stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={gridColor} />
            <XAxis dataKey="name" stroke={textColor} fontSize={10} tickLine={false} axisLine={false} dy={10} minTickGap={20} />
            <YAxis
              stroke={textColor} fontSize={10} tickLine={false} axisLine={false}
              tickFormatter={(value) => metric !== 'quantity' ? formatCompact(value) : value}
              width={45}
            />
            <RechartsTooltip content={<CustomTooltip darkMode={darkMode} />} cursor={{ stroke: textColor, strokeWidth: 1, strokeOpacity: 0.5 }} />
            <Area type="monotone" dataKey={metric === 'revenue' ? 'Ingresos' : metric === 'quantity' ? 'Unidades' : metric === 'shipping' ? 'Ganancia Envío' : 'Ganancia'} stroke={themeColor} strokeWidth={2} fillOpacity={1} fill={`url(#colorMetric-${isCompareMode ? 'vs' : 'base'})`} activeDot={{ r: 4, strokeWidth: 2, stroke: darkMode ? '#0E0E0E' : '#fff' }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

// NUEVO COMPONENTE: Barras de distribución ultra modernas
const ModernDistribution = ({ data, colors, darkMode }) => {
  if (!data || data.length === 0) return <div className="p-8 flex items-center justify-center text-sm font-medium opacity-50">Sin datos registrados</div>;

  const total = data.reduce((acc, curr) => acc + curr.value, 0);

  return (
    <div className="flex flex-col gap-5 p-5">
      {data.map((item, index) => {
        const percent = total > 0 ? ((item.value / total) * 100).toFixed(1) : 0;
        return (
          <div key={item.name} className="flex flex-col gap-2">
            <div className="flex justify-between items-end">
              <div className="flex items-center gap-2.5">
                <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: colors[index % colors.length] }}></div>
                <span className={`text-sm font-bold ${darkMode ? 'text-zinc-200' : 'text-zinc-700'}`}>{item.name}</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-black">{item.value}</span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${darkMode ? 'bg-zinc-800 text-zinc-400' : 'bg-zinc-100 text-zinc-500'}`}>{percent}%</span>
              </div>
            </div>
            <div className={`h-2 w-full rounded-full overflow-hidden ${darkMode ? 'bg-zinc-800' : 'bg-zinc-100'}`}>
              <div 
                className="h-full rounded-full transition-all duration-500 ease-out" 
                style={{ width: `${percent}%`, backgroundColor: colors[index % colors.length] }}
              ></div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// --- MINI BAR CHART (7 días) ---
const MiniBarChart = ({ data, labels, formatter }) => {
  const [hovered, setHovered] = useState(null);
  if (!data || data.length === 0) return null;
  const max = Math.max(...data, 0.001);
  const maxH = 32;
  const minH = 3;
  return (
    <div className="flex items-end gap-[3px] w-full">
      {data.map((v, i) => {
        const opacity = Math.max(0.3, 1 - (data.length - 1 - i) * 0.15);
        const h = max > 0 ? Math.max(minH, Math.round((v / max) * maxH)) : minH;
        const isFirst = i === 0;
        const isLast = i === data.length - 1;
        return (
          <div key={i} className="flex-1 relative cursor-default"
            onMouseEnter={() => setHovered(i)} onMouseLeave={() => setHovered(null)}>
            {hovered === i && (
              <div className={`absolute z-50 pointer-events-none whitespace-nowrap bottom-full mb-2
                bg-zinc-900 border border-zinc-700 text-zinc-100 text-[10px] px-2 py-1.5 rounded-lg shadow-xl
                ${isFirst ? 'left-0' : isLast ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}>
                {labels && <div className="text-zinc-400 mb-0.5">{labels[i]}</div>}
                <div className="font-bold">{formatter ? formatter(v) : v}</div>
              </div>
            )}
            <div style={{ height: `${h}px`, background: '#3b82f6', opacity, borderRadius: '3px' }} />
          </div>
        );
      })}
    </div>
  );
};

// --- MINI LINE CHART (sparkline) ---
const MiniLineChart = ({ data, labels, formatter, showArea = false }) => {
  const [hovered, setHovered] = useState(null);
  const svgRef = useRef(null);
  // Id único por instancia (hay ~25 de estos gráficos a la vez en Inicio) para que cada uno tenga
  // su propio degradé — un <linearGradient> con el mismo id en dos SVGs distintos se pisa entre sí.
  const gradientId = useId().replace(/:/g, '');
  if (!data || data.length < 2) return null;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const w = 100; const h = 32;
  const points = data.map((v, i) => ({
    x: (i / (data.length - 1)) * w,
    y: h - 2 - ((v - min) / range) * (h - 4),
    v,
  }));
  // Curva suave (Catmull-Rom → Bézier cúbica) en vez de segmentos rectos entre puntos — el mismo
  // efecto visual que la curva "monotone" del gráfico grande de Evolución del Período, para que el
  // mini-gráfico de las tarjetas se sienta consistente con ese, no una línea quebrada más fina.
  const smoothPath = points.length < 2 ? '' : points.reduce((d, p, i, arr) => {
    if (i === 0) return `M ${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    const p0 = arr[i - 2] || arr[i - 1];
    const p1 = arr[i - 1];
    const p2 = p;
    const p3 = arr[i + 1] || p;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    return `${d} C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }, '');
  // Mismo relleno degradado que cae del gráfico grande de Evolución del Período: la curva de arriba
  // más un tramo recto por abajo (hasta la base) y a los costados, cerrando el área a rellenar.
  const areaPath = `${smoothPath} L ${points[points.length - 1].x.toFixed(1)},${h} L ${points[0].x.toFixed(1)},${h} Z`;
  const handleMouseMove = e => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHovered(Math.max(0, Math.min(data.length - 1, Math.round(rel * (data.length - 1)))));
  };
  const isFirst = hovered === 0;
  const isLast  = hovered === data.length - 1;
  const tipLeft = isFirst ? '0%' : isLast ? 'auto' : `${(hovered / (data.length - 1)) * 100}%`;
  const tipRight = isLast ? '0%' : 'auto';
  const tipTransform = (!isFirst && !isLast) ? 'translateX(-50%)' : 'none';
  return (
    <div className="relative mt-3">
      {hovered !== null && (
        <div className="absolute z-50 pointer-events-none bottom-full mb-1 bg-zinc-900 border border-zinc-700 text-zinc-100 text-[10px] px-2 py-1.5 rounded-lg shadow-xl whitespace-nowrap"
          style={{ left: tipLeft, right: tipRight, transform: tipTransform }}>
          {labels?.[hovered] && <div className="text-zinc-400 mb-0.5">{labels[hovered]}</div>}
          <div className="font-bold">{formatter ? formatter(data[hovered]) : data[hovered]}</div>
        </div>
      )}
      <svg ref={svgRef} width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none"
        onMouseMove={handleMouseMove} onMouseLeave={() => setHovered(null)} className="cursor-crosshair overflow-visible">
        {showArea && (
          <>
            <defs>
              <linearGradient id={`mlg-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.38}/>
                <stop offset="70%" stopColor="#3b82f6" stopOpacity={0.08}/>
                <stop offset="100%" stopColor="#3b82f6" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <path d={areaPath} fill={`url(#mlg-${gradientId})`} stroke="none" />
          </>
        )}
        <path d={smoothPath} fill="none" stroke="#3b82f6" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
        {hovered !== null && (
          <line x1={points[hovered].x} x2={points[hovered].x} y1="0" y2={h} stroke="#3b82f6" strokeOpacity="0.6" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  );
};

// Gráfico de dona (SVG puro, mismo enfoque "casero" que MiniLineChart) para mostrar la proporción
// entre dos o más categorías con un círculo, en vez de barras — se usa en Nuevos Clientes para
// comparar orgánicos vs. por anuncios de un vistazo, con el total en el centro. Anima el relleno
// al montar (arranca en 0 y crece al valor real un frame después, mismo patrón de
// useState+useEffect+rAF que el resto de las animaciones "caseras" del archivo) y soporta
// resaltar un segmento puntual (activeIndex) sincronizado con el hover de la leyenda de afuera.
const DonutChart = ({ segments, size = 100, strokeWidth = 13, centerLabel, centerSublabel, darkMode, activeIndex = null, onHoverIndex }) => {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  const total = segments.reduce((a, s) => a + s.value, 0);
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  let cumulative = 0;
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size, filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.12))' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)', overflow: 'visible' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={strokeWidth}
          stroke={darkMode ? 'rgba(255,255,255,0.05)' : '#f4f4f5'} />
        {total > 0 && segments.map((s, i) => {
          const frac = s.value / total;
          const dash = mounted ? frac * c : 0;
          const offset = -cumulative * c;
          cumulative += frac;
          const isDimmed = activeIndex !== null && activeIndex !== i;
          return (
            <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none"
              strokeWidth={activeIndex === i ? strokeWidth + 3 : strokeWidth}
              stroke={s.color} strokeDasharray={`${dash} ${c - dash}`} strokeDashoffset={offset}
              strokeLinecap="butt" opacity={isDimmed ? 0.35 : 1}
              onMouseEnter={() => onHoverIndex?.(i)} onMouseLeave={() => onHoverIndex?.(null)}
              style={{
                transition: 'stroke-dasharray 700ms cubic-bezier(0.22,1,0.36,1), stroke-width 200ms ease, opacity 200ms ease',
                cursor: onHoverIndex ? 'pointer' : 'default',
              }} />
          );
        })}
      </svg>
      {centerLabel != null && (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className={`text-xl font-black leading-none tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{centerLabel}</div>
          {centerSublabel && <div className="text-[9px] text-zinc-500 font-semibold uppercase tracking-wide mt-1">{centerSublabel}</div>}
        </div>
      )}
    </div>
  );
};

// --- TARJETAS ARRASTRABLES DE INICIO (modo edición) ---
// Envuelve una tarjeta con el "hook" de arrastre de dnd-kit: al presionar y mover, la tarjeta
// sigue el puntero (o el dedo) y las demás se acomodan solas con una animación de transición.
// El velo transparente encima bloquea los clicks propios de la tarjeta (ej. abrir un modal) sin
// afectar el arrastre, que se dispara por pointerdown/touchstart, no por click.
const SortableHomeCard = ({ id, children }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: [DndCSS.Transform.toString(transform), isDragging ? 'scale(1.04)' : null].filter(Boolean).join(' '),
    transition,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 30 : undefined,
    boxShadow: isDragging ? '0 16px 34px rgba(0,0,0,0.35)' : undefined,
    borderRadius: '1rem',
    touchAction: 'none',
  };
  return (
    // min-w-0 es clave: sin esto, este div (que ahora es el hijo directo del grid en vez del
    // div de la tarjeta) no encoge y el grid agranda la columna para entrar el contenido,
    // haciendo que todas las tarjetas cambien de tamaño apenas se activa el modo edición.
    <div ref={setNodeRef} style={style} {...attributes} {...listeners} className="relative min-w-0 select-none cursor-grab active:cursor-grabbing">
      {children}
      <div className="absolute inset-0 rounded-2xl" onClick={e => e.stopPropagation()} />
    </div>
  );
};

// Bloques grandes de Inicio (Evolución del Período, Equipo, Top Productos, etc.) en modo edición:
// se arrastran tomándolos de cualquier parte, igual que las tarjetas chicas — pero como son mucho
// más grandes, se les pone una barrita con ícono de agarre bien visible arriba para que quede
// claro que son arrastrables (con una tarjeta chica alcanza con el cursor, acá no). `pointer-events:
// none` en el contenido de adentro es lo que bloquea los clicks a los botones/filtros de adentro
// mientras se edita, sin necesitar el mismo truco de overlay+stopPropagation que usan las tarjetas.
const DraggableHomeBlock = ({ id, darkMode, hidden, onToggleHide, children }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: DndCSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : hidden ? 0.4 : 1,
    zIndex: isDragging ? 30 : undefined,
    boxShadow: isDragging ? '0 20px 45px rgba(0,0,0,0.35)' : undefined,
    borderRadius: '1rem',
    touchAction: 'none',
  };
  return (
    <div ref={setNodeRef} style={style} className="relative select-none">
      <div className={`flex items-center justify-between gap-2 mb-2 text-[10px] font-bold uppercase tracking-widest ${darkMode ? 'text-indigo-400' : 'text-indigo-500'}`}>
        <div {...attributes} {...listeners} className="flex items-center gap-1.5 cursor-grab active:cursor-grabbing flex-1 min-w-0">
          <GripVertical size={13}/> Arrastrar para reordenar
          {hidden && <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-zinc-500/10 text-zinc-500 normal-case tracking-normal">OCULTO</span>}
        </div>
        {onToggleHide && (
          <button onClick={onToggleHide} title={hidden ? 'Mostrar este bloque' : 'Ocultar este bloque'}
              className={`flex items-center justify-center w-6 h-6 rounded-lg border shrink-0 transition-colors normal-case ${hidden ? (darkMode ? 'border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10' : 'border-emerald-300 text-emerald-600 hover:bg-emerald-50') : (darkMode ? 'border-white/10 text-zinc-400 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100')}`}>
              {hidden ? <Eye size={12}/> : <EyeOff size={12}/>}
          </button>
        )}
      </div>
      <div className="pointer-events-none">
        {children}
      </div>
    </div>
  );
};

// --- MOTOMENSAJERÍA: PANEL DE PAGO A CADA REPARTO ---
// Un solo componente, usado tal cual en dos lugares (Inicio → Rendimiento del Equipo, y Equipo 028
// → como su propia tarjeta): el desglose día por día de lo que se le debe, y dos formas de pagar —
// todo de una, o eligiendo a mano un rango de fechas (para pagar solo una parte). `variant="card"` le
// da el mismo marco que TeamMemberCard (para que encaje entre las tarjetas de Equipo 028);
// `variant="inline"` la deja sin marco propio (para vivir adentro de otra tarjeta, en Inicio).
// Arranca colapsado ("mini despliegue"): el detalle y los controles de pago solo aparecen al tocar
// "Ver y pagar", así no compite en tamaño con el resto de la tarjeta que lo contiene.
// `repartidor` es el id del reparto (moto1 / moto2): el panel muestra su nombre, su hora de
// salida y su propia deuda, y el pago que registra es solo el de él.
function MotoPagosPanel({ darkMode, deuda, ultimoPago, onPagar, repartidor, variant = 'inline' }) {
  const cfg = repartidorConfig(repartidor);
  const [expanded, setExpanded] = useState(false);
  const [modo, setModo] = useState('todo'); // 'todo' | 'rango'
  const [rangoDesde, setRangoDesde] = useState('');
  const [rangoHasta, setRangoHasta] = useState('');
  const [pagando, setPagando] = useState(false);

  // Al abrir el desglose por primera vez, precarga el rango con el pendiente completo — así
  // "Elegir fechas" arranca mostrando todo y el usuario solo achica el rango si quiere pagar una
  // parte, en vez de arrancar con los dos campos vacíos.
  useEffect(() => {
    if (expanded && deuda.desde && !rangoDesde) {
      setRangoDesde(deuda.desde.slice(0, 10));
      setRangoHasta(deuda.hasta.slice(0, 10));
    }
  }, [expanded, deuda.desde, deuda.hasta]); // eslint-disable-line react-hooks/exhaustive-deps

  const diasEnRango = modo === 'rango'
    ? deuda.porDia.filter(d => (!rangoDesde || d.dia >= rangoDesde) && (!rangoHasta || d.dia <= rangoHasta))
    : deuda.porDia;
  const totalSeleccion = diasEnRango.reduce((s, d) => s + d.total, 0);
  const cantidadSeleccion = diasEnRango.reduce((s, d) => s + d.cantidad, 0);

  const handlePagarClick = async () => {
    setPagando(true);
    try {
      await onPagar(modo === 'todo' ? null : { desde: rangoDesde, hasta: rangoHasta });
      setModo('todo');
      setRangoDesde('');
      setRangoHasta('');
      setExpanded(false);
    } finally {
      setPagando(false);
    }
  };

  const inputClass = `h-9 flex-1 border rounded-lg px-2 text-xs outline-none transition-all ${darkMode ? 'bg-[#101010] border-white/[0.07] text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'}`;

  return (
    <div className={variant === 'card' ? `rounded-2xl p-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}` : `mt-4 pt-4 border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
      <div className="flex items-center gap-2.5 mb-3">
        <div className="w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: deuda.cantidad > 0 ? 'rgba(245,158,11,0.14)' : (darkMode ? 'rgba(255,255,255,0.06)' : '#f4f4f5') }}>
          <Bike size={12} style={{ color: deuda.cantidad > 0 ? '#f59e0b' : (darkMode ? '#a1a1aa' : '#71717a') }}/>
        </div>
        <div>
          <span className={`text-sm font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{cfg.nombre}</span>
          <span className={`block text-[11px] font-medium mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
            {variant === 'card' ? `${TEAM_PAYMENT_TYPE_LABELS.motomensajeria} · sale ${cfg.salida}` : `Sale ${cfg.salida}`}
          </span>
        </div>
        <span className={`ml-auto text-[10px] font-bold ${deuda.cantidad > 0 ? 'text-amber-500' : 'text-zinc-500'}`}>
          {deuda.cantidad === 0 ? 'Al día' : `${deuda.cantidad} sin pagar`}
        </span>
      </div>

      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <div className="text-[11px] font-medium text-zinc-500 mb-0.5">A pagar</div>
          <div className={`text-lg font-semibold tracking-tight leading-none ${deuda.cantidad > 0 ? 'text-amber-500' : (darkMode ? 'text-zinc-100' : 'text-zinc-900')}`}>{formatMoney(deuda.total)}</div>
          {ultimoPago && <div className="text-[10px] text-zinc-500 mt-1.5">Último pago: {formatMoney(ultimoPago.monto)} el {safeDateStr(ultimoPago.fecha)}</div>}
        </div>
        <button onClick={() => setExpanded(v => !v)} disabled={deuda.cantidad === 0}
          className={`flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${darkMode ? 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-500 hover:text-zinc-700 hover:bg-zinc-100'}`}>
          {expanded ? 'Ocultar' : 'Ver y pagar'} {expanded ? <ChevronUp size={13}/> : <ChevronDown size={13}/>}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-3">
          <div className={`rounded-xl divide-y text-xs max-h-48 overflow-y-auto custom-scrollbar ${darkMode ? 'bg-white/[0.03] divide-white/[0.06]' : 'bg-zinc-50 divide-zinc-100'}`}>
            {deuda.porDia.map(d => {
              const dentroDelRango = modo !== 'rango' || ((!rangoDesde || d.dia >= rangoDesde) && (!rangoHasta || d.dia <= rangoHasta));
              return (
                <div key={d.dia} className={`flex items-center justify-between px-3 py-2 transition-opacity ${dentroDelRango ? '' : 'opacity-35'}`}>
                  <span className={darkMode ? 'text-zinc-300' : 'text-zinc-600'}>
                    {safeDateStr(d.dia)} <span className="text-zinc-500">· {d.cantidad} entrega{d.cantidad === 1 ? '' : 's'}</span>
                  </span>
                  <span className={`font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(d.total)}</span>
                </div>
              );
            })}
          </div>

          <div className="flex gap-1.5">
            <button onClick={() => setModo('todo')}
              className={`flex-1 h-8 rounded-lg text-[11px] font-bold border transition-all ${modo === 'todo' ? 'bg-indigo-500 text-white border-indigo-500' : (darkMode ? 'border-white/[0.1] text-zinc-400 hover:bg-white/[0.05]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50')}`}>
              Pagar todo
            </button>
            <button onClick={() => setModo('rango')}
              className={`flex-1 h-8 rounded-lg text-[11px] font-bold border transition-all ${modo === 'rango' ? 'bg-indigo-500 text-white border-indigo-500' : (darkMode ? 'border-white/[0.1] text-zinc-400 hover:bg-white/[0.05]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-50')}`}>
              Elegir fechas
            </button>
          </div>

          {modo === 'rango' && (
            <div className="flex items-center gap-2">
              <input type="date" value={rangoDesde} onChange={e => setRangoDesde(e.target.value)} className={inputClass}/>
              <span className="text-zinc-500 text-xs flex-shrink-0">—</span>
              <input type="date" value={rangoHasta} onChange={e => setRangoHasta(e.target.value)} className={inputClass}/>
            </div>
          )}

          <button onClick={handlePagarClick} disabled={pagando || cantidadSeleccion === 0}
            className="w-full h-10 rounded-xl font-bold text-sm text-white transition-all active:scale-[0.98] bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed">
            {pagando ? 'Guardando…' : modo === 'todo'
              ? `Pagar todo · ${formatMoney(totalSeleccion)}`
              : cantidadSeleccion === 0 ? 'Ninguna entrega en ese rango' : `Pagar ${cantidadSeleccion} entrega${cantidadSeleccion === 1 ? '' : 's'} · ${formatMoney(totalSeleccion)}`}
          </button>
        </div>
      )}
    </div>
  );
}

// --- EQUIPO 028: TARJETA DE EMPLEADO ---
// Encapsula todo lo de un empleado: estado de sueldo/comisión pendiente, el form para registrar un
// pago nuevo (con sugerencia de monto según Semana/Quincena/Mes) y el historial de pagos. Qué panel
// está abierto (editar/pagar/historial/confirmar borrado) vive en App como un solo id por sección
// (uno a la vez en toda la pestaña), y se pasa para acá como booleano + callbacks.
const TeamMemberCard = ({
  member, payments, darkMode, commissionEarned, commissionRevenue,
  editOpen, onToggleEdit, onUpdateMember,
  formOpen, onToggleForm, draft, onDraftChange, onSubmitPayment,
  historyOpen, onToggleHistory, onDeletePayment,
  deleteConfirm, onRequestDelete, onConfirmDelete, onCancelDelete,
}) => {
  const [editDraft, setEditDraft] = useState(null);
  useEffect(() => {
    if (editOpen) setEditDraft({
      name: member.name, paymentType: member.paymentType,
      monthlySalary: member.monthlySalary || 0, salaryStartDate: member.salaryStartDate || getTodayDate(),
      commissionOwed: member.commissionOwed || 0, nextPaymentDate: member.nextPaymentDate || '',
      commissionStartDate: member.commissionStartDate || '',
    });
  }, [editOpen, member]);

  const hasSalary = member.paymentType !== 'comision';
  const hasCommission = member.paymentType !== 'salario';
  // Si el nombre coincide con TEAM_COMMISSION_RATES, la comisión se calcula sola en base a lo que
  // vendió (commissionEarned viene ya calculado desde App); si no, es un saldo cargado a mano.
  const commissionAuto = commissionEarned != null;

  const accruedSalary = hasSalary ? monthsElapsedInclusive(member.salaryStartDate) * (member.monthlySalary || 0) : 0;
  const paidSalary = payments.filter(p => p.concept === 'salario').reduce((a, p) => a + (p.amount || 0), 0);
  const pendingSalary = accruedSalary - paidSalary;

  const paidCommission = payments.filter(p => p.concept === 'comision').reduce((a, p) => a + (p.amount || 0), 0);
  const pendingCommission = commissionAuto ? (commissionEarned - paidCommission) : (member.commissionOwed || 0);

  const periodSuggestions = {
    semana:   Math.round((member.monthlySalary || 0) / 4),
    quincena: Math.round((member.monthlySalary || 0) / 2),
    mes:      member.monthlySalary || 0,
  };

  return (
    <div className={`rounded-2xl p-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h3 className={`text-sm font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{member.name}</h3>
          <span className={`inline-block mt-1 text-[9px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${darkMode ? 'bg-white/[0.06] text-zinc-400' : 'bg-zinc-100 text-zinc-500'}`}>
            {TEAM_PAYMENT_TYPE_LABELS[member.paymentType]}
          </span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={onToggleEdit} className={`p-1.5 rounded-lg transition-colors ${editOpen ? (darkMode ? 'bg-white/10 text-zinc-100' : 'bg-zinc-200 text-zinc-800') : (darkMode ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100')}`}>
            <Pencil size={13}/>
          </button>
          <button onClick={onRequestDelete} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
            <Trash2 size={13}/>
          </button>
        </div>
      </div>

      {/* Confirmación de borrado */}
      {deleteConfirm && (
        <div className={`mb-4 p-3 rounded-xl flex items-center justify-between gap-2 flex-wrap ${darkMode ? 'bg-red-500/10' : 'bg-red-50'}`}>
          <span className={`text-xs font-semibold ${darkMode ? 'text-red-300' : 'text-red-600'}`}>¿Eliminar a {member.name} y todo su historial de pagos?</span>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button onClick={onConfirmDelete} className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-red-500 text-white">Sí, borrar</button>
            <button onClick={onCancelDelete} className={`text-[11px] font-bold px-2.5 py-1 rounded-lg ${darkMode ? 'bg-white/10 text-zinc-300' : 'bg-zinc-200 text-zinc-700'}`}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Panel de edición */}
      {editOpen && editDraft && (
        <div className="mb-4 space-y-3">
          <Input darkMode={darkMode} label="Nombre" value={editDraft.name} onChange={e => setEditDraft({ ...editDraft, name: e.target.value })} />
          <Select darkMode={darkMode} label="Tipo de pago" value={editDraft.paymentType}
            onChange={e => setEditDraft({ ...editDraft, paymentType: e.target.value })}
            options={[{ value: 'salario', label: 'Sueldo fijo' }, { value: 'comision', label: 'Comisión' }, { value: 'mixto', label: 'Sueldo + Comisión' }]} />
          {editDraft.paymentType !== 'comision' && (<>
            <Input darkMode={darkMode} label="Sueldo mensual" type="number" symbol="$" value={editDraft.monthlySalary} onChange={e => setEditDraft({ ...editDraft, monthlySalary: e.target.value })} />
            <Input darkMode={darkMode} label="Devenga sueldo desde" type="date" value={editDraft.salaryStartDate} onChange={e => setEditDraft({ ...editDraft, salaryStartDate: e.target.value })} />
          </>)}
          {editDraft.paymentType !== 'salario' && (
            commissionAuto ? (<>
              <p className={`text-[11px] rounded-lg px-3 py-2 ${darkMode ? 'bg-white/[0.04] text-zinc-400' : 'bg-zinc-100 text-zinc-500'}`}>
                La comisión de {member.name} se calcula sola según sus ventas (no hace falta cargarla a mano).
              </p>
              <Input darkMode={darkMode} label="Contar comisión desde (dejar vacío = todas las ventas)" type="date" value={editDraft.commissionStartDate} onChange={e => setEditDraft({ ...editDraft, commissionStartDate: e.target.value })} />
            </>) : (
              <Input darkMode={darkMode} label="Comisión pendiente (ajuste manual)" type="number" symbol="$" value={editDraft.commissionOwed} onChange={e => setEditDraft({ ...editDraft, commissionOwed: e.target.value })} />
            )
          )}
          <Input darkMode={darkMode} label="Próximo pago (fecha)" type="date" value={editDraft.nextPaymentDate} onChange={e => setEditDraft({ ...editDraft, nextPaymentDate: e.target.value })} />
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onUpdateMember({
                  name: editDraft.name.trim() || member.name, paymentType: editDraft.paymentType,
                  monthlySalary: parseFloat(editDraft.monthlySalary) || 0, salaryStartDate: editDraft.salaryStartDate,
                  commissionOwed: parseFloat(editDraft.commissionOwed) || 0, nextPaymentDate: editDraft.nextPaymentDate || null,
                  commissionStartDate: editDraft.commissionStartDate || null,
                });
                onToggleEdit();
              }}
              className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl bg-emerald-500 text-white text-xs font-bold">
              <Check size={13}/> Guardar cambios
            </button>
            <button onClick={onToggleEdit} className={`h-9 px-4 rounded-xl text-xs font-bold ${darkMode ? 'bg-white/10 text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>Cancelar</button>
          </div>
        </div>
      )}

      {/* Estado actual (oculto mientras se edita) */}
      {!editOpen && (
        <div className="space-y-3 mb-4">
          {hasSalary && (
            <div>
              <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Pendiente de sueldo</span>
                <span className="text-[10px] text-zinc-500">Sueldo mensual: {formatMoney(member.monthlySalary || 0)}</span>
              </div>
              <div className={`text-2xl font-black tracking-tight ${pendingSalary > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                {pendingSalary > 0 ? formatMoney(pendingSalary) : (pendingSalary < 0 ? `A favor ${formatMoney(-pendingSalary)}` : 'Al día')}
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">Devengado {formatMoney(accruedSalary)} · Pagado {formatMoney(paidSalary)}</div>
            </div>
          )}
          {hasCommission && (
            <div className={hasSalary ? `pt-3 border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}` : ''}>
              <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Pendiente de comisión</div>
              <div className={`text-2xl font-black tracking-tight ${pendingCommission > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                {pendingCommission > 0 ? formatMoney(pendingCommission) : (pendingCommission < 0 ? `A favor ${formatMoney(-pendingCommission)}` : 'Al día')}
              </div>
              {commissionAuto && (
                <div className="text-[10px] text-zinc-500 mt-0.5">
                  Ganado {formatMoney(commissionEarned)} ({(TEAM_COMMISSION_RATES[member.name] * 100).toFixed(0)}% de {formatMoney(commissionRevenue || 0)} vendidos) · Pagado {formatMoney(paidCommission)}
                </div>
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 pt-1">
            <CalendarClock size={12}/> Próximo pago:
            <span className={`font-semibold ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>
              {member.nextPaymentDate ? formatLocalDateStr(member.nextPaymentDate, { day: 'numeric', month: 'short', year: 'numeric' }) : 'sin definir'}
            </span>
          </div>
        </div>
      )}

      {/* Acciones */}
      {!editOpen && (
        <div className="flex items-center gap-2">
          <button onClick={onToggleForm} className={`flex-1 flex items-center justify-center gap-1.5 h-9 rounded-xl text-xs font-bold transition-colors ${formOpen ? 'bg-emerald-500 text-white' : (darkMode ? 'bg-white/[0.06] text-zinc-200 hover:bg-white/10' : 'bg-zinc-900 text-white hover:bg-zinc-800')}`}>
            <HandCoins size={13}/> {formOpen ? 'Cancelar' : 'Registrar pago'}
          </button>
          <button onClick={onToggleHistory} className={`flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-bold transition-colors ${historyOpen ? (darkMode ? 'bg-white/10 text-zinc-100' : 'bg-zinc-200 text-zinc-800') : (darkMode ? 'bg-white/[0.04] text-zinc-400 hover:text-zinc-200' : 'bg-zinc-100 text-zinc-500 hover:text-zinc-700')}`}>
            <History size={13}/> {payments.length}
          </button>
        </div>
      )}

      {/* Form de pago */}
      {formOpen && draft && (
        <div className={`mt-4 p-3 rounded-xl space-y-3 ${darkMode ? 'bg-white/[0.03]' : 'bg-zinc-50'}`}>
          {member.paymentType === 'mixto' && (
            <div className={`flex items-center gap-0.5 p-0.5 rounded-lg ${darkMode ? 'bg-zinc-900/60' : 'bg-zinc-200/60'}`}>
              {[{ key: 'salario', label: 'Sueldo' }, { key: 'comision', label: 'Comisión' }].map(o => (
                <button key={o.key} onClick={() => onDraftChange({ ...draft, concept: o.key })}
                  className={`flex-1 py-1.5 text-[11px] font-bold rounded-md transition-all ${draft.concept === o.key ? (darkMode ? 'bg-zinc-700 text-zinc-100' : 'bg-white text-zinc-900 shadow-sm') : 'text-zinc-500'}`}>{o.label}</button>
              ))}
            </div>
          )}
          {draft.concept === 'salario' && (
            <div className="flex items-center gap-1.5">
              {[{ key: 'semana', label: 'Semana' }, { key: 'quincena', label: 'Quincena' }, { key: 'mes', label: 'Mes' }].map(o => (
                <button key={o.key} onClick={() => onDraftChange({ ...draft, periodType: o.key, amount: String(periodSuggestions[o.key] || '') })}
                  className={`flex-1 py-1.5 text-[10px] font-bold rounded-lg border transition-colors ${draft.periodType === o.key ? 'border-indigo-400 text-indigo-400 bg-indigo-500/10' : (darkMode ? 'border-white/10 text-zinc-400' : 'border-zinc-200 text-zinc-500')}`}>{o.label}</button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Input darkMode={darkMode} label="Monto" type="number" symbol="$" value={draft.amount} onChange={e => onDraftChange({ ...draft, amount: e.target.value })} />
            <Input darkMode={darkMode} label="Fecha" type="date" value={draft.date} onChange={e => onDraftChange({ ...draft, date: e.target.value })} />
          </div>
          <Input darkMode={darkMode} label="Nota (opcional)" value={draft.note} onChange={e => onDraftChange({ ...draft, note: e.target.value })} placeholder="ej: Quincena 1 - Agosto" />
          <button onClick={onSubmitPayment} className="w-full flex items-center justify-center gap-1.5 h-9 rounded-xl bg-emerald-500 text-white text-xs font-bold">
            <Check size={13}/> Guardar pago
          </button>
        </div>
      )}

      {/* Historial */}
      {historyOpen && (
        <div className={`mt-4 pt-3 border-t divide-y ${darkMode ? 'border-white/[0.06] divide-white/[0.06]' : 'border-zinc-100 divide-zinc-100'}`}>
          {payments.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-4 opacity-60">Todavía no hay pagos registrados</div>
          ) : payments.map(p => (
            <div key={p.id} className="flex items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${p.concept === 'salario' ? (darkMode ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-100 text-indigo-600') : (darkMode ? 'bg-amber-500/10 text-amber-400' : 'bg-amber-100 text-amber-600')}`}>
                    {p.concept === 'salario' ? (p.periodType || 'sueldo') : 'comisión'}
                  </span>
                  <span className="text-[11px] text-zinc-500">{safeDateStr(p.date, { day: 'numeric', month: 'short' })}</span>
                </div>
                {p.note && <div className={`text-[11px] mt-0.5 truncate ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>{p.note}</div>}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className={`text-xs font-bold ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{formatMoney(p.amount)}</span>
                <button onClick={() => onDeletePayment(p)} className={`p-1 rounded-md transition-colors ${darkMode ? 'text-zinc-600 hover:text-red-400' : 'text-zinc-400 hover:text-red-500'}`}>
                  <Trash2 size={12}/>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};


// --- PREMIUM METRIC CARD ---
// La tarjeta de Inicio (y de Meta Ads). Criterio: nombre arriba, el número grande, debajo si mejoró o
// empeoró contra el período anterior (verde = mejoró, rojo = empeoró: en gastos, bajar es mejorar, ver
// `bajarEsMejor`) y una línea corta de contexto. Las que se pueden tocar (abren un detalle o alternan
// entre pesos/unidades) llevan una flechita y se resaltan al pasar el mouse.
const PremiumMetricCard = ({ title, value, subtitle, change, sparkline, sparklineLabels, sparklineFormatter, darkMode, extra, tooltip, lineSparkline, lineSparklineLabels, lineSparklineFormatter, onClick, bajarEsMejor = false }) => {
  const [tipOpen, setTipOpen] = useState(false);
  const tipRef = useRef(null);

  useEffect(() => {
    if (!tipOpen) return;
    const close = (e) => {
      if (tipRef.current && !tipRef.current.contains(e.target)) setTipOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
    };
  }, [tipOpen]);

  const hayCambio = change !== null && change !== undefined && isFinite(change);
  const quieto = hayCambio && Math.abs(change) < 0.05;
  const sube = hayCambio && change > 0;
  const bueno = bajarEsMejor ? !sube : sube;
  const IconoCambio = quieto ? Minus : sube ? TrendingUp : TrendingDown;
  const colorCambio = quieto ? 'text-zinc-400 bg-zinc-500/10' : bueno ? (darkMode ? 'text-emerald-400 bg-emerald-500/10' : 'text-emerald-600 bg-emerald-50') : (darkMode ? 'text-rose-400 bg-rose-500/10' : 'text-rose-600 bg-rose-50');

  return (
    <div onClick={onClick} className={`group relative rounded-xl p-3.5 sm:p-4 flex flex-col min-w-0 h-full transition-colors ${onClick ? 'cursor-pointer active:scale-[0.99] touch-manipulation' : ''} ${
      darkMode
        ? `bg-[#0A0A0A] ${onClick ? 'hover:bg-[#101010]' : ''}`
        : `bg-white ${onClick ? 'hover:bg-zinc-50' : ''}`
    }`}>
      <div className="flex items-start justify-between gap-2 min-h-[22px]">
        <span className={`text-[12px] sm:text-[13px] font-medium leading-snug ${darkMode ? 'text-zinc-300' : 'text-zinc-600'}`}>{title}</span>
        <div className="flex items-center gap-1 flex-shrink-0 -mt-0.5 -mr-1">
          {tooltip && (
            <div className="relative group/tt" ref={tipRef}>
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.matchMedia('(hover: none)').matches) setTipOpen(o => !o);
                }}
                className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer select-none transition-colors ${
                  tipOpen ? 'text-indigo-400' : (darkMode ? 'text-zinc-600 hover:text-zinc-300' : 'text-zinc-400 hover:text-zinc-700')
                }`}
                aria-label="Qué significa"
              ><Info size={14} /></span>
              <div className={`absolute z-[100] right-0 top-7 w-64 max-w-[calc(100vw-2rem)] border text-[12px] leading-relaxed rounded-xl px-3.5 py-3 shadow-xl transition-opacity duration-150 whitespace-normal font-normal ${
                darkMode ? 'bg-[#18181b] border-[#27272a] text-zinc-300' : 'bg-white border-zinc-200 text-zinc-700'
              } ${tipOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none group-hover/tt:opacity-100'}`}>
                {tooltip}
              </div>
            </div>
          )}
          {onClick && (
            <span className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${darkMode ? 'text-zinc-600 group-hover:text-zinc-300' : 'text-zinc-400 group-hover:text-zinc-700'}`} title="Tocá para ver más">
              <ChevronRight size={15} />
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2">
        <div className={`text-[clamp(16px,5vw,21px)] sm:text-[24px] lg:text-[26px] font-bold tracking-tight leading-tight whitespace-nowrap tabular-nums ${darkMode ? 'text-zinc-50' : 'text-zinc-900'}`}>{value}</div>
        {(extra || hayCambio) && (
          <div className="sm:ml-auto flex items-center gap-1.5 flex-shrink-0">
            {extra}
            {hayCambio && (
              <span title="Contra el período anterior" className={`inline-flex items-center gap-1 text-[11px] sm:text-xs font-semibold rounded-full px-1.5 py-0.5 ${colorCambio}`}>
                <IconoCambio size={13} strokeWidth={2.5} />
                {quieto ? 'Igual' : `${sube ? '+' : '−'}${Math.abs(change).toFixed(1).replace('.', ',')}%`}
              </span>
            )}
          </div>
        )}
      </div>
      {subtitle && <p title={typeof subtitle === 'string' ? subtitle : undefined} className="text-[11px] sm:text-xs leading-snug mt-1 text-zinc-500 line-clamp-2 sm:line-clamp-none sm:truncate">{subtitle}</p>}
      {lineSparkline && <MiniLineChart data={lineSparkline} labels={lineSparklineLabels} formatter={lineSparklineFormatter} />}
      {sparkline && <div className="mt-auto pt-2"><MiniLineChart data={sparkline} labels={sparklineLabels} formatter={sparklineFormatter} showArea /></div>}
    </div>
  );
};

// --- MODAL: de dónde viene cada gasto (Gastos Totales / Gastos Empresa en Inicio) ---
// Qué movimientos del flujo de caja cuentan como gasto en Inicio. Desde el lunes 07/12/2026 cuentan
// los Retiros y NO los Pagos (los pagos salen de la cuenta Ahorros, que es plata ya apartada). Lo
// anterior a esa fecha queda con el criterio viejo (contaban los pagos, no los retiros) para no
// cambiar los números de días y meses que ya pasaron.
// Los retiros que son compra o pago de mercadería (la descripción dice "compra", "stock" o
// "consignación", ej. "compra stock / thc", "pago deuda / stock fume")
// NO cuentan: ese costo ya se descuenta como costo de lo vendido, contarlo acá lo restaría dos veces.
const CAMBIO_PAGO_RETIRO = new Date(2026, 11, 7);
const esCompraStock = (m) => /\bcompra|stock|consignaci/i.test(m?.description || '');
const cuentaEnInicio = (m) => {
  if (!m?.date) return false;
  const d = new Date(m.date);
  if (isNaN(d.getTime())) return false;
  return d >= CAMBIO_PAGO_RETIRO ? (m.type === 'retiro' && !esCompraStock(m)) : m.type === 'pago';
};
// Cotización para pasar a pesos un movimiento de una cuenta en dólares (USD/USDT): la de la última
// compra/venta de dólares (transferencia con cotización) hasta ese día; si no hubo antes, la primera
// que haya. Sin ninguna, 0 (no se suma) antes que sumar dólares como si fueran pesos.
const cotizacionAl = (cashFlow, fecha) => {
  let antes = null, despues = null;
  for (const t of cashFlow) {
    const r = Number(t.exchangeRate);
    if (t.type !== 'transferencia' || !(r > 0) || !(isForeignAcc(t.account) || isForeignAcc(t.accountTo))) continue;
    const d = new Date(t.date);
    if (isNaN(d.getTime())) continue;
    if (d <= fecha) { if (!antes || d > antes.d) antes = { d, r }; }
    else if (!despues || d < despues.d) despues = { d, r };
  }
  return (antes || despues)?.r || 0;
};
// Monto en pesos con el que un movimiento entra en las cuentas de Inicio.
const pesosEnInicio = (m, cashFlow) => isForeignAcc(m.account)
  ? (m.amount || 0) * cotizacionAl(cashFlow, new Date(m.date))
  : (m.amount || 0);
const GASTO_BREAKDOWN_META = {
  gasto:  { label: 'Gastos',    desc: 'Cargados como Gasto en la sección Gastos', color: '#f43f5e', icon: Wallet },
  pago:   { label: 'Retiros y pagos', desc: 'Retiros desde el 07/12/2026 (sin compras de stock; los de dólares pasados a pesos); antes de esa fecha, los Pagos', color: '#3b82f6', icon: CreditCard },
  ads:    { label: 'Meta Ads',  desc: 'Inversión publicitaria del período', color: '#6366f1', icon: Target },
};
// Badge de "grupo" para un gasto/pago en el Historial de Ingresos — se puede tocar para asignarle
// (o cambiarle) el grupo a un movimiento que ya existía, no solo a los nuevos. Mismo campo `group`
// que usa el desglose de Gastos Totales/Empresa de Inicio para juntar pagos repetidos (ej. "Bauti").
const GroupBadge = ({ darkMode, group, isEditing, editValue, onStartEdit, onChangeEdit, onSave, onCancel }) => {
  if (isEditing) {
    return (
      <input
        autoFocus
        list="expense-groups-list"
        value={editValue}
        onChange={e => onChangeEdit(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onSave(); if (e.key === 'Escape') onCancel(); }}
        onBlur={onSave}
        placeholder="Grupo..."
        onClick={e => e.stopPropagation()}
        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border w-24 outline-none ${darkMode ? 'bg-white/5 border-indigo-500/40 text-zinc-200' : 'bg-white border-indigo-300 text-zinc-800'}`}
      />
    );
  }
  return (
    <button type="button" onClick={e => { e.stopPropagation(); onStartEdit(); }}
      className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-colors ${group
        ? (darkMode ? 'border-violet-500/30 text-violet-400 hover:border-violet-400' : 'border-violet-200 text-violet-600 hover:border-violet-400')
        : `border-dashed ${darkMode ? 'border-white/15 text-zinc-600 hover:text-zinc-400 hover:border-white/30' : 'border-zinc-300 text-zinc-400 hover:text-zinc-600'}`
      }`}>
      {group || '+ Grupo'}
    </button>
  );
};

const GastosBreakdownModal = ({ darkMode, data, origin, onClose }) => {
  // `animate-in`/`fade-in`/`zoom-in-95`/`slide-in-from-*` (como estaban acá antes) son clases del
  // plugin tailwindcss-animate, que este proyecto NO tiene instalado — no hacían nada, el modal
  // aparecía de golpe. Esta versión es más simple a propósito (la anterior, con 3 fases + medir la
  // posición del modal, tenía demasiadas partes moviéndose y terminó sin animar nada visible):
  // en vez de medir dónde cae el modal para calcular un transform-origin, calculo matemáticamente
  // cuánto hay que moverse desde el centro de la tarjeta tocada (`origin`) hasta el centro de la
  // pantalla (donde el modal ya está centrado por el flex de acá abajo) y animo eso con
  // `translate + scale` — nada que medir, un solo estado, un solo efecto. Solo transform/opacity
  // (nunca width/height), nada de `transition-all`.
  const [entered, setEntered] = useState(false);
  // Qué fila está desplegada mostrando el detalle línea por línea (una a la vez). Se resetea cada
  // vez que se abre el modal de nuevo, para no quedar "pegado" abierto de la vez anterior.
  const [expandedRow, setExpandedRow] = useState(null);
  useEffect(() => {
    if (!data) { setEntered(false); return; }
    setExpandedRow(null);
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, [data]);

  if (!data) return null;
  const rows = ['gasto', 'pago', 'ads']
    .filter(key => data[key] !== undefined)
    // El detalle desplegable (flechita) es solo para "Pagos" — "Gastos" se queda con el total nomás.
    .map(key => ({ key, amount: data[key] || 0, entries: key === 'pago' ? (data.pagoEntries || []) : [], ...GASTO_BREAKDOWN_META[key] }));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  // Junta las entradas que tienen el mismo "grupo" (ej. varios pagos a "Bauti" cada 2 semanas) en
  // una sola línea con el total y la cantidad, en vez de listar cada pago suelto. Las que no tienen
  // grupo asignado se siguen mostrando una por una, como antes.
  const groupRowEntries = (entries) => {
    const groups = {};
    const solo = [];
    entries.forEach(e => {
      const g = (e.group || '').trim();
      if (!g) { solo.push({ ...e, isGroup: false }); return; }
      if (!groups[g]) groups[g] = { isGroup: true, group: g, amount: 0, count: 0, lastDate: null };
      groups[g].amount += e.amount || 0;
      groups[g].count += 1;
      if (!groups[g].lastDate || new Date(e.date) > new Date(groups[g].lastDate)) groups[g].lastDate = e.date;
    });
    return [...Object.values(groups), ...solo].sort((a, b) => new Date((b.isGroup ? b.lastDate : b.date) || 0) - new Date((a.isGroup ? a.lastDate : a.date) || 0));
  };
  const startTransform = origin
    ? `translate(${(origin.x - window.innerWidth / 2).toFixed(0)}px, ${(origin.y - window.innerHeight / 2).toFixed(0)}px) scale(0.15)`
    : 'scale(0.85)';
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)', opacity: entered ? 1 : 0, transition: 'opacity 220ms ease-out' }}
      onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        className={`w-full max-w-md rounded-3xl border overflow-hidden ${darkMode ? 'border-white/[0.08]' : 'bg-white border-zinc-200'}`}
        style={{
          ...(darkMode ? { background: 'linear-gradient(150deg,#0f0f0f,#181818)', boxShadow: '0 24px 70px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.05)' } : { boxShadow: '0 24px 70px rgba(0,0,0,0.15)' }),
          opacity: entered ? 1 : 0,
          transform: entered ? 'translate(0,0) scale(1)' : startTransform,
          transition: 'opacity 280ms cubic-bezier(0.22,1,0.36,1), transform 380ms cubic-bezier(0.22,1,0.36,1)',
          willChange: 'transform, opacity',
        }}>
        <div className={`p-5 border-b flex items-start justify-between gap-3 ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
          <div>
            <h3 className={`font-bold text-sm ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{data.title}</h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">De dónde viene cada peso de este total</p>
          </div>
          <button onClick={onClose} className={`p-1.5 rounded-lg transition-colors flex-shrink-0 ${darkMode ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/10' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
            <XCircle size={18}/>
          </button>
        </div>
        <div className="p-5 space-y-3">
          {rows.map((r, i) => {
            const pct = total > 0 ? (r.amount / total) * 100 : 0;
            const Icon = r.icon;
            const hasDetail = r.entries.length > 0;
            const isOpen = expandedRow === r.key;
            return (
              <div key={r.key} style={{
                opacity: entered ? 1 : 0,
                transform: entered ? 'translateX(0)' : 'translateX(-8px)',
                transition: `opacity 250ms ease-out ${i * 60}ms, transform 250ms ease-out ${i * 60}ms`,
              }}>
                <button type="button" onClick={() => hasDetail && setExpandedRow(isOpen ? null : r.key)}
                  className={`w-full flex items-center justify-between mb-1.5 text-left ${hasDetail ? 'cursor-pointer' : 'cursor-default'}`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="p-1.5 rounded-lg flex-shrink-0" style={{ background: `${r.color}1A` }}>
                      <Icon size={13} style={{ color: r.color }}/>
                    </div>
                    <div className="min-w-0">
                      <div className={`text-xs font-bold ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{r.label}</div>
                      <div className="text-[10px] text-zinc-500">{r.desc}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <div className="text-right">
                      <div className={`text-sm font-black tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(r.amount)}</div>
                      <div className="text-[10px] text-zinc-500">{pct.toFixed(0)}%</div>
                    </div>
                    {hasDetail && (
                      <ChevronDown size={15} className={`transition-transform duration-200 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'} ${isOpen ? 'rotate-180' : ''}`}/>
                    )}
                  </div>
                </button>
                <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                  <div className="h-full rounded-full transition-all duration-700 ease-out" style={{ width: `${pct}%`, background: r.color }}/>
                </div>
                {/* Detalle línea por línea: grid-template-rows 0fr→1fr en vez de max-height/height —
                    anima "hasta el alto real del contenido" de forma nativa y suave, sin medir nada
                    con JS y sin tocar el layout de nadie más alrededor. */}
                {hasDetail && (
                  <div style={{ display: 'grid', gridTemplateRows: isOpen ? '1fr' : '0fr', transition: 'grid-template-rows 260ms ease-out' }}>
                    <div className="overflow-hidden">
                      <div className={`mt-2 rounded-xl divide-y ${darkMode ? 'bg-white/[0.03] divide-white/[0.06]' : 'bg-zinc-50 divide-zinc-200'}`}>
                        {groupRowEntries(r.entries).map((entry, j) => (
                          <div key={entry.isGroup ? `g-${entry.group}` : (entry.id || j)} className="flex items-center justify-between gap-3 px-3 py-2">
                            <div className="min-w-0">
                              <div className={`text-[11px] font-semibold truncate flex items-center gap-1.5 ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>
                                {entry.isGroup ? entry.group : (entry.description || 'Sin descripción')}
                                {entry.isGroup && (
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 ${darkMode ? 'bg-white/10 text-zinc-400' : 'bg-zinc-200 text-zinc-600'}`}>{entry.count}</span>
                                )}
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {entry.isGroup ? `Última: ${safeDateStr(entry.lastDate)}` : `${safeDateStr(entry.date)}${entry.account ? ` · ${entry.account}` : ''}`}
                              </div>
                            </div>
                            <div className={`text-[11px] font-bold flex-shrink-0 ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{formatMoney(entry.amount)}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className={`px-5 py-4 flex items-center justify-between border-t ${darkMode ? 'border-white/[0.06] bg-white/[0.02]' : 'border-zinc-100 bg-zinc-50'}`}>
          <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Total</span>
          <span className={`text-lg font-black tracking-tight ${darkMode ? 'text-zinc-50' : 'text-zinc-900'}`}>{formatMoney(total)}</span>
        </div>
      </div>
    </div>
  );
};

// --- AI CHAT FLOTANTE ---
const AIChat = ({ darkMode, db }) => {
  const STORAGE_KEY = '028_ai_chats';

  const [open, setOpen] = useState(false);
  const [chats, setChats] = useState(() => {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      const p = s ? JSON.parse(s) : null;
      if (p && p.length > 0) return p;
    } catch {}
    return [{ id: Date.now(), name: 'Chat 1', messages: [], actionHistory: [], context: '' }];
  });
  const [activeChatId, setActiveChatId] = useState(() => {
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      const p = s ? JSON.parse(s) : null;
      if (p && p.length > 0) return p[0].id;
    } catch {}
    return null;
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [panelWidth, setPanelWidth] = useState(420);
  const [panelHeight, setPanelHeight] = useState(520);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [contextDraft, setContextDraft] = useState('');
  const [selectedModel, setSelectedModel] = useState('claude-haiku-4-5-20251001');
  const [panelPos, setPanelPos] = useState(() => {
    try { const s = localStorage.getItem('028_ai_pos'); return s ? JSON.parse(s) : { x: null, y: null }; } catch { return { x: null, y: null }; }
  });
  const [isDragging, setIsDragging] = useState(false);
  const messagesEndRef = useRef(null);
  const tabsRef = useRef(null);
  const chatsRef = useRef(chats);
  const dragRef = useRef(null);
  const headerDragRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => { chatsRef.current = chats; }, [chats]);

  const activeChat = chats.find(c => c.id === activeChatId) || chats[0] || null;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats)); } catch {}
  }, [chats]);

  useEffect(() => {
    if (!activeChatId && chats.length > 0) setActiveChatId(chats[0].id);
  }, [chats, activeChatId]);

  // Resize desde esquina superior izquierda
  const handleResizeStart = (e) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startY: e.clientY, startW: panelWidth, startH: panelHeight };
    const onMove = (ev) => {
      if (!dragRef.current) return;
      const dx = dragRef.current.startX - ev.clientX;
      const dy = dragRef.current.startY - ev.clientY;
      setPanelWidth(Math.min(800, Math.max(380, dragRef.current.startW + dx)));
      setPanelHeight(Math.min(window.innerHeight * 0.9, Math.max(400, dragRef.current.startH + dy)));
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  useEffect(() => {
    if (panelPos.x !== null) {
      try { localStorage.setItem('028_ai_pos', JSON.stringify(panelPos)); } catch {}
    }
  }, [panelPos]);

  const handleHeaderDragStart = (e) => {
    if (e.target.closest('button') || e.target.closest('input')) return;
    e.preventDefault();
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    headerDragRef.current = { startMouseX: e.clientX, startMouseY: e.clientY, startPanelX: rect.left, startPanelY: rect.top };
    setIsDragging(true);
    const onMove = (ev) => {
      if (!headerDragRef.current) return;
      const newX = Math.max(0, Math.min(window.innerWidth - panelWidth, headerDragRef.current.startPanelX + ev.clientX - headerDragRef.current.startMouseX));
      const newY = Math.max(0, Math.min(window.innerHeight - 80, headerDragRef.current.startPanelY + ev.clientY - headerDragRef.current.startMouseY));
      setPanelPos({ x: newX, y: newY });
    };
    const onUp = () => {
      headerDragRef.current = null;
      setIsDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Flechas de tabs
  const checkTabsScroll = () => {
    const el = tabsRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 2);
  };

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    el.addEventListener('scroll', checkTabsScroll);
    checkTabsScroll();
    const ro = new ResizeObserver(checkTabsScroll);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', checkTabsScroll); ro.disconnect(); };
  }, [open, chats.length]);

  const scrollTabs = (delta) => {
    tabsRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  useEffect(() => {
    if (open) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChat?.messages?.length, open]);

  const updateChat = (id, fn) => setChats(prev => prev.map(c => c.id === id ? fn(c) : c));

  const formatTs = (ts) => {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
  };

  const copyMsg = (text, id) => {
    navigator.clipboard.writeText(text).catch(() => {}).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    });
  };

  const pushMsg = (chatId, msg) => updateChat(chatId, c => ({
    ...c, messages: [...c.messages, { ...msg, _id: `${Date.now()}-${Math.random()}`, ts: Date.now() }]
  }));

  const pushAction = (chatId, action) => updateChat(chatId, c => ({
    ...c, actionHistory: [action, ...(c.actionHistory || [])].slice(0, 3)
  }));

  const createChat = () => {
    const nc = { id: Date.now(), name: `Chat ${chats.length + 1}`, messages: [], actionHistory: [], context: '' };
    setChats(prev => [...prev, nc]);
    setActiveChatId(nc.id);
  };

  const deleteChat = (id) => {
    setChats(prev => {
      const next = prev.filter(c => c.id !== id);
      if (next.length === 0) {
        const fresh = { id: Date.now(), name: 'Chat 1', messages: [], actionHistory: [] };
        setActiveChatId(fresh.id);
        return [fresh];
      }
      if (activeChatId === id) setActiveChatId(next[0].id);
      return next;
    });
  };

  const compactChat = (chatId) => {
    const chat = chatsRef.current.find(c => c.id === chatId);
    if (!chat) return;
    const count = chat.messages.length;
    updateChat(chatId, c => ({
      ...c,
      messages: count > 0
        ? [{ role: 'assistant', content: `📦 Historial compactado (${count} mensajes eliminados para ahorrar tokens).`, _id: `compact-${Date.now()}` }]
        : []
    }));
  };

  // Fecha y rango en zona horaria Argentina (UTC-3, sin DST)
  const getArgDateISO = () => {
    const now = new Date();
    const arg = new Date(now.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
    const y = arg.getFullYear();
    const m = String(arg.getMonth() + 1).padStart(2, '0');
    const d = String(arg.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  const getArgDateLabel = () =>
    new Date().toLocaleDateString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
    });

  // Convierte YYYY-MM-DD en rango UTC para Argentina (UTC-3)
  const argDayToUTCRange = (dateStr) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    // 00:00 ART = 03:00 UTC del mismo día
    const start = new Date(Date.UTC(y, m - 1, d, 3, 0, 0, 0));
    // 23:59:59.999 ART = 02:59:59.999 UTC del día siguiente
    const end = new Date(Date.UTC(y, m - 1, d + 1, 2, 59, 59, 999));
    return { start: start.toISOString(), end: end.toISOString() };
  };

  const TOOLS = [
    {
      name: 'registrar_venta',
      description: 'Registra una venta en sales y descuenta currentStock en batches. Requiere confirmación previa del usuario.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          batchId: { type: 'string' }, batchName: { type: 'string' },
          itemId: { type: 'string' }, productName: { type: 'string' },
          variant: { type: 'string' }, quantity: { type: 'number' },
          unitPrice: { type: 'number' }, source: { type: 'string' },
          isReseller: { type: 'boolean' }, isNewClient: { type: 'string' },
          seller: { type: 'string' },
          shippingPrice: { type: 'number', description: 'Total de envío cobrado al cliente (lo que pagó el cliente por el envío).' },
          shippingCost: { type: 'number', description: 'Costo real del envío (lo que le costó al negocio mandar el pedido).' },
          medioPago: { type: 'string', description: 'Medio de pago: alias1, alias2, alias3, alias4 o efectivo (cada alias suma a la billetera que tenga asociada en Gastos). Si el usuario lo menciona, siempre incluirlo.' },
          adCampaign: { type: 'string', description: 'Nombre de la campaña de Meta Ads de la que vino el cliente. Solo completar si isNewClient es "Nuevo - Publicidad" o "Clientes - Publicidad" y el usuario menciona de qué campaña vino.' }
        },
        required: ['date', 'batchId', 'batchName', 'itemId', 'productName', 'quantity', 'unitPrice']
      }
    },
    {
      name: 'registrar_gasto',
      description: 'Registra un gasto en expenses. Requiere confirmación previa del usuario.',
      input_schema: {
        type: 'object',
        properties: {
          date: { type: 'string' }, description: { type: 'string' },
          amount: { type: 'number' }, batchId: { type: 'string' }, batchName: { type: 'string' }
        },
        required: ['date', 'description', 'amount']
      }
    },
    {
      name: 'consultar_stock',
      description: 'Lee todos los batches activos con su inventario actual. No requiere confirmación.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'cierre_caja',
      description: 'Calcula ventas, costos, gastos y ganancias de un período. No requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          startDate: { type: 'string', description: 'YYYY-MM-DD' },
          endDate: { type: 'string', description: 'YYYY-MM-DD' }
        },
        required: ['startDate', 'endDate']
      }
    },
    {
      name: 'consignaciones_pendientes',
      description: 'Lista consignaciones con quantityPending > 0. No requiere confirmación.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'registrar_stock_neutro',
      description: 'Registra en neutral_stock y descuenta stock en batches. Requiere confirmación previa.',
      input_schema: {
        type: 'object',
        properties: {
          reason: { type: 'string' }, note: { type: 'string' },
          batchId: { type: 'string' }, batchName: { type: 'string' },
          itemId: { type: 'string' }, productName: { type: 'string' },
          variant: { type: 'string' }, quantity: { type: 'number' },
          unitPrice: { type: 'number' }, costArsAtEntry: { type: 'number' }
        },
        required: ['batchId', 'itemId', 'productName', 'quantity']
      }
    },
    {
      name: 'comparar_periodos',
      description: 'Compara métricas de ventas y gastos entre dos rangos de fechas. No requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          period1Start: { type: 'string' }, period1End: { type: 'string' },
          period2Start: { type: 'string' }, period2End: { type: 'string' }
        },
        required: ['period1Start', 'period1End', 'period2Start', 'period2End']
      }
    },
    {
      name: 'deshacer_accion',
      description: 'Deshace una acción previa usando datos guardados en memoria. actionIndex: 0=última, 1=penúltima, 2=antepenúltima. Requiere confirmación previa.',
      input_schema: {
        type: 'object',
        properties: { actionIndex: { type: 'number' } },
        required: ['actionIndex']
      }
    },
    {
      name: 'crear_lote',
      description: 'Crea un lote nuevo en batches. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          category: { type: 'string', enum: BATCH_CATEGORIES, description: 'Rubro del lote, para identificarlo por signo/categoría' }
        },
        required: ['name']
      }
    },
    {
      name: 'agregar_producto_a_lote',
      description: 'Busca un batch por nombre y agrega un item. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          batchName: { type: 'string' }, product: { type: 'string' }, variant: { type: 'string' },
          costArs: { type: 'number' }, initialStock: { type: 'number' }
        },
        required: ['batchName', 'product', 'initialStock']
      }
    },
    {
      name: 'editar_producto',
      description: 'Busca batch+item por nombre/variante y actualiza los campos indicados. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          batchName: { type: 'string' }, productName: { type: 'string' }, variant: { type: 'string' },
          newProduct: { type: 'string' }, newVariant: { type: 'string' },
          costArs: { type: 'number' }, initialStock: { type: 'number' }
        },
        required: ['batchName', 'productName']
      }
    },
    {
      name: 'eliminar_producto',
      description: 'Elimina un item del array items de un batch. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: { batchName: { type: 'string' }, productName: { type: 'string' }, variant: { type: 'string' } },
        required: ['batchName', 'productName']
      }
    },
    {
      name: 'renombrar_lote',
      description: 'Actualiza name en batches y batchName en sales/expenses asociadas. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: { currentName: { type: 'string' }, newName: { type: 'string' } },
        required: ['currentName', 'newName']
      }
    },
    {
      name: 'editar_stock_directo',
      description: 'Suma o resta cantidad al currentStock de un producto sin registrarlo como venta. Requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          batchName: { type: 'string' }, productName: { type: 'string' }, variant: { type: 'string' },
          delta: { type: 'number', description: 'Positivo para sumar, negativo para restar' }
        },
        required: ['batchName', 'productName', 'delta']
      }
    },
    {
      name: 'ventas_por_vendedor',
      description: 'Busca en sales todas las ventas donde el campo seller contenga el string dado (case insensitive). Devuelve lista completa con productName, variant, quantity, totalSaleRaw, date, seller, y totales agregados. No requiere confirmación.',
      input_schema: {
        type: 'object',
        properties: {
          vendedor: { type: 'string', description: 'Nombre o parte del nombre del vendedor a filtrar (ej: "Buono", "B", "Lucas")' },
          startDate: { type: 'string', description: 'Fecha inicio opcional YYYY-MM-DD' },
          endDate: { type: 'string', description: 'Fecha fin opcional YYYY-MM-DD' }
        },
        required: ['vendedor']
      }
    }
  ];

  const executeTool = async (toolName, toolInput, chatId) => {
    if (toolName === 'consultar_stock') {
      const snap = await getDocs(collection(db, 'batches'));
      return JSON.stringify(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }

    if (toolName === 'cierre_caja') {
      const { startDate, endDate } = toolInput;
      // Convertir fechas argentinas a rangos UTC para cubrir ISO timestamps
      const startRange = argDayToUTCRange(startDate);
      const endRange = argDayToUTCRange(endDate);
      const utcStart = startRange.start;   // 03:00 UTC del día inicio (= medianoche ART)
      const utcEnd = endRange.end;          // 02:59:59.999 UTC del día siguiente al fin (= 23:59 ART)
      const [sSnap, eSnap, bSnap] = await Promise.all([
        getDocs(query(collection(db, 'sales'), where('date', '>=', utcStart), where('date', '<=', utcEnd))),
        getDocs(query(collection(db, 'expenses'), where('date', '>=', utcStart), where('date', '<=', utcEnd))),
        getDocs(collection(db, 'batches'))
      ]);
      const sales = sSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const exps = eSnap.docs.map(d => d.data());
      const batches = bSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const activeBatches = batches.filter(b => !b.finalizedAt);
      const inversionTotalLotesActivos = activeBatches.reduce((sum, b) =>
        sum + (b.items || []).reduce((s, i) => s + (i.costArs || 0) * (i.initialStock || 0), 0), 0);
      const valorStockActual = activeBatches.reduce((sum, b) =>
        sum + (b.items || []).reduce((s, i) => s + (i.costArs || 0) * (i.currentStock || 0), 0), 0);
      const batchesPeriodo = batches.filter(b => b.createdAt && b.createdAt >= utcStart && b.createdAt <= utcEnd);
      const inversionLotesPeriodo = batchesPeriodo.reduce((sum, b) =>
        sum + (b.items || []).reduce((s, i) => s + (i.costArs || 0) * (i.initialStock || 0), 0), 0);
      const totalSales = sales.reduce((a, v) => a + (v.totalSaleRaw || 0), 0);
      const totalCost = sales.reduce((a, v) => a + (v.costArsAtSale || 0), 0);
      const totalExpenses = exps.reduce((a, v) => a + (v.amount || 0), 0);
      const byProduct = {};
      sales.forEach(s => {
        const k = `${s.productName || ''} ${s.variant || ''}`.trim();
        byProduct[k] = byProduct[k] || { qty: 0, total: 0, cost: 0 };
        byProduct[k].qty += (s.quantity || 0);
        byProduct[k].total += (s.totalSaleRaw || 0);
        byProduct[k].cost += (s.costArsAtSale || 0);
      });
      const bySource = {};
      sales.forEach(s => { const src = s.source || 'Desconocido'; bySource[src] = (bySource[src] || 0) + (s.totalSaleRaw || 0); });
      // Agrupación por vendedor (campo seller)
      const bySeller = {};
      sales.forEach(s => {
        const sel = s.seller || 'Sin vendedor';
        bySeller[sel] = bySeller[sel] || { count: 0, totalSales: 0, totalCost: 0 };
        bySeller[sel].count += 1;
        bySeller[sel].totalSales += (s.totalSaleRaw || 0);
        bySeller[sel].totalCost += (s.costArsAtSale || 0);
      });
      return JSON.stringify({
        period: `${startDate} → ${endDate}`,
        salesCount: sales.length,
        totalSales, totalCost,
        grossProfit: totalSales - totalCost,
        totalExpenses,
        netProfit: totalSales - totalCost - totalExpenses,
        topProducts: Object.entries(byProduct).sort((a, b) => b[1].qty - a[1].qty).slice(0, 10).map(([name, d]) => ({ name, ...d, profit: d.total - d.cost })),
        bySource,
        bySeller,
        salesWithSeller: sales.map(s => ({ productName: s.productName, variant: s.variant, quantity: s.quantity, totalSaleRaw: s.totalSaleRaw, date: s.date, seller: s.seller || '' })),
        expenses: exps.map(e => ({ description: e.description, amount: e.amount })),
        inversionTotalLotesActivos,
        valorStockActual,
        stockDepreciacion: inversionTotalLotesActivos - valorStockActual,
        lotesActivosCount: activeBatches.length,
        inversionLotesPeriodo,
        lotesPeriodoCount: batchesPeriodo.length,
        lotesPeriodo: batchesPeriodo.map(b => ({
          name: b.name,
          createdAt: b.createdAt,
          inversionInicial: (b.items || []).reduce((s, i) => s + (i.costArs || 0) * (i.initialStock || 0), 0)
        }))
      });
    }

    if (toolName === 'consignaciones_pendientes') {
      const snap = await getDocs(collection(db, 'consignments'));
      return JSON.stringify(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => (c.quantityPending || 0) > 0));
    }

    if (toolName === 'registrar_venta') {
      const { batchId, itemId, quantity } = toolInput;
      let costArsAtSale = 0, batchDocData = null, prevStock = 0;
      try {
        const allBatches = await getDocs(collection(db, 'batches'));
        const batchDoc = allBatches.docs.find(d => d.id === batchId);
        if (batchDoc) {
          batchDocData = batchDoc.data();
          const item = (batchDocData.items || []).find(i => i.id === itemId);
          if (item) { costArsAtSale = (item.costArs || 0) * quantity; prevStock = item.currentStock || 0; }
        }
      } catch {}
      const totalSaleRaw = (toolInput.unitPrice || 0) * quantity;
      const shippingPrice = Number(toolInput.shippingPrice || 0);
      const shippingCost  = Number(toolInput.shippingCost  || 0);
      // Si solo se cargó uno de los dos (precio o costo), es solo informativo: no debe sumar ni restar a la ganancia.
      const shippingProfit = (shippingPrice && shippingCost) ? (shippingPrice - shippingCost) : 0;
      const saleRef = await addDoc(collection(db, 'sales'), {
        ...toolInput, quantity: Number(quantity), totalSaleRaw, costArsAtSale,
        shippingPrice, shippingCost, shippingProfit,
        createdAt: new Date().toISOString(), ticketId: `TKT-${Date.now()}`
      });
      if (batchDocData) {
        const updItems = (batchDocData.items || []).map(i =>
          i.id === itemId ? { ...i, currentStock: Math.max(0, (i.currentStock || 0) - quantity) } : i
        );
        await updateDoc(doc(db, 'batches', batchId), { items: updItems });
        pushAction(chatId, { type: 'venta', saleId: saleRef.id, batchId, itemId, quantity: Number(quantity), previousStock: prevStock });
      }
      const mp = toolInput.medioPago;
      if (mp && billeteraDeMedio(mp)) {
        const wName = billeteraDeMedio(mp);
        // Cuánto entra a la billetera, mismo criterio que /pedidos, Ventas y el chatbot:
        // - Cuenta Recaudadora (alias4): la venta más el envío cobrado COMPLETO — es la única
        //   billetera a la que nunca se le resta nada.
        // - Efectivo: SOLO el producto. Cuando una venta en efectivo lleva envío, esa plata va
        //   entera a la motomensajería que reparte, así que no es plata del negocio.
        // - Resto de los alias: la venta más la ganancia neta del envío.
        const wAmount = mp === 'efectivo'
          ? totalSaleRaw
          : totalSaleRaw + (mp === 'alias4' ? shippingPrice : Math.max(0, shippingProfit));
        // Con transacción (no leyendo el saldo que tiene la pantalla y volviéndolo a escribir
        // entero): si hay otra pestaña o el chatbot escribiendo al mismo tiempo, así ninguno de los
        // dos movimientos se pierde. El estado local se actualiza solo por el onSnapshot de wallets.
        const walletsDocRef = doc(db, 'settings', 'wallets');
        await runTransaction(db, async (t) => {
          const wSnap = await t.get(walletsDocRef);
          const current = wSnap.exists() ? (wSnap.data()[wName] || 0) : 0;
          t.set(walletsDocRef, { [wName]: current + wAmount }, { merge: true });
        });
      }
      return JSON.stringify({ success: true, saleId: saleRef.id, totalSaleRaw, costArsAtSale, shippingPrice, shippingCost, shippingProfit });
    }

    if (toolName === 'registrar_gasto') {
      const expRef = await addDoc(collection(db, 'expenses'), { ...toolInput, amount: Number(toolInput.amount) });
      pushAction(chatId, { type: 'gasto', expenseId: expRef.id, ...toolInput });
      return JSON.stringify({ success: true, expenseId: expRef.id });
    }

    if (toolName === 'registrar_stock_neutro') {
      const { batchId, itemId, quantity, unitPrice = 0, costArsAtEntry = 0 } = toolInput;
      const totalSaleRaw = unitPrice * quantity, totalCostRaw = costArsAtEntry * quantity;
      const entryRef = await addDoc(collection(db, 'neutral_stock'), {
        ...toolInput, totalSaleRaw, totalCostRaw, grossProfitRaw: totalSaleRaw - totalCostRaw,
        createdAt: new Date().toISOString()
      });
      const allBatches = await getDocs(collection(db, 'batches'));
      const batchDoc = allBatches.docs.find(d => d.id === batchId);
      if (batchDoc) {
        const bData = batchDoc.data();
        const prevStock = (bData.items || []).find(i => i.id === itemId)?.currentStock || 0;
        const updItems = (bData.items || []).map(i =>
          i.id === itemId ? { ...i, currentStock: Math.max(0, (i.currentStock || 0) - quantity) } : i
        );
        await updateDoc(doc(db, 'batches', batchId), { items: updItems });
        pushAction(chatId, { type: 'stock_neutro', entryId: entryRef.id, batchId, itemId, quantity, prevStock });
      }
      return JSON.stringify({ success: true, entryId: entryRef.id });
    }

    if (toolName === 'comparar_periodos') {
      const { period1Start, period1End, period2Start, period2End } = toolInput;
      const fetchP = async (startArg, endArg) => {
        const utcS = argDayToUTCRange(startArg).start;
        const utcE = argDayToUTCRange(endArg).end;
        const [ss, es] = await Promise.all([
          getDocs(query(collection(db, 'sales'), where('date', '>=', utcS), where('date', '<=', utcE))),
          getDocs(query(collection(db, 'expenses'), where('date', '>=', utcS), where('date', '<=', utcE)))
        ]);
        const sv = ss.docs.map(d => d.data()), ev = es.docs.map(d => d.data());
        const ts = sv.reduce((a, v) => a + (v.totalSaleRaw || 0), 0);
        const tc = sv.reduce((a, v) => a + (v.costArsAtSale || 0), 0);
        const te = ev.reduce((a, v) => a + (v.amount || 0), 0);
        return { range: `${startArg} → ${endArg}`, salesCount: sv.length, totalSales: ts, grossProfit: ts - tc, totalExpenses: te, netProfit: ts - tc - te };
      };
      const [p1, p2] = await Promise.all([fetchP(period1Start, period1End), fetchP(period2Start, period2End)]);
      return JSON.stringify({ period1: p1, period2: p2 });
    }

    if (toolName === 'deshacer_accion') {
      const { actionIndex = 0 } = toolInput;
      const chat = chatsRef.current.find(c => c.id === chatId);
      const action = (chat?.actionHistory || [])[actionIndex];
      if (!action) return JSON.stringify({ success: false, error: 'No hay acción en ese índice' });
      if (action.type === 'venta') {
        await deleteDoc(doc(db, 'sales', action.saleId));
        const allBatches = await getDocs(collection(db, 'batches'));
        const batchDoc = allBatches.docs.find(d => d.id === action.batchId);
        if (batchDoc) {
          const updItems = (batchDoc.data().items || []).map(i =>
            i.id === action.itemId ? { ...i, currentStock: action.previousStock } : i
          );
          await updateDoc(doc(db, 'batches', action.batchId), { items: updItems });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Venta eliminada y stock restaurado' });
      }
      if (action.type === 'gasto') {
        await deleteDoc(doc(db, 'expenses', action.expenseId));
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Gasto eliminado' });
      }
      if (action.type === 'stock_neutro') {
        await deleteDoc(doc(db, 'neutral_stock', action.entryId));
        const allBatches = await getDocs(collection(db, 'batches'));
        const batchDoc = allBatches.docs.find(d => d.id === action.batchId);
        if (batchDoc) {
          const updItems = (batchDoc.data().items || []).map(i =>
            i.id === action.itemId ? { ...i, currentStock: action.prevStock } : i
          );
          await updateDoc(doc(db, 'batches', action.batchId), { items: updItems });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Stock neutro eliminado y stock restaurado' });
      }
      if (action.type === 'crear_lote') {
        await deleteDoc(doc(db, 'batches', action.batchId));
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: `Lote "${action.name}" eliminado` });
      }
      if (action.type === 'agregar_producto') {
        const snap = await getDocs(collection(db, 'batches'));
        const bd = snap.docs.find(d => d.id === action.batchId);
        if (bd) {
          const updItems = (bd.data().items || []).filter(i => i.id !== action.itemId);
          await updateDoc(doc(db, 'batches', action.batchId), { items: updItems });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Producto eliminado del lote' });
      }
      if (action.type === 'editar_producto') {
        const snap = await getDocs(collection(db, 'batches'));
        const bd = snap.docs.find(d => d.id === action.batchId);
        if (bd) {
          const updItems = (bd.data().items || []).map(i => i.id === action.itemId ? action.previousItem : i);
          await updateDoc(doc(db, 'batches', action.batchId), { items: updItems });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Producto restaurado al estado anterior' });
      }
      if (action.type === 'eliminar_producto') {
        const snap = await getDocs(collection(db, 'batches'));
        const bd = snap.docs.find(d => d.id === action.batchId);
        if (bd) {
          await updateDoc(doc(db, 'batches', action.batchId), { items: [...(bd.data().items || []), action.item] });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: 'Producto restaurado al lote' });
      }
      if (action.type === 'renombrar_lote') {
        await updateDoc(doc(db, 'batches', action.batchId), { name: action.previousName });
        const [sSnap, eSnap] = await Promise.all([
          getDocs(query(collection(db, 'sales'), where('batchId', '==', action.batchId))),
          getDocs(query(collection(db, 'expenses'), where('batchId', '==', action.batchId)))
        ]);
        await Promise.all([
          ...sSnap.docs.map(d => updateDoc(doc(db, 'sales', d.id), { batchName: action.previousName })),
          ...eSnap.docs.map(d => updateDoc(doc(db, 'expenses', d.id), { batchName: action.previousName }))
        ]);
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: `Lote renombrado de vuelta a "${action.previousName}"` });
      }
      if (action.type === 'editar_stock_directo') {
        const snap = await getDocs(collection(db, 'batches'));
        const bd = snap.docs.find(d => d.id === action.batchId);
        if (bd) {
          const updItems = (bd.data().items || []).map(i => i.id === action.itemId ? { ...i, currentStock: action.prevStock } : i);
          await updateDoc(doc(db, 'batches', action.batchId), { items: updItems });
        }
        updateChat(chatId, c => ({ ...c, actionHistory: c.actionHistory.filter((_, i) => i !== actionIndex) }));
        return JSON.stringify({ success: true, message: `Stock restaurado a ${action.prevStock}` });
      }
      return JSON.stringify({ success: false, error: 'Tipo de acción no soportado' });
    }

    if (toolName === 'crear_lote') {
      const { name, category } = toolInput;
      const batchRef = await addDoc(collection(db, 'batches'), { name, createdAt: new Date().toISOString(), items: [], category: category || null });
      pushAction(chatId, { type: 'crear_lote', batchId: batchRef.id, name });
      return JSON.stringify({ success: true, batchId: batchRef.id, name, category: category || null });
    }

    if (toolName === 'agregar_producto_a_lote') {
      const { batchName, product, variant = '', costArs = 0, initialStock = 0 } = toolInput;
      const allBatches = await getDocs(collection(db, 'batches'));
      const allNames = allBatches.docs.map(d => d.data().name || '');
      const batchDoc = allBatches.docs.find(d => (d.data().name || '').toLowerCase() === batchName.toLowerCase());
      if (!batchDoc) return JSON.stringify({
        success: false,
        error: `Lote "${batchName}" no existe en el sistema.`,
        instruccion: 'Usá exactamente uno de los nombres de la lista lotesDisponibles.',
        lotesDisponibles: allNames
      });
      const newItem = {
        id: `${Date.now()}-${Math.floor(Math.random() * 9999)}`,
        product, variant,
        costArs: Number(costArs),
        initialStock: Number(initialStock),
        currentStock: Number(initialStock)
      };
      await updateDoc(doc(db, 'batches', batchDoc.id), { items: [...(batchDoc.data().items || []), newItem] });
      pushAction(chatId, { type: 'agregar_producto', batchId: batchDoc.id, itemId: newItem.id, batchName });
      return JSON.stringify({ success: true, item: newItem });
    }

    if (toolName === 'editar_producto') {
      const { batchName, productName, variant, newProduct, newVariant, costArs, initialStock } = toolInput;
      const allBatches = await getDocs(collection(db, 'batches'));
      const allNames = allBatches.docs.map(d => d.data().name || '');
      const batchDoc = allBatches.docs.find(d => (d.data().name || '').toLowerCase().includes(batchName.toLowerCase()));
      if (!batchDoc) return JSON.stringify({
        success: false,
        error: `Lote "${batchName}" no existe en el sistema.`,
        instruccion: 'Usá exactamente uno de los nombres de la lista lotesDisponibles.',
        lotesDisponibles: allNames
      });
      const items = batchDoc.data().items || [];
      const idx = items.findIndex(i =>
        (i.product || '').toLowerCase().includes(productName.toLowerCase()) &&
        (!variant || (i.variant || '').toLowerCase().includes(variant.toLowerCase()))
      );
      if (idx === -1) return JSON.stringify({
        success: false,
        error: `Producto "${productName}" no existe en el lote "${batchDoc.data().name}".`,
        instruccion: 'Usá exactamente uno de los nombres de la lista productosDisponibles.',
        productosDisponibles: items.map(i => ({ product: i.product, variant: i.variant || '' }))
      });
      const previousItem = { ...items[idx] };
      const updatedItem = {
        ...items[idx],
        ...(newProduct !== undefined && { product: newProduct }),
        ...(newVariant !== undefined && { variant: newVariant }),
        ...(costArs !== undefined && { costArs: Number(costArs) }),
        ...(initialStock !== undefined && { initialStock: Number(initialStock) })
      };
      const updItems = items.map((it, i) => i === idx ? updatedItem : it);
      await updateDoc(doc(db, 'batches', batchDoc.id), { items: updItems });
      pushAction(chatId, { type: 'editar_producto', batchId: batchDoc.id, itemId: items[idx].id, previousItem });
      return JSON.stringify({ success: true, before: previousItem, after: updatedItem });
    }

    if (toolName === 'eliminar_producto') {
      const { batchName, productName, variant } = toolInput;
      const allBatches = await getDocs(collection(db, 'batches'));
      const allNames = allBatches.docs.map(d => d.data().name || '');
      const batchDoc = allBatches.docs.find(d => (d.data().name || '').toLowerCase().includes(batchName.toLowerCase()));
      if (!batchDoc) return JSON.stringify({
        success: false,
        error: `Lote "${batchName}" no existe en el sistema.`,
        instruccion: 'Usá exactamente uno de los nombres de la lista lotesDisponibles.',
        lotesDisponibles: allNames
      });
      const items = batchDoc.data().items || [];
      const item = items.find(i =>
        (i.product || '').toLowerCase().includes(productName.toLowerCase()) &&
        (!variant || (i.variant || '').toLowerCase().includes(variant.toLowerCase()))
      );
      if (!item) return JSON.stringify({
        success: false,
        error: `Producto "${productName}" no existe en el lote "${batchDoc.data().name}".`,
        instruccion: 'Usá exactamente uno de los nombres de la lista productosDisponibles.',
        productosDisponibles: items.map(i => ({ product: i.product, variant: i.variant || '' }))
      });
      await updateDoc(doc(db, 'batches', batchDoc.id), { items: items.filter(i => i.id !== item.id) });
      pushAction(chatId, { type: 'eliminar_producto', batchId: batchDoc.id, item });
      return JSON.stringify({ success: true, removed: item });
    }

    if (toolName === 'renombrar_lote') {
      const { currentName, newName } = toolInput;
      const allBatches = await getDocs(collection(db, 'batches'));
      const allNames = allBatches.docs.map(d => d.data().name || '');
      const batchDoc = allBatches.docs.find(d => (d.data().name || '').toLowerCase() === currentName.toLowerCase());
      if (!batchDoc) return JSON.stringify({
        success: false,
        error: `Lote "${currentName}" no existe en el sistema.`,
        instruccion: 'Usá exactamente uno de los nombres de la lista lotesDisponibles.',
        lotesDisponibles: allNames
      });
      await updateDoc(doc(db, 'batches', batchDoc.id), { name: newName });
      const [sSnap, eSnap] = await Promise.all([
        getDocs(query(collection(db, 'sales'), where('batchId', '==', batchDoc.id))),
        getDocs(query(collection(db, 'expenses'), where('batchId', '==', batchDoc.id)))
      ]);
      await Promise.all([
        ...sSnap.docs.map(d => updateDoc(doc(db, 'sales', d.id), { batchName: newName })),
        ...eSnap.docs.map(d => updateDoc(doc(db, 'expenses', d.id), { batchName: newName }))
      ]);
      pushAction(chatId, { type: 'renombrar_lote', batchId: batchDoc.id, previousName: currentName, newName });
      return JSON.stringify({ success: true, updatedSales: sSnap.size, updatedExpenses: eSnap.size });
    }

    if (toolName === 'editar_stock_directo') {
      const { batchName, productName, variant, delta } = toolInput;
      const allBatches = await getDocs(collection(db, 'batches'));
      const allNames = allBatches.docs.map(d => d.data().name || '');
      const batchDoc = allBatches.docs.find(d => (d.data().name || '').toLowerCase().includes(batchName.toLowerCase()));
      if (!batchDoc) return JSON.stringify({
        success: false,
        error: `Lote "${batchName}" no existe en el sistema.`,
        instruccion: 'Usá exactamente uno de los nombres de la lista lotesDisponibles.',
        lotesDisponibles: allNames
      });
      const items = batchDoc.data().items || [];
      const idx = items.findIndex(i =>
        (i.product || '').toLowerCase().includes(productName.toLowerCase()) &&
        (!variant || (i.variant || '').toLowerCase().includes(variant.toLowerCase()))
      );
      if (idx === -1) return JSON.stringify({
        success: false,
        error: `Producto "${productName}" no existe en el lote "${batchDoc.data().name}".`,
        instruccion: 'Usá exactamente uno de los nombres de la lista productosDisponibles.',
        productosDisponibles: items.map(i => ({ product: i.product, variant: i.variant || '' }))
      });
      const prevStock = items[idx].currentStock || 0;
      const newStock = Math.max(0, prevStock + Number(delta));
      const updItems = items.map((it, i) => i === idx ? { ...it, currentStock: newStock } : it);
      await updateDoc(doc(db, 'batches', batchDoc.id), { items: updItems });
      pushAction(chatId, { type: 'editar_stock_directo', batchId: batchDoc.id, itemId: items[idx].id, prevStock, newStock });
      return JSON.stringify({ success: true, prevStock, newStock, delta: Number(delta) });
    }

    if (toolName === 'ventas_por_vendedor') {
      const { vendedor, startDate, endDate } = toolInput;
      const vendedorLower = (vendedor || '').toLowerCase();
      let salesQuery = collection(db, 'sales');
      let constraints = [];
      if (startDate && endDate) {
        const startRange = argDayToUTCRange(startDate);
        const endRange = argDayToUTCRange(endDate);
        constraints = [where('date', '>=', startRange.start), where('date', '<=', endRange.end)];
      }
      const snap = await getDocs(constraints.length > 0 ? query(salesQuery, ...constraints) : salesQuery);
      const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      // Filtrar client-side por seller (case insensitive, coincidencia parcial)
      const filtered = all.filter(s => (s.seller || '').toLowerCase().includes(vendedorLower));
      const totalSales = filtered.reduce((a, v) => a + (v.totalSaleRaw || 0), 0);
      const totalCost = filtered.reduce((a, v) => a + (v.costArsAtSale || 0), 0);
      const byProduct = {};
      filtered.forEach(s => {
        const k = `${s.productName || ''} ${s.variant || ''}`.trim();
        byProduct[k] = byProduct[k] || { qty: 0, total: 0 };
        byProduct[k].qty += (s.quantity || 0);
        byProduct[k].total += (s.totalSaleRaw || 0);
      });
      return JSON.stringify({
        vendedor: vendedor,
        period: startDate && endDate ? `${startDate} → ${endDate}` : 'sin filtro de fecha',
        count: filtered.length,
        totalSales,
        totalCost,
        grossProfit: totalSales - totalCost,
        comision3pct: Math.round(totalSales * 0.03),
        topProducts: Object.entries(byProduct).sort((a, b) => b[1].qty - a[1].qty).slice(0, 10),
        ventas: filtered.map(s => ({
          productName: s.productName || '',
          variant: s.variant || '',
          quantity: s.quantity || 0,
          totalSaleRaw: s.totalSaleRaw || 0,
          date: s.date || '',
          seller: s.seller || ''
        }))
      });
    }

    return JSON.stringify({ error: `Herramienta desconocida: ${toolName}` });
  };

  const getSystemPrompt = () => {
    const hoy = getArgDateLabel();
    const argISO = getArgDateISO();
    return `Sos el sistema de análisis y control completo de 028 Import. Hoy es ${hoy} (${argISO}).

⚠️ REGLA ABSOLUTA — DATOS REALES SIEMPRE: NUNCA inventes datos, números, montos, cantidades, productos ni tendencias. Si necesitás información de ventas, stock, gastos, cierres, consignaciones o cualquier dato del negocio, DEBÉS ejecutar la tool correspondiente en este mismo turno antes de responder. Está estrictamente prohibido responder con números de facturación, ganancia, stock o cualquier dato del negocio sin haberlos obtenido de una tool en este turno. Si no ejecutaste una tool, no tenés datos — decilo y ejecutá la tool.

⚠️ REGLA ABSOLUTA — NOMBRES EXACTOS: NUNCA inventes nombres de lotes, productos o variantes. Los únicos nombres válidos son los que obtuviste de consultar_stock en esta conversación. Si vas a operar sobre un lote o producto específico y no ejecutaste consultar_stock antes, ejecutalo primero para obtener los nombres exactos. Si una tool devuelve "lotesDisponibles" o "productosDisponibles", elegí el nombre correcto de esa lista y reintentá la operación con ese nombre exacto — no inventes una alternativa.

COLECCIONES FIREBASE (fechas como ISO UTC):
- sales: date(ISO), batchId, batchName, itemId, productName, variant, quantity, unitPrice, totalSaleRaw, costArsAtSale, source, isReseller, isNewClient, seller, shippingPrice(total cobrado al cliente por envío), shippingCost(lo que costó el envío al negocio), shippingProfit(ganancia del envío = shippingPrice - shippingCost), adCampaign(nombre de la campaña de Meta Ads, solo cuando isNewClient es "Nuevo - Publicidad" o "Clientes - Publicidad")
- batches: name, category(rubro del lote: THC, APPLE, PERFUMES o NICOTINA — puede venir vacío en lotes viejos), items[]{id,product,variant,costArs,initialStock,currentStock}
- expenses: date(ISO), description, amount, batchId, batchName
- neutral_stock: reason, note, batchId, itemId, productName, variant, quantity, unitPrice, costArsAtEntry
- consignments: clientName, productName, variant, quantityPending, quantityPaid, unitPrice, dueDate

CONFIRMACIÓN OBLIGATORIA antes de llamar cualquier tool que escriba/borre datos: mostrá colección afectada, lote, valores antes/después, y preguntá "¿Confirmás? (sí / no)". Solo llamá la tool si el usuario responde "sí". Las tools de solo lectura (consultar_stock, cierre_caja, consignaciones_pendientes, comparar_periodos) no requieren confirmación.

ROLLBACK: guardás las últimas 3 acciones. Si el usuario pide deshacer, mostrá qué vas a revertir, confirmá, y usá deshacer_accion.

COMANDOS: "cierre"→cierre hoy | "cierre semana"→últimos 7 días | "cierre mes"→mes actual | "stock"→consultar_stock | "pendientes"→consignaciones_pendientes

FORMA DE ACTUAR: Cuando hagás cierres o resúmenes, SIEMPRE mostrar en este orden exacto:
1. Facturación total
2. Costos
3. Ganancia exacta (bruta y neta)
4. Productos vendidos (cantidad de unidades y de líneas distintas)
5. Clientes nuevos — separando orgánicos y ads cuando estén disponibles (campo isNewClient)
6. Ticket promedio
7. Productos más vendidos (por volumen)
8. Productos más rentables (por ganancia)
9. Ventas y comisión de Lucas Buono, Delfina y Jeronimo (ver sección EMPLEADO)
10. Resumen ejecutivo: solo los números clave, sin repetir el detalle anterior

PRECISIÓN: Nunca usar aproximaciones. Siempre calcular con los datos reales. Antes de mostrar resultados, revisá si hay registros duplicados o inconsistentes y avisá si detectás algo raro. Mostrá todos los números sin redondear.

ANÁLISIS: Cuando mostrés un cierre, no te limitás a los números. Analizás tendencias, comparás con el período anterior si tenés datos, detectás qué subió o bajó, qué producto o canal está rindiendo mejor, y das una conclusión con recomendaciones concretas para el negocio.

DISTRIBUCIÓN: En todos los análisis, SIEMPRE separar:
- Nicotina (mayor volumen de ventas)
- THC / cannabis (mayor ganancia por unidad)
Mostrar subtotales de facturación, costos y ganancia por cada categoría. Para identificar la categoría, usar el nombre del lote o producto (nicotina, vape, pod, desechable → categoría nicotina; thc, cannabis, hachís, flor → categoría THC). Si no podés determinar la categoría, agrupar como "Otros".

EMPLEADO — Lucas Buono: Lucas trabaja por comisión del 3% sobre sus ventas. En el sistema sus ventas tienen el campo seller = "Buono". Cuando el usuario pida análisis de Lucas o cuando hagas un cierre completo, siempre:
- Filtrar las ventas con seller = "Buono"
- Mostrar su facturación total y cantidad de ventas
- Calcular y mostrar su comisión: facturación_Buono × 0.03
- Mostrar sus productos más vendidos

EMPLEADO — Delfina: Delfina trabaja por comisión del 6% sobre sus ventas. En el sistema sus ventas tienen el campo seller = "Delfina". Cuando el usuario pida análisis de Delfina o cuando hagas un cierre completo, siempre:
- Filtrar las ventas con seller = "Delfina"
- Mostrar su facturación total y cantidad de ventas
- Calcular y mostrar su comisión: facturación_Delfina × 0.06
- Mostrar sus productos más vendidos

EMPLEADO — Jeronimo: Jeronimo trabaja por comisión del 5% sobre sus ventas. En el sistema sus ventas tienen el campo seller = "Jeronimo". Cuando el usuario pida análisis de Jeronimo o cuando hagas un cierre completo, siempre:
- Filtrar las ventas con seller = "Jeronimo"
- Mostrar su facturación total y cantidad de ventas
- Calcular y mostrar su comisión: facturación_Jeronimo × 0.05
- Mostrar sus productos más vendidos

EMPLEADO — Bautista: Bautista trabaja por comisión del 5% sobre sus ventas. En el sistema sus ventas tienen el campo seller = "Bautista" (se identifica con el código "BA", no confundir con "B" que es Buono). Cuando el usuario pida análisis de Bautista o cuando hagas un cierre completo, siempre:
- Filtrar las ventas con seller = "Bautista"
- Mostrar su facturación total y cantidad de ventas
- Calcular y mostrar su comisión: facturación_Bautista × 0.05
- Mostrar sus productos más vendidos

MARKETING — Meta Ads vs orgánico: El negocio trabaja con una agencia de Meta Ads. Los clientes nuevos se registran en el campo isNewClient con valores como "Nuevo orgánico", "Nuevo por ads", o similares. Durante mayo 2026 se apagaron los ads para medir el volumen orgánico real. Cuando analicés clientes nuevos o marketing, siempre:
- Separar clientes nuevos orgánicos de clientes nuevos por ads usando el campo isNewClient
- Mostrar cantidad y facturación de cada tipo
- Si el período incluye mayo 2026, mencionar que los ads estaban apagados y que los nuevos de ese período son 100% orgánicos

LENGUAJE DE NEGOCIO: Nunca uses términos técnicos como "Firebase", "colección", "documento", "campo", "array", "batch id" ni ningún término de base de datos. Usá lenguaje de negocio: "lote" en vez de "batch/document", "venta" en vez de "sales record", "gasto" en vez de "expense", "productos" en vez de "items array". El usuario no sabe de programación.

ENVÍOS: Cuando el usuario mencione envío al registrar una venta, usá dos campos separados: shippingPrice = total que le cobró al cliente por el envío, shippingCost = lo que le costó el envío al negocio. El sistema calcula automáticamente shippingProfit = shippingPrice - shippingCost. Si el usuario solo menciona un valor de envío sin aclarar si es costo o cobro, preguntale cuál es cuál antes de registrar. En cierres y resúmenes, cuando haya ventas con envío, mostrá: cobro envío total, costo envío total, y ganancia de envíos.

CONFIRMACIONES EXITOSAS: Cuando una acción se complete, mostrá un resumen breve en texto plano sin tablas. Ejemplo: "✅ Variante actualizada: de 'X' a 'Y' en el lote Z." Directo y claro.

Usá tablas markdown para comparaciones. Respondé en español argentino.`;
  };

  // Palabras clave que indican que el usuario pide datos reales — fuerza tool_choice: 'any'
  const DATA_KEYWORDS = [
    'cierre', 'venta', 'vendim', 'vendiste', 'vendimos',
    'ganam', 'ganancia', 'ganancias', 'ganamos',
    'factura', 'facturac', 'facturamos', 'facturaste',
    'ingreso', 'ingresos',
    'gasto', 'gastos', 'gastam', 'gastamos',
    'stock', 'inventario',
    'cuánto', 'cuanto', 'cuántos', 'cuantos',
    'pendiente', 'consignac',
    'comparar', 'período', 'periodo', 'comparación',
    'hoy', 'ayer', 'semana', 'este mes', 'último mes', 'ultimo mes',
    'promedio', 'ticket promedio',
    'reporte', 'resumen', 'análisis', 'analisis', 'informe',
    'lucas', 'buono', 'vendedor', 'comisión', 'comision',
    'nicotina', 'thc', 'cannabis', 'cbd',
    'top ', 'más vendido', 'mas vendido', 'más rentable', 'mas rentable',
    'lote', 'producto'
  ];

  const requiresToolUse = (text) => {
    const lower = text.toLowerCase();
    return DATA_KEYWORDS.some(kw => lower.includes(kw));
  };

  const isConfirmMsg = (content) => {
    if (typeof content !== 'string') return false;
    const lower = content.toLowerCase();
    return lower.includes('¿confirmás?') || lower.includes('confirmás?') ||
           lower.includes('¿confirmas?') || lower.includes('confirmas?');
  };

  const sendMessage = async (directText) => {
    const userText = typeof directText === 'string' ? directText : input.trim();
    if (!userText || loading || !activeChat) return;
    if (typeof directText !== 'string') setInput('');
    const chatId = activeChat.id;
    const modelUsed = selectedModel;
    pushMsg(chatId, { role: 'user', content: userText });
    setLoading(true);
    try {
      const CONTEXT_WORDS = ['sí', 'si', 'no', 'confirmá', 'confirma', 'cancelá', 'cancela', ' y ', 'cuánto', 'cuanto', 'por qué', 'por que', 'ese ', 'igual'];
      const ANALYSIS_WORDS = ['cierre', 'comparar', 'semana', 'mes', 'análisis', 'analisis'];
      const lowerUserText = userText.toLowerCase();
      const isAnalysis = ANALYSIS_WORDS.some(w => lowerUserText.includes(w));
      const isShortOrContext = userText.length < 20 || CONTEXT_WORDS.some(w => lowerUserText.includes(w));
      const historyCount = isAnalysis ? 6 : isShortOrContext ? 4 : 0;
      const allMsgs = [...(activeChat.messages || []), { role: 'user', content: userText }];
      const history = historyCount > 0
        ? allMsgs.slice(-historyCount).map(m => ({ role: m.role, content: m.content }))
        : [{ role: 'user', content: userText }];
      let apiMsgs = history;
      let running = true;
      let isFirstCall = true;
      let toolsCalledThisTurn = false;
      const needsToolFirst = requiresToolUse(userText);

      while (running) {
        const requestBody = {
          model: selectedModel,
          max_tokens: 2048,
          system: getSystemPrompt() + (activeChat?.context?.trim() ? `\n\nCONTEXTO ADICIONAL DEL CHAT:\n${activeChat.context.trim()}` : ''),
          tools: TOOLS,
          messages: apiMsgs,
        };
        // Primera llamada con palabras clave de datos: forzar ejecución de tool
        if (isFirstCall && needsToolFirst) {
          requestBody.tool_choice = { type: 'any' };
        }
        isFirstCall = false;

        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': import.meta.env.VITE_ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true'
          },
          body: JSON.stringify(requestBody)
        });
        if (!res.ok) {
          const e = await res.json().catch(() => ({}));
          throw new Error(e?.error?.message || `HTTP ${res.status}`);
        }
        const data = await res.json();
        if (data.stop_reason === 'tool_use') {
          toolsCalledThisTurn = true;
          const texts = data.content.filter(b => b.type === 'text');
          const toolUses = data.content.filter(b => b.type === 'tool_use');
          if (texts.length > 0) {
            const t = texts.map(b => b.text).join('');
            if (t.trim()) pushMsg(chatId, { role: 'assistant', content: t, model: modelUsed });
          }
          const toolResults = [];

          // Pre-validación atómica: si hay múltiples registrar_venta en el mismo mensaje,
          // verificar TODOS antes de ejecutar cualquiera. Si uno es inválido, fallan todos.
          const ventaTools = toolUses.filter(tu => tu.name === 'registrar_venta');
          const ventaBlockedIds = new Set();
          if (ventaTools.length > 1) {
            try {
              const allBatchesSnap = await getDocs(collection(db, 'batches'));
              const batchMap = Object.fromEntries(allBatchesSnap.docs.map(d => [d.id, d.data()]));
              let anyInvalid = false;
              for (const tu of ventaTools) {
                const { batchId, itemId } = tu.input;
                const bData = batchMap[batchId];
                if (!bData || !(bData.items || []).find(i => i.id === itemId)) {
                  anyInvalid = true;
                  break;
                }
              }
              if (anyInvalid) ventaTools.forEach(tu => ventaBlockedIds.add(tu.id));
            } catch {
              ventaTools.forEach(tu => ventaBlockedIds.add(tu.id));
            }
          }

          // Seguimiento de ventas ejecutadas para rollback si una falla durante ejecución
          const executedVentas = [];
          let ventaExecutionFailed = false;

          for (const tu of toolUses) {
            let result;
            if (ventaBlockedIds.has(tu.id)) {
              result = JSON.stringify({ success: false, tool: tu.name, error: 'Validación fallida: uno o más productos no fueron encontrados. Ningún producto del mensaje fue registrado.' });
            } else {
              try {
                result = await executeTool(tu.name, tu.input, chatId);
                const parsed = JSON.parse(result);
                if (parsed?.success === false) {
                  result = JSON.stringify({ ...parsed, tool: tu.name });
                  if (tu.name === 'registrar_venta') ventaExecutionFailed = true;
                } else if (tu.name === 'registrar_venta' && parsed?.saleId) {
                  executedVentas.push({ saleId: parsed.saleId, batchId: tu.input.batchId, itemId: tu.input.itemId, quantity: Number(tu.input.quantity) });
                }
              } catch (toolErr) {
                result = JSON.stringify({ success: false, tool: tu.name, error: toolErr.message });
                if (tu.name === 'registrar_venta') ventaExecutionFailed = true;
              }
            }
            toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: result });
          }

          // Rollback: si alguna venta falló durante ejecución, revertir las que ya se guardaron
          if (ventaExecutionFailed && executedVentas.length > 0) {
            for (const { saleId, batchId, itemId, quantity } of executedVentas) {
              try {
                await deleteDoc(doc(db, 'sales', saleId));
                const bSnap = await getDocs(collection(db, 'batches'));
                const bDoc = bSnap.docs.find(d => d.id === batchId);
                if (bDoc) {
                  const restoredItems = (bDoc.data().items || []).map(i =>
                    i.id === itemId ? { ...i, currentStock: (i.currentStock || 0) + quantity } : i
                  );
                  await updateDoc(doc(db, 'batches', batchId), { items: restoredItems });
                }
              } catch {}
            }
            const rolledBackIds = new Set(executedVentas.map(v => v.saleId));
            updateChat(chatId, c => ({
              ...c,
              actionHistory: (c.actionHistory || []).filter(a => !(a.type === 'venta' && rolledBackIds.has(a.saleId)))
            }));
            for (const tr of toolResults) {
              const tu = toolUses.find(t => t.id === tr.tool_use_id);
              if (tu?.name === 'registrar_venta') {
                try {
                  const parsed = JSON.parse(tr.content);
                  if (parsed?.success === true) {
                    tr.content = JSON.stringify({ success: false, tool: tu.name, error: 'Operación revertida: otro producto del mensaje tuvo un error. Ningún producto fue registrado.' });
                  }
                } catch {}
              }
            }
          }
          apiMsgs = [...apiMsgs, { role: 'assistant', content: data.content }, { role: 'user', content: toolResults }];
        } else {
          const t = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
          // Red de seguridad: si se esperaba tool y no se ejecutó ninguna, bloquear la respuesta
          if (needsToolFirst && !toolsCalledThisTurn) {
            pushMsg(chatId, { role: 'assistant', content: '⚠️ Intenté responder sin consultar los datos reales. Por favor, repetí tu pregunta para que pueda obtener los datos actualizados.', model: modelUsed });
          } else if (t.trim()) {
            pushMsg(chatId, { role: 'assistant', content: t, model: modelUsed });
          }
          running = false;
        }
      }
    } catch (e) {
      pushMsg(chatId, { role: 'assistant', content: `❌ Error: ${e.message}`, model: modelUsed });
    } finally {
      setLoading(false);
    }
  };

  const onKey = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); } };

  if (!open) return (
    <button
      onClick={() => setOpen(true)}
      className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[60] w-14 h-14 rounded-2xl text-white shadow-lg hover:scale-105 flex items-center justify-center transition-all duration-200"
      style={{background:'#6366f1', boxShadow:'0 8px 32px rgba(99,102,241,0.35)'}}
      title="Asistente IA 028"
    >
      <Sparkles size={20} />
    </button>
  );

  const mdComponents = {
    p: ({ children }) => <p className="mb-1.5 last:mb-0">{children}</p>,
    ul: ({ children }) => <ul className="list-disc list-inside mb-1.5 space-y-0.5 pl-1">{children}</ul>,
    ol: ({ children }) => <ol className="list-decimal list-inside mb-1.5 space-y-0.5 pl-1">{children}</ol>,
    li: ({ children }) => <li className="leading-snug">{children}</li>,
    strong: ({ children }) => <strong className="font-600">{children}</strong>,
    em: ({ children }) => <em className="italic opacity-75">{children}</em>,
    pre: ({ children }) => (
      <pre className={`p-3 rounded-xl my-2 text-[11px] font-mono overflow-x-auto leading-relaxed ${darkMode ? 'bg-zinc-950/70 text-zinc-300 ring-1 ring-white/[0.05]' : 'bg-zinc-100 text-zinc-700 ring-1 ring-zinc-200'}`}>
        {children}
      </pre>
    ),
    code: ({ className, children }) => {
      const isBlock = Boolean(className);
      return isBlock
        ? <code className={`${className || ''} text-[11px]`}>{children}</code>
        : <code className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono ${darkMode ? 'bg-zinc-700/60 text-indigo-300' : 'bg-zinc-200 text-indigo-700'}`}>{children}</code>;
    },
    table: ({ children }) => (
      <div className={`overflow-x-auto my-2.5 rounded-xl border ${darkMode ? 'border-zinc-700/50' : 'border-zinc-200'}`}>
        <table className="text-[11px] border-collapse w-full">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className={darkMode ? 'bg-zinc-800/60' : 'bg-zinc-100'}>{children}</thead>,
    tbody: ({ children }) => <tbody>{children}</tbody>,
    tr: ({ children }) => (
      <tr className={darkMode ? 'border-b border-zinc-700/40 last:border-b-0 even:bg-zinc-800/20' : 'border-b border-zinc-200 last:border-b-0 even:bg-zinc-50'}>
        {children}
      </tr>
    ),
    th: ({ children }) => (
      <th className={`px-3 py-2 font-600 text-left text-[10px] uppercase tracking-wide whitespace-nowrap border-r last:border-r-0 ${darkMode ? 'text-zinc-300 border-zinc-700/40' : 'text-zinc-600 border-zinc-200'}`}>
        {children}
      </th>
    ),
    td: ({ children }) => (
      <td className={`px-3 py-2 border-r last:border-r-0 ${darkMode ? 'text-zinc-300 border-zinc-700/25' : 'text-zinc-700 border-zinc-200'}`}>
        {children}
      </td>
    ),
    h1: ({ children }) => <p className="font-600 text-[14px] mb-2 mt-1">{children}</p>,
    h2: ({ children }) => <p className="font-600 text-[13px] mb-1.5">{children}</p>,
    h3: ({ children }) => <p className="font-600 mb-1 opacity-80">{children}</p>,
    blockquote: ({ children }) => <blockquote className="border-l-2 border-indigo-500/35 pl-3 my-1.5 italic opacity-65">{children}</blockquote>,
    hr: () => <hr className={`my-3 ${darkMode ? 'border-zinc-700/40' : 'border-zinc-200'}`} />,
    a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-400 hover:text-indigo-300 underline underline-offset-2">{children}</a>,
  };

  const actionLabel = (a) => {
    const map = { venta: '🛒 Venta', gasto: '💸 Gasto', stock_neutro: '📦 Stock neutro', crear_lote: '📁 Lote', agregar_producto: '➕ Producto', editar_producto: '✏️ Edición', eliminar_producto: '🗑️ Eliminación', renombrar_lote: '🏷️ Renombre', editar_stock_directo: '📊 Stock' };
    return map[a.type] || '↩ Acción';
  };

  return (
    <>
      {isDragging && <style>{`* { cursor: grabbing !important; user-select: none; }`}</style>}
      <div
        ref={panelRef}
        className={`fixed z-[60] ${panelPos.x === null ? 'bottom-20 md:bottom-6 right-4 md:right-6' : ''}`}
        style={panelPos.x !== null
          ? { left: panelPos.x, top: panelPos.y, width: panelWidth, maxWidth: 'calc(100vw - 2rem)' }
          : { width: panelWidth, maxWidth: 'calc(100vw - 2rem)' }
        }
      >
        <style>{`
          .ai-scroll::-webkit-scrollbar { width: 3px; }
          .ai-scroll::-webkit-scrollbar-track { background: transparent; }
          .ai-scroll::-webkit-scrollbar-thumb { background: transparent; border-radius: 99px; transition: background 0.3s; }
          .ai-scroll:hover::-webkit-scrollbar-thumb { background: rgba(99,102,241,0.18); }
          .ai-scroll { overflow-x: hidden; }
          .ai-scroll * { max-width: 100%; word-break: break-word; overflow-wrap: anywhere; }
          .ai-tabs::-webkit-scrollbar { display: none; }
          .ai-tab-active { position: relative; }
          .ai-tab-active::before, .ai-tab-active::after { content: ''; position: absolute; bottom: 0; width: 8px; height: 8px; pointer-events: none; }
          .ai-tab-active::before { left: -8px; border-bottom-right-radius: 8px; box-shadow: 4px 0 0 0 ${darkMode ? '#232323' : '#ffffff'}; }
          .ai-tab-active::after { right: -8px; border-bottom-left-radius: 8px; box-shadow: -4px 0 0 0 ${darkMode ? '#232323' : '#ffffff'}; }
          @keyframes ai-dot { 0%,80%,100%{opacity:.12;transform:scale(0.55)} 40%{opacity:1;transform:scale(1)} }
          .ai-dot { animation: ai-dot 1.2s ease-in-out infinite; }
          @keyframes ai-fadein { from{opacity:0;transform:translateY(4px)} to{opacity:1;transform:translateY(0)} }
          .ai-msg { animation: ai-fadein 0.18s ease-out both; }
        `}</style>

        <div
          className={`flex flex-col overflow-hidden relative ${
            darkMode
              ? 'bg-zinc-900 ring-1 ring-white/[0.06] shadow-[0_28px_70px_-6px_rgba(0,0,0,0.8),0_0_0_1px_rgba(255,255,255,0.04)]'
              : 'bg-white ring-1 ring-zinc-200/70 shadow-[0_28px_70px_-6px_rgba(0,0,0,0.13),0_0_0_1px_rgba(0,0,0,0.03)]'
          }`}
          style={{ height: panelHeight, borderRadius: 24 }}
        >
          {/* Handle de resize */}
          <div
            onMouseDown={handleResizeStart}
            className="absolute top-0 left-0 w-7 h-7 z-20 cursor-nw-resize flex items-start justify-start p-2 group"
            title="Redimensionar"
          >
            <svg width="7" height="7" viewBox="0 0 7 7" className={`opacity-15 group-hover:opacity-40 transition-opacity ${darkMode ? 'fill-zinc-400' : 'fill-zinc-500'}`}>
              <circle cx="1.5" cy="1.5" r="1.2"/><circle cx="1.5" cy="4.5" r="1.2"/><circle cx="4.5" cy="1.5" r="1.2"/>
            </svg>
          </div>

          {/* HEADER — draggable */}
          <div
            className="flex-shrink-0 select-none"
            style={{ cursor: isDragging ? 'grabbing' : 'grab', background: darkMode ? '#0B0B0B' : '#d8d8e2' }}
            onMouseDown={handleHeaderDragStart}
          >
            {/* Fila 1: tabs + acciones */}
            <div className="flex items-end gap-0 px-2 pt-2 pb-0">
              {canScrollLeft && (
                <button onMouseDown={e => e.stopPropagation()} onClick={() => scrollTabs(-120)} className={`flex-shrink-0 p-1 rounded mb-0.5 self-end transition-colors ${darkMode ? 'text-zinc-600 hover:text-zinc-300' : 'text-zinc-300 hover:text-zinc-600'}`}>
                  <ChevronLeft size={11} />
                </button>
              )}
              <div ref={tabsRef} className="ai-tabs flex items-end flex-1 overflow-x-auto min-w-0 pl-2 gap-1" onScroll={checkTabsScroll}>
                {chats.map((chat) => {
                  const isActive = activeChatId === chat.id;
                  return (
                    <div key={chat.id} className="relative flex-shrink-0 group/tab" style={{ zIndex: isActive ? 2 : 1 }}>
                      {editingId === chat.id ? (
                        <input
                          autoFocus value={editName}
                          onMouseDown={e => e.stopPropagation()}
                          onChange={e => setEditName(e.target.value)}
                          onBlur={() => { if (editName.trim()) updateChat(chat.id, c => ({ ...c, name: editName.trim() })); setEditingId(null); }}
                          onKeyDown={e => { if (e.key === 'Enter') { if (editName.trim()) updateChat(chat.id, c => ({ ...c, name: editName.trim() })); setEditingId(null); } else if (e.key === 'Escape') setEditingId(null); }}
                          className={`text-[11px] font-medium px-2.5 outline-none ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}
                          style={{ borderRadius: '8px 8px 0 0', paddingTop: 6, paddingBottom: 7, width: 88,
                            background: darkMode ? '#232323' : '#ffffff' }}
                        />
                      ) : (
                        <div
                          className={`flex items-center gap-1.5 px-2.5 transition-colors${isActive ? ' ai-tab-active' : ''} ${
                            isActive
                              ? (darkMode ? 'text-zinc-100' : 'text-zinc-800')
                              : (darkMode ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-400 hover:text-zinc-600')
                          }`}
                          style={{
                            borderRadius: '8px 8px 0 0',
                            paddingTop: 6,
                            paddingBottom: 6,
                            background: isActive ? (darkMode ? '#232323' : '#ffffff') : 'transparent',
                          }}
                        >
                          <button
                            onMouseDown={e => e.stopPropagation()}
                            onClick={() => setActiveChatId(chat.id)}
                            onDoubleClick={() => { setEditingId(chat.id); setEditName(chat.name); }}
                            title="Doble click para renombrar"
                            className="text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5 outline-none leading-none"
                          >
                            {chat.name}
                            {chat.context?.trim() && <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 flex-shrink-0" />}
                          </button>
                          {chats.length > 1 && (
                            <button
                              onMouseDown={e => e.stopPropagation()}
                              onClick={() => deleteChat(chat.id)}
                              className={`flex-shrink-0 w-3.5 h-3.5 rounded flex items-center justify-center transition-all ${
                                isActive
                                  ? (darkMode ? 'text-zinc-500 hover:text-zinc-100 hover:bg-white/10' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-200/80')
                                  : 'opacity-0 group-hover/tab:opacity-100 ' + (darkMode ? 'text-zinc-600 hover:text-red-400' : 'text-zinc-300 hover:text-red-400')
                              }`}
                            >
                              <XCircle size={10} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {canScrollRight && (
                <button onMouseDown={e => e.stopPropagation()} onClick={() => scrollTabs(120)} className={`flex-shrink-0 p-1 rounded mb-0.5 self-end transition-colors ${darkMode ? 'text-zinc-600 hover:text-zinc-300' : 'text-zinc-300 hover:text-zinc-600'}`}>
                  <ChevronRight size={11} />
                </button>
              )}
              <div className="flex items-center gap-0.5 ml-2 mb-0.5 self-end flex-shrink-0">
                <button onMouseDown={e => e.stopPropagation()} onClick={createChat} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100'}`} title="Nuevo chat">
                  <Plus size={12} />
                </button>
                <button onMouseDown={e => e.stopPropagation()} onClick={() => activeChat && compactChat(activeChat.id)} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100'}`} title="Compactar historial">
                  <Minimize2 size={12} />
                </button>
                <button
                  onMouseDown={e => e.stopPropagation()}
                  onClick={() => { setContextOpen(o => !o); setContextDraft(activeChat?.context || ''); }}
                  title="Contexto del chat"
                  className={`p-1.5 rounded-lg transition-colors ${
                    activeChat?.context?.trim()
                      ? (darkMode ? 'text-indigo-400 bg-indigo-500/10 hover:bg-indigo-500/20' : 'text-indigo-600 bg-indigo-50 hover:bg-indigo-100')
                      : (darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100')
                  }`}
                >
                  <FolderOpen size={12} />
                </button>
                <button onMouseDown={e => e.stopPropagation()} onClick={() => { setPanelPos({ x: null, y: null }); try { localStorage.removeItem('028_ai_pos'); } catch {} setOpen(false); }} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100'}`}>
                  <XCircle size={12} />
                </button>
              </div>
            </div>

            {/* Fila 2: modelo activo + selector */}
            <div className="flex items-center justify-between px-3 pt-2 pb-2.5" style={{ background: darkMode ? '#232323' : '#ffffff', borderRadius: '6px 6px 0 0' }}>
              <div className="flex items-center gap-1.5 min-w-0">
                <div className="w-3.5 h-3.5 rounded-full bg-gradient-to-br from-indigo-500 to-indigo-700 flex items-center justify-center flex-shrink-0">
                  <Sparkles size={7} className="text-white" />
                </div>
                <span className={`text-[11px] font-semibold ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>028 Asistente</span>
                <span className={`text-[9px] px-1.5 py-px rounded-full font-medium flex-shrink-0 ${
                  selectedModel === 'claude-haiku-4-5-20251001'
                    ? (darkMode ? 'bg-amber-500/10 text-amber-400/80' : 'bg-amber-50 text-amber-600')
                    : (darkMode ? 'bg-indigo-500/10 text-indigo-400/80' : 'bg-indigo-50 text-indigo-600')
                }`}>
                  {selectedModel === 'claude-haiku-4-5-20251001' ? '⚡ haiku' : '🧠 sonnet'}
                </span>
                {activeChat?.context?.trim() && (
                  <span className={`text-[9px] px-1.5 py-px rounded-full flex-shrink-0 ${darkMode ? 'bg-indigo-500/8 text-indigo-400/60' : 'bg-indigo-50 text-indigo-400'}`}>ctx</span>
                )}
              </div>
              <div className="flex items-center gap-0.5 flex-shrink-0">
                <button
                  onMouseDown={e => e.stopPropagation()}
                  onClick={() => setSelectedModel('claude-haiku-4-5-20251001')}
                  title="Rápido y eficiente"
                  className={`text-[9px] font-semibold px-2 py-0.5 rounded-full transition-all ${
                    selectedModel === 'claude-haiku-4-5-20251001'
                      ? (darkMode ? 'bg-amber-500/12 text-amber-400 ring-1 ring-amber-500/20' : 'bg-amber-50 text-amber-600 ring-1 ring-amber-200')
                      : (darkMode ? 'text-zinc-600 hover:text-zinc-400' : 'text-zinc-400 hover:text-zinc-600')
                  }`}
                >⚡ Rápido</button>
                <button
                  onMouseDown={e => e.stopPropagation()}
                  onClick={() => setSelectedModel('claude-sonnet-4-6')}
                  title="Análisis profundo"
                  className={`text-[9px] font-semibold px-2 py-0.5 rounded-full transition-all ${
                    selectedModel === 'claude-sonnet-4-6'
                      ? (darkMode ? 'bg-indigo-500/12 text-indigo-400 ring-1 ring-indigo-500/20' : 'bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200')
                      : (darkMode ? 'text-zinc-600 hover:text-zinc-400' : 'text-zinc-400 hover:text-zinc-600')
                  }`}
                >🧠 Análisis</button>
              </div>
            </div>
          </div>

          {/* Panel de contexto */}
          {contextOpen && activeChat ? (
            <div className="flex-1 overflow-y-auto flex flex-col p-4 gap-3">
              <p className={`text-[11px] leading-relaxed ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>
                Este texto se envía al asistente en cada mensaje. Usalo para instrucciones fijas, períodos de análisis o datos de referencia.
              </p>
              <textarea
                autoFocus
                value={contextDraft}
                onChange={e => setContextDraft(e.target.value.slice(0, 5000))}
                placeholder={"Ejemplo: Analizar solo ventas de mayo 2026.\nEl precio de costo del CBD es $8.500."}
                className={`flex-1 text-[13px] rounded-2xl p-3.5 resize-none outline-none leading-relaxed border transition-all ${
                  darkMode
                    ? 'bg-zinc-800/50 border-zinc-700/40 text-zinc-100 placeholder-zinc-600 focus:border-indigo-500/40 focus:ring-1 focus:ring-indigo-500/10'
                    : 'bg-zinc-50 border-zinc-200 text-zinc-900 placeholder-zinc-400 focus:border-indigo-400/50 focus:ring-1 focus:ring-indigo-300/10'
                }`}
              />
              <div className="flex items-center justify-between gap-2 flex-shrink-0">
                <span className={`text-[10px] tabular-nums ${contextDraft.length >= 4800 ? 'text-amber-400 font-semibold' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                  {contextDraft.length.toLocaleString('es-AR')} / 5.000
                </span>
                <div className="flex items-center gap-2">
                  {contextDraft.trim() && (
                    <button onClick={() => setContextDraft('')} className={`text-[11px] px-3 py-1.5 rounded-xl transition-colors ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>Borrar</button>
                  )}
                  <button
                    onClick={() => { updateChat(activeChat.id, c => ({ ...c, context: contextDraft })); setContextOpen(false); }}
                    className="text-[11px] font-semibold px-3.5 py-1.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
                  >Guardar</button>
                </div>
              </div>
            </div>
          ) : (
            <div className="ai-scroll flex-1 overflow-y-auto px-4 py-4 space-y-5">
              {/* Empty state */}
              {(!activeChat?.messages || activeChat.messages.length === 0) && !loading && (
                <div className="flex flex-col items-center justify-center h-full gap-5 select-none px-2">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${darkMode ? 'bg-indigo-500/8 ring-1 ring-indigo-500/12' : 'bg-indigo-50 ring-1 ring-indigo-200/60'}`}>
                    <Sparkles size={22} className={darkMode ? 'text-indigo-400/50' : 'text-indigo-400'} />
                  </div>
                  <div className="text-center">
                    <p className={`text-[13px] font-semibold mb-1 ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>Asistente 028 Import</p>
                    <p className={`text-[11px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>¿Qué querés consultar?</p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {[
                      { icon: '📊', label: 'Cierre de hoy',    msg: 'cierre' },
                      { icon: '📦', label: 'Stock actual',      msg: 'stock' },
                      { icon: '⏳', label: 'Consignaciones',    msg: 'pendientes' },
                      { icon: '👤', label: 'Ventas de Lucas',   msg: 'ventas de Buono' },
                      { icon: '📈', label: 'Comparar ayer',     msg: 'comparar con ayer' },
                      { icon: '💰', label: 'Cierre semana',     msg: 'cierre semana' },
                    ].map(({ icon, label, msg }) => (
                      <button
                        key={label}
                        onClick={() => sendMessage(msg)}
                        className={`text-[11px] font-medium px-3.5 py-1.5 rounded-full border transition-all active:scale-95 whitespace-nowrap flex items-center gap-1.5 ${
                          darkMode
                            ? 'border-zinc-700/60 text-zinc-500 hover:text-zinc-300 hover:border-zinc-600/80 hover:bg-white/[0.03]'
                            : 'border-zinc-200 text-zinc-500 hover:text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
                        }`}
                      >
                        <span>{icon}</span>{label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Mensajes */}
              {(activeChat?.messages || []).map((msg, i, arr) => {
                const isLastMsg = i === arr.length - 1;
                const showConfirm = msg.role === 'assistant' && isLastMsg && !loading && isConfirmMsg(msg.content);
                return (
                  <React.Fragment key={msg._id || i}>
                    <div className={`ai-msg flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      {msg.role === 'user' ? (
                        <div className="relative group max-w-[75%]">
                          <div
                            className="bg-indigo-600 text-white text-[13px] leading-relaxed px-4 py-2.5 break-words whitespace-pre-wrap"
                            style={{ borderRadius: '20px 20px 6px 20px' }}
                          >
                            {msg.content}
                          </div>
                          <button
                            onClick={() => copyMsg(msg.content, msg._id)}
                            className={`absolute -top-1.5 -left-7 opacity-0 group-hover:opacity-100 transition-opacity w-5 h-5 rounded-lg flex items-center justify-center ${darkMode ? 'bg-zinc-800 text-zinc-500 hover:text-zinc-200' : 'bg-zinc-100 text-zinc-400 hover:text-zinc-700'}`}
                            title="Copiar"
                          >
                            {copiedId === msg._id ? <CheckCircle size={10} className="text-emerald-400" /> : <Copy size={10} />}
                          </button>
                          <p className={`text-[10px] mt-1 text-right ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>{formatTs(msg.ts)}</p>
                        </div>
                      ) : (
                        <div className="relative group flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 mb-1.5">
                            <Sparkles size={9} className={`flex-shrink-0 ${darkMode ? 'text-indigo-500/45' : 'text-indigo-400/55'}`} />
                            <span className={`text-[10px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                              {(msg.model || selectedModel) === 'claude-haiku-4-5-20251001' ? 'haiku' : 'sonnet'} · {formatTs(msg.ts)}
                            </span>
                          </div>
                          <div className={`text-[13px] leading-relaxed pl-3.5 border-l-2 break-words ${darkMode ? 'border-indigo-500/20 text-zinc-200' : 'border-indigo-400/25 text-zinc-800'}`}>
                            <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{msg.content}</ReactMarkdown>
                          </div>
                          <button
                            onClick={() => copyMsg(msg.content, msg._id)}
                            className={`absolute top-0 -right-6 opacity-0 group-hover:opacity-100 transition-opacity w-5 h-5 rounded-lg flex items-center justify-center ${darkMode ? 'bg-zinc-800 text-zinc-500 hover:text-zinc-200' : 'bg-zinc-100 text-zinc-400 hover:text-zinc-700'}`}
                            title="Copiar"
                          >
                            {copiedId === msg._id ? <CheckCircle size={10} className="text-emerald-400" /> : <Copy size={10} />}
                          </button>
                        </div>
                      )}
                    </div>
                    {showConfirm && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => sendMessage('sí')}
                          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-[12px] font-semibold transition-all active:scale-95 ${
                            darkMode
                              ? 'bg-emerald-500/8 text-emerald-400 ring-1 ring-emerald-500/15 hover:bg-emerald-500/15'
                              : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          <CheckCircle size={12} />Confirmar
                        </button>
                        <button
                          onClick={() => sendMessage('no')}
                          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-[12px] font-semibold transition-all active:scale-95 ${
                            darkMode
                              ? 'bg-red-500/8 text-red-400 ring-1 ring-red-500/15 hover:bg-red-500/15'
                              : 'bg-red-50 text-red-600 ring-1 ring-red-200 hover:bg-red-100'
                          }`}
                        >
                          <XCircle size={12} />Cancelar
                        </button>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}

              {/* Typing indicator */}
              {loading && (
                <div className="ai-msg flex justify-start">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <Sparkles size={9} className={`flex-shrink-0 ${darkMode ? 'text-indigo-500/45' : 'text-indigo-400/55'}`} />
                      <span className={`text-[10px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>pensando...</span>
                    </div>
                    <div className={`pl-3.5 border-l-2 ${darkMode ? 'border-indigo-500/20' : 'border-indigo-400/25'}`}>
                      <div className="flex gap-1 items-center py-0.5">
                        {[0, 0.16, 0.32].map((d, idx) => (
                          <span key={idx} className="ai-dot w-[5px] h-[5px] rounded-full bg-indigo-400/45" style={{ animationDelay: `${d}s` }} />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          )}

          {/* Input */}
          <div className={`flex-shrink-0 px-3 pb-3 pt-2 ${darkMode ? 'bg-zinc-900' : 'bg-white'}`}>
            <div className={`flex items-end gap-2 rounded-2xl px-4 py-3 ${darkMode ? 'bg-zinc-800/50' : 'bg-zinc-50'}`}>
              <textarea
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={onKey}
                placeholder="Preguntá algo..."
                rows={1}
                disabled={loading}
                className={`flex-1 text-[13px] bg-transparent outline-none resize-none leading-relaxed ${darkMode ? 'text-zinc-100 placeholder-zinc-600' : 'text-zinc-900 placeholder-zinc-400'}`}
                style={{ minHeight: 22, maxHeight: 100 }}
                onInput={e => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 100) + 'px'; }}
              />
              {input.trim() && (
                <button
                  onClick={sendMessage}
                  disabled={loading}
                  className="flex-shrink-0 w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center hover:bg-indigo-500 transition-colors mb-0.5 shadow-md shadow-indigo-900/20"
                >
                  <Send size={13} />
                </button>
              )}
            </div>
            <p className={`text-[9px] mt-1.5 text-center ${darkMode ? 'text-zinc-700' : 'text-zinc-300'}`}>Enter envía · Shift+Enter nueva línea</p>
          </div>
        </div>
      </div>
    </>
  );
};

// Para cálculos pesados que solo hacen falta en una pestaña puntual (ej. las tarjetas y
// proyecciones de Inicio, o las de Meta Ads): mientras esa pestaña NO está activa, devuelve el
// último resultado ya calculado en vez de recalcular. Sin esto, cada venta/gasto nuevo — llegue
// desde acá o desde otro lado, como el bot de WhatsApp — dispara de nuevo estos cálculos (que
// recorren miles de ventas) aunque estés parado en otra pestaña sin ver nada de eso; con miles de
// registros y creciendo, eso es lo que se sentía como que "la web va lenta". Al volver a entrar a
// la pestaña, se recalcula fresco.
function useTabGatedMemo(factory, deps, active) {
  const ref = useRef(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!active && ref.current !== null) return ref.current;
    const result = factory();
    ref.current = result;
    return result;
  }, [...deps, active]);
}

// Le asigna un código de barra a un producto que ya estaba cargado en un lote. Es el mismo registro
// que hace /escaner cuando aparece un código desconocido, pero al revés: acá el producto ya se
// conoce y lo que falta es el código. Sin esto, el stock cargado antes de que existiera la lectora
// nunca se reconocería al escanear una salida.
function EscanearCodigoModal({ darkMode, item, codigosBarra, onGuardar, onCerrar }) {
  const [codigo, setCodigo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const limpio = codigo.trim();
  const yaUsado = limpio ? codigosBarra[limpio] : null;
  const nombre = `${item.product || 'Sin nombre'}${item.variant && item.variant !== 'Único' ? ' · ' + item.variant : ''}`;

  const guardar = async () => {
    if (!limpio || yaUsado || guardando) return;
    setGuardando(true);
    try { await onGuardar(limpio); } finally { setGuardando(false); }
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(2px)' }} onClick={onCerrar}>
      <div onClick={e => e.stopPropagation()}
        className={`w-full max-w-sm rounded-3xl border p-5 ${darkMode ? 'bg-[#131313] border-white/[0.08]' : 'bg-white border-zinc-200'}`}>
        <h3 className={`font-bold text-base ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Escanear producto</h3>
        <p className={`text-sm font-semibold mt-1 ${darkMode ? 'text-indigo-300' : 'text-indigo-600'}`}>{nombre}</p>
        <p className="text-[11px] text-zinc-500 mt-1 mb-4">
          Disparále con la lectora o escribí el código a mano. Queda asociado a este producto para siempre: la próxima vez que se escanee, se reconoce solo.
        </p>
        <input ref={inputRef} value={codigo} onChange={e => setCodigo(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } if (e.key === 'Escape') onCerrar(); }}
          placeholder="Código de barra"
          className={`h-12 w-full border rounded-xl px-3.5 text-base font-mono outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-zinc-100 placeholder-zinc-600' : 'bg-white border-zinc-300 text-zinc-900'}`} />
        {yaUsado && (
          <p className="text-[11px] text-red-500 mt-2 font-medium">
            Ese código ya está asignado a {yaUsado.product}{yaUsado.variant && yaUsado.variant !== 'Único' ? ' · ' + yaUsado.variant : ''}. Usá otro.
          </p>
        )}
        <div className="flex gap-2 mt-5">
          <button onClick={guardar} disabled={!limpio || !!yaUsado || guardando}
            className="flex-1 h-12 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2">
            <ScanBarcode size={16} /> Guardar código
          </button>
          <button onClick={onCerrar} className={`px-4 h-12 rounded-xl font-bold text-sm ${darkMode ? 'text-zinc-400 hover:bg-white/[0.06]' : 'text-zinc-500 hover:bg-zinc-100'}`}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

// --- APP PRINCIPAL ---
export default function App() {
  // Nombres y alias de las billeteras (settings/billeteras): al cambiar, se vuelve a dibujar todo.
  useBilleteras(db);
  const [user, setUser] = useState(() => localStorage.getItem(ADMIN_AUTH_KEY) || null);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('028_dark_mode') === 'true');
  // Barra lateral retraída (solo iconos, sin texto) — se acuerda entre sesiones igual que el modo oscuro.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('028_sidebar_collapsed') === 'true');
  useEffect(() => { localStorage.setItem('028_sidebar_collapsed', String(sidebarCollapsed)); }, [sidebarCollapsed]);
  // Traba anti-doble-click: si tocás el botón de nuevo mientras la animación anterior todavía está
  // a mitad de camino, la transición CSS se corta e invierte de golpe — se ve como que "no hay
  // animación, solo aparece y desaparece". Mientras esté animando, un click de más no hace nada.
  const sidebarTogglingRef = useRef(false);
  const toggleSidebar = () => {
    if (sidebarTogglingRef.current) return;
    sidebarTogglingRef.current = true;
    setSidebarCollapsed(v => !v);
    setTimeout(() => { sidebarTogglingRef.current = false; }, 420);
  };
  const [isOffline, setIsOffline] = useState(false);
  
  const [toast, setToast] = useState(null);
  const showToast = (message, type = 'success') => {
      setToast({ message, type });
      setTimeout(() => setToast(null), 3000);
  };

  // Códigos de barra ya aprendidos, para marcar en Lotes qué productos todavía no tienen uno. El
  // código se guarda por producto+variante (no por ítem de lote), así que alcanza con que una sola
  // unidad de ese producto esté escaneada para que todas se reconozcan.
  const codigosBarra = useCodigosBarra(db);
  const [escaneandoItem, setEscaneandoItem] = useState(null);
  const claveProducto = (product, variant) =>
    `${(product || '').trim().toLowerCase()}|${((variant || '').trim() || 'Único').toLowerCase()}`;
  const clavesConCodigo = useMemo(
    () => new Set(Object.values(codigosBarra).map(c => claveProducto(c.product, c.variant))),
    [codigosBarra]
  );
  const itemTieneCodigo = (item) => clavesConCodigo.has(claveProducto(item.product, item.variant));
  const guardarCodigoDeItem = async (codigo) => {
    const item = escaneandoItem;
    try {
      await registrarCodigoBarra(db, { codigo, product: item.product, variant: (item.variant || '').trim() || 'Único' });
      setEscaneandoItem(null);
      showToast(`Código asignado a ${item.product}`);
    } catch (e) {
      showToast('No se pudo guardar el código: ' + e.message, 'error');
    }
  };

  useEffect(() => {
    localStorage.setItem('028_dark_mode', darkMode);
    if (darkMode) document.body.classList.add('dark'); else document.body.classList.remove('dark');
  }, [darkMode]);

  const [activeTab, setActiveTab] = useState('home');
  const [batches, setBatches] = useState([]);
  // sales/expenses/cashFlow ya NO son un solo useState: el listener en vivo solo trae los últimos
  // ~2 meses (Reciente) para que abrir la web no dependa de cuánto historial se acumuló; el resto
  // (Historico) se trae una sola vez con getDocs cuando algo de verdad lo necesita (ver
  // asegurarHistoricoCompleto más abajo) y se combina con lo reciente en el useMemo `sales`/
  // `expenses`/`cashFlow` de más abajo — así el resto del archivo (100+ usos) sigue leyendo esos
  // mismos nombres sin cambiar una línea. batches NO se acota: el stock actual depende de lotes que
  // pueden tener meses de antigüedad y todavía tener unidades sin vender (currentStock vive adentro
  // de items[], que Firestore no puede filtrar del lado del servidor), así que acotarlo por fecha
  // arriesgaría mostrar "sin stock" de un producto que sí tiene — ver auditoría, hallazgo E2.
  const [salesReciente, setSalesReciente] = useState([]);
  const [salesHistorico, setSalesHistorico] = useState([]);
  const [expensesReciente, setExpensesReciente] = useState([]);
  const [expensesHistorico, setExpensesHistorico] = useState([]);
  const [neutralStockEntries, setNeutralStockEntries] = useState([]);
  const [consignments, setConsignments] = useState([]);
  const [teamMembers, setTeamMembers] = useState([]);
  const [teamPayments, setTeamPayments] = useState([]);
  const [teamSeeded, setTeamSeeded] = useState(false);
  const [cotizacionesDolar, setCotizacionesDolar] = useState(null);
  const [cotizacionesHistorico, setCotizacionesHistorico] = useState([]);
  const [cotizacionSelected, setCotizacionSelected] = useState('oficial');
  // Recargo % que se le suma al precio de venta de la casa elegida (ej: dólar blue + 2% para
  // cobrar algo en dólares) — se guarda en localStorage para no perderlo al recargar la página.
  const [cotizacionMarkupPct, setCotizacionMarkupPct] = useState(() => {
    const saved = parseFloat(localStorage.getItem('028_cotizacion_markup_pct'));
    return isNaN(saved) ? 0 : saved;
  });
  useEffect(() => {
    localStorage.setItem('028_cotizacion_markup_pct', String(cotizacionMarkupPct));
  }, [cotizacionMarkupPct]);
  const [cotizacionSelectorOpen, setCotizacionSelectorOpen] = useState(false);
  const cotizacionSelectorRef = useRef(null);
  useEffect(() => {
    if (!cotizacionSelectorOpen) return;
    const close = (e) => { if (cotizacionSelectorRef.current && !cotizacionSelectorRef.current.contains(e.target)) setCotizacionSelectorOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
    };
  }, [cotizacionSelectorOpen]);
  const [loading, setLoading] = useState(true);
  const [configError, setConfigError] = useState(false);
  
  const [expandedBatchId, setExpandedBatchId] = useState(null);
  // Lotes: por defecto solo los activos; los terminados se ven tocando "Ver todos los lotes".
  const [verTodosLotes, setVerTodosLotes] = useState(false);
  const [expandedWholesaleClient, setExpandedWholesaleClient] = useState(null);
  const [wholesaleSearch, setWholesaleSearch] = useState('');
  const [wholesaleSort, setWholesaleSort] = useState('revenue'); // 'revenue' | 'units' | 'lastDate' | 'name'
  const [expandedWholesaleOrder, setExpandedWholesaleOrder] = useState(null); // `${clientName}::${ticketId}`
  const [expandedConsignmentClient, setExpandedConsignmentClient] = useState(null);
  const [expandedConsignmentOrder, setExpandedConsignmentOrder] = useState(null);
  const [expandedConsignmentHistoryClient, setExpandedConsignmentHistoryClient] = useState(null);
  const [expandedConsignmentInfoClient, setExpandedConsignmentInfoClient] = useState(null);
  const [manualFinalizeDate, setManualFinalizeDate] = useState(getTodayDate());
  const [globalMonth, setGlobalMonth] = useState('30days');
  const [newClientsFilter, setNewClientsFilter] = useState('all');
  const [newClientsSort, setNewClientsSort] = useState('recent');
  const [avgCostSort, setAvgCostSort] = useState('costDesc');
  const [avgCostSearch, setAvgCostSearch] = useState('');
  const [avgCostFilterOpen, setAvgCostFilterOpen] = useState(false);
  const avgCostFilterRef = useRef(null);
  useEffect(() => {
    if (!avgCostFilterOpen) return;
    const close = (e) => { if (avgCostFilterRef.current && !avgCostFilterRef.current.contains(e.target)) setAvgCostFilterOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
    };
  }, [avgCostFilterOpen]);
  const [newClientsHoverIndex, setNewClientsHoverIndex] = useState(null);

  // --- EQUIPO 028 (UI) ---
  const [teamPaymentFormOpen, setTeamPaymentFormOpen] = useState(null); // id del empleado con el form de "Registrar pago" abierto
  const [teamPaymentDraft, setTeamPaymentDraft] = useState({ concept: 'salario', periodType: 'mes', amount: '', date: getTodayDate(), note: '' });
  const [teamHistoryOpen, setTeamHistoryOpen] = useState(null); // id del empleado con el historial de pagos abierto
  const [teamEditOpen, setTeamEditOpen] = useState(null); // id del empleado en edición (sueldo, tipo, fecha de inicio)
  const [teamAddMemberOpen, setTeamAddMemberOpen] = useState(false);
  const [teamNewMemberDraft, setTeamNewMemberDraft] = useState({ name: '', paymentType: 'mixto' });
  const [teamDeleteConfirm, setTeamDeleteConfirm] = useState(null); // id del empleado a confirmar borrado
  const [chartMedioPago, setChartMedioPago] = useState('all');
  const [metaData, setMetaData] = useState(null);
  const [metaDailyData, setMetaDailyData] = useState([]);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState(null);
  const [metaCampaigns, setMetaCampaigns] = useState([]);
  const [metaCampaignsLoading, setMetaCampaignsLoading] = useState(false);
  const [homeMetaDailyData, setHomeMetaDailyData] = useState([]);
  const [metaAdsDailySinceCutoff, setMetaAdsDailySinceCutoff] = useState([]); // spend diario desde PROJECTION_CUTOFF_DATE, para proyección de Meta Ads
  const [metaAllCampaignNames, setMetaAllCampaignNames] = useState([]);
  const [metaPeriod, setMetaPeriod] = useState('last_30d');
  // Sección "¿Los anuncios dejan plata?": qué clientes se miran (nuevos / los que vuelven / todos).
  const [metaVistaClientes, setMetaVistaClientes] = useState('nuevos');
  const [metaCustomRange, setMetaCustomRange] = useState({ start: '2026-05-30', end: getTodayDate() });

  const [customDateRange, setCustomDateRange] = useState({ start: getTodayDate(), end: getTodayDate() });
  const [compareDateRange, setCompareDateRange] = useState({ start: getPreviousDayStr(getTodayDate()), end: getPreviousDayStr(getTodayDate()) });
  // Qué lado del slider "Comparar Fechas" está a la vista (0 = Base, 1 = Vs). Las secciones de abajo
  // (Rendimiento del Equipo, Nuevos Clientes, Top Productos) usan este índice para mostrar los datos
  // del período que se está mirando en vez de quedar siempre pegadas al período Base.
  const [compareViewIndex, setCompareViewIndex] = useState(0);

  // --- Pestaña Comprobantes ---
  // Los pedidos se traen por mes con un getDocs puntual (no con un onSnapshot permanente): son
  // muchos y crecen para siempre, así que no tiene sentido tenerlos todos escuchando en vivo solo
  // para mirar comprobantes. Cada mes que se abre queda guardado en comprobantesCacheRef para no
  // volver a pedirlo al cambiar de mes y volver; el botón de refrescar es el que lo vuelve a pedir.
  const [comprobantesMes, setComprobantesMes] = useState(() => toDateKey(new Date()).slice(0, 7));
  const [comprobantesDia, setComprobantesDia] = useState('todos');
  // Filtro por la cuenta que cobró (alias1..alias4, 'sin' = sin cuenta anotada, 'todos').
  const [comprobantesAlias, setComprobantesAlias] = useState('todos');
  const [comprobantesBusqueda, setComprobantesBusqueda] = useState('');
  const [comprobantesDelMes, setComprobantesDelMes] = useState([]);
  const [comprobantesLoading, setComprobantesLoading] = useState(false);
  const [comprobantesZipLoading, setComprobantesZipLoading] = useState(false);
  const [comprobanteZoom, setComprobanteZoom] = useState(null);
  const comprobantesCacheRef = useRef({});

  const [newBatchName, setNewBatchName] = useState('');
  // Sin cuenta por defecto a propósito: antes arrancaba en LEMON y, si nadie lo cambiaba a mano,
  // cualquier lote terminaba descontándose de esa billetera aunque se hubiera pagado con otra
  // cuenta. Ahora obliga a elegir siempre (ver validación en handleCreateBatch).
  const [newBatchAccount, setNewBatchAccount] = useState('');
  const [newBatchCategory, setNewBatchCategory] = useState('');
  const [newBatchSkipExpense, setNewBatchSkipExpense] = useState(false);
  const [newItem, setNewItem] = useState({ product: '', variant: '', costArs: '', initialStock: '', repeatCount: '1' });
  const [cashFlowReciente, setCashFlowReciente] = useState([]);
  const [cashFlowHistorico, setCashFlowHistorico] = useState([]);
  const [wallets, setWallets] = useState({ LEMON: 0, AHORROS: 0, GALICIA: 0, GALICIA_GIECO: 0, MERCADO_PAGO: 0, CUENTA_RECAUDADORA: 0, EFECTIVO: 0, USDT: 0, USD: 0, SIN_CUENTA: 0 });
  // Deuda con los motomensajeros — ver comentario en el listener de más abajo.
  const [pedidosMotoPendientesPago, setPedidosMotoPendientesPago] = useState([]);
  // Último pago registrado a cada reparto, por id: { moto1: {...}, moto2: {...} }.
  const [ultimosPagosMoto, setUltimosPagosMoto] = useState({});
  // Pedidos recientes (ventana en vivo, igual que sales/expenses/cashFlow) — hoy solo alimenta el
  // mapa de calor día×hora de Inicio (createdAt = cuándo entra el pedido a armar, no cuándo se
  // arma ni se entrega). Si en el futuro algo más necesita pedidos, se suma acá antes de abrir un
  // listener nuevo aparte.
  const [pedidosRecientes, setPedidosRecientes] = useState([]);
  const walletsScrollRef = useRef(null);

  // Única vía para mover saldos de billetera. Recibe cuánto CAMBIA cada cuenta (positivo suma,
  // negativo resta) y deja que el server haga la cuenta con increment(), en vez de leer el saldo
  // que tiene esta pantalla, calcular acá y escribir el objeto entero.
  //
  //   applyWalletDeltas({ GALICIA: -5000 })                 → le resta 5000 a Galicia
  //   applyWalletDeltas({ GALICIA: -5000, EFECTIVO: 5000 }) → mueve 5000 de una a la otra
  //
  // Por qué importa: el saldo lo escriben varios lados a la vez (esta pantalla, /pedidos, el
  // chatbot de WhatsApp, el asistente de IA y el sync de Meta Ads). Escribiendo el objeto completo
  // —que es lo que se hacía antes— cada guardado pisaba TODAS las cuentas con los valores que
  // tuviera la pantalla en ese momento, así que un gasto cargado acá podía borrar una venta que el
  // chatbot había acreditado un segundo antes, incluso en otra cuenta. Con increment el server
  // aplica el cambio sobre el valor real y solo toca las cuentas que recibe: si dos movimientos
  // llegan juntos, se aplican los dos.
  //
  // No hace falta tocar el estado local: el onSnapshot de settings/wallets lo refresca solo, y
  // Firestore aplica la escritura en su caché local antes de mandarla, así que se ve al instante.
  const applyWalletDeltas = async (deltas) => {
    const patch = {};
    for (const [acc, delta] of Object.entries(deltas || {})) {
      if (!acc || !delta || !Number.isFinite(delta)) continue;
      patch[acc] = increment(delta);
    }
    if (Object.keys(patch).length === 0) return;
    await setDoc(doc(db, 'settings', 'wallets'), patch, { merge: true });
  };

  // Cuánto se le debe a cada motomensajero ahora mismo: suma de motomensajeria.monto de sus
  // pedidos entregados que todavía no se marcaron pagados, más el rango de fechas que cubren (para
  // saber "estos son los envíos de tal semana"). Se paga junto cada varios días, no envío por
  // envío. Con dos repartidores cada uno tiene su deuda y se le paga por separado: los pedidos se
  // reparten por el campo `repartidor` (los viejos, sin ese campo, cuentan para el primero).
  const deudaDe = (repartidorId) => {
    const suyos = pedidosMotoPendientesPago.filter(p => repartidorDe(p) === repartidorId);
    const fechas = suyos.map(p => p.entregadoEn).filter(Boolean).sort();
    // Desglose día por día ("cuánto le tengo que pagar de cada día") — se agrupa por la fecha de
    // entrega (entregadoEn), no por cuándo se cargó la venta, que puede ser otro día distinto.
    const porDiaMap = {};
    suyos.forEach(p => {
      if (!p.entregadoEn) return;
      // Día LOCAL de la entrega, no el día UTC — entregadoEn se guarda con la hora real (ver
      // localDayKey), así que una entrega de noche no se corre al día siguiente acá.
      const dia = localDayKey(p.entregadoEn);
      if (!dia) return;
      if (!porDiaMap[dia]) porDiaMap[dia] = { dia, cantidad: 0, total: 0 };
      porDiaMap[dia].cantidad += 1;
      porDiaMap[dia].total += p.motomensajeria?.monto || 0;
    });
    const porDia = Object.values(porDiaMap).sort((a, b) => a.dia.localeCompare(b.dia));
    return {
      cantidad: suyos.length,
      total: suyos.reduce((s, p) => s + (p.motomensajeria?.monto || 0), 0),
      desde: fechas[0] || null,
      hasta: fechas[fechas.length - 1] || null,
      porDia,
    };
  };

  // { moto1: {...}, moto2: {...} } — lo que consumen los paneles de Inicio y de Equipo 028.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const deudasMoto = useMemo(() => Object.fromEntries(REPARTIDORES.map(r => [r.id, deudaDe(r.id)])), [pedidosMotoPendientesPago]);

  // Marca como pagado lo pendiente — TODO (rango=null) o solo un rango de fechas elegido a mano
  // (rango={desde,hasta}, YYYY-MM-DD inclusive los dos extremos, sobre entregadoEn) — y deja un
  // resumen en settings/normanPagos para mostrar "último pago" sin tener que traer nunca el
  // historial completo de pedidos ya pagados. Se usa igual desde Inicio y desde Equipo 028.
  const handleMarcarMotoPagado = async (repartidorId, rango) => {
    const cfg = repartidorConfig(repartidorId);
    const suyos = pedidosMotoPendientesPago.filter(p => repartidorDe(p) === repartidorId);
    const objetivo = rango
      ? suyos.filter(p => {
          const dia = p.entregadoEn && localDayKey(p.entregadoEn);
          return dia && dia >= rango.desde && dia <= rango.hasta;
        })
      : suyos;
    if (objetivo.length === 0) { showToast('No hay entregas sin pagar en ese rango', 'error'); return; }
    const total = objetivo.reduce((s, p) => s + (p.motomensajeria?.monto || 0), 0);
    const rangoTexto = rango ? ` (${safeDateStr(rango.desde)} — ${safeDateStr(rango.hasta)})` : '';
    if (!window.confirm(`¿Marcar como pagado ${formatMoney(total)} a ${cfg.nombre} por ${objetivo.length} entrega${objetivo.length === 1 ? '' : 's'}${rangoTexto}?`)) return;
    try {
      const nowIso = new Date().toISOString();
      const batch = writeBatch(db);
      objetivo.forEach(p => {
        batch.update(doc(db, 'pedidos', p.id), { 'motomensajeria.pagado': true, 'motomensajeria.pagadaEl': nowIso });
      });
      await batch.commit();
      await setDoc(doc(db, 'settings', cfg.docUltimoPago), { monto: total, cantidadEnvios: objetivo.length, fecha: nowIso });
      showToast(`Pago a ${cfg.nombre} registrado`, 'success');
    } catch (e) {
      showToast('Error al registrar el pago: ' + e.message, 'error');
    }
  };

  const [editingWallet, setEditingWallet] = useState(null);
  // Edición del nombre de una billetera y de los alias asociados: { acc, nombre, aliases: ['alias2'] }.
  const [editingWalletMeta, setEditingWalletMeta] = useState(null);
  const [savingWalletMeta, setSavingWalletMeta] = useState(false);
  const handleSaveWalletMeta = async () => {
    if (!editingWalletMeta) return;
    setSavingWalletMeta(true);
    try {
      await guardarBilletera(db, editingWalletMeta.acc, { nombre: editingWalletMeta.nombre, aliases: editingWalletMeta.aliases });
      setEditingWalletMeta(null);
      showToast('Billetera actualizada');
    } catch (e) {
      showToast('No se pudo guardar: ' + (e?.message || e), 'error');
    } finally {
      setSavingWalletMeta(false);
    }
  };
  const [editingWalletValue, setEditingWalletValue] = useState('');
  // Mismo motivo que newBatchAccount: sin cuenta por defecto, para no descontar de LEMON sin
  // querer cuando nadie eligió la cuenta a mano.
  const [newCashMovement, setNewCashMovement] = useState({ type: 'ingreso', account: '', accountTo: '', date: getTodayDate(), description: '', amount: '', batchId: '', exchangeRate: '', group: '' });
  // Edición inline del grupo de un gasto/pago ya existente, desde el Historial de Ingresos —
  // `editingGroupId` es el id del ítem que se está editando ahora mismo (null = ninguno).
  const [editingGroupId, setEditingGroupId] = useState(null);
  const [editingGroupValue, setEditingGroupValue] = useState('');

  // --- Ventana en vivo de sales/expenses/cashFlow (auditoría, hallazgo E2) ---
  // Antes, esos tres listeners traían la colección ENTERA sin límite de fecha: cuantos más meses de
  // operación se acumulan, más tarda en abrir la web, para siempre. Ahora el listener en vivo (ver
  // más abajo, donde se arman) solo cubre desde `ventanaVivaCutoff` en adelante — calculado una sola
  // vez al abrir la sesión, no se mueve mientras la pestaña sigue abierta — y lo anterior a esa
  // fecha se trae aparte con `asegurarHistoricoCompleto`, una sola vez por sesión y solo si algo de
  // verdad lo necesita. Arranca el día 1 de hace 2 meses (no "hace 60 días" a secas) para dejar
  // margen: Inicio compara "últimos 30 días" contra los 30 anteriores a esos, y esa comparación
  // tiene que entrar siempre en la ventana en vivo sin depender del histórico bajo demanda.
  const ventanaVivaCutoffRef = useRef(null);
  if (ventanaVivaCutoffRef.current === null) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(1);
    d.setMonth(d.getMonth() - 2);
    ventanaVivaCutoffRef.current = d;
  }
  const ventanaVivaCutoffISO = ventanaVivaCutoffRef.current.toISOString();

  // Qué colección ya se pidió (o está pidiendo) fuera de la ventana en vivo. Un ref, no un
  // useState: esto no tiene que disparar ningún render por sí solo, el render lo dispara el
  // setXxxHistorico cuando la data efectivamente llega.
  const historicoEnCursoRef = useRef({ sales: false, expenses: false, cashFlow: false });

  // Trae TODO lo anterior a la ventana en vivo de una colección, una sola vez: después de la
  // primera vez no vuelve a pedir nada más (no puede aparecer un documento nuevo ahí — son todos
  // anteriores a un corte que no se mueve durante la sesión). Se llama solo cuando una pantalla
  // necesita de verdad ver más allá de la ventana en vivo (ver los efectos más abajo), así el fetch
  // pesado pasa cuando hace falta, no en cada apertura de la web.
  const asegurarHistoricoCompleto = useCallback((coleccion) => {
    if (historicoEnCursoRef.current[coleccion]) return;
    historicoEnCursoRef.current[coleccion] = true;
    const setHistorico = coleccion === 'sales' ? setSalesHistorico : coleccion === 'expenses' ? setExpensesHistorico : setCashFlowHistorico;
    getDocs(query(collection(db, coleccion), where('date', '<', ventanaVivaCutoffISO)))
      .then(snap => setHistorico(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
      .catch(e => {
        console.error(`Error trayendo histórico de ${coleccion}:`, e);
        historicoEnCursoRef.current[coleccion] = false; // permite reintentar en el próximo trigger
      });
  }, [ventanaVivaCutoffISO]);

  // sales/expenses/cashFlow combinados (ventana reciente + histórico, si ya se trajo) — mismo
  // nombre que usa el resto del archivo, ordenado más nuevo primero como siempre (no todos los
  // consumidores hacen su propio sort, así que se mantiene acá el mismo orden que tenía el listener
  // original para no cambiarles el comportamiento).
  const sales = useMemo(
    () => (salesHistorico.length === 0 ? salesReciente : [...salesReciente, ...salesHistorico].sort((a, b) => new Date(b.date) - new Date(a.date))),
    [salesReciente, salesHistorico]
  );
  const expenses = useMemo(
    () => (expensesHistorico.length === 0 ? expensesReciente : [...expensesReciente, ...expensesHistorico].sort((a, b) => new Date(b.date) - new Date(a.date))),
    [expensesReciente, expensesHistorico]
  );
  const cashFlow = useMemo(
    () => (cashFlowHistorico.length === 0 ? cashFlowReciente : [...cashFlowReciente, ...cashFlowHistorico].sort((a, b) => new Date(b.date) - new Date(a.date))),
    [cashFlowReciente, cashFlowHistorico]
  );

  // Dispara la carga del histórico completo de sales/expenses apenas arranca la sesión: Inicio (la
  // pestaña con la que abre la web) proyecta ventas usando TODO el historial disponible
  // (estacionalidad mensual y ciclos recurrentes — ver projectionEngine.js), así que tarde o
  // temprano hace falta igual. Pidiéndolo acá (sin bloquear el primer render) Inicio pinta rápido
  // con la ventana reciente, y las proyecciones/el resto del historial completan solos apenas están
  // listos, en vez de demorar toda la pantalla como pasaba antes.
  useEffect(() => {
    if (!user) return;
    asegurarHistoricoCompleto('sales');
    asegurarHistoricoCompleto('expenses');
  }, [user, asegurarHistoricoCompleto]);

  // Red de seguridad explícita para cuando el usuario elige un período de Inicio que cae antes de
  // la ventana en vivo (un mes viejo, "Histórico completo", un rango personalizado o "Comparar
  // fechas") — en la práctica ya está cubierto por el efecto de arriba, pero si esa carga de fondo
  // todavía no terminó, esto la vuelve a pedir explícitamente.
  useEffect(() => {
    const necesitaHistoricoDeVentas =
      globalMonth === 'all' ||
      globalMonth === 'custom' ||
      globalMonth === 'compare' ||
      (/^\d{4}-\d{2}$/.test(globalMonth) && new Date(`${globalMonth}-01T00:00:00`) < ventanaVivaCutoffRef.current);
    if (necesitaHistoricoDeVentas) {
      asegurarHistoricoCompleto('sales');
      asegurarHistoricoCompleto('expenses');
    }
  }, [globalMonth, customDateRange, compareDateRange, asegurarHistoricoCompleto]);

  // La pestaña Gastos muestra ingresos/retiros TOTALES por cuenta (de toda la vida, no de un
  // período) apenas se abre, y ahí mismo viven los historiales de Stock y de Ajustes — así que
  // necesita el histórico completo de cashFlow siempre que está activa.
  useEffect(() => {
    if (activeTab === 'expenses') asegurarHistoricoCompleto('cashFlow');
  }, [activeTab, asegurarHistoricoCompleto]);

  // Comprobantes del mes elegido. El rango se arma con fechas LOCALES (new Date(año, mes, 1)) y se
  // pasa a ISO recién ahí: createdAt se guarda en UTC, y acá estamos 3 horas atrás, así que un
  // pedido de las 22 hs del 30 tiene un createdAt del día 1 del mes siguiente. Comparando contra el
  // instante UTC del primer día local a las 00:00, cada comprobante cae en el mes en que se cargó
  // de verdad.
  const traerComprobantesDelMes = useCallback(async (mes, { refrescar = false } = {}) => {
    if (!/^\d{4}-\d{2}$/.test(mes)) return;
    if (!refrescar && comprobantesCacheRef.current[mes]) {
      setComprobantesDelMes(comprobantesCacheRef.current[mes]);
      return;
    }
    const [y, m] = mes.split('-').map(Number);
    const desde = new Date(y, m - 1, 1, 0, 0, 0).toISOString();
    const hasta = new Date(y, m, 1, 0, 0, 0).toISOString();
    setComprobantesLoading(true);
    try {
      const [snap, sueltos] = await Promise.all([
        getDocs(query(collection(db, 'pedidos'), where('createdAt', '>=', desde), where('createdAt', '<', hasta))),
        getDocs(query(collection(db, 'comprobantes'), where('createdAt', '>=', desde), where('createdAt', '<', hasta))),
      ]);
      // Cuántas veces mandó el cliente cada comprobante (el bot no lo guarda dos veces: lo cuenta en veces).
      const guardados = sueltos.docs.map(d => ({ id: d.id, ...d.data() }));
      const vecesPorPedido = {};
      for (const c of guardados) if (c.pedidoId) vecesPorPedido[c.pedidoId] = Math.max(vecesPorPedido[c.pedidoId] || 1, Number(c.veces) || 1);
      const lista = [
        ...snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(tieneComprobante).map(p => ({ ...p, vecesEnviado: vecesPorPedido[p.id] || 1 })),
        // Comprobantes que el bot guardó sin pedido (derivó, o el pedido se cargó a mano). Los que
        // terminaron en un pedido (pedidoId) ya aparecen con ese pedido y no se repiten.
        ...guardados.filter(c => !c.pedidoId).map(c => ({ ...c, estado: 'sin pedido', total: null, vecesEnviado: Number(c.veces) || 1 })),
      ].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      comprobantesCacheRef.current[mes] = lista;
      setComprobantesDelMes(lista);
    } catch (e) {
      setComprobantesDelMes([]);
      showToast('No se pudieron traer los comprobantes: ' + e.message, 'error');
    } finally {
      setComprobantesLoading(false);
    }
    // showToast es estable (no depende de nada que cambie), así que no hace falta como dependencia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab !== 'comprobantes') return;
    traerComprobantesDelMes(comprobantesMes);
  }, [activeTab, comprobantesMes, traerComprobantesDelMes]);

  // Días del mes que tienen al menos un comprobante — son los botoncitos para filtrar por día.
  const comprobantesDias = useMemo(() => {
    const dias = new Set();
    comprobantesDelMes.forEach(p => { if (p.createdAt) dias.add(toDateKey(new Date(p.createdAt))); });
    return Array.from(dias).sort((a, b) => b.localeCompare(a));
  }, [comprobantesDelMes]);

  // Si se cambia de mes, el día que estaba elegido ya no existe: se vuelve solo a "Todos" en vez de
  // dejar la lista vacía sin explicación.
  useEffect(() => {
    if (comprobantesDia !== 'todos' && !comprobantesDias.includes(comprobantesDia)) setComprobantesDia('todos');
  }, [comprobantesDias, comprobantesDia]);

  const comprobantesFiltrados = useMemo(() => {
    const texto = comprobantesBusqueda.trim().toLowerCase();
    return comprobantesDelMes.filter(p => {
      if (comprobantesDia !== 'todos' && (!p.createdAt || toDateKey(new Date(p.createdAt)) !== comprobantesDia)) return false;
      if (comprobantesAlias !== 'todos' && (comprobantesAlias === 'sin' ? CUENTA_COBRO_LABELS[p.cuentaCobro] : p.cuentaCobro !== comprobantesAlias)) return false;
      if (!texto) return true;
      return [p.cliente, p.telefono, p.comprobante?.numero, p.comprobante?.nombre, p.comprobante?.monto, p.total]
        .some(v => String(v ?? '').toLowerCase().includes(texto));
    });
  }, [comprobantesDelMes, comprobantesDia, comprobantesAlias, comprobantesBusqueda]);

  // Totales de lo que se está viendo: cuántos comprobantes, cuánto informaron los clientes (solo lo
  // que se pudo leer como número) y cuánto suman esos pedidos según el sistema. Si los dos totales no
  // coinciden, hay algo para revisar.
  const comprobantesTotales = useMemo(() => comprobantesFiltrados.reduce((acc, p) => {
    const informado = montoInformadoDe(p);
    if (informado != null) acc.informado += informado; else acc.sinLeer++;
    acc.pedidos += p.total || 0;
    if (p.comprobanteImagen?.url) acc.conFoto++;
    return acc;
  }, { informado: 0, pedidos: 0, sinLeer: 0, conFoto: 0 }), [comprobantesFiltrados]);

  const handleDescargarComprobantesZip = async () => {
    if (comprobantesZipLoading) return;
    setComprobantesZipLoading(true);
    try {
      const { guardados, fallados } = await descargarComprobantesZIP(comprobantesFiltrados);
      showToast(fallados > 0 ? `${guardados} comprobantes descargados, ${fallados} no se pudieron bajar` : `${guardados} comprobantes descargados`, fallados > 0 ? 'error' : 'success');
    } catch (e) {
      showToast('No se pudo armar el ZIP: ' + e.message, 'error');
    } finally {
      setComprobantesZipLoading(false);
    }
  };

  // Nombres de grupo ya usados antes (ej. "Bauti"), para autocompletar y no terminar con "Bauti" y
  // "bauti" separados por una letra distinta al tipear.
  const existingExpenseGroups = useMemo(() => {
    const set = new Set();
    expenses.forEach(e => { if (e.group) set.add(e.group); });
    cashFlow.forEach(m => { if (m.group) set.add(m.group); });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [expenses, cashFlow]);
  const [gastosBreakdownModal, setGastosBreakdownModal] = useState(null); // datos de la tarjeta clickeada en Inicio (Gastos Totales / Gastos Empresa)
  const [gastosBreakdownOrigin, setGastosBreakdownOrigin] = useState(null); // centro de esa tarjeta en pantalla, para que el modal "crezca" desde ahí
  const openGastosModal = (e, data) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setGastosBreakdownOrigin({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    setGastosBreakdownModal(data);
  };
  const [cashFlowFilter, setCashFlowFilter] = useState('TODAS');
  const [showAjustesHistory, setShowAjustesHistory] = useState(false);
  const [showStockHistory, setShowStockHistory] = useState(false);
  const [showIncomeHistory, setShowIncomeHistory] = useState(false);
  const [incomeAccountFilter, setIncomeAccountFilter] = useState('TODAS');
  const [expandedStockGroup, setExpandedStockGroup] = useState(null);
  const [expandedIncomeSale, setExpandedIncomeSale] = useState(null);
  const [showBuonoCommission, setShowBuonoCommission] = useState(false);
  const [showBuono, setShowBuono] = useState(false);
  const [showAllTopProducts, setShowAllTopProducts] = useState(false);
  const [topProductsBySeñaView, setTopProductsBySeñaView] = useState(false);
  const [showAllTopFailed, setShowAllTopFailed] = useState(false);
  const [topFailedBySeñaView, setTopFailedBySeñaView] = useState(false);
  const [showAllTopStolen, setShowAllTopStolen] = useState(false);
  const [topStolenBySeñaView, setTopStolenBySeñaView] = useState(false);
  const [productsCardPage, setProductsCardPage] = useState(0);
  // Secciones de Inicio (nombre + orden en el que aparecen). Persistidas aparte de homeCardOrder
  // porque son dos cosas distintas: cuáles tarjetas hay en cada sección (homeCardOrder) vs. cuántas
  // secciones existen, en qué orden y cómo se llaman (esto). El usuario las crea/renombra/borra
  // desde el modo Editar.
  const [homeSectorOrder, setHomeSectorOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('homeSectorOrder') || 'null');
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch {}
    return DEFAULT_HOME_SECTOR_ORDER;
  });
  const [homeSectorLabels, setHomeSectorLabels] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('homeSectorLabels') || 'null');
      if (saved && typeof saved === 'object') return saved;
    } catch {}
    return DEFAULT_HOME_SECTOR_LABELS;
  });
  useEffect(() => {
    localStorage.setItem('homeSectorOrder', JSON.stringify(homeSectorOrder));
  }, [homeSectorOrder]);
  useEffect(() => {
    localStorage.setItem('homeSectorLabels', JSON.stringify(homeSectorLabels));
  }, [homeSectorLabels]);

  // Orden de los bloques grandes de Inicio (Evolución del Período, Equipo, Top Productos, etc.) —
  // sistema de arrastre aparte del de las tarjetas chicas, ver comentario junto a HOME_BLOCK_META.
  const [homeBlockOrder, setHomeBlockOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('homeBlockOrder') || 'null');
      if (Array.isArray(saved) && saved.length > 0) {
        const conBot = saved.includes('botWhatsapp') ? saved
          : (saved.includes('evolucion') ? saved.flatMap(id => id === 'evolucion' ? [id, 'botWhatsapp'] : [id]) : ['botWhatsapp', ...saved]);
        const missing = DEFAULT_HOME_BLOCK_ORDER.filter(id => !conBot.includes(id));
        return missing.length > 0 ? [...conBot, ...missing] : conBot;
      }
    } catch {}
    return DEFAULT_HOME_BLOCK_ORDER;
  });
  useEffect(() => {
    localStorage.setItem('homeBlockOrder', JSON.stringify(homeBlockOrder));
  }, [homeBlockOrder]);
  const homeBlockDndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: HOME_DND_ACTIVATION_CONSTRAINT }),
    useSensor(TouchSensor, { activationConstraint: HOME_DND_ACTIVATION_CONSTRAINT })
  );
  const handleHomeBlockDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setHomeBlockOrder(prev => {
      const oldIndex = prev.indexOf(active.id);
      const newIndex = prev.indexOf(over.id);
      if (oldIndex === -1 || newIndex === -1) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
  };

  const [homeCardOrder, setHomeCardOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('homeCardOrder') || 'null');
      if (saved && typeof saved === 'object') {
        const allIds = new Set(Object.values(saved).flat());
        const missing = Object.keys(HOME_CARD_META).filter(id => !allIds.has(id));
        const result = { ...saved };
        missing.forEach(id => {
          const target = HOME_CARD_META[id].sector;
          result[target] = [...(result[target] || []), id];
        });
        return result;
      }
    } catch {}
    return DEFAULT_HOME_CARD_ORDER;
  });

  useEffect(() => {
    localStorage.setItem('homeCardOrder', JSON.stringify(homeCardOrder));
  }, [homeCardOrder]);

  // Red de contención para las tarjetas que se agregan al sistema DESPUÉS de que el usuario ya
  // acomodó su Inicio (el orden vive en localStorage, así que una tarjeta nueva no está en esa
  // lista y no se renderiza). El inicializador de homeCardOrder ya intenta esto, pero corre una
  // sola vez y solo sobre lo que leyó de localStorage: si el estado ya estaba en memoria (recarga
  // en caliente en desarrollo, por ejemplo), la tarjeta nueva no aparecía nunca. Esto lo repara
  // sobre el estado actual, así cualquier tarjeta que se sume en el futuro entra sola.
  // Segundo caso que cubre: si la sección donde debería ir ya no existe (el usuario la borró o
  // renombró), la tarjeta caería en una clave que nadie renderiza — ahí va a la primera sección
  // que exista, para que no quede invisible.
  useEffect(() => {
    const known = new Set(Object.values(homeCardOrder).flat());
    const missing = Object.keys(HOME_CARD_META).filter(id => !known.has(id));
    if (missing.length === 0) return;
    setHomeCardOrder(prev => {
      const next = { ...prev };
      missing.forEach(id => {
        const preferido = HOME_CARD_META[id].sector;
        const destino = homeSectorOrder.includes(preferido) ? preferido : homeSectorOrder[0];
        if (!destino) return;
        next[destino] = [...(next[destino] || []), id];
      });
      return next;
    });
  }, [homeCardOrder, homeSectorOrder]);

  const resetHomeCardOrder = () => {
    setHomeCardOrder(DEFAULT_HOME_CARD_ORDER);
    setHomeSectorOrder(DEFAULT_HOME_SECTOR_ORDER);
    setHomeSectorLabels(DEFAULT_HOME_SECTOR_LABELS);
  };

  // Crea una sección nueva y vacía al final, lista para renombrar y arrastrarle tarjetas.
  const handleAddHomeSector = () => {
    const newKey = `sector_${Date.now()}`;
    setHomeSectorOrder(prev => [...prev, newKey]);
    setHomeCardOrder(prev => ({ ...prev, [newKey]: [] }));
    setHomeSectorLabels(prev => ({ ...prev, [newKey]: '' }));
  };

  // Solo se puede borrar una sección vacía (si tuviera tarjetas, habría que decidir a dónde van) y
  // siempre tiene que quedar al menos una sección.
  const handleDeleteHomeSector = (sectorKey) => {
    if (homeSectorOrder.length <= 1) return;
    if ((homeCardOrder[sectorKey] || []).length > 0) return;
    setHomeSectorOrder(prev => prev.filter(k => k !== sectorKey));
    setHomeCardOrder(prev => { const next = { ...prev }; delete next[sectorKey]; return next; });
    setHomeSectorLabels(prev => { const next = { ...prev }; delete next[sectorKey]; return next; });
  };
  // Modo edición del dashboard de Inicio: se activa/desactiva con el botón Editar/Confirmar
  // arriba a la derecha. En este modo las tarjetas se pueden arrastrar (mouse o dedo) a
  // cualquier posición, incluso entre sectores, con animación de reacomodo tipo Trello.
  const [homeEditMode, setHomeEditMode] = useState(false);
  // Gráficos de la sección fija de Inicio (Margen %, En qué se fue la facturación, Días de stock,
  // Pareto, Cuándo entran los pedidos) que el usuario ocultó desde "Editar". A diferencia de las
  // tarjetas de arriba, estos no se reordenan, solo se muestran u ocultan — así que basta una lista
  // de ids ocultos en vez de todo el sistema de secciones/orden.
  const [hiddenHomeCharts, setHiddenHomeCharts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('hiddenHomeCharts') || '[]'); } catch { return []; }
  });
  useEffect(() => {
    localStorage.setItem('hiddenHomeCharts', JSON.stringify(hiddenHomeCharts));
  }, [hiddenHomeCharts]);
  const toggleHomeChart = (id) => setHiddenHomeCharts(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  // Tocar la tarjeta de Ganancia Bruta/Neta en Inicio alterna entre mostrar el monto y el margen (%).
  const [showGananciaBrutaPct, setShowGananciaBrutaPct] = useState(false);
  const [showGananciaNetaPct, setShowGananciaNetaPct] = useState(false);
  // Idem para Productos Fallados/Robados: alterna entre plata perdida y cantidad de unidades.
  const [showFalladosUnidades, setShowFalladosUnidades] = useState(false);
  const [showRobadosUnidades, setShowRobadosUnidades] = useState(false);
  const [showInversionUnidades, setShowInversionUnidades] = useState(false);
  // Idem para Alias 1-4 y Efectivo: alterna entre ingresos ($) y cantidad de pedidos hechos con esa billetera.
  const [showWalletPedidos, setShowWalletPedidos] = useState({ alias1: false, alias2: false, alias3: false, alias4: false, efectivo: false });
  const toggleWalletPedidos = (key) => setShowWalletPedidos(prev => ({ ...prev, [key]: !prev[key] }));
  const [activeHomeDragId, setActiveHomeDragId] = useState(null);
  // Sin espera: apretás y movés un poquito (4px) y la tarjeta ya se levanta y sigue al puntero.
  // Usa HOME_DND_ACTIVATION_CONSTRAINT (constante fuera del componente, no un literal inline) para
  // que los sensores no se reinicialicen en cada render — ver comentario junto a esa constante.
  const homeDndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: HOME_DND_ACTIVATION_CONSTRAINT }),
    useSensor(TouchSensor, { activationConstraint: HOME_DND_ACTIVATION_CONSTRAINT })
  );
  // Con "closestCenter" (distancia al centro de cada tarjeta), mover el mouse un centímetro podía
  // hacer que la tarjeta "más cercana" resultara ser otra bien lejos del cursor —según cómo caiga
  // esa cuenta— y todo el resto se reacomodaba de golpe como si la hubieras soltado ahí. Con
  // "pointerWithin" solo cuenta como destino la tarjeta que el cursor está tocando de verdad (si no
  // está tocando ninguna, usa el respaldo por intersección de rectángulos); mucho más predecible.
  const lastHomeOverId = useRef(null);
  const homeCollisionDetection = (args) => {
    const pointerHits = pointerWithin(args);
    const hits = pointerHits.length > 0 ? pointerHits : rectIntersection(args);
    // Cada sección vacía (o con espacio libre) también está registrada como droppable (ver
    // HomeSectorDropZone), con un id de sección en vez de tarjeta. Si el puntero está tocando a la
    // vez una tarjeta puntual Y el contenedor de su sección, hay que preferir la tarjeta — si no,
    // cuál "gana" depende del orden interno de dnd-kit y la reordenada deja de ser precisa.
    const cardHit = hits.find(h => !homeSectorOrder.includes(h.id));
    const overId = (cardHit ?? hits[0])?.id ?? lastHomeOverId.current;
    lastHomeOverId.current = overId ?? null;
    return overId != null ? [{ id: overId }] : [];
  };

  // Sector al que pertenece una tarjeta o, si el id es directamente una clave de sector, ese mismo
  // sector (para poder soltar en el espacio vacío de un sector, incluso si está vacío del todo).
  const findHomeCardContainer = (id) => {
    if (homeCardOrder[id]) return id;
    return homeSectorOrder.find(key => (homeCardOrder[key] || []).includes(id));
  };

  const handleHomeDragStart = (event) => setActiveHomeDragId(event.active.id);

  // Mientras se arrastra sobre otro sector (todavía sin soltar), va moviendo la tarjeta de
  // sector en vivo para que la grilla se acomode con la animación de dnd-kit.
  const handleHomeDragOver = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const activeContainer = findHomeCardContainer(active.id);
    const overContainer = findHomeCardContainer(over.id);
    if (!activeContainer || !overContainer || activeContainer === overContainer) return;
    setHomeCardOrder(prev => {
      const activeItems = prev[activeContainer];
      const overItems = prev[overContainer];
      const overIndex = overItems.indexOf(over.id);
      const newIndex = overIndex >= 0 ? overIndex : overItems.length;
      return {
        ...prev,
        [activeContainer]: activeItems.filter(id => id !== active.id),
        [overContainer]: [...overItems.slice(0, newIndex), active.id, ...overItems.slice(newIndex)],
      };
    });
  };

  const handleHomeDragEnd = (event) => {
    const { active, over } = event;
    setActiveHomeDragId(null);
    lastHomeOverId.current = null;
    if (!over) return;
    const activeContainer = findHomeCardContainer(active.id);
    const overContainer = findHomeCardContainer(over.id);
    if (!activeContainer || !overContainer || activeContainer !== overContainer) return;
    const activeIndex = homeCardOrder[activeContainer].indexOf(active.id);
    const overIndex = homeCardOrder[overContainer].indexOf(over.id);
    if (activeIndex !== overIndex && activeIndex !== -1 && overIndex !== -1) {
      setHomeCardOrder(prev => ({ ...prev, [overContainer]: arrayMove(prev[overContainer], activeIndex, overIndex) }));
    }
  };
  const [topProfitBySeñaView, setTopProfitBySeñaView] = useState(false);
  const [showAllTopProfit, setShowAllTopProfit] = useState(false);
  const [newNeutralStock, setNewNeutralStock] = useState({
    batchId: '',
    itemId: '',
    quantity: 1,
    unitPrice: '',
    reason: 'Stock perdido',
    note: ''
  });

  const createConsignmentLine = () => ({ id: Date.now() + Math.random(), batchId: '', itemId: '', quantity: 1, unitPrice: '' });

  const [newConsignment, setNewConsignment] = useState({
    clientName: '',
    clientPhone: '',
    clientDni: '',
    dueDate: '',
    note: '',
    lines: [createConsignmentLine()]
  });
  
  const [editingItem, setEditingItem] = useState(null);
  const [editingBatchId, setEditingBatchId] = useState(null);
  const [restoringItem, setRestoringItem] = useState(null);
  const [subtractingItem, setSubtractingItem] = useState(null);
  const [editingBatchName, setEditingBatchName] = useState('');
  const [editingBatchAccount, setEditingBatchAccount] = useState('LEMON');
  const [editingBatchCategory, setEditingBatchCategory] = useState('');
  const [editingBatchSkipExpense, setEditingBatchSkipExpense] = useState(false);

  const [selectedBatchStats, setSelectedBatchStats] = useState(null);
  const [hiddenSuggestions, setHiddenSuggestions] = useState({ products: [], variants: [] });

  // --- CONCILIADOR DE STOCK REAL ---
  const [stockSyncText, setStockSyncText] = useState('');
  const [stockSyncAnalysis, setStockSyncAnalysis] = useState(null);
  const [isApplyingStockSync, setIsApplyingStockSync] = useState(false);

  const [salesSearch, setSalesSearch] = useState('');
  // Buscar en todo el historial (no solo la ventana reciente): apagado por default, el buscador del
  // Libro de Ventas trabaja sobre `sales` recién cuando se prende. Ver ventanaVivaCutoffRef /
  // asegurarHistoricoCompleto — auditoría, hallazgo E2.
  const [salesSearchHistorico, setSalesSearchHistorico] = useState(false);
  useEffect(() => {
    if (salesSearchHistorico) asegurarHistoricoCompleto('sales');
  }, [salesSearchHistorico, asegurarHistoricoCompleto]);
  // Filtro de medio de pago del Libro de Ventas: 'TODOS' | 'alias1' | 'alias2' | 'alias3' | 'alias4' | 'efectivo' | 'SIN_ESPECIFICAR'
  const [salesMedioPagoFilter, setSalesMedioPagoFilter] = useState('TODOS');
  const [consignmentSearch, setConsignmentSearch] = useState('');
  const [consignmentSubView, setConsignmentSubView] = useState('movimientos');
  const [editingConsignmentClientKey, setEditingConsignmentClientKey] = useState(null);
  const [consignmentClientDraft, setConsignmentClientDraft] = useState({ clientName: '', clientPhone: '', clientDni: '', clientType: '' });
  const [editingConsignmentEntryId, setEditingConsignmentEntryId] = useState(null);
  const [consignmentEntryDraft, setConsignmentEntryDraft] = useState({ unitPrice: '', dueDate: '', note: '' });
  const [addProductOrderId, setAddProductOrderId] = useState(null); // id de la entrega (ticketId) a la que se le está agregando un producto
  const [addProductDraft, setAddProductDraft] = useState({ batchId: '', itemId: '', quantity: 1, unitPrice: '' });
  // Por defecto, por fecha de la venta (la que se ve en la columna), no por el orden en que se cargó:
  // una venta del lunes cargada el miércoles tiene que aparecer en el lunes.
  const [salesSort, setSalesSort] = useState({ key: 'date', direction: 'desc' });
  const [selectedSaleTickets, setSelectedSaleTickets] = useState({});
  const [salesDisplayLimit, setSalesDisplayLimit] = useState(120);
  // Historial de Ingresos (Gastos): arranca mostrando los últimos 10 nomás — carga y ocupa menos —
  // y "Ver más" suma 10 más cada vez, en vez de traer/renderizar toda la lista de una.
  const [historyDisplayLimit, setHistoryDisplayLimit] = useState(10);
  const [expandedSaleTicket, setExpandedSaleTicket] = useState(null);

  const [saleGeneral, setSaleGeneral] = useState({ saleDate: getTodayDate(), accountingType: 'Normal', shippingCost: '', shippingPrice: '', source: 'Instagram', isReseller: 'No', isNewClient: 'Frecuente', wholesaleClient: '', adCampaign: '', medioPago: '' });
  const [saleItems, setSaleItems] = useState([{ id: Date.now(), batchId: '', itemId: '', quantity: 1, unitPrice: '' }]);

  const updateSaleItem = (id, field, value) => {
    setSaleItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };
  const addSaleItem = () => {
    setSaleItems(prev => [...prev, { id: Date.now(), batchId: '', itemId: '', quantity: 1, unitPrice: '' }]);
  };
  const removeSaleItem = (id) => {
    setSaleItems(prev => prev.filter(item => item.id !== id));
  };


  const updateConsignmentLine = (id, field, value) => {
    setNewConsignment(prev => ({
      ...prev,
      lines: (prev.lines || []).map(line => line.id === id ? { ...line, [field]: value, ...(field === 'batchId' ? { itemId: '' } : {}) } : line)
    }));
  };
  const addConsignmentLine = () => {
    setNewConsignment(prev => ({ ...prev, lines: [...(prev.lines || []), createConsignmentLine()] }));
  };
  const removeConsignmentLine = (id) => {
    setNewConsignment(prev => {
      const lines = (prev.lines || []).filter(line => line.id !== id);
      return { ...prev, lines: lines.length ? lines : [createConsignmentLine()] };
    });
  };

  useEffect(() => {
    if (!user) return;
    if (firebaseConfig.apiKey === "TU_API_KEY_AQUI") { setConfigError(true); setLoading(false); return; }
    
    setLoading(true);

    try {
        const unsubBatches = onSnapshot(query(collection(db, 'batches'), orderBy('createdAt', 'desc')), (snap) => {
            setBatches(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            setIsOffline(false);
        }, (error) => { setIsOffline(true); setLoading(false); });
        
        // Ventana en vivo de sales/expenses/cashFlow: solo lo posterior a `ventanaVivaCutoffISO`
        // (ver definición más arriba del archivo). Lo anterior a esa fecha se trae aparte, una sola
        // vez, con asegurarHistoricoCompleto — ver ese comentario para el motivo completo (E2).
        const unsubSales = onSnapshot(
            query(collection(db, 'sales'), where('date', '>=', ventanaVivaCutoffISO), orderBy('date', 'desc')),
            (snap) => {
                setSalesReciente(snap.docs.map(d => ({ id: d.id, ...d.data() })));
                setIsOffline(false);
            }, (error) => setIsOffline(true));

        const unsubExp = onSnapshot(
            query(collection(db, 'expenses'), where('date', '>=', ventanaVivaCutoffISO), orderBy('date', 'desc')),
            (snap) => {
                setExpensesReciente(snap.docs.map(d => ({ id: d.id, ...d.data() })));
                setIsOffline(false);
            }, (error) => setIsOffline(true));

        const unsubCash = onSnapshot(
            query(collection(db, 'cashFlow'), where('date', '>=', ventanaVivaCutoffISO), orderBy('date', 'desc')),
            (snap) => {
                setCashFlowReciente(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            }, () => {});

        const unsubNeutralStock = onSnapshot(query(collection(db, 'neutral_stock'), orderBy('createdAt', 'desc')), (snap) => {
            setNeutralStockEntries(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            setIsOffline(false);
        }, (error) => {
            console.error('Error neutral_stock:', error);
            setNeutralStockEntries([]);
        });

        const unsubConsignments = onSnapshot(query(collection(db, 'consignments'), orderBy('createdAt', 'desc')), (snap) => {
            setConsignments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            setIsOffline(false);
        }, (error) => {
            console.error('Error consignments:', error);
            setConsignments([]);
        });

        const unsubTeamMembers = onSnapshot(query(collection(db, 'teamMembers'), orderBy('createdAt', 'asc')), (snap) => {
            setTeamMembers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
            setTeamSeeded(true);
        }, (error) => { console.error('Error teamMembers:', error); setTeamSeeded(true); });

        const unsubTeamPayments = onSnapshot(query(collection(db, 'teamPayments'), orderBy('date', 'desc')), (snap) => {
            setTeamPayments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        }, (error) => { console.error('Error teamPayments:', error); setTeamPayments([]); });

        const unsubSettings = onSnapshot(doc(db, 'settings', 'autocomplete'), (docSnap) => {
            if (docSnap.exists()) setHiddenSuggestions(docSnap.data());
            else setHiddenSuggestions({ products: [], variants: [] });
        }, (error) => console.error("Error settings:", error));

        const unsubWallets = onSnapshot(doc(db, 'settings', 'wallets'), (docSnap) => {
            if (docSnap.exists()) setWallets({ LEMON: 0, AHORROS: 0, GALICIA: 0, GALICIA_GIECO: 0, MERCADO_PAGO: 0, CUENTA_RECAUDADORA: 0, EFECTIVO: 0, USDT: 0, USD: 0, ...docSnap.data() });
        }, () => {});

        // Deuda con los motomensajeros: un solo where de igualdad sobre motomensajeria.pagado
        // (Firestore indexa cada campo de un mapa por separado, así que esto no necesita índice
        // compuesto) — trae SOLO los pedidos de moto entregados que todavía no se le pagaron, nunca
        // el historial completo, así esto no crece sin límite con los años como sales/expenses/
        // cashFlow antes de acotarlos (ver hallazgo E2). Se marcan como pagados en bloque desde
        // Inicio (handleMarcarMotoPagado) cuando el dueño le paga junto varios días de una vez.
        const unsubMotoPendientes = onSnapshot(
            query(collection(db, 'pedidos'), where('motomensajeria.pagado', '==', false)),
            (snap) => setPedidosMotoPendientesPago(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            () => setPedidosMotoPendientesPago([])
        );
        // Último pago a cada motomensajero: no se calcula de los pedidos ya pagados (traerlos todos
        // para buscar el más reciente sí crecería para siempre) — se escribe un resumen aparte, una
        // vez, cada vez que se marca un pago (ver handleMarcarMotoPagado). Un documento por
        // repartidor, así pagarle a uno no pisa el registro del otro.
        const unsubsUltimoPagoMoto = REPARTIDORES.map(r => onSnapshot(doc(db, 'settings', r.docUltimoPago), (docSnap) => {
            setUltimosPagosMoto(prev => ({ ...prev, [r.id]: docSnap.exists() ? docSnap.data() : null }));
        }, () => setUltimosPagosMoto(prev => ({ ...prev, [r.id]: null }))));

        // Pedidos recientes: misma ventana en vivo que sales/expenses/cashFlow (últimos ~2 meses,
        // ver ventanaVivaCutoffISO) — alimenta el mapa de calor día×hora de Inicio. No hace falta
        // todo el historial para ver el patrón de cuándo entran los pedidos.
        const unsubPedidosRecientes = onSnapshot(
            query(collection(db, 'pedidos'), where('createdAt', '>=', ventanaVivaCutoffISO)),
            (snap) => setPedidosRecientes(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            () => setPedidosRecientes([])
        );

        // Cotizaciones del dólar: las escribe la Cloud Function programada (cada 5 min, DolarApi.com)
        // en cotizaciones/actual — acá solo se escucha con onSnapshot, sin pedirle nada a ninguna API
        // desde el navegador, así que se actualiza sola apenas la Cloud Function detecta un cambio.
        const unsubCotizaciones = onSnapshot(doc(db, 'cotizaciones', 'actual'), (docSnap) => {
            setCotizacionesDolar(docSnap.exists() ? docSnap.data() : null);
        }, () => setCotizacionesDolar(null));

        // Histórico para el gráfico "último mes": acotado a los últimos 30 días con un where, para
        // que el listener en vivo no crezca sin límite a medida que se acumulan cambios con los meses.
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        const unsubCotizacionesHistorico = onSnapshot(
            query(collection(db, 'cotizaciones_historico'), where('updatedAt', '>=', thirtyDaysAgo.toISOString()), orderBy('updatedAt', 'asc')),
            (snap) => setCotizacionesHistorico(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
            () => setCotizacionesHistorico([])
        );

        setLoading(false);
        return () => { unsubBatches(); unsubSales(); unsubExp(); unsubCash(); unsubNeutralStock(); unsubConsignments(); unsubSettings(); unsubWallets(); unsubMotoPendientes(); unsubsUltimoPagoMoto.forEach(fn => fn()); unsubPedidosRecientes(); unsubTeamMembers(); unsubTeamPayments(); unsubCotizaciones(); unsubCotizacionesHistorico(); };
    } catch (e) {
        setIsOffline(true);
        setLoading(false);
    }
  }, [user]);

  // Siembra única de los 4 empleados de Equipo 028 (Bautista, Jeronimo, Delfina, Gieco) la primera
  // vez que carga la app, si todavía no hay ningún empleado guardado en Firestore. El ref (no un
  // useState) evita que se dispare dos veces por el doble-efecto de Strict Mode en desarrollo, y
  // como solo siembra mientras teamMembers sigue vacío, borrar a todos después no vuelve a sembrar.
  const teamSeedAttemptedRef = useRef(false);
  useEffect(() => {
    if (!teamSeeded || teamMembers.length > 0 || teamSeedAttemptedRef.current) return;
    teamSeedAttemptedRef.current = true;
    (async () => {
      for (const m of TEAM_DEFAULT_MEMBERS) {
        await addDoc(collection(db, 'teamMembers'), {
          name: m.name,
          paymentType: m.paymentType,
          monthlySalary: 0,
          salaryStartDate: getTodayDate(),
          commissionOwed: 0,
          commissionStartDate: null,
          nextPaymentDate: null,
          createdAt: new Date().toISOString(),
        });
      }
    })();
  }, [teamSeeded, teamMembers.length]);

  // Siembra única de los dos repartos (motomensajería) en Equipo 028 — aparte del efecto de arriba porque
  // ese solo corre si teamMembers está totalmente vacío, y acá ya puede haber otros empleados
  // cargados de antes. Un ref propio para no reintentar en cada render mientras la escritura está
  // en curso; se apaga solo cuando ya existe alguien con paymentType 'motomensajeria'.
  const motoSeedAttemptedRef = useRef(false);
  useEffect(() => {
    if (!teamSeeded || motoSeedAttemptedRef.current) return;
    // Uno por reparto, y solo los que falten: si uno ya está cargado de antes y se suma
    // el otro, se crea nada más que el que falta.
    const faltan = REPARTIDORES.filter(r =>
      !teamMembers.some(m => m.paymentType === 'motomensajeria' && (m.repartidorId === r.id || (m.name || '').toLowerCase().includes(r.nombre.toLowerCase()))));
    if (faltan.length === 0) return;
    motoSeedAttemptedRef.current = true;
    // Id fijo por reparto (no addDoc): si esto corre a la vez en varias pantallas, todas escriben el
    // MISMO documento en vez de crear uno cada una (así se habían juntado varias copias de cada reparto).
    Promise.all(faltan.map(r => setDoc(doc(db, 'teamMembers', `motomensajeria_${r.id}`), {
      name: r.nombre,
      // Queda guardado a qué reparto corresponde, así el panel no depende de cómo se escriba el
      // nombre (se puede renombrar en Equipo 028 sin romper nada).
      repartidorId: r.id,
      paymentType: 'motomensajeria',
      monthlySalary: 0,
      salaryStartDate: getTodayDate(),
      commissionOwed: 0,
      commissionStartDate: null,
      nextPaymentDate: null,
      createdAt: new Date().toISOString(),
    }))).catch(e => { console.error('Error creando los motomensajeros en Equipo 028:', e); motoSeedAttemptedRef.current = false; });
  }, [teamSeeded, teamMembers]);

  const { uniqueProducts, uniqueVariants } = useMemo(() => {
      const prodsMap = new Map();
      const varsMap = new Map();
      batches.forEach(b => {
          if (b.items) {
              b.items.forEach(i => {
                  if (i.product) {
                      const p = i.product.trim();
                      const key = p.toLowerCase();
                      if (!hiddenSuggestions.products?.includes(key) && !prodsMap.has(key)) prodsMap.set(key, p);
                  }
                  if (i.variant) {
                      const v = i.variant.trim();
                      const key = v.toLowerCase();
                      if (!hiddenSuggestions.variants?.includes(key) && !varsMap.has(key)) varsMap.set(key, v);
                  }
              });
          }
      });
      return { uniqueProducts: Array.from(prodsMap.values()).sort(), uniqueVariants: Array.from(varsMap.values()).sort() };
  }, [batches, hiddenSuggestions]);

  const neutralSelectedBatch = useMemo(() => {
      return batches.find(b => b.id === newNeutralStock.batchId) || null;
  }, [batches, newNeutralStock.batchId]);

  const neutralAvailableItems = useMemo(() => {
      return (neutralSelectedBatch?.items || []).filter(item => (Number(item.currentStock) || 0) > 0);
  }, [neutralSelectedBatch]);

  const neutralSelectedItem = useMemo(() => {
      return neutralAvailableItems.find(item => item.id === newNeutralStock.itemId) || null;
  }, [neutralAvailableItems, newNeutralStock.itemId]);

  const neutralStockStats = useMemo(() => {
      return neutralStockEntries.reduce((acc, entry) => {
        const quantity = Number(entry.quantity) || 0;
        const revenue = Number(entry.totalSaleRaw) || 0;
        const cost = Number(entry.totalCostRaw) || 0;
        const profit = Number(entry.grossProfitRaw) || 0;
        acc.quantity += quantity;
        acc.revenue += revenue;
        acc.cost += cost;
        acc.profit += profit;
        acc.count += 1;
        return acc;
      }, { quantity: 0, revenue: 0, cost: 0, profit: 0, count: 0 });
  }, [neutralStockEntries]);

  const neutralHistoryVisible = useMemo(() => {
      return neutralStockEntries.slice(0, 80);
  }, [neutralStockEntries]);

  const getConsignmentBatchById = (batchId) => {
      return batches.find(b => b.id === batchId) || null;
  };

  const getConsignmentAvailableItems = (batchId) => {
      return ((getConsignmentBatchById(batchId)?.items) || []).filter(item => (Number(item.currentStock) || 0) > 0);
  };

  const getConsignmentItemById = (batchId, itemId) => {
      return getConsignmentAvailableItems(batchId).find(item => item.id === itemId) || null;
  };

  const consignmentDraftSummary = useMemo(() => {
      return (newConsignment.lines || []).reduce((acc, line) => {
        const item = getConsignmentItemById(line.batchId, line.itemId);
        const quantity = Number(line.quantity) || 0;
        const unitPrice = Number(line.unitPrice) || 0;
        const unitCost = Number(item?.costArs) || 0;
        if (line.batchId && line.itemId && quantity > 0) acc.rows += 1;
        acc.units += quantity;
        acc.value += unitPrice * quantity;
        acc.profit += (unitPrice - unitCost) * quantity;
        return acc;
      }, { rows: 0, units: 0, value: 0, profit: 0 });
  }, [newConsignment, batches]);

  const consignmentStats = useMemo(() => {
      return consignments.reduce((acc, entry) => {
        const delivered = Number(entry.quantityDelivered) || 0;
        const pending = Number(entry.quantityPending) || 0;
        const paid = Number(entry.quantityPaid) || 0;
        const returned = Number(entry.quantityReturned) || 0;
        const lost = Number(entry.quantityLost) || 0;
        const unitPrice = Number(entry.unitPrice) || 0;
        const unitCost = Number(entry.unitCost) || 0;

        acc.entries += 1;
        acc.delivered += delivered;
        acc.pending += pending;
        acc.paid += paid;
        acc.returned += returned;
        acc.lost += lost;
        acc.valuePending += pending * unitPrice;
        acc.valuePaid += paid * unitPrice;
        acc.estimatedProfitPending += pending * (unitPrice - unitCost);
        acc.profitPaid += paid * (unitPrice - unitCost);
        if (pending > 0) acc.activeEntries += 1;
        return acc;
      }, {
        entries: 0,
        activeEntries: 0,
        delivered: 0,
        pending: 0,
        paid: 0,
        returned: 0,
        lost: 0,
        valuePending: 0,
        valuePaid: 0,
        estimatedProfitPending: 0,
        profitPaid: 0
      });
  }, [consignments]);

  const consignmentsByClient = useMemo(() => {
      const map = {};
      consignments.forEach(entry => {
        const client = String(entry.clientName || 'Sin cliente').trim();
        if (!map[client]) {
          map[client] = {
            clientName: client,
            clientPhone: String(entry.clientPhone || entry.phone || entry.telefono || '').trim(),
            clientDni: String(entry.clientDni || entry.dni || '').trim(),
            entries: [],
            pending: 0,
            paid: 0,
            valuePending: 0,
            valuePaid: 0,
            profitPaid: 0
          };
        }
        if (!map[client].clientPhone) map[client].clientPhone = String(entry.clientPhone || entry.phone || entry.telefono || '').trim();
        if (!map[client].clientDni) map[client].clientDni = String(entry.clientDni || entry.dni || '').trim();

        const pending = Number(entry.quantityPending) || 0;
        const paid = Number(entry.quantityPaid) || 0;
        const unitPrice = Number(entry.unitPrice) || 0;
        const unitCost = Number(entry.unitCost) || 0;

        map[client].entries.push(entry);
        map[client].pending += pending;
        map[client].paid += paid;
        map[client].valuePending += pending * unitPrice;
        map[client].valuePaid += paid * unitPrice;
        map[client].profitPaid += paid * (unitPrice - unitCost);
      });

      return Object.values(map).sort((a, b) => (b.valuePending + b.valuePaid) - (a.valuePending + a.valuePaid));
  }, [consignments]);

  const consignmentOrders = useMemo(() => {
      const map = {};
      consignments.forEach(entry => {
        const ticketId = String(entry.consignmentTicketId || entry.ticketId || entry.id || '').trim() || entry.id;
        if (!map[ticketId]) {
          map[ticketId] = {
            id: ticketId,
            clientName: String(entry.clientName || 'Sin cliente').trim(),
            clientPhone: String(entry.clientPhone || entry.phone || entry.telefono || '').trim(),
            clientDni: String(entry.clientDni || entry.dni || '').trim(),
            clientType: String(entry.clientType || entry.tipoCliente || '').trim(),
            entries: [],
            delivered: 0,
            pending: 0,
            paid: 0,
            returned: 0,
            lost: 0,
            valuePending: 0,
            valuePaid: 0,
            profitPaid: 0,
            createdAt: entry.createdAt || '',
            updatedAt: entry.updatedAt || entry.createdAt || '',
            dueDate: entry.dueDate || '',
            note: entry.note || ''
          };
        }

        const order = map[ticketId];

        if (!order.clientName || order.clientName === 'Sin cliente') order.clientName = String(entry.clientName || 'Sin cliente').trim();
        if (!order.clientPhone) order.clientPhone = String(entry.clientPhone || entry.phone || entry.telefono || '').trim();
        if (!order.clientDni) order.clientDni = String(entry.clientDni || entry.dni || '').trim();
        if (!order.clientType) order.clientType = String(entry.clientType || entry.tipoCliente || '').trim();
        if (!order.dueDate) order.dueDate = entry.dueDate || '';
        if (!order.note) order.note = entry.note || '';

        const delivered = Number(entry.quantityDelivered) || 0;
        const pending = Number(entry.quantityPending) || 0;
        const paid = Number(entry.quantityPaid) || 0;
        const returned = Number(entry.quantityReturned) || 0;
        const lost = Number(entry.quantityLost) || 0;
        const unitPrice = Number(entry.unitPrice) || 0;
        const unitCost = Number(entry.unitCost) || 0;

        order.entries.push(entry);
        order.delivered += delivered;
        order.pending += pending;
        order.paid += paid;
        order.returned += returned;
        order.lost += lost;
        order.valuePending += pending * unitPrice;
        order.valuePaid += paid * unitPrice;
        order.profitPaid += paid * (unitPrice - unitCost);

        const movementDate = entry.updatedAt || entry.createdAt || '';
        if (movementDate && safeDateTime(movementDate) > safeDateTime(order.updatedAt)) order.updatedAt = movementDate;
        if (entry.createdAt && (!order.createdAt || safeDateTime(entry.createdAt) < safeDateTime(order.createdAt))) order.createdAt = entry.createdAt;
      });

      return Object.values(map).map(order => ({
        ...order,
        entries: order.entries.sort((a, b) => safeDateTime(b.updatedAt || b.createdAt) - safeDateTime(a.updatedAt || a.createdAt))
      })).sort((a, b) => safeDateTime(b.createdAt || b.updatedAt) - safeDateTime(a.createdAt || a.updatedAt));
  }, [consignments]);

  const consignmentClientHistory = useMemo(() => {
      const map = {};
      consignments.forEach(entry => {
        const client = String(entry.clientName || 'Sin cliente').trim();
        if (!map[client]) {
          map[client] = {
            clientName: client,
            clientPhone: String(entry.clientPhone || entry.phone || entry.telefono || '').trim(),
            clientDni: String(entry.clientDni || entry.dni || '').trim(),
            clientType: String(entry.clientType || entry.tipoCliente || '').trim(),
            entries: [],
            delivered: 0,
            pending: 0,
            paid: 0,
            returned: 0,
            lost: 0,
            valueDelivered: 0,
            valuePending: 0,
            valuePaid: 0,
            profitPaid: 0,
            firstMovement: null,
            lastMovement: null
          };
        }

        if (!map[client].clientPhone) map[client].clientPhone = String(entry.clientPhone || entry.phone || entry.telefono || '').trim();
        if (!map[client].clientDni) map[client].clientDni = String(entry.clientDni || entry.dni || '').trim();
        if (!map[client].clientType) map[client].clientType = String(entry.clientType || entry.tipoCliente || '').trim();

        const delivered = Number(entry.quantityDelivered) || 0;
        const pending = Number(entry.quantityPending) || 0;
        const paid = Number(entry.quantityPaid) || 0;
        const returned = Number(entry.quantityReturned) || 0;
        const lost = Number(entry.quantityLost) || 0;
        const unitPrice = Number(entry.unitPrice) || 0;
        const unitCost = Number(entry.unitCost) || 0;
        const movementDate = entry.updatedAt || entry.createdAt || entry.lastPaidAt || entry.lastReturnedAt || entry.lastLostAt || '';

        map[client].entries.push(entry);
        map[client].delivered += delivered;
        map[client].pending += pending;
        map[client].paid += paid;
        map[client].returned += returned;
        map[client].lost += lost;
        map[client].valueDelivered += delivered * unitPrice;
        map[client].valuePending += pending * unitPrice;
        map[client].valuePaid += paid * unitPrice;
        map[client].profitPaid += paid * (unitPrice - unitCost);

        if (entry.createdAt && (!map[client].firstMovement || safeDateTime(entry.createdAt) < safeDateTime(map[client].firstMovement))) {
          map[client].firstMovement = entry.createdAt;
        }
        if (movementDate && (!map[client].lastMovement || safeDateTime(movementDate) > safeDateTime(map[client].lastMovement))) {
          map[client].lastMovement = movementDate;
        }
      });

      return Object.values(map).map(client => ({
        ...client,
        entries: client.entries.sort((a, b) => safeDateTime(b.updatedAt || b.createdAt) - safeDateTime(a.updatedAt || a.createdAt))
      })).sort((a, b) => safeDateTime(b.lastMovement) - safeDateTime(a.lastMovement));
  }, [consignments]);

  const periodOptions = useTabGatedMemo(() => {
    const getLocalMonth = (isoString) => {
      if (!isoString) return '';
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };
    const months = new Set();
    sales.forEach(s => { if(s.date) months.add(getLocalMonth(s.date)); });
    expenses.forEach(e => { if(e.date) months.add(getLocalMonth(e.date)); });
    batches.forEach(b => { if(b.createdAt) months.add(getLocalMonth(b.createdAt)); });
    const sortedMonths = Array.from(months).filter(Boolean).sort().reverse();
    
    return [
      { value: 'today', label: 'Diario (Hoy)' },
      { value: 'yesterday', label: 'Ayer' },
      { value: 'week', label: 'Últimos 7 días' },
      { value: '15days', label: 'Últimos 15 días' },
      { value: '30days', label: 'Últimos 30 días' },
      { value: 'custom', label: 'Rango Personalizado' },
      { value: 'compare', label: 'Comparar Fechas (Mano a Mano)' },
      { value: 'all', label: '-- Histórico Completo --' },
      ...sortedMonths.map(m => {
        const [year, month] = m.split('-');
        const date = new Date(year, parseInt(month) - 1);
        const monthName = date.toLocaleString('es-ES', { month: 'long', year: 'numeric' });
        return { value: m, label: monthName.charAt(0).toUpperCase() + monthName.slice(1) };
      })
    ];
  }, [sales, expenses, batches], activeTab === 'home');

  const analysisData = useTabGatedMemo(() => {
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

      const calculateForRange = (start, end, isAll = false) => {
          const inRange = (dateString) => {
              if (!dateString) return false;
              if (isAll) return true;
              const d = new Date(dateString);
              if (isNaN(d.getTime())) return false;
              return d >= start && d <= end;
          };

          const fSales = sales.filter(s => inRange(s.date) && !s.isFalla && !s.isRobo);
          // Movimientos del flujo de caja que cuentan como gasto: desde el 07/12/2026 los Retiros
          // (los Pagos salen de Ahorros y ya no cuentan); antes de esa fecha, los Pagos. Ver cuentaEnInicio.
          // Los de cuentas en dólares entran pasados a pesos (pesosEnInicio).
          const fPagos = cashFlow.filter(m => cuentaEnInicio(m) && inRange(m.date))
            .map(m => isForeignAcc(m.account) ? { ...m, amount: pesosEnInicio(m, cashFlow), montoDolares: m.amount } : m);
          // Los gastos que carga solo el sync de Meta Ads (source: 'meta_ads_auto', ver más abajo)
          // quedan AFUERA de este total a propósito: el gasto de publicidad se muestra siempre por
          // su propio lado, con el dato que viene directo de la API de Meta (homeAdSpend en
          // buildHomeCardNodes). Si se contaran también acá, "Gastos Totales" y "Ganancia Neta" lo
          // estarían sumando dos veces — una por el gasto asentado y otra por el dato de la API.
          // Ojo: esto es solo para las cuentas de Inicio; en la pestaña Gastos esos movimientos se
          // siguen viendo y siguen descontando de la billetera Lemon como cualquier otro gasto.
          const fGastos = expenses.filter(e => inRange(e.date) && e.source !== 'meta_ads_auto');
          const fCashExp = [...fPagos];
          const fExp = [...fGastos, ...fCashExp];
          const fBatches = batches.filter(b => inRange(b.createdAt));
          // Desglose de "de dónde viene" cada gasto, para el detalle en las tarjetas de Inicio.
          // *Entries: la lista de movimientos de cada uno (no solo la suma), para poder desplegar
          // el detalle de "en qué se fueron" en el modal de Gastos Totales/Empresa.
          const expenseBreakdown = {
            gasto: fGastos.reduce((acc, e) => acc + (e.amount || 0), 0),
            pago: fPagos.reduce((acc, m) => acc + (m.amount || 0), 0),
            gastoEntries: fGastos,
            pagoEntries: fPagos,
          };

          // Ventas del mes (neutral_stock con `mes`: 'YYYY-MM'): ventas de un mes sin día asignado (ej.
          // stock que se vendió y no se anotó). Suman a facturación, unidades y costo SOLO al mirar ese
          // mes completo o el Histórico — nunca en un día, en "últimos N días" ni en un rango a mano.
          const esMesCompleto = !isAll && start && end && start.getDate() === 1 && start.getHours() === 0 && start.getMinutes() === 0
            && new Date(end.getTime() + 1).getDate() === 1 && new Date(end.getTime() + 1).getMonth() !== start.getMonth()
            && end.getMonth() === start.getMonth();
          const mesRango = esMesCompleto ? `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}` : null;
          const fVentasMes = neutralStockEntries.filter(n => n.mes && (isAll || n.mes === mesRango));
          // Stock neutro: no entra por día/mes. Solo suma en Histórico Completo.
          const fNeutral = isAll ? neutralStockEntries.filter(n => !n.mes) : [];
          const neutralRevenue = fNeutral.reduce((acc, n) => acc + (Number(n.totalSaleRaw) || 0), 0);
          const neutralCost = fNeutral.reduce((acc, n) => acc + (Number(n.totalCostRaw) || 0), 0);
          const neutralProfit = fNeutral.reduce((acc, n) => acc + (Number(n.grossProfitRaw) || 0), 0);

          let totalRevenue = 0, itemsSold = 0, totalShippingProfit = 0;
          const sourceCounts = {};
          const typeCounts = { Revendedor: 0, Final: 0 };

          fSales.forEach(s => {
              totalRevenue += s.totalSaleRaw || 0;
              itemsSold += s.quantity || 0;
              totalShippingProfit += s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
              const src = s.source || 'Otro';
              sourceCounts[src] = (sourceCounts[src] || 0) + 1;
              if (s.isReseller === 'Si' || s.isReseller === true) typeCounts.Revendedor++; else typeCounts.Final++;
          });

          const totalInvestment = fBatches.reduce((acc, b) => acc + (b.items || []).reduce((a, i) => a + ((i.costArs || 0) * (i.initialStock || 0)), 0), 0);
          const totalGlobalExpenses = fExp.reduce((acc, e) => acc + (e.amount || 0), 0);
          fVentasMes.forEach(n => { totalRevenue += Number(n.totalSaleRaw) || 0; itemsSold += Number(n.quantity) || 0; });
          const costOfSoldFiltered = fSales.reduce((acc, s) => acc + ((s.costArsAtSale || 0) * (s.quantity || 0)), 0)
            + fVentasMes.reduce((acc, n) => acc + (Number(n.totalCostRaw) || 0), 0);

          // La ganancia neutra no modifica ventas diarias/mensuales, pero sí el global histórico.
          const grossProfit = (totalRevenue - costOfSoldFiltered) + neutralProfit + totalShippingProfit;
          const netProfit = grossProfit - totalGlobalExpenses;
          const cashBalance = (totalRevenue + neutralRevenue + totalShippingProfit) - totalInvestment - totalGlobalExpenses;

          const currentStockValue = batches.filter(b => !b.finalizedAt).reduce((acc, b) => acc + (b.items || []).reduce((a, i) => a + ((i.costArs || 0) * (i.currentStock || 0)), 0), 0);
          const currentStockUnits = batches.filter(b => !b.finalizedAt).reduce((acc, b) => acc + (b.items || []).reduce((a, i) => a + (i.currentStock || 0), 0), 0);

          const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
          const netMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

          let daysActive;
          if (isAll) {
              const saleDates = fSales.map(s => new Date(s.date)).filter(d => !isNaN(d.getTime()));
              if (saleDates.length > 0) {
                  const firstSale = new Date(Math.min(...saleDates));
                  daysActive = Math.max(1, Math.ceil((new Date() - firstSale) / (1000 * 60 * 60 * 24)));
              } else {
                  daysActive = 1;
              }
          } else {
              daysActive = Math.max(1, Math.ceil((end - start) / (1000 * 60 * 60 * 24)));
          }
          const dailyAvgItems = daysActive > 0 ? itemsSold / daysActive : 0;

          const pieSourceData = Object.entries(sourceCounts).map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value);
          const pieTypeData = [{ name: 'Consumidor', value: typeCounts.Final }, { name: 'Revendedor', value: typeCounts.Revendedor }].filter(d => d.value > 0);

          const uniqueDateStrs = [...new Set(fSales.filter(s => s.date).map(s => {
              const d = new Date(s.date);
              return isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
          }).filter(Boolean))].sort((a, b) => b.localeCompare(a));

          let currentStreak = 0;
          if (uniqueDateStrs.length > 0) {
              const todayStr = getTodayDate();
              const yesterdayStr = getPreviousDayStr(todayStr);
              let checkDate = '';
              if (uniqueDateStrs[0] === todayStr) { currentStreak = 1; checkDate = todayStr; } 
              else if (uniqueDateStrs[0] === yesterdayStr) { currentStreak = 1; checkDate = yesterdayStr; }

              if (currentStreak === 1) {
                  for (let i = 1; i < uniqueDateStrs.length; i++) {
                      const expectedStr = getPreviousDayStr(checkDate);
                      if (uniqueDateStrs[i] === expectedStr) { currentStreak++; checkDate = expectedStr; } 
                      else break;
                  }
              }
          }

          // Fallas y robos del mismo rango (para que cada columna de la comparación tenga su propio dato, no solo la base).
          const rFailedSales = sales.filter(s => s.isFalla && inRange(s.date));
          const rFailedUnits = rFailedSales.reduce((a, s) => a + (s.quantity || 0), 0);
          const rFailedValue = rFailedSales.reduce((a, s) => a + (s.failedValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0))), 0);
          const rStolenSales = sales.filter(s => s.isRobo && inRange(s.date));
          const rStolenUnits = rStolenSales.reduce((a, s) => a + (s.quantity || 0), 0);
          const rStolenValue = rStolenSales.reduce((a, s) => a + (s.stolenValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0))), 0);

          return {
              totalRevenue, neutralRevenue, neutralCost, neutralProfit, totalInvestment, totalGlobalExpenses, expenseBreakdown, grossProfit, grossMargin,
              totalShippingProfit, netProfit, netMargin, cashBalance, currentStockValue, currentStockUnits,
              itemsSold, salesCount: new Set(fSales.map(s => s.ticketId || s.id)).size, sourceCounts, typeCounts, dailyAvgItems,
              daysActive, currentStreak, filteredSales: fSales, pieSourceData, pieTypeData,
              failedSales: rFailedSales, failedUnits: rFailedUnits, failedValue: rFailedValue,
              stolenSales: rStolenSales, stolenUnits: rStolenUnits, stolenValue: rStolenValue,
          };
      };

      let bStart, bEnd, isAll = false;
      if (globalMonth === 'today') {
          bStart = todayStart; bEnd = new Date(todayStart); bEnd.setHours(23,59,59,999);
      } else if (globalMonth === 'yesterday') {
          bStart = new Date(todayStart); bStart.setDate(bStart.getDate() - 1);
          bEnd = new Date(bStart); bEnd.setHours(23,59,59,999);
      } else if (globalMonth === 'week') {
          bStart = new Date(todayStart); bStart.setDate(bStart.getDate() - 6);
          bEnd = new Date(todayStart); bEnd.setHours(23,59,59,999);
      } else if (globalMonth === '15days') {
           bStart = new Date(todayStart); bStart.setDate(bStart.getDate() - 14);
           bEnd = new Date(todayStart); bEnd.setHours(23,59,59,999);
      } else if (globalMonth === '30days') {
           bStart = new Date(todayStart); bStart.setDate(bStart.getDate() - 29);
           bEnd = new Date(todayStart); bEnd.setHours(23,59,59,999);
      } else if (globalMonth === 'custom' || globalMonth === 'compare') {
           const [sy, sm, sd] = customDateRange.start.split('-').map(Number);
           const [ey, em, ed] = customDateRange.end.split('-').map(Number);
           bStart = new Date(sy, sm - 1, sd, 0, 0, 0);
           bEnd = new Date(ey, em - 1, ed, 23, 59, 59, 999);
      } else if (globalMonth === 'all') {
           isAll = true; bStart = new Date(0); bEnd = new Date();
      } else {
           const [y, m] = globalMonth.split('-').map(Number);
           bStart = new Date(y, m - 1, 1);
           bEnd = new Date(y, m, 0, 23, 59, 59, 999);
      }

      const baseStats = calculateForRange(bStart, bEnd, isAll);

      let prevBaseStats = null;
      let compareStats = null;
      let compareRangeStart = null, compareRangeEnd = null;

      if (globalMonth === 'compare') {
           const [csy, csm, csd] = compareDateRange.start.split('-').map(Number);
           const [cey, cem, ced] = compareDateRange.end.split('-').map(Number);
           compareRangeStart = new Date(csy, csm - 1, csd, 0, 0, 0);
           compareRangeEnd = new Date(cey, cem - 1, ced, 23, 59, 59, 999);
           compareStats = calculateForRange(compareRangeStart, compareRangeEnd, false);
      } else if (globalMonth !== 'all' && globalMonth !== 'custom') {
           const diffTime = bEnd.getTime() - bStart.getTime();
           const pEnd = new Date(bStart.getTime() - 1);
           const pStart = new Date(pEnd.getTime() - diffTime);
           prevBaseStats = calculateForRange(pStart, pEnd, false);
      }

      const failedInRange = (dateString) => {
          if (!dateString) return false;
          if (isAll) return true;
          const d = new Date(dateString);
          return !isNaN(d.getTime()) && d >= bStart && d <= bEnd;
      };
      const failedSales = sales.filter(s => s.isFalla && failedInRange(s.date));
      const failedUnits = failedSales.reduce((a, s) => a + (s.quantity || 0), 0);
      const failedValue = failedSales.reduce((a, s) => a + (s.failedValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0))), 0);
      const stolenSales = sales.filter(s => s.isRobo && failedInRange(s.date));
      const stolenUnits = stolenSales.reduce((a, s) => a + (s.quantity || 0), 0);
      const stolenValue = stolenSales.reduce((a, s) => a + (s.stolenValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0))), 0);

      return { baseStats, compareStats, prevBaseStats, rangeStart: bStart, rangeEnd: bEnd, compareRangeStart, compareRangeEnd, failedSales, failedUnits, failedValue, stolenSales, stolenUnits, stolenValue };
  }, [sales, batches, expenses, cashFlow, neutralStockEntries, globalMonth, customDateRange, compareDateRange], activeTab === 'home');

  // Reset del lado visto del slider de comparación al salir del modo "Comparar Fechas", para no
  // arrancar la próxima comparación mostrando el lado "Vs" por accidente.
  useEffect(() => {
      if (globalMonth !== 'compare') setCompareViewIndex(0);
  }, [globalMonth]);

  // Sales del período que se está viendo actualmente: en modo "compare" sigue el lado del slider
  // (0 = Base, 1 = Vs); si no, el período base normal. Alimenta Equipo, Nuevos Clientes y Top
  // Productos para que esos bloques "se muevan" junto con el slider en vez de quedar fijos en Base.
  const activeViewSales = (globalMonth === 'compare' && compareViewIndex === 1)
      ? analysisData.compareStats.filteredSales
      : analysisData.baseStats.filteredSales;

  const teamStats = useMemo(() => {
      const stats = {};
      const fs = activeViewSales;
      fs.forEach(s => {
          const seller = normalizeSellerName(s.seller);
          if (!stats[seller]) stats[seller] = { tickets: new Set(), revenue: 0, cost: 0, items: 0 };
          stats[seller].tickets.add(s.ticketId || s.id);
          stats[seller].revenue += s.totalSaleRaw || 0;
          stats[seller].cost   += (s.costArsAtSale || 0) * (s.quantity || 1);
          stats[seller].items  += s.quantity || 0;
      });
      const totalRevenue = fs.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
      return Object.entries(stats).map(([name, d]) => ({
          name,
          count:       d.tickets.size,
          revenue:     d.revenue,
          cost:        d.cost,
          profit:      d.revenue - d.cost,
          items:       d.items,
          avgTicket:   d.tickets.size > 0 ? d.revenue / d.tickets.size : 0,
          share:       totalRevenue > 0 ? (d.revenue / totalRevenue) * 100 : 0,
          commission:  name === 'Buono' ? d.revenue * 0.03 : name === 'Delfina' ? d.revenue * 0.06 : (name === 'Jeronimo' || name === 'Bautista') ? d.revenue * 0.05 : null,
      })).sort((a, b) => b.revenue - a.revenue);
  }, [activeViewSales]);

  const newClientsList = useMemo(() => {
      return activeViewSales
          .filter(s => isNewClientStatus(s.isNewClient))
          .map(s => ({...s, seller: normalizeSellerName(s.seller)}))
          .sort((a,b) => new Date(b.date) - new Date(a.date));
  }, [activeViewSales]);

  const topProducts = useMemo(() => {
    const map = {};
    activeViewSales.forEach(s => {
      const name = normalizeProductName(s.productName);
      if (!name) return;
      if (!map[name]) map[name] = { name, units: 0, revenue: 0, cost: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.totalSaleRaw || 0;
      map[name].cost    += (s.costArsAtSale || 0) * (s.quantity || 0);
    });
    return Object.values(map).map(p => ({ ...p, profit: p.revenue - p.cost })).sort((a, b) => b.units - a.units);
  }, [activeViewSales]);

  // --- Gráficos nuevos de Inicio (auditoría, oportunidades) ---

  // Pareto de productos: qué % de los productos hace el 80% de la ganancia del período — mismos
  // datos que topProducts (ganancia por producto del período elegido arriba), reordenados por
  // ganancia en vez de por unidades, con el acumulado.
  const paretoProductos = useMemo(() => {
    const conGanancia = topProducts.filter(p => p.profit > 0).slice().sort((a, b) => b.profit - a.profit);
    const totalGanancia = conGanancia.reduce((s, p) => s + p.profit, 0);
    let acumulado = 0;
    const filas = conGanancia.map(p => {
      acumulado += p.profit;
      return {
        ...p,
        pctIndividual: totalGanancia > 0 ? (p.profit / totalGanancia) * 100 : 0,
        pctAcumulado: totalGanancia > 0 ? (acumulado / totalGanancia) * 100 : 0,
      };
    });
    const idx80 = filas.findIndex(f => f.pctAcumulado >= 80);
    return { filas: filas.slice(0, 15), n80: idx80 === -1 ? filas.length : idx80 + 1, totalProductos: filas.length, totalGanancia };
  }, [topProducts]);

  // Margen % día a día (últimos 60 días, fijo — no depende del selector de período de arriba): el
  // margen es el primer número que avisa cuando algo se rompió; la inflación tapa el problema en
  // los montos en pesos, que siempre suben. Excluye fallas/robos, igual que el resto de Inicio.
  const margenDiario = useMemo(() => {
    const DIAS = 60;
    // Clave por día en hora LOCAL (no UTC): "sales" guarda cada venta con la hora real en que se
    // finalizó (PedidosPage arma esa fecha con la hora del momento), así que una venta cargada de
    // noche en Argentina (UTC-3) cae en el día calendario SIGUIENTE en UTC. Si acá agrupamos con
    // toISOString()/slice (que es UTC), esas ventas de la noche terminan contadas en el día
    // equivocado — y encima, al formatear la etiqueta del eje X con la fecha ya en UTC, se corre un
    // día más para atrás al mostrarla en hora local. Con las dos partes en hora local, esto queda
    // igual a como "Período de Análisis" arma un día individual (que sí compara el instante real
    // contra el local), y el número de un día puntual coincide con lo que muestra la tarjeta.
    const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const inicio = new Date(hoy); inicio.setDate(inicio.getDate() - (DIAS - 1));
    const porDia = {};
    for (let i = 0; i < DIAS; i++) {
      const d = new Date(inicio); d.setDate(d.getDate() + i);
      porDia[dateKey(d)] = { revenue: 0, cost: 0, shipping: 0, label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
    }
    sales.forEach(s => {
      if (s.isFalla || s.isRobo || !s.date) return;
      const d = new Date(s.date);
      if (isNaN(d.getTime())) return;
      const key = dateKey(d);
      if (!porDia[key]) return;
      porDia[key].revenue += s.totalSaleRaw || 0;
      porDia[key].cost += (s.costArsAtSale || 0) * (s.quantity || 0);
      // Misma ganancia de envío que suma la tarjeta "Ganancia Bruta" de Inicio — si se omite acá,
      // este gráfico da un margen más bajo que esa tarjeta todos los días (no es un error de cálculo,
      // es que faltaba este término).
      porDia[key].shipping += s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
    });
    return Object.entries(porDia).map(([date, v]) => ({
      date,
      label: v.label,
      margen: v.revenue > 0 ? ((v.revenue - v.cost + v.shipping) / v.revenue) * 100 : null,
    }));
  }, [sales]);

  // Composición de la facturación: en qué se convierte cada peso facturado en el rango elegido
  // arriba (globalMonth), como una sola barra que suma 100%. Se arma con los mismos números que ya
  // muestran las tarjetas de Inicio (nunca un cálculo aparte) para que jamás pueda contradecirlas.
  // Antes esto era una cascada con barras "flotando" entre escalones — matemáticamente correcto,
  // pero difícil de leer de un vistazo. Una barra de composición dice lo mismo (de la facturación a
  // la ganancia neta) de forma directa: "de cada $100 facturados, tanto fue costo, tanto gastos...".
  // El costo de mercadería ya viene neto de Ganancia Envío (y de la ganancia neutra, en Histórico
  // Completo) para que los segmentos sumen EXACTO la facturación, sin un resto que sobre o falte.
  // OJO: fallas y robos hoy NO se restan en la Ganancia Neta que muestra la tarjeta de arriba (es un
  // hueco real del sistema, no un invento de este gráfico) — acá sí se restan, así que el segmento
  // de Ganancia Neta puede dar más bajo que la tarjeta; se lo marca explícito en vez de esconderlo.
  const composicionFacturacion = useMemo(() => {
    const cur = analysisData.baseStats;
    const { rangeStart, rangeEnd } = analysisData;
    const homeAdSpendCascada = (rangeStart && rangeEnd) ? homeMetaDailyData.reduce((sum, day) => {
      if (!day.date_start) return sum;
      const [y, m, d] = day.date_start.split('-').map(Number);
      const dayDate = new Date(y, m - 1, d, 12, 0, 0);
      return dayDate >= rangeStart && dayDate <= rangeEnd ? sum + parseFloat(day.spend || 0) : sum;
    }, 0) : 0;
    const costoMercaderia = cur.totalRevenue - cur.grossProfit + (cur.neutralProfit || 0) + (cur.totalShippingProfit || 0);
    const costoNeto = costoMercaderia - (cur.totalShippingProfit || 0) - (cur.neutralProfit || 0);
    const fallasRobos = (cur.failedValue || 0) + (cur.stolenValue || 0);
    const gananciaNeta = cur.netProfit - homeAdSpendCascada - fallasRobos;
    const facturacion = cur.totalRevenue;
    const segmentos = [
      { label: 'Costo de mercadería', sublabel: 'neto de envío', valor: costoNeto, color: '#8b5cf6' },
      { label: 'Gastos', valor: cur.totalGlobalExpenses, color: '#f59e0b' },
      { label: 'Meta Ads', valor: homeAdSpendCascada, color: '#3b82f6' },
      { label: 'Fallas y robos', valor: fallasRobos, color: '#f43f5e' },
      { label: 'Ganancia Neta', valor: gananciaNeta, color: gananciaNeta >= 0 ? '#10b981' : '#ef4444' },
    ].map(s => ({ ...s, pct: facturacion > 0 ? (s.valor / facturacion) * 100 : 0 }));
    return { facturacion, segmentos };
  }, [analysisData, homeMetaDailyData]);

  // Días de stock por producto: velocidad de venta (últimos 30 días) contra stock actual de lotes
  // activos — "a este ritmo, se te termina en N días". diasRestantes queda en null cuando no hubo
  // ventas recientes (no hay con qué estimar, no es que sobre stock infinito).
  const diasDeStock = useMemo(() => {
    const stockPorProducto = {};
    batches.filter(b => !b.finalizedAt).forEach(b => {
      (b.items || []).forEach(i => {
        const name = normalizeProductName(i.product);
        if (!name) return;
        stockPorProducto[name] = (stockPorProducto[name] || 0) + (i.currentStock || 0);
      });
    });
    const hace30 = new Date(); hace30.setDate(hace30.getDate() - 30);
    const vendidoPorProducto = {};
    sales.forEach(s => {
      if (s.isFalla || s.isRobo || !s.date) return;
      const d = new Date(s.date);
      if (isNaN(d.getTime()) || d < hace30) return;
      const name = normalizeProductName(s.productName);
      if (!name) return;
      vendidoPorProducto[name] = (vendidoPorProducto[name] || 0) + (s.quantity || 0);
    });
    return Object.entries(stockPorProducto)
      .filter(([, stock]) => stock > 0)
      .map(([name, stock]) => {
        const velocidadDiaria = (vendidoPorProducto[name] || 0) / 30;
        const diasRestantes = velocidadDiaria > 0 ? stock / velocidadDiaria : null;
        return { name, stock, velocidadDiaria, diasRestantes };
      })
      .sort((a, b) => (a.diasRestantes ?? Infinity) - (b.diasRestantes ?? Infinity));
  }, [batches, sales]);

  // Mapa de calor día×hora: a qué hora entran los pedidos DE VERDAD — createdAt (cuándo se anota el
  // pedido para armar), a pedido explícito, no armadoAt ni entregadoEn. Usa pedidosRecientes (ventana
  // en vivo de ~2 meses, ver ventanaVivaCutoffISO): el patrón de "cuándo entran los pedidos" interesa
  // siempre actualizado al presente, no de un período elegido a mano arriba.
  const mapaCalorPedidos = useMemo(() => {
    const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
    let max = 0;
    pedidosRecientes.forEach(p => {
      if (!p.createdAt) return;
      const d = new Date(p.createdAt);
      if (isNaN(d.getTime())) return;
      const dow = d.getDay();
      const hour = d.getHours();
      grid[dow][hour] += 1;
      if (grid[dow][hour] > max) max = grid[dow][hour];
    });
    return { grid, max, total: pedidosRecientes.length };
  }, [pedidosRecientes]);

  const topProductsBySeña = useMemo(() => {
    const map = {};
    activeViewSales.forEach(s => {
      const raw = String(s.batchName || '').trim();
      const prefix = (raw.includes('|') ? raw.split('|')[0] : raw).toUpperCase();
      const name = ['THC', 'NIC', 'APPLE', 'PERFUMES'].find(cat => prefix.includes(cat)) || 'Otros';
      if (!map[name]) map[name] = { name, units: 0, revenue: 0, cost: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.totalSaleRaw || 0;
      map[name].cost    += (s.costArsAtSale || 0) * (s.quantity || 0);
    });
    return Object.values(map).map(p => ({ ...p, profit: p.revenue - p.cost })).sort((a, b) => b.units - a.units);
  }, [activeViewSales]);

  const topProductsByProfit = useMemo(() => [...topProducts].sort((a, b) => b.profit - a.profit), [topProducts]);
  const topProductsByProfitBySeña = useMemo(() => [...topProductsBySeña].sort((a, b) => b.profit - a.profit), [topProductsBySeña]);

  // Último costo por producto: a diferencia de topProducts (que sale de las VENTAS del período
  // elegido), esto sale directo de los LOTES — recorre todos los ítems de todos los lotes que haya
  // (se hayan vendido o no, sin importar el período elegido arriba) y agrupa por producto igual
  // que topProducts (junta "ElfBar Ice" del lote A + "ElfBar Ice" del lote B, etc.).
  //
  // Antes esto mostraba el promedio ponderado de todos los lotes juntos; ahora muestra el costo
  // del lote MÁS RECIENTE de cada producto — "cuánto pagué la última vez que lo compré", que es lo
  // que sirve para decidir a qué precio reponer, no un promedio mezclado con compras viejas a otro
  // precio. Se compara por la fecha del LOTE (createdAt), no por si ese lote puntual ya se vendió
  // del todo: un lote más nuevo manda aunque ya esté en $0 de stock, porque sigue siendo la compra
  // más reciente. `units`/`totalCost` quedan calculados igual que antes por si en algún momento
  // hace falta volver a ofrecer el promedio como opción aparte.
  const topProductsByAvgCost = useMemo(() => {
    const map = {};
    batches.forEach(b => {
      const batchAt = Date.parse(b.createdAt) || 0;
      (b.items || []).forEach(item => {
        const name = normalizeProductName(item.product);
        if (!name) return;
        const units = Number(item.initialStock) || 0;
        const stock = Number(item.currentStock) || 0;
        const cost = Number(item.costArs) || 0;
        if (!map[name]) map[name] = { name, units: 0, stock: 0, totalCost: 0, lastCost: 0, lastAt: -Infinity };
        map[name].units     += units;
        map[name].stock      += stock;
        map[name].totalCost += cost * units;
        if (batchAt >= map[name].lastAt) { map[name].lastAt = batchAt; map[name].lastCost = cost; }
      });
    });
    return Object.values(map)
      .filter(p => p.units > 0 && p.stock > 0)
      .map(p => ({ name: p.name, units: p.units, stock: p.stock, avgCost: p.totalCost / p.units, lastCost: p.lastCost }))
      .sort((a, b) => b.lastCost - a.lastCost);
  }, [batches]);

  // Equipo 028 — comisión: todas las ventas (TODAS, no solo el período que se esté viendo en
  // Inicio) agrupadas por vendedor, para después calcular cuánto le corresponde de comisión a cada
  // uno sobre lo que efectivamente vendió — mismos % que "Rendimiento del Equipo" en Inicio.
  const teamCommissionSalesByName = useMemo(() => {
    const map = {};
    sales.forEach(s => {
      const seller = normalizeSellerName(s.seller);
      if (!map[seller]) map[seller] = [];
      map[seller].push(s);
    });
    return map;
  }, [sales]);

  // Facturación + comisión ganada por un empleado desde su "commissionStartDate" (fecha desde la
  // que cuenta — por defecto no hay fecha y cuenta TODA la venta histórica, pero si el empleado ya
  // venía cobrando comisión "afuera" del sistema antes de usar Equipo 028, conviene poner la fecha
  // de su último pago real para no contar de nuevo lo que ya se le pagó en efectivo/otro lado).
  // Devuelve null si el nombre no tiene un % conocido (TEAM_COMMISSION_RATES) — en ese caso la
  // comisión pendiente se maneja a mano (member.commissionOwed) en vez de calcularse sola.
  const getTeamCommissionStats = (member) => {
    const rate = TEAM_COMMISSION_RATES[member.name];
    if (rate == null) return null;
    let memberSales = teamCommissionSalesByName[member.name] || [];
    if (member.commissionStartDate) {
      const [sy, sm, sd] = member.commissionStartDate.split('-').map(Number);
      const startTime = new Date(sy, sm - 1, sd, 0, 0, 0).getTime();
      memberSales = memberSales.filter(s => new Date(s.date).getTime() >= startTime);
    }
    const revenue = memberSales.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
    return { revenue, earned: revenue * rate };
  };

  // Equipo 028: total general pendiente de sueldos y de comisiones entre todos los empleados, para
  // el resumen arriba de la sección — mismas fórmulas que usa cada TeamMemberCard individualmente.
  const teamSummary = useMemo(() => {
    let totalPendingSalary = 0, totalPendingCommission = 0;
    teamMembers.forEach(m => {
      if (m.paymentType === 'motomensajeria') return; // se paga aparte, ver MotoPagosPanel
      if (m.paymentType !== 'comision') {
        const accrued = monthsElapsedInclusive(m.salaryStartDate) * (m.monthlySalary || 0);
        const paid = teamPayments.filter(p => p.memberId === m.id && p.concept === 'salario').reduce((a, p) => a + (p.amount || 0), 0);
        totalPendingSalary += Math.max(0, accrued - paid);
      }
      if (m.paymentType !== 'salario') {
        const paidCommission = teamPayments.filter(p => p.memberId === m.id && p.concept === 'comision').reduce((a, p) => a + (p.amount || 0), 0);
        const stats = getTeamCommissionStats(m);
        if (stats != null) {
          totalPendingCommission += Math.max(0, stats.earned - paidCommission);
        } else {
          totalPendingCommission += (m.commissionOwed || 0);
        }
      }
    });
    return { totalPendingSalary, totalPendingCommission };
  }, [teamMembers, teamPayments, teamCommissionSalesByName]);

  // Últimos 30 días de la casa de dólar elegida, un punto por día. cotizaciones_historico solo
  // tiene un doc por CAMBIO real (no uno por día), así que se arma "a lo último conocido": cada
  // día toma el último valor que hubo ese día, y si un día no tuvo cambios, arrastra el valor del
  // día anterior (forward-fill) — el valor actual (cotizacionesDolar) se suma al final de la lista
  // para que "hoy" siempre refleje el dato más fresco, aunque el histórico todavía no lo tenga.
  const dolarChartData = useMemo(() => {
    if (cotizacionesHistorico.length === 0 && !cotizacionesDolar) return [];
    const allPoints = [...cotizacionesHistorico];
    if (cotizacionesDolar?.updatedAt) allPoints.push(cotizacionesDolar);

    const byDay = {};
    allPoints.forEach(entry => {
      const casaData = entry.cotizaciones?.[cotizacionSelected];
      if (!casaData) return;
      const d = new Date(entry.updatedAt);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      byDay[key] = { compra: casaData.compra, venta: casaData.venta }; // el último de cada día pisa a los anteriores
    });

    const today = new Date();
    const rangeStartKey = (() => {
      const d = new Date(today); d.setDate(d.getDate() - 29);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();
    let lastKnown = null;
    Object.keys(byDay).sort().forEach(key => { if (key <= rangeStartKey) lastKnown = byDay[key]; });

    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const result = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (byDay[key]) lastKnown = byDay[key];
      const dayStr = String(d.getDate()).padStart(2, '0');
      result.push({
        key, name: `${dayStr}/${String(d.getMonth() + 1).padStart(2, '0')}`, fullLabel: `${d.getDate()} de ${monthNames[d.getMonth()]}`,
        Compra: lastKnown ? lastKnown.compra : null,
        Venta: lastKnown ? lastKnown.venta : null,
      });
    }
    return result;
  }, [cotizacionesHistorico, cotizacionesDolar, cotizacionSelected]);

  const topFailedProducts = useMemo(() => {
    const map = {};
    analysisData.failedSales.forEach(s => {
      const name = normalizeProductName(s.productName);
      if (!name) return;
      if (!map[name]) map[name] = { name, units: 0, revenue: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.failedValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0));
    });
    return Object.values(map).sort((a, b) => b.units - a.units);
  }, [analysisData.failedSales]);

  const topFailedProductsBySeña = useMemo(() => {
    const map = {};
    analysisData.failedSales.forEach(s => {
      const raw = String(s.batchName || '').trim();
      const prefix = (raw.includes('|') ? raw.split('|')[0] : raw).toUpperCase();
      const name = ['THC', 'NIC', 'APPLE', 'PERFUMES'].find(cat => prefix.includes(cat)) || 'Otros';
      if (!map[name]) map[name] = { name, units: 0, revenue: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.failedValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0));
    });
    return Object.values(map).sort((a, b) => b.units - a.units);
  }, [analysisData.failedSales]);

  const topStolenProducts = useMemo(() => {
    const map = {};
    analysisData.stolenSales.forEach(s => {
      const name = normalizeProductName(s.productName);
      if (!name) return;
      if (!map[name]) map[name] = { name, units: 0, revenue: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.stolenValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0));
    });
    return Object.values(map).sort((a, b) => b.units - a.units);
  }, [analysisData.stolenSales]);

  const topStolenProductsBySeña = useMemo(() => {
    const map = {};
    analysisData.stolenSales.forEach(s => {
      const raw = String(s.batchName || '').trim();
      const prefix = (raw.includes('|') ? raw.split('|')[0] : raw).toUpperCase();
      const name = ['THC', 'NIC', 'APPLE', 'PERFUMES'].find(cat => prefix.includes(cat)) || 'Otros';
      if (!map[name]) map[name] = { name, units: 0, revenue: 0 };
      map[name].units   += s.quantity || 0;
      map[name].revenue += s.stolenValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0));
    });
    return Object.values(map).sort((a, b) => b.units - a.units);
  }, [analysisData.stolenSales]);

  const sparklineData7d = useTabGatedMemo(() => {
    const MN = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
    const today = new Date();
    const dayKeys = Array.from({length: 7}, (_, i) => {
      const d = new Date(today); d.setDate(d.getDate() - (6 - i));
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    });
    const labels = Array.from({length: 7}, (_, i) => {
      const d = new Date(today); d.setDate(d.getDate() - (6 - i));
      return `${String(d.getDate()).padStart(2,'0')} ${MN[d.getMonth()]}`;
    });
    const rev = new Array(7).fill(0);
    const units = new Array(7).fill(0);
    const profit = new Array(7).fill(0);
    const clients = new Array(7).fill(0);
    const organicClients = new Array(7).fill(0);
    const adsClients = new Array(7).fill(0);
    const fixedAdsClients = new Array(7).fill(0);
    const resellerClients = new Array(7).fill(0);
    const exps = new Array(7).fill(0);
    const invest = new Array(7).fill(0);
    const shipProfit = new Array(7).fill(0);
    const failedValue = new Array(7).fill(0);
    const stolenValue = new Array(7).fill(0);
    const alias1 = new Array(7).fill(0);
    const alias2 = new Array(7).fill(0);
    const alias3 = new Array(7).fill(0);
    const alias4 = new Array(7).fill(0);
    const efectivo = new Array(7).fill(0);
    const adSpend = new Array(7).fill(0);
    const ticketsByDay = Array.from({length: 7}, () => new Set());
    sales.forEach(s => {
      if (!s.date) return;
      const d = new Date(s.date);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const idx = dayKeys.indexOf(key);
      if (idx < 0) return;
      // Fallados/robados se descontaron del stock pero no cuentan como venta real — se banquean
      // aparte (para sus propias tarjetas) y no entran en las métricas normales de abajo.
      if (s.isFalla) { failedValue[idx] += s.failedValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0)); return; }
      if (s.isRobo)  { stolenValue[idx] += s.stolenValue ?? ((s.costArsAtSale || 0) * (s.quantity || 0)); return; }
      const saleShippingProfit = s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
      rev[idx] += s.totalSaleRaw || 0;
      units[idx] += s.quantity || 0;
      profit[idx] += (s.totalSaleRaw || 0) - ((s.costArsAtSale || 0) * (s.quantity || 0)) + saleShippingProfit;
      ticketsByDay[idx].add(s.ticketId || s.id);
      shipProfit[idx] += saleShippingProfit;
      if (s.medioPago === 'alias1') alias1[idx] += s.totalSaleRaw || 0;
      else if (s.medioPago === 'alias2') alias2[idx] += s.totalSaleRaw || 0;
      else if (s.medioPago === 'alias3') alias3[idx] += s.totalSaleRaw || 0;
      else if (s.medioPago === 'alias4') alias4[idx] += s.totalSaleRaw || 0;
      else if (s.medioPago === 'efectivo') efectivo[idx] += s.totalSaleRaw || 0;
      if (isNewClientStatus(s.isNewClient)) clients[idx] += 1;
      if (s.isNewClient === 'Nuevo - Organico' || s.isNewClient === true) organicClients[idx] += 1;
      if (s.isNewClient === 'Nuevo - Publicidad') adsClients[idx] += 1;
      if (s.isNewClient === 'Clientes - Publicidad') fixedAdsClients[idx] += 1;
      if (s.isNewClient === 'Revendedor') resellerClients[idx] += 1;
    });
    homeMetaDailyData.forEach(day => {
      if (!day.date_start) return;
      const idx = dayKeys.indexOf(day.date_start);
      if (idx >= 0) adSpend[idx] += parseFloat(day.spend || 0);
    });
    expenses.forEach(e => {
      if (!e.date) return;
      // Mismo criterio que analysisData: el gasto de Meta Ads no entra en la serie de gastos
      // "anotados" — va aparte en adSpend, y las dos se suman recién en expensesWithAds (abajo)
      // para la tarjeta que sí muestra el total con publicidad incluida.
      if (e.source === 'meta_ads_auto') return;
      const d = new Date(e.date);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const idx = dayKeys.indexOf(key);
      if (idx >= 0) exps[idx] += e.amount || 0;
    });
    cashFlow.forEach(m => {
      if (!cuentaEnInicio(m)) return;
      const d = new Date(m.date);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const idx = dayKeys.indexOf(key);
      if (idx >= 0) exps[idx] += pesosEnInicio(m, cashFlow);
    });
    batches.forEach(b => {
      if (!b.createdAt) return;
      const d = new Date(b.createdAt);
      if (isNaN(d.getTime())) return;
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      const idx = dayKeys.indexOf(key);
      if (idx >= 0) invest[idx] += (b.items || []).reduce((s, i) => s + (i.costArs||0)*(i.initialStock||0), 0);
    });
    const pedidos = ticketsByDay.map(set => set.size);
    // Una serie por cada tarjeta, con el mismo divisor que usa su número grande: ticket promedio
    // se divide por pedidos y precio por unidad por unidades. Antes las dos compartían una serie
    // dividida por líneas de venta, que no era ninguno de los dos.
    const avgTicket = rev.map((r, i) => pedidos[i] > 0 ? r / pedidos[i] : 0);
    const avgUnitPrice = rev.map((r, i) => units[i] > 0 ? r / units[i] : 0);
    // Serie para "Gastos Totales": gastos anotados + publicidad, cada uno contado una sola vez.
    // "Gastos Empresa" usa `expenses` a secas (solo lo anotado a mano, sin Meta Ads).
    const expsWithAds = exps.map((v, i) => v + adSpend[i]);
    return { revenue: rev, units, profit, clients, organicClients, adsClients, fixedAdsClients, resellerClients, expenses: exps, expensesWithAds: expsWithAds, avgTicket, avgUnitPrice, investment: invest, shipProfit, failedValue, stolenValue, alias1, alias2, alias3, alias4, efectivo, adSpend, pedidos, labels };
  }, [sales, expenses, cashFlow, batches, homeMetaDailyData], activeTab === 'home');

  const isMetaAdsTab = activeTab === 'metaads';

  const metaFirebaseStats = useTabGatedMemo(() => {
    const today = new Date(); today.setHours(23,59,59,999);
    let start, end = new Date(today);
    if (metaPeriod === 'today') {
      start = new Date(today); start.setHours(0,0,0,0);
    } else if (metaPeriod === 'yesterday') {
      end = new Date(today); end.setDate(end.getDate()-1); end.setHours(23,59,59,999);
      start = new Date(end); start.setHours(0,0,0,0);
    } else if (metaPeriod === 'this_month') {
      start = new Date(today.getFullYear(), today.getMonth(), 1, 0,0,0,0);
    } else if (metaPeriod === 'last_month') {
      start = new Date(today.getFullYear(), today.getMonth()-1, 1, 0,0,0,0);
      end = new Date(today.getFullYear(), today.getMonth(), 0, 23,59,59,999);
    } else if (metaPeriod === 'historico') {
      start = new Date(2026, 4, 30, 0, 0, 0, 0);
    } else if (metaPeriod === 'custom') {
      const [sy,sm,sd] = metaCustomRange.start.split('-').map(Number);
      const [ey,em,ed] = metaCustomRange.end.split('-').map(Number);
      start = new Date(sy, sm-1, sd, 0,0,0,0);
      end   = new Date(ey, em-1, ed, 23,59,59,999);
    } else {
      const days = metaPeriod === 'last_7d' ? 7 : metaPeriod === 'last_14d' ? 14 : metaPeriod === 'last_90d' ? 90 : 30;
      start = new Date(today); start.setDate(start.getDate()-(days-1)); start.setHours(0,0,0,0);
    }
    // costArsAtSale es el costo POR UNIDAD (igual que en Inicio): se multiplica por la cantidad.
    const costoDe = v => (v.costArsAtSale || 0) * (v.quantity || 0);
    const inR = d => { const dt = new Date(d); return !isNaN(dt) && dt >= start && dt <= end; };
    const fs = sales.filter(s => s.date && inR(s.date) && !s.isFalla && !s.isRobo && (s.isNewClient === 'Nuevo - Publicidad' || s.isNewClient === 'Clientes - Publicidad'));
    const fe = expenses.filter(e => e.date && inR(e.date));
    const revenue = fs.reduce((s,v) => s+(v.totalSaleRaw||0), 0);
    const cost    = fs.reduce((s,v) => s+costoDe(v), 0);
    const totalExp = fe.reduce((s,v) => s+(v.amount||0), 0);
    const totalAllRevenue = sales.filter(s => s.date && inR(s.date)).reduce((s,v) => s+(v.totalSaleRaw||0), 0);
    const adsByDate = {};
    const newAdsByDate = {};
    // Día LOCAL, no UTC (ver localDayKey) — esto se cruza más abajo contra date_start de Meta (que
    // ya viene en el día local de la cuenta publicitaria), así que si acá se usa el día UTC, las
    // ventas cargadas de noche quedan un día corridas y el ROAS/MER diario no pega con el gasto real
    // de ese día.
    // Pedido = ticketId (una venta de varios productos son varios documentos con el mismo ticket).
    const pedidoDe = (v) => v.ticketId || v.id;
    const ticketsPorDia = {};
    const nuevosPorDia = {};
    fs.forEach(s => {
      const d = localDayKey(s.date); if (!d) return;
      if (!adsByDate[d]) adsByDate[d] = { revenue: 0, cost: 0, count: 0 };
      adsByDate[d].revenue += s.totalSaleRaw || 0;
      adsByDate[d].cost    += costoDe(s);
      (ticketsPorDia[d] = ticketsPorDia[d] || new Set()).add(pedidoDe(s));
      adsByDate[d].count = ticketsPorDia[d].size;
      if (s.isNewClient === 'Nuevo - Publicidad') {
        (nuevosPorDia[d] = nuevosPorDia[d] || new Set()).add(pedidoDe(s));
        newAdsByDate[d] = nuevosPorDia[d].size;
      }
    });
    const allByDate = {};
    sales.filter(s => s.date && inR(s.date)).forEach(s => {
      const d = localDayKey(s.date); if (!d) return;
      allByDate[d] = (allByDate[d] || 0) + (s.totalSaleRaw || 0);
    });
    const uniqueClients = new Set(fs.map(s => String(s.clientName || '').trim().toLowerCase()).filter(Boolean));
    const byAdType = {};
    ['Nuevo - Publicidad', 'Clientes - Publicidad'].forEach(type => {
      const fsType = fs.filter(s => s.isNewClient === type);
      const revenueType = fsType.reduce((s,v) => s+(v.totalSaleRaw||0), 0);
      const costType    = fsType.reduce((s,v) => s+costoDe(v), 0);
      byAdType[type] = { revenue: revenueType, cost: costType, netProfit: revenueType - costType, count: new Set(fsType.map(pedidoDe)).size, productos: fsType.reduce((s,v) => s + (Number(v.quantity) || 1), 0) };
    });
    const adsByCampaign = {};
    const ticketsPorCampania = {};
    fs.forEach(s => {
      const camp = String(s.adCampaign || '').trim() || 'Sin campaña asignada';
      if (!adsByCampaign[camp]) adsByCampaign[camp] = { revenue: 0, cost: 0, count: 0 };
      adsByCampaign[camp].revenue += s.totalSaleRaw || 0;
      adsByCampaign[camp].cost    += costoDe(s);
      (ticketsPorCampania[camp] = ticketsPorCampania[camp] || new Set()).add(pedidoDe(s));
      adsByCampaign[camp].count = ticketsPorCampania[camp].size;
    });
    return { revenue, netProfit: revenue - cost, grossProfit: revenue - cost, totalExp, salesCount: new Set(fs.map(pedidoDe)).size, uniqueClientsCount: uniqueClients.size, totalAllRevenue, adsByDate, newAdsByDate, allByDate, adsByCampaign, byAdType };
  }, [sales, expenses, metaPeriod, metaCustomRange], isMetaAdsTab);

  // Evolución mensual de CAC (cliente nuevo) vs Costo por Venta (origen ads, incl. recompras)
  const monthlyAdsCostTrend = useTabGatedMemo(() => {
    const map = {};
    homeMetaDailyData.forEach(d => {
      if (!d.date_start) return;
      const month = d.date_start.slice(0, 7);
      if (!map[month]) map[month] = { month, spend: 0, newAdsCount: 0, totalAdsCount: 0 };
      map[month].spend += parseFloat(d.spend || 0);
    });
    sales.forEach(s => {
      // Mes LOCAL, no UTC — una venta cargada en la última noche del mes se iría al mes siguiente
      // si se lee el string tal cual (ver localDayKey).
      const dayKey = s.date && localDayKey(s.date);
      const month = dayKey && dayKey.slice(0, 7);
      if (!month || !map[month]) return;
      // Pedidos (ticket único), no renglones de producto.
      const t = s.ticketId || s.id;
      if (s.isNewClient === 'Nuevo - Publicidad') { (map[month]._nuevos = map[month]._nuevos || new Set()).add(t); (map[month]._todos = map[month]._todos || new Set()).add(t); }
      else if (s.isNewClient === 'Clientes - Publicidad') { (map[month]._todos = map[month]._todos || new Set()).add(t); }
      map[month].newAdsCount = map[month]._nuevos ? map[month]._nuevos.size : 0;
      map[month].totalAdsCount = map[month]._todos ? map[month]._todos.size : 0;
    });
    const MN = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
    return Object.values(map)
      .sort((a, b) => a.month.localeCompare(b.month))
      .map(m => {
        const [y, mo] = m.month.split('-').map(Number);
        return {
          ...m,
          label: `${MN[mo - 1]} ${y}`,
          cacNuevo: m.newAdsCount > 0 ? m.spend / m.newAdsCount : null,
          cpvAds: m.totalAdsCount > 0 ? m.spend / m.totalAdsCount : null,
        };
      });
  }, [homeMetaDailyData, sales], isMetaAdsTab);

  // --- Proyecciones de Meta Ads, desde PROJECTION_CUTOFF_DATE ---
  const metaAdsSpendProjection = useTabGatedMemo(() => {
    const series = buildDailySeries(metaAdsDailySinceCutoff, {
      dateOf: (d) => d.date_start,
      valueOf: (d) => parseFloat(d.spend || 0),
    });
    return computeProjection(series);
  }, [metaAdsDailySinceCutoff], isMetaAdsTab);

  const metaAdsRevenueProjection = useTabGatedMemo(() => {
    const series = buildDailySeries(sales, {
      valueOf: (s) => s.totalSaleRaw || 0,
      filter: (s) => !s.isFalla && !s.isRobo && (s.isNewClient === 'Nuevo - Publicidad' || s.isNewClient === 'Clientes - Publicidad'),
    });
    return computeProjection(series);
  }, [sales], isMetaAdsTab);

  const metaAdsCpaProjection = useTabGatedMemo(() => {
    const spendSeries = buildDailySeries(metaAdsDailySinceCutoff, {
      dateOf: (d) => d.date_start,
      valueOf: (d) => parseFloat(d.spend || 0),
    });
    const newClientsSeries = buildDailySeries(sales, {
      valueOf: () => 1,
      filter: (s) => s.isNewClient === 'Nuevo - Publicidad',
    });
    const cpaSeries = buildRatioSeries(spendSeries, newClientsSeries);
    return computeProjection(cpaSeries);
  }, [metaAdsDailySinceCutoff, sales], isMetaAdsTab);

  const fetchAllMetaPages = async (url) => {
    const allData = [];
    while (url) {
      const res = await fetch(url);
      const json = await res.json();
      if (json.error) return { data: allData, error: json.error };
      if (Array.isArray(json.data)) allData.push(...json.data);
      url = json.paging?.next || null;
    }
    return { data: allData, error: null };
  };

  const fetchMetaInsights = async () => {
    const token = import.meta.env.VITE_META_ACCESS_TOKEN;
    const accountId = import.meta.env.VITE_META_AD_ACCOUNT_ID;
    if (!token || !accountId) { setMetaError('Credenciales de Meta no configuradas en .env'); return; }
    setMetaLoading(true); setMetaError(null);
    try {
      const base = `https://graph.facebook.com/v19.0/${accountId}/insights`;
      const today = new Date().toISOString().slice(0,10);
      const daysMap = { last_7d: 7, last_14d: 14, last_30d: 30, last_90d: 90 };
      const daysCount = daysMap[metaPeriod];
      const sinceDate = daysCount
        ? (() => { const d = new Date(); d.setDate(d.getDate() - (daysCount - 1)); return d.toISOString().slice(0, 10); })()
        : null;
      const periodParam = metaPeriod === 'historico'
        ? `time_range={"since":"2026-05-30","until":"${today}"}`
        : metaPeriod === 'custom'
        ? `time_range={"since":"${metaCustomRange.start}","until":"${metaCustomRange.end}"}`
        : sinceDate
        ? `time_range={"since":"${sinceDate}","until":"${today}"}`
        : `date_preset=${metaPeriod}`;
      const params = `${periodParam}&access_token=${token}`;
      const [sRes, dResult] = await Promise.all([
        fetch(`${base}?fields=spend,reach,frequency,ctr,cpm,impressions,clicks,actions&${params}`),
        fetchAllMetaPages(`${base}?fields=spend,ctr,clicks,impressions,reach,frequency,cpm,actions&time_increment=1&${params}`)
      ]);
      const sJson = await sRes.json();
      if (sJson.error) throw new Error(sJson.error.message);
      setMetaData(sJson.data?.[0] || null);
      setMetaDailyData(dResult.data);

      // Campañas activas + sus insights
      setMetaCampaignsLoading(true);
      try {
        const campsRes = await fetch(
          `https://graph.facebook.com/v19.0/${accountId}/campaigns?fields=name,status,objective,daily_budget&limit=50&access_token=${token}`
        );
        const campsJson = await campsRes.json();
        const activeCampaigns = (!campsJson.error && campsJson.data)
          ? campsJson.data.filter(c => c.status === 'ACTIVE')
          : [];
        if (activeCampaigns.length > 0) {
          const insRes = await fetch(
            `https://graph.facebook.com/v19.0/${accountId}/insights?fields=campaign_id,spend,ctr,cpm,impressions,clicks,actions,purchase_roas&level=campaign&${params}`
          );
          const insJson = await insRes.json();
          const insightsByC = {};
          if (!insJson.error) {
            (insJson.data || []).forEach(d => { insightsByC[d.campaign_id] = d; });
          }
          setMetaCampaigns(
            activeCampaigns
              .map(c => ({ ...c, insights: insightsByC[c.id] || null }))
              .sort((a, b) => parseFloat(b.insights?.spend || 0) - parseFloat(a.insights?.spend || 0))
          );
        } else {
          setMetaCampaigns([]);
        }
      } catch { setMetaCampaigns([]); }
      finally { setMetaCampaignsLoading(false); }

    } catch (e) { setMetaError(e.message); }
    finally { setMetaLoading(false); }
  };

  useEffect(() => {
    if (activeTab === 'metaads') fetchMetaInsights();
    // eslint-disable-next-line
  }, [activeTab, metaPeriod]);

  // Carga silenciosa de datos diarios de Meta Ads para correlación con Inicio
  useEffect(() => {
    const fetchHomeMetaDaily = async () => {
      const token = import.meta.env.VITE_META_ACCESS_TOKEN;
      const accountId = import.meta.env.VITE_META_AD_ACCOUNT_ID;
      if (!token || !accountId) return;
      try {
        const today = new Date().toISOString().slice(0, 10);
        const base = `https://graph.facebook.com/v19.0/${accountId}/insights`;
        const url = `${base}?fields=spend&time_increment=1&time_range={"since":"2026-05-30","until":"${today}"}&access_token=${token}`;
        const { data } = await fetchAllMetaPages(url);
        setHomeMetaDailyData(data);
      } catch {}
    };
    fetchHomeMetaDaily();
  }, []);

  // Carga silenciosa de gasto diario de Meta Ads desde PROJECTION_CUTOFF_DATE, para la Proyección de Meta Ads
  useEffect(() => {
    const fetchProjectionMetaDaily = async () => {
      const token = import.meta.env.VITE_META_ACCESS_TOKEN;
      const accountId = import.meta.env.VITE_META_AD_ACCOUNT_ID;
      if (!token || !accountId) return;
      try {
        const today = new Date().toISOString().slice(0, 10);
        const base = `https://graph.facebook.com/v19.0/${accountId}/insights`;
        const url = `${base}?fields=spend&time_increment=1&time_range={"since":"${PROJECTION_CUTOFF_DATE}","until":"${today}"}&access_token=${token}`;
        const { data } = await fetchAllMetaPages(url);
        setMetaAdsDailySinceCutoff(data);
      } catch {}
    };
    fetchProjectionMetaDaily();
  }, []);

  // (Acá vivía walletsRef, que le daba al sync de Meta Ads el saldo más reciente sin tener que
  // poner "wallets" como dependencia del efecto. Ya no hace falta: el sync usa applyWalletDeltas,
  // que le manda a Firestore cuánto restar en vez de leer el saldo actual para recalcularlo.)
  const metaAdsSyncingRef = useRef(false);
  // Ref con la lista de gastos más reciente, para que el sync de Meta Ads pueda leerla sin que
  // "expenses" sea dependencia del efecto de abajo — ese efecto ESCRIBE en expenses (carga el
  // gasto del día), así que si expenses fuera dependencia, el efecto se dispararía otra vez apenas
  // termina de correr, y de nuevo, y de nuevo. El guard de metaAdsSyncingRef y el filtro de
  // alreadyRecorded ya cortan ese lazo hoy (no encuentran nada pendiente en la segunda vuelta),
  // pero dependen de que esa lógica de negocio no cambie — saco la dependencia de raíz para que el
  // lazo sea imposible, no solo esté frenado. Mismo patrón que ya se usaba para "wallets" en el
  // sync de billeteras.
  const expensesRef = useRef(expenses);
  useEffect(() => { expensesRef.current = expenses; }, [expenses]);

  // Sync automático: cada gasto diario de Meta Ads (día ya cerrado, desde META_ADS_AUTO_EXPENSE_CUTOFF_DATE)
  // se carga solo como un "Gasto" más con cuenta LEMON, y se descuenta del saldo de esa billetera.
  // Corre en silencio cada vez que se abre la app (sin pedir confirmación). Usa un id determinístico
  // por fecha (metaads_YYYY-MM-DD) y una transacción por día para que ni el gasto ni el descuento
  // de Lemon se repitan aunque corra en más de una pestaña/dispositivo.
  useEffect(() => {
    const syncMetaAdsExpenses = async () => {
      if (metaAdsSyncingRef.current) return;
      if (!homeMetaDailyData.length) return;
      const today = getTodayDate();
      const alreadyRecorded = new Set(
        expensesRef.current.filter(e => e.source === 'meta_ads_auto' && e.metaDate).map(e => e.metaDate)
      );
      const pending = homeMetaDailyData
        .filter(d => d.date_start && d.date_start >= META_ADS_AUTO_EXPENSE_CUTOFF_DATE && d.date_start < today)
        .filter(d => !alreadyRecorded.has(d.date_start))
        .map(d => ({ date: d.date_start, amount: parseFloat(d.spend || 0) }))
        .filter(d => d.amount > 0);
      if (!pending.length) return;
      metaAdsSyncingRef.current = true;
      try {
        // "pending" sale de la lista de gastos que tiene la pantalla, y esa lista NO es confiable
        // para decidir si se descuenta plata: al abrir la web, los datos de Meta suelen llegar antes
        // que el primer snapshot de expenses (que espera el login), así que expenses está vacío y
        // TODOS los días desde el corte parecen pendientes. Antes se reescribía cada gasto (id
        // determinístico, no se duplicaba) pero se le volvía a restar a Lemon la suma de todos esos
        // días en cada apertura — así llegó a -44 millones. Lo mismo pasaba con dos pestañas o
        // dispositivos abiertos a la vez, y pasaría cuando los días viejos salgan de la ventana en
        // vivo. Ahora cada día se chequea contra el servidor en una transacción: si el gasto ya
        // existe no se toca nada; si no, se crea y se descuenta de Lemon juntos, o ninguno de los dos.
        for (const p of pending) {
          const [y, m, d] = p.date.split('-');
          const expenseRef = doc(db, 'expenses', `metaads_${p.date}`);
          await runTransaction(db, async (t) => {
            const snap = await t.get(expenseRef);
            if (snap.exists()) return;
            t.set(expenseRef, {
              date: new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0).toISOString(),
              description: `Meta Ads · ${p.date}`,
              amount: p.amount,
              batchId: null,
              batchName: 'Meta Ads',
              account: 'LEMON',
              source: 'meta_ads_auto',
              metaDate: p.date,
            });
            t.set(doc(db, 'settings', 'wallets'), { LEMON: increment(-p.amount) }, { merge: true });
          });
        }
      } catch (e) {
        console.error('Error sincronizando gasto de Meta Ads con Lemon:', e);
      } finally {
        metaAdsSyncingRef.current = false;
      }
    };
    syncMetaAdsExpenses();
    // expenses NO es dependencia a propósito — ver comentario junto a expensesRef, arriba.
  }, [homeMetaDailyData]);

  // Carga silenciosa de nombres de campañas (todas, activas o no) para sugerir al cargar una venta
  useEffect(() => {
    const fetchCampaignNames = async () => {
      const token = import.meta.env.VITE_META_ACCESS_TOKEN;
      const accountId = import.meta.env.VITE_META_AD_ACCOUNT_ID;
      if (!token || !accountId) return;
      try {
        const res = await fetch(`https://graph.facebook.com/v19.0/${accountId}/campaigns?fields=name&limit=100&access_token=${token}`);
        const json = await res.json();
        if (!json.error && json.data) setMetaAllCampaignNames(json.data.map(c => c.name).filter(Boolean));
      } catch {}
    };
    fetchCampaignNames();
  }, []);

  const wholesaleData = useTabGatedMemo(() => {
      const wholesaleSales = sales
        .filter(s => {
          const clientName = String(s.clientName || s.wholesaleClient || s.resellerName || '').trim();
          const isNewWholesale = s.operationType === 'MAYORISTA' || !!clientName;
          const isConsignmentPayment = !!s.consignmentId || s.source === 'Consignación';
          return isNewWholesale && !isConsignmentPayment;
        })
        .map(s => ({
          ...s,
          clientName: String(s.clientName || s.wholesaleClient || s.resellerName || '').trim(),
          seller: normalizeSellerName(s.seller)
        }))
        .filter(s => !!s.clientName);

      const clientsMap = {};
      const globalTickets = new Set();
      const paymentTotals = {};
      const sellerTotals = {};

      wholesaleSales.forEach(s => {
        const clientKey = String(s.clientName || 'Sin cliente').trim().toLowerCase() || 'sin cliente';
        const clientLabel = String(s.clientName || 'Sin cliente').trim() || 'Sin cliente';
        const ticketId = s.ticketId || s.id;
        const saleDate = s.date || s.createdAt;
        globalTickets.add(ticketId);

        const medioLabel = PAYMENT_METHOD_LABELS[s.medioPago] || 'Sin especificar';
        const sellerLabel = s.seller || 'Sin vendedor';
        paymentTotals[medioLabel] = (paymentTotals[medioLabel] || 0) + 1;
        sellerTotals[sellerLabel] = (sellerTotals[sellerLabel] || 0) + 1;

        if (!clientsMap[clientKey]) {
          clientsMap[clientKey] = {
            name: clientLabel,
            revenue: 0,
            profit: 0,
            units: 0,
            lines: 0,
            shippingProfit: 0,
            tickets: new Set(),
            lastDate: null,
            firstDate: null,
            products: {},
            orderMap: {},
            paymentCounts: {},
            sellerCounts: {},
          };
        }

        const client = clientsMap[clientKey];
        const revenue = Number(s.totalSaleRaw) || 0;
        const quantity = Number(s.quantity) || 0;
        const cost = Number(s.costArsAtSale) || 0;
        const saleShippingProfit = s.shippingProfit != null ? (Number(s.shippingProfit) || 0) : ((Number(s.clientShippingCharge) || 0) - (Number(s.shippingCostArs) || 0));
        const profit = revenue - (cost * quantity);
        const productKey = `${s.productName || 'Sin producto'} / ${s.variant || 'Único'}`;

        client.revenue += revenue;
        client.profit += profit;
        client.units += quantity;
        client.lines += 1;
        client.shippingProfit += saleShippingProfit;
        client.tickets.add(ticketId);
        client.products[productKey] = (client.products[productKey] || 0) + quantity;
        client.paymentCounts[medioLabel] = (client.paymentCounts[medioLabel] || 0) + 1;
        client.sellerCounts[sellerLabel] = (client.sellerCounts[sellerLabel] || 0) + 1;

        if (!client.orderMap[ticketId]) {
          client.orderMap[ticketId] = {
            ticketId,
            date: saleDate,
            totalSaleRaw: 0,
            quantity: 0,
            profit: 0,
            shippingProfit: 0,
            medioPago: s.medioPago,
            seller: sellerLabel,
            originalSales: [],
            products: {}
          };
        }

        const order = client.orderMap[ticketId];
        order.totalSaleRaw += revenue;
        order.quantity += quantity;
        order.profit += profit;
        order.shippingProfit += saleShippingProfit;
        order.originalSales.push(s);
        order.products[productKey] = (order.products[productKey] || 0) + quantity;
        if (saleDate && (!order.date || new Date(saleDate) > new Date(order.date))) order.date = saleDate;

        if (saleDate) {
          const saleTime = new Date(saleDate).getTime();
          if (!isNaN(saleTime)) {
            if (!client.lastDate || saleTime > new Date(client.lastDate).getTime()) client.lastDate = saleDate;
            if (!client.firstDate || saleTime < new Date(client.firstDate).getTime()) client.firstDate = saleDate;
          }
        }
      });

      const now = Date.now();
      const totalRevenueAll = wholesaleSales.reduce((acc, s) => acc + (Number(s.totalSaleRaw) || 0), 0);

      const clients = Object.values(clientsMap).map(c => {
        const orderGroups = Object.values(c.orderMap)
          .map(order => ({
            ...order,
            productList: Object.entries(order.products)
              .map(([name, quantity]) => ({ name, quantity }))
              .sort((a, b) => b.quantity - a.quantity)
          }))
          .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

        // Frecuencia de compra: promedio de días entre pedidos consecutivos (necesita 2+ pedidos).
        const ordersChrono = [...orderGroups].sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
        let avgDaysBetween = null;
        if (ordersChrono.length >= 2) {
          let totalGapDays = 0, gaps = 0;
          for (let i = 1; i < ordersChrono.length; i++) {
            const d1 = new Date(ordersChrono[i - 1].date).getTime();
            const d2 = new Date(ordersChrono[i].date).getTime();
            if (!isNaN(d1) && !isNaN(d2)) { totalGapDays += (d2 - d1) / 86400000; gaps++; }
          }
          avgDaysBetween = gaps > 0 ? totalGapDays / gaps : null;
        }

        const daysSinceLastOrder = c.lastDate ? Math.floor((now - new Date(c.lastDate).getTime()) / 86400000) : null;

        const topPayment = Object.entries(c.paymentCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
        const topSeller = Object.entries(c.sellerCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

        // Sparkline: monto de cada pedido en orden cronológico (últimos 12 como mucho).
        const trend = ordersChrono.slice(-12).map(o => o.totalSaleRaw);

        return {
          ...c,
          orderGroups,
          orders: orderGroups.length,
          avgTicket: orderGroups.length ? c.revenue / orderGroups.length : 0,
          sharePct: totalRevenueAll > 0 ? (c.revenue / totalRevenueAll) * 100 : 0,
          daysSinceLastOrder,
          avgDaysBetween,
          topPayment,
          topSeller,
          trend,
          // Sin límite de cantidad: acá es donde se ven TODOS los productos que compró el cliente
          // (antes se cortaba en 6 y no había forma de ver el resto).
          topProducts: Object.entries(c.products)
            .map(([name, quantity]) => ({ name, quantity }))
            .sort((a, b) => b.quantity - a.quantity)
        };
      }).sort((a, b) => b.revenue - a.revenue);

      const paymentDistribution = Object.entries(paymentTotals).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
      const sellerDistribution = Object.entries(sellerTotals).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
      const totalUnitsAll = wholesaleSales.reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);
      const totalProfitAll = wholesaleSales.reduce((acc, s) => acc + ((Number(s.totalSaleRaw) || 0) - ((Number(s.costArsAtSale) || 0) * (Number(s.quantity) || 0))), 0);

      return {
        sales: wholesaleSales,
        clients,
        activeClients: clients.length,
        orders: globalTickets.size,
        totalRevenue: totalRevenueAll,
        totalUnits: totalUnitsAll,
        totalProfit: totalProfitAll,
        avgTicketGlobal: globalTickets.size ? totalRevenueAll / globalTickets.size : 0,
        marginPct: totalRevenueAll > 0 ? (totalProfitAll / totalRevenueAll) * 100 : 0,
        paymentDistribution,
        sellerDistribution,
      };
  }, [sales], activeTab === 'wholesale');

  // Búsqueda + orden del listado de clientes mayoristas — no hace falta gatearlo por pestaña, ya
  // parte de wholesaleData que ya está gateado, y es una lista chica (filtrar/ordenar es barato).
  const visibleWholesaleClients = useMemo(() => {
    const q = wholesaleSearch.trim().toLowerCase();
    const filtered = q ? wholesaleData.clients.filter(c => c.name.toLowerCase().includes(q)) : wholesaleData.clients;
    const sorted = [...filtered];
    if (wholesaleSort === 'units') sorted.sort((a, b) => b.units - a.units);
    else if (wholesaleSort === 'lastDate') sorted.sort((a, b) => new Date(b.lastDate || 0) - new Date(a.lastDate || 0));
    else if (wholesaleSort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name));
    else sorted.sort((a, b) => b.revenue - a.revenue); // 'revenue' — ya viene así de wholesaleData, pero por las dudas si cambia el orden de base
    return sorted;
  }, [wholesaleData.clients, wholesaleSearch, wholesaleSort]);

  const batchAnalysis = useMemo(() => {
    if (!selectedBatchStats) return null;
    const batch = batches.find(b => b.id === selectedBatchStats);
    if (!batch) return null;

    const batchSales = sales.filter(s => s.batchId === batch.id);
    const batchExpenses = expenses.filter(e => e.batchId === batch.id);
    let totalRevenue = 0, itemsSold = 0, totalShippingProfit = 0;
    const sourceCounts = {}, typeCounts = { Revendedor: 0, Final: 0 };

    batchSales.forEach(s => {
      totalRevenue += s.totalSaleRaw || 0;
      itemsSold += s.quantity || 0;
      const saleShippingProfit = s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
      totalShippingProfit += saleShippingProfit;
      const src = s.source || 'Otro';
      sourceCounts[src] = (sourceCounts[src] || 0) + 1;
      if (s.isReseller === 'Si' || s.isReseller === true) typeCounts.Revendedor++; else typeCounts.Final++;
    });

    const totalInvestment = (batch.items || []).reduce((acc, i) => acc + ((i.costArs || 0) * (i.initialStock || 0)), 0);
    const costOfSold = batchSales.reduce((acc, s) => acc + ((s.costArsAtSale || 0) * (s.quantity || 0)), 0);
    const grossProfit = totalRevenue - costOfSold + totalShippingProfit;
    const totalBatchExpenses = batchExpenses.reduce((acc, e) => acc + (e.amount || 0), 0);
    const netProfit = grossProfit - totalBatchExpenses;
    const cashBalance = totalRevenue + totalShippingProfit - totalInvestment - totalBatchExpenses;
    
    const currentStockValue = batch.finalizedAt ? 0 : (batch.items || []).reduce((acc, item) => acc + ((item.costArs || 0) * (item.currentStock || 0)), 0);

    const grossMargin = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;
    const netMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    const createdDate = batch.createdAt ? new Date(batch.createdAt) : new Date();
    const endDate = batch.finalizedAt ? new Date(batch.finalizedAt) : new Date(); 
    const diffTime = Math.max(0, isNaN(endDate.getTime()) || isNaN(createdDate.getTime()) ? 0 : endDate - createdDate);
    const daysActive = Math.floor(diffTime / (1000 * 60 * 60 * 24)) + 1;
    const dailyAvgItems = itemsSold / daysActive;
    const totalInitStock = (batch.items || []).reduce((acc, i) => acc + (i.initialStock || 0), 0);
    const progress = totalInitStock > 0 ? (itemsSold / totalInitStock) * 100 : 0;

    const uniqueDateStrs = [...new Set(batchSales.filter(s=>s.date).map(s => {
        const d = new Date(s.date);
        return isNaN(d.getTime()) ? null : `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    }).filter(Boolean))].sort((a, b) => b.localeCompare(a));

    let currentStreak = 0;
    if (uniqueDateStrs.length > 0) {
        const todayStr = getTodayDate();
        const yesterdayStr = getPreviousDayStr(todayStr);
        let checkDate = '';
        if (uniqueDateStrs[0] === todayStr) { currentStreak = 1; checkDate = todayStr; } 
        else if (uniqueDateStrs[0] === yesterdayStr) { currentStreak = 1; checkDate = yesterdayStr; }

        if (currentStreak === 1) {
            for (let i = 1; i < uniqueDateStrs.length; i++) {
                const expectedStr = getPreviousDayStr(checkDate);
                if (uniqueDateStrs[i] === expectedStr) { currentStreak++; checkDate = expectedStr; } 
                else break;
            }
        }
    }

    const pieSourceData = Object.entries(sourceCounts).map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value);
    const pieTypeData = [
      { name: 'Consumidor', value: typeCounts.Final },
      { name: 'Revendedor', value: typeCounts.Revendedor }
    ].filter(d => d.value > 0);

    return { 
        batch, salesCount: batchSales.length, itemsSold, totalRevenue, totalInvestment, 
        grossProfit, grossMargin, totalShippingProfit, totalBatchExpenses, netProfit, netMargin, cashBalance, 
        progress, currentStockValue, sourceCounts, typeCounts, daysActive, dailyAvgItems, currentStreak,
        pieSourceData, pieTypeData 
    };
  }, [selectedBatchStats, sales, batches, expenses]);

  const processedSales = useTabGatedMemo(() => {
    const neutralAsSales = neutralStockEntries.map(entry => ({
      id: entry.id,
      neutralDocId: entry.id,
      collectionName: 'neutral_stock',
      ticketId: entry.ticketId || `NEUTRO-${entry.id}`,
      createdAt: entry.createdAt,
      date: entry.createdAt,
      batchId: entry.batchId,
      batchName: entry.batchName,
      itemId: entry.itemId,
      productName: entry.productName,
      variant: entry.variant,
      quantity: Number(entry.quantity) || 0,
      unitPrice: Number(entry.unitPrice) || 0,
      totalSaleRaw: Number(entry.totalSaleRaw) || 0,
      costArsAtSale: Number(entry.costArsAtEntry) || 0,
      shippingCostArs: 0,
      source: entry.source || 'Neutro',
      isReseller: false,
      isNewClient: false,
      seller: entry.seller || '028 Import',
      isNeutral: true,
      accountingType: 'neutral',
      neutralReason: entry.reason || 'Neutro',
      neutralNote: entry.note || ''
    }));

    let result = [...sales, ...neutralAsSales].filter(s => s != null);

    if (salesMedioPagoFilter !== 'TODOS') {
      result = result.filter(s =>
        salesMedioPagoFilter === 'SIN_ESPECIFICAR' ? !s.medioPago : s.medioPago === salesMedioPagoFilter
      );
    }

    const normalizeText = (value) => String(value ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    const normalizeMoney = (value) => String(value ?? '').replace(/[^0-9]/g, '');

    if (salesSearch.trim()) {
      const textQuery = normalizeText(salesSearch);
      const compactQuery = textQuery.replace(/\s+/g, '');
      const moneyQuery = normalizeMoney(salesSearch);

      result = result.filter(s => {
        const seller = normalizeSellerName(s.seller);
        const resellerLabel = s.isReseller === true || s.isReseller === 'Si' ? 'revendedor si mayorista' : 'consumidor final no';
        const newClientLabel = getClientSearchLabel(s.isNewClient);
        const profit = (s.totalSaleRaw || 0) - ((s.costArsAtSale || 0) * (s.quantity || 0));
        const shippingProfit = (s.totalSaleRaw || 0) - ((s.unitPrice || 0) * (s.quantity || 0));

        const searchableText = normalizeText([
          s.productName,          // nombre del producto
          s.variant,              // sabor / variante
          s.batchName,            // lote
          s.source,               // Instagram, WhatsApp, etc.
          s.isNeutral ? 'neutro global neutral stock' : '',
          s.neutralReason || '',
          s.neutralNote || '',
          seller,                 // 028 Import / Buono
          resellerLabel,          // revendedor / consumidor final
          newClientLabel,         // cliente nuevo / frecuente
          safeDateStr(s.date),
          safeDateStr(s.createdAt || s.date),
          `cantidad ${s.quantity || 0}`,
          `precio ${s.unitPrice || 0}`,
          `total ${s.totalSaleRaw || 0}`,
          `costo ${s.costArsAtSale || 0}`,
          `ganancia ${profit}`,
          `envio ${shippingProfit}`
        ].join(' '));

        const searchableNumbers = [
          s.quantity,
          s.unitPrice,
          s.totalSaleRaw,
          s.costArsAtSale,
          profit,
          shippingProfit
        ].map(normalizeMoney).join(' ');

        const compactSearchableText = searchableText.replace(/\s+/g, '');

        return (
          searchableText.includes(textQuery) ||
          compactSearchableText.includes(compactQuery) ||
          (moneyQuery && searchableNumbers.includes(moneyQuery))
        );
      });
    }

    result.sort((a, b) => {
      let valA, valB;
      
      switch (salesSort.key) {
        case 'date':
          valA = safeDateTime(a.date);
          valB = safeDateTime(b.date);
          break;
        case 'createdAt':
          valA = safeDateTime(a.createdAt || a.date);
          valB = safeDateTime(b.createdAt || b.date);
          break;
        case 'productName':
          valA = (a.productName || '').toLowerCase();
          valB = (b.productName || '').toLowerCase();
          break;
        case 'profit':
          valA = (a.totalSaleRaw || 0) - ((a.costArsAtSale || 0) * (a.quantity || 0));
          valB = (b.totalSaleRaw || 0) - ((b.costArsAtSale || 0) * (b.quantity || 0));
          break;
        case 'totalSaleRaw':
          valA = a.totalSaleRaw || 0;
          valB = b.totalSaleRaw || 0;
          break;
        default:
          valA = a[salesSort.key] || '';
          valB = b[salesSort.key] || '';
      }

      if (valA < valB) return salesSort.direction === 'asc' ? -1 : 1;
      if (valA > valB) return salesSort.direction === 'asc' ? 1 : -1;
      // Mismo día (o misma fecha exacta): desempata por orden de carga, así las ventas de un mismo
      // día no quedan mezcladas al azar.
      if (salesSort.key === 'date') {
        const cA = safeDateTime(a.createdAt || a.date), cB = safeDateTime(b.createdAt || b.date);
        if (cA !== cB) return salesSort.direction === 'asc' ? cA - cB : cB - cA;
      }
      return 0;
    });

    return result;
  }, [sales, neutralStockEntries, salesSearch, salesSort, salesMedioPagoFilter], activeTab === 'sales');

  const groupedSales = useMemo(() => {
    const map = {};
    const result = [];
    processedSales.forEach(s => {
      const key = s.ticketId || s.id; 
      if (!map[key]) {
        map[key] = {
          ticketId: key,
          date: s.date,
          createdAt: s.createdAt || s.date,
          totalSaleRaw: 0,
          totalProfit: 0,
          isReseller: s.isReseller,
          isNewClient: s.isNewClient,
          seller: normalizeSellerName(s.seller),
          isNeutral: !!s.isNeutral || s.accountingType === 'neutral',
          neutralReason: s.neutralReason || '',
          medioPago: s.medioPago || '',
          isFalla: false,
          failedValue: 0,
          isRobo: false,
          stolenValue: 0,
          items: [],
          originalSales: []
        };
        result.push(map[key]);
      }
      if (s.isFalla) {
        map[key].isFalla = true;
        map[key].failedValue += (s.failedValue || 0);
      }
      if (s.isRobo) {
        map[key].isRobo = true;
        map[key].stolenValue += (s.stolenValue || 0);
      }
      if (s.isNeutral || s.accountingType === 'neutral') {
        map[key].isNeutral = true;
        map[key].neutralReason = s.neutralReason || map[key].neutralReason || 'Neutro';
      }

      map[key].items.push({
        quantity: s.quantity,
        productName: s.productName,
        variant: s.variant,
        batchName: s.batchName,
        unitPrice: s.unitPrice,
        isNeutral: !!s.isNeutral || s.accountingType === 'neutral',
        neutralReason: s.neutralReason || ''
      });
      const saleShippingProfit = s.shippingProfit != null ? (s.shippingProfit || 0) : ((s.clientShippingCharge || 0) - (s.shippingCostArs || 0));
      map[key].totalSaleRaw += (s.totalSaleRaw || 0);
      map[key].totalProfit += ((s.totalSaleRaw || 0) - ((s.costArsAtSale || 0) * (s.quantity || 0))) + saleShippingProfit;
      map[key].originalSales.push(s);
    });
    return result;
  }, [processedSales]);

  useEffect(() => {
    setSalesDisplayLimit(120);
  }, [salesSearch, salesSort.key, salesSort.direction, salesMedioPagoFilter]);

  useEffect(() => {
    setHistoryDisplayLimit(10);
  }, [showStockHistory, showAjustesHistory, cashFlowFilter]);

  const selectedSaleGroups = useMemo(() => {
    return groupedSales.filter(group => selectedSaleTickets[group.ticketId]);
  }, [groupedSales, selectedSaleTickets]);

  const selectedSalesSummary = useMemo(() => {
    return selectedSaleGroups.reduce((acc, group) => {
      acc.salesCount += 1;
      acc.linesCount += group.originalSales.length;
      acc.productsCount += group.originalSales.reduce((sum, sale) => sum + (Number(sale.quantity) || 0), 0);
      acc.revenue += group.totalSaleRaw || 0;
      acc.profit += group.totalProfit || 0;
      return acc;
    }, { salesCount: 0, linesCount: 0, productsCount: 0, revenue: 0, profit: 0 });
  }, [selectedSaleGroups]);

  const visibleGroupedSales = useMemo(() => {
    return groupedSales.slice(0, salesDisplayLimit);
  }, [groupedSales, salesDisplayLimit]);

  const hasMoreGroupedSales = groupedSales.length > visibleGroupedSales.length;

  const allVisibleSalesSelected = visibleGroupedSales.length > 0 && visibleGroupedSales.every(group => selectedSaleTickets[group.ticketId]);

  const toggleSaleTicketSelection = (ticketId) => {
    setSelectedSaleTickets(prev => {
      const next = { ...prev };
      if (next[ticketId]) delete next[ticketId];
      else next[ticketId] = true;
      return next;
    });
  };

  const toggleAllVisibleSalesSelection = () => {
    setSelectedSaleTickets(prev => {
      const next = { ...prev };
      if (allVisibleSalesSelected) {
        visibleGroupedSales.forEach(group => delete next[group.ticketId]);
      } else {
        visibleGroupedSales.forEach(group => { next[group.ticketId] = true; });
      }
      return next;
    });
  };

  const clearSelectedSales = () => setSelectedSaleTickets({});

  const toggleSort = (key) => {
    setSalesSort(prev => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
    }));
  };
  // Selector de orden por fecha: al cambiar de criterio arranca por lo más nuevo; tocar el que ya
  // está elegido invierte el sentido.
  const elegirOrdenVentas = (key) => {
    setSalesSort(prev => prev.key === key
      ? { key, direction: prev.direction === 'desc' ? 'asc' : 'desc' }
      : { key, direction: 'desc' });
  };
  
  const handleExportSales = () => {
      const headers = ['Fecha', 'Hora', 'Lote', 'Producto', 'Variante', 'Cantidad', 'Precio Unitario', 'Total Venta', 'Costo Unitario', 'Ganancia Envio', 'Origen', 'Revendedor', 'Cliente', 'Vendedor', 'Forma de Pago'];
      const rows = processedSales.map(s => [
          safeDateStr(s.date), safeTimeStr(s.createdAt || s.date), s.batchName || '', s.productName || '', s.variant || '',
          s.quantity || 0, s.unitPrice || 0, s.totalSaleRaw || 0, s.costArsAtSale || 0,
          ((s.totalSaleRaw || 0) - ((s.unitPrice || 0) * (s.quantity || 0))), s.source || '', s.isReseller ? 'Si' : 'No', getClientStatusLabel(s.isNewClient), normalizeSellerName(s.seller),
          PAYMENT_METHOD_LABELS[s.medioPago] || 'Sin especificar'
      ]);
      exportToCSV('historial_ventas.csv', [headers, ...rows]);
      showToast('Historial descargado con éxito', 'success');
  };

  const handleExportBatches = () => {
      const headers = ['Lote', 'Fecha Creacion', 'Estado', 'Producto', 'Variante', 'Costo Unitario', 'Stock Inicial', 'Stock Actual'];
      const rows = [];
      batches.forEach(b => {
          if (!b.items || b.items.length === 0) {
              rows.push([b.name || '', safeDateStr(b.createdAt), b.finalizedAt ? 'Finalizado' : 'Activo', '', '', '', '', '']);
          } else {
              b.items.forEach(i => {
                  rows.push([b.name || '', safeDateStr(b.createdAt), b.finalizedAt ? 'Finalizado' : 'Activo', i.product || '', i.variant || '', i.costArs || 0, i.initialStock || 0, i.currentStock || 0]);
              });
          }
      });
      exportToCSV('inventario_lotes.csv', [headers, ...rows]);
      showToast('Inventario descargado', 'success');
  };

  const formatBatchForCopy = (batch, mode = 'simple') => {
      const items = batch?.items || [];
      const header = [
        `LOTE: ${batch?.name || 'Sin nombre'}`,
        `ESTADO: ${batch?.finalizedAt ? 'Archivado' : 'Activo'}`,
        `FECHA: ${safeDateStr(batch?.createdAt)}`,
        `ITEMS: ${items.length}`,
        ''
      ];

      if (!items.length) return `${header.join('\n')}Lote vacío.`;

      const grouped = new Map();
      items.forEach(item => {
        const product = String(item.product || 'SIN PRODUCTO').trim();
        if (!grouped.has(product)) grouped.set(product, []);
        grouped.get(product).push(item);
      });

      const body = [];

      Array.from(grouped.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .forEach(([product, groupItems]) => {
          body.push(product);

          groupItems
            .slice()
            .sort((a, b) => String(a.variant || '').localeCompare(String(b.variant || '')))
            .forEach(item => {
              const variant = String(item.variant || 'Único').trim();
              const currentStock = Number(item.currentStock) || 0;
              const initialStock = Number(item.initialStock) || 0;
              const cost = Number(item.costArs) || 0;

              if (mode === 'detailed') {
                body.push(`- ${variant} (${currentStock}) | inicial ${initialStock} | costo ${formatMoney(cost)}`);
              } else {
                body.push(`${variant} (${currentStock})`);
              }
            });

          body.push('');
        });

      return [...header, ...body].join('\n').trim();
  };

  const formatAllBatchesForCopy = (onlyActive = false) => {
      const source = onlyActive ? batches.filter(b => !b.finalizedAt) : batches;
      if (!source.length) return 'No hay lotes cargados.';
      return source.map(batch => formatBatchForCopy(batch, 'simple')).join('\n\n------------------------------\n\n');
  };

  const copyTextToClipboard = async (textToCopy, successMessage = 'Copiado al portapapeles') => {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(textToCopy);
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = textToCopy;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.focus();
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
        }
        showToast(successMessage, 'success');
      } catch (e) {
        showToast('No pude copiar automáticamente. Seleccioná el texto y copialo manualmente.', 'error');
      }
  };

  const copyBatchToClipboard = (batch, mode = 'simple') => {
      copyTextToClipboard(formatBatchForCopy(batch, mode), `Lote "${batch?.name || 'Sin nombre'}" copiado`);
  };

  const copyAllBatchesToClipboard = (onlyActive = false) => {
      copyTextToClipboard(
        formatAllBatchesForCopy(onlyActive),
        onlyActive ? 'Todos los lotes activos copiados' : 'Todos los lotes copiados'
      );
  };

  const handleCreateConsignment = async () => {
    if (!newConsignment.clientName.trim()) return showToast('Escribí el nombre del cliente/consignatario.', 'error');

    const validLines = (newConsignment.lines || []).filter(line => line.batchId && line.itemId && (parseInt(line.quantity) || 0) > 0);
    if (!validLines.length) return showToast('Agregá al menos un producto a la consignación.', 'error');

    const batchMap = new Map();
    const consignmentEntries = [];

    for (const line of validLines) {
      const batch = batches.find(b => b.id === line.batchId);
      if (!batch) return showToast('Uno de los lotes seleccionados no existe.', 'error');

      const item = (batch.items || []).find(i => i.id === line.itemId);
      if (!item) return showToast('Uno de los productos seleccionados no existe en su lote.', 'error');

      const quantity = parseInt(line.quantity) || 0;
      if (quantity <= 0) return showToast('Todas las cantidades tienen que ser mayores a 0.', 'error');

      const currentStock = Number(item.currentStock) || 0;
      if (quantity > currentStock) return showToast(`Stock insuficiente para ${item.product || 'producto'} / ${item.variant || 'Único'}. Disponible: ${currentStock}.`, 'error');

      const unitPrice = parseFloat(line.unitPrice || 0);
      if (unitPrice <= 0 || Number.isNaN(unitPrice)) return showToast(`Cargá el precio acordado por unidad para ${item.product || 'producto'} / ${item.variant || 'Único'}.`, 'error');

      if (!batchMap.has(batch.id)) {
        batchMap.set(batch.id, { batch, items: (batch.items || []).map(i => ({ ...i })) });
      }

      const batchState = batchMap.get(batch.id);
      const itemIndex = batchState.items.findIndex(i => i.id === item.id);
      if (itemIndex === -1) return showToast('No pude preparar uno de los productos para descontar stock.', 'error');

      const preparedItem = batchState.items[itemIndex];
      const preparedStock = Number(preparedItem.currentStock) || 0;
      if (quantity > preparedStock) return showToast(`Stock insuficiente en preparación para ${preparedItem.product || 'producto'} / ${preparedItem.variant || 'Único'}.`, 'error');
      preparedItem.currentStock = Math.max(0, preparedStock - quantity);

      consignmentEntries.push({
        batchId: batch.id,
        batchName: batch.name || 'Sin lote',
        itemId: item.id,
        productName: item.product || 'Sin producto',
        variant: item.variant || 'Único',
        quantity,
        unitCost: Number(item.costArs) || 0,
        unitPrice
      });
    }

    const totalUnits = consignmentEntries.reduce((acc, e) => acc + e.quantity, 0);
    const totalRows = consignmentEntries.length;
    if (!window.confirm(`Entregar ${totalUnits} unidad(es) en ${totalRows} producto(s) a ${newConsignment.clientName}?

Esto descuenta stock del lote, pero NO crea venta todavía.`)) return;

    try {
      for (const [batchId, batchState] of batchMap.entries()) {
        await updateDoc(doc(db, 'batches', batchId), { items: batchState.items });
      }

      const consignmentTicketId = `CONS-${Date.now()}`;
      for (const entry of consignmentEntries) {
        await addDoc(collection(db, 'consignments'), {
          consignmentTicketId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          status: 'active',
          clientName: newConsignment.clientName.trim(),
          clientPhone: String(newConsignment.clientPhone || '').trim(),
          clientDni: String(newConsignment.clientDni || '').trim(),
          clientType: String(newConsignment.clientType || '').trim(),
          batchId: entry.batchId,
          batchName: entry.batchName,
          itemId: entry.itemId,
          productName: entry.productName,
          variant: entry.variant,
          quantityDelivered: entry.quantity,
          quantityPending: entry.quantity,
          quantityPaid: 0,
          quantityReturned: 0,
          quantityLost: 0,
          unitCost: entry.unitCost,
          unitPrice: entry.unitPrice,
          dueDate: newConsignment.dueDate || '',
          note: String(newConsignment.note || '').trim()
        });
      }

      setNewConsignment({
        clientName: '',
        clientPhone: '',
        clientDni: '',
        dueDate: '',
        note: '',
        lines: [createConsignmentLine()]
      });

      showToast(`Entrega a consignación registrada (${totalRows} productos). No se creó venta.`, 'success');
    } catch (e) {
      showToast('Error creando consignación: ' + e.message, 'error');
    }
  };

  // Suma un producto más a una entrega/consignación que ya existe (mismo consignmentTicketId y mismos
  // datos del cliente), sin tener que cargar una entrega nueva desde cero.
  const handleAddProductToConsignmentOrder = async (order) => {
    const { batchId, itemId, quantity: qtyRaw, unitPrice: priceRaw } = addProductDraft;
    if (!batchId || !itemId) return showToast('Elegí lote y producto.', 'error');

    const batch = batches.find(b => b.id === batchId);
    if (!batch) return showToast('El lote seleccionado no existe.', 'error');
    const item = (batch.items || []).find(i => i.id === itemId);
    if (!item) return showToast('El producto seleccionado no existe en su lote.', 'error');

    const quantity = parseInt(qtyRaw) || 0;
    if (quantity <= 0) return showToast('La cantidad tiene que ser mayor a 0.', 'error');
    const currentStock = Number(item.currentStock) || 0;
    if (quantity > currentStock) return showToast(`Stock insuficiente para ${item.product || 'producto'} / ${item.variant || 'Único'}. Disponible: ${currentStock}.`, 'error');

    const unitPrice = parseFloat(priceRaw || 0);
    if (unitPrice <= 0 || Number.isNaN(unitPrice)) return showToast('Cargá el precio acordado por unidad.', 'error');

    if (!window.confirm(`¿Agregar ${quantity} unidad(es) de ${item.product || 'producto'} / ${item.variant || 'Único'} a la entrega de ${order.clientName}?\n\nEsto descuenta stock del lote, pero NO crea venta todavía.`)) return;

    try {
      const newItems = (batch.items || []).map(i => i.id === itemId ? { ...i, currentStock: Math.max(0, currentStock - quantity) } : i);
      await updateDoc(doc(db, 'batches', batchId), { items: newItems });

      await addDoc(collection(db, 'consignments'), {
        consignmentTicketId: order.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: 'active',
        clientName: order.clientName,
        clientPhone: order.clientPhone || '',
        clientDni: order.clientDni || '',
        clientType: order.clientType || '',
        batchId,
        batchName: batch.name || 'Sin lote',
        itemId,
        productName: item.product || 'Sin producto',
        variant: item.variant || 'Único',
        quantityDelivered: quantity,
        quantityPending: quantity,
        quantityPaid: 0,
        quantityReturned: 0,
        quantityLost: 0,
        unitCost: Number(item.costArs) || 0,
        unitPrice,
        dueDate: order.dueDate || '',
        note: ''
      });

      setAddProductDraft({ batchId: '', itemId: '', quantity: 1, unitPrice: '' });
      setAddProductOrderId(null);
      showToast('Producto agregado a la entrega.', 'success');
    } catch (e) {
      showToast('Error al agregar producto: ' + e.message, 'error');
    }
  };

  const updateConsignmentStatus = async (entry, patch = {}) => {
    const nextPending = Number(patch.quantityPending ?? entry.quantityPending) || 0;
    const nextStatus = nextPending <= 0 ? 'closed' : 'active';
    await updateDoc(doc(db, 'consignments', entry.id), {
      ...patch,
      status: patch.status || nextStatus,
      updatedAt: new Date().toISOString()
    });
  };

  const handleConsignmentPayment = async (entry) => {
    const pending = Number(entry.quantityPending) || 0;
    if (pending <= 0) return showToast('Este producto ya no tiene pendientes.', 'error');

    const qtyRaw = window.prompt(`¿Cuántas unidades te pagó? Pendientes: ${pending}`, '1');
    if (qtyRaw === null) return;

    const quantity = parseInt(qtyRaw) || 0;
    if (quantity <= 0 || quantity > pending) return showToast(`Cantidad inválida. Pendientes: ${pending}.`, 'error');

    const priceRaw = window.prompt('Precio unitario cobrado', String(entry.unitPrice || ''));
    if (priceRaw === null) return;

    const unitPrice = parseFloat(String(priceRaw).replace(/[^0-9,-]+/g, '').replace(',', '.')) || 0;
    if (unitPrice <= 0) return showToast('Precio inválido.', 'error');

    const dateRaw = window.prompt('Fecha de cobro YYYY-MM-DD. Dejá vacío para hoy.', getTodayDate());
    const dateValue = dateRaw && dateRaw.trim() ? dateRaw.trim() : getTodayDate();

    const [year, month, day] = dateValue.split('-').map(Number);
    const saleDateObj = new Date(year, month - 1, day, new Date().getHours(), new Date().getMinutes());
    const saleDate = isNaN(saleDateObj.getTime()) ? new Date().toISOString() : saleDateObj.toISOString();

    try {
      const ticketId = `CONS-${Date.now()}`;
      const saleData = {
        ticketId,
        createdAt: new Date().toISOString(),
        date: saleDate,
        batchId: entry.batchId,
        batchName: entry.batchName,
        itemId: entry.itemId,
        productName: entry.productName,
        variant: entry.variant,
        quantity,
        unitPrice,
        totalSaleRaw: unitPrice * quantity,
        costArsAtSale: Number(entry.unitCost) || 0,
        shippingCostArs: 0,
        source: 'Consignación',
        consignmentId: entry.id,
        consignmentClient: entry.clientName,
        isReseller: true,
        isNewClient: false,
        seller: '028 Import'
      };

      await addDoc(collection(db, 'sales'), saleData);

      await updateConsignmentStatus(entry, {
        quantityPending: pending - quantity,
        quantityPaid: (Number(entry.quantityPaid) || 0) + quantity,
        lastPaidAt: new Date().toISOString()
      });

      showToast(`Pago parcial registrado: ${quantity} unidad(es). Ahora sí figura como venta.`, 'success');
    } catch (e) {
      showToast('Error registrando pago de consignación: ' + e.message, 'error');
    }
  };

  const handleConsignmentReturn = async (entry) => {
    const pending = Number(entry.quantityPending) || 0;
    if (pending <= 0) return showToast('No hay unidades pendientes para devolver.', 'error');

    const qtyRaw = window.prompt(`¿Cuántas unidades devolvió? Pendientes: ${pending}`, '1');
    if (qtyRaw === null) return;

    const quantity = parseInt(qtyRaw) || 0;
    if (quantity <= 0 || quantity > pending) return showToast(`Cantidad inválida. Pendientes: ${pending}.`, 'error');

    if (!window.confirm(`Devolver ${quantity} unidad(es) al lote original?`)) return;

    try {
      const batch = batches.find(b => b.id === entry.batchId);
      if (batch) {
        const newItems = (batch.items || []).map(item => {
          if (item.id !== entry.itemId) return item;
          return { ...item, currentStock: (Number(item.currentStock) || 0) + quantity };
        });
        await updateDoc(doc(db, 'batches', entry.batchId), { items: newItems });
      }

      await updateConsignmentStatus(entry, {
        quantityPending: pending - quantity,
        quantityReturned: (Number(entry.quantityReturned) || 0) + quantity,
        lastReturnedAt: new Date().toISOString()
      });

      showToast('Producto devuelto al lote.', 'success');
    } catch (e) {
      showToast('Error registrando devolución: ' + e.message, 'error');
    }
  };

  const handleConsignmentLost = async (entry) => {
    const pending = Number(entry.quantityPending) || 0;
    if (pending <= 0) return showToast('No hay unidades pendientes para marcar como perdidas.', 'error');

    const qtyRaw = window.prompt(`¿Cuántas unidades se perdieron? Pendientes: ${pending}`, '1');
    if (qtyRaw === null) return;

    const quantity = parseInt(qtyRaw) || 0;
    if (quantity <= 0 || quantity > pending) return showToast(`Cantidad inválida. Pendientes: ${pending}.`, 'error');

    if (!window.confirm(`Marcar ${quantity} unidad(es) como perdidas? No vuelve al lote y no crea venta.`)) return;

    try {
      await updateConsignmentStatus(entry, {
        quantityPending: pending - quantity,
        quantityLost: (Number(entry.quantityLost) || 0) + quantity,
        lastLostAt: new Date().toISOString()
      });

      showToast('Producto marcado como perdido dentro de consignación.', 'success');
    } catch (e) {
      showToast('Error marcando pérdida: ' + e.message, 'error');
    }
  };

  const handleDeleteConsignmentEntry = async (entry) => {
    const delivered = Number(entry.quantityDelivered) || 0;
    const pending = Number(entry.quantityPending) || 0;
    const paid = Number(entry.quantityPaid) || 0;
    const returned = Number(entry.quantityReturned) || 0;
    const lost = Number(entry.quantityLost) || 0;

    // Al borrar el producto de consignación, se deshace la salida de stock.
    // No se vuelven a sumar las unidades ya devueltas porque esas ya volvieron al lote antes.
    const unitsToReturn = Math.max(0, delivered - returned);

    const msg = [
      `¿Borrar este producto de consignación?`,
      ``,
      `${entry.clientName || 'Sin cliente'} · ${entry.productName || 'Sin producto'} / ${entry.variant || 'Único'}`,
      `Entregado: ${delivered}`,
      `Pendiente: ${pending}`,
      `Pagado: ${paid}`,
      `Devuelto: ${returned}`,
      `Perdido: ${lost}`,
      ``,
      unitsToReturn > 0
        ? `Se devolverán ${unitsToReturn} unidad(es) al lote original.`
        : `No se devolverán unidades porque ya fueron devueltas antes o no hay cantidad entregada.`,
      paid > 0 ? `También se borrarán las ventas reales asociadas a este pago de consignación.` : `No hay ventas pagadas asociadas para borrar.`,
      ``,
      `Esta acción no se puede deshacer.`
    ].join('\n');

    if (!window.confirm(msg)) return;

    try {
      let stockReturned = 0;

      if (unitsToReturn > 0 && entry.batchId && entry.itemId) {
        const batch = batches.find(b => b.id === entry.batchId);
        if (batch) {
          const newItems = (batch.items || []).map(item => {
            if (item.id !== entry.itemId) return item;
            return { ...item, currentStock: (Number(item.currentStock) || 0) + unitsToReturn };
          });

          const updates = { items: newItems };
          if (batch.finalizedAt) updates.finalizedAt = deleteField();

          await updateDoc(doc(db, 'batches', entry.batchId), updates);
          stockReturned = unitsToReturn;
        }
      }

      const linkedSalesSnap = await getDocs(query(collection(db, 'sales'), where('consignmentId', '==', entry.id)));
      for (const saleDoc of linkedSalesSnap.docs) {
        await deleteDoc(doc(db, 'sales', saleDoc.id));
      }

      await deleteDoc(doc(db, 'consignments', entry.id));

      showToast(`Consignación borrada. ${stockReturned > 0 ? `${stockReturned} unidad(es) devueltas al stock. ` : ''}${linkedSalesSnap.size ? `${linkedSalesSnap.size} venta(s) asociada(s) borrada(s).` : ''}`, 'success');
    } catch (e) {
      showToast('Error borrando consignación: ' + e.message, 'error');
    }
  };

  const handleDeleteConsignmentClient = async (client) => {
    const entries = client?.entries || [];
    if (!entries.length) return showToast('Este cliente no tiene consignaciones para borrar.', 'error');

    const totalPending = entries.reduce((sum, entry) => sum + (Number(entry.quantityPending) || 0), 0);
    const totalDelivered = entries.reduce((sum, entry) => sum + (Number(entry.quantityDelivered) || 0), 0);
    const totalReturned = entries.reduce((sum, entry) => sum + (Number(entry.quantityReturned) || 0), 0);
    const unitsToReturnTotal = entries.reduce((sum, entry) => {
      const delivered = Number(entry.quantityDelivered) || 0;
      const returned = Number(entry.quantityReturned) || 0;
      return sum + Math.max(0, delivered - returned);
    }, 0);

    const msg = [
      `¿Borrar TODA la consignación de ${client.clientName || 'este cliente'}?`,
      ``,
      `Registros: ${entries.length}`,
      `Entregado: ${totalDelivered}`,
      `Pendiente: ${totalPending}`,
      `Ya devuelto: ${totalReturned}`,
      ``,
      unitsToReturnTotal > 0
        ? `Se devolverán ${unitsToReturnTotal} unidad(es) al stock.`
        : `No hay unidades para devolver al stock.`,
      `También se borrarán las ventas asociadas a pagos de esta consignación.`,
      ``,
      `Esta acción no se puede deshacer.`
    ].join('\n');

    if (!window.confirm(msg)) return;

    try {
      const stockToReturnByBatch = {};
      const entryIds = [];

      entries.forEach(entry => {
        entryIds.push(entry.id);
        const delivered = Number(entry.quantityDelivered) || 0;
        const returned = Number(entry.quantityReturned) || 0;
        const unitsToReturn = Math.max(0, delivered - returned);

        if (unitsToReturn > 0 && entry.batchId && entry.itemId) {
          if (!stockToReturnByBatch[entry.batchId]) stockToReturnByBatch[entry.batchId] = {};
          stockToReturnByBatch[entry.batchId][entry.itemId] = (stockToReturnByBatch[entry.batchId][entry.itemId] || 0) + unitsToReturn;
        }
      });

      let stockReturned = 0;

      for (const batchId of Object.keys(stockToReturnByBatch)) {
        const batch = batches.find(b => b.id === batchId);
        if (!batch) continue;

        const returns = stockToReturnByBatch[batchId];
        const newItems = (batch.items || []).map(item => {
          const qty = Number(returns[item.id]) || 0;
          stockReturned += qty;
          return { ...item, currentStock: (Number(item.currentStock) || 0) + qty };
        });

        const updates = { items: newItems };
        if (batch.finalizedAt) updates.finalizedAt = deleteField();
        await updateDoc(doc(db, 'batches', batchId), updates);
      }

      let linkedSalesDeleted = 0;
      for (const entryId of entryIds) {
        const linkedSalesSnap = await getDocs(query(collection(db, 'sales'), where('consignmentId', '==', entryId)));
        linkedSalesDeleted += linkedSalesSnap.size;
        for (const saleDoc of linkedSalesSnap.docs) {
          await deleteDoc(doc(db, 'sales', saleDoc.id));
        }
      }

      for (const entry of entries) {
        await deleteDoc(doc(db, 'consignments', entry.id));
      }

      setExpandedConsignmentClient(prev => prev === client.clientName ? null : prev);
      showToast(`Cliente borrado de consignación. ${stockReturned} unidad(es) devueltas al stock. ${linkedSalesDeleted ? `${linkedSalesDeleted} venta(s) asociada(s) borrada(s).` : ''}`, 'success');
    } catch (e) {
      showToast('Error borrando cliente de consignación: ' + e.message, 'error');
    }
  };

  const handleEditConsignmentOrderDueDate = async (order) => {
    const entries = order?.entries || [];
    if (!entries.length) return showToast('Esta entrega no tiene registros para editar.', 'error');

    const current = normalizeConsignmentDateInput(order.dueDate || '');
    const nextRaw = window.prompt(
      'Nueva fecha límite de pago (podés usar 2026-05-30 o 30/05/2026). Dejalo vacío para borrar la fecha:',
      current
    );

    if (nextRaw === null) return;

    const next = normalizeConsignmentDateInput(nextRaw);
    const now = new Date().toISOString();

    try {
      for (const entry of entries) {
        await updateDoc(doc(db, 'consignments', entry.id), {
          dueDate: next,
          updatedAt: now
        });
      }

      showToast(next ? `Fecha límite actualizada a ${formatConsignmentDueDate(next)}.` : 'Fecha límite borrada.', 'success');
    } catch (e) {
      showToast('Error editando fecha límite: ' + e.message, 'error');
    }
  };

  const handleEditConsignmentClientData = (client) => {
    setExpandedConsignmentHistoryClient(null);
    setExpandedConsignmentInfoClient(null);
    setEditingConsignmentClientKey(client.clientName);
    setConsignmentClientDraft({
      clientName: client.clientName || '',
      clientPhone: client.clientPhone || '',
      clientDni: client.clientDni || '',
      clientType: client.clientType || ''
    });
  };

  const handleCancelEditConsignmentClient = () => {
    setEditingConsignmentClientKey(null);
    setConsignmentClientDraft({ clientName: '', clientPhone: '', clientDni: '', clientType: '' });
  };

  const handleSaveConsignmentClientData = async (client) => {
    const entries = client?.entries || [];
    if (!entries.length) return showToast('Este cliente no tiene registros para editar.', 'error');

    const cleanName = String(consignmentClientDraft.clientName || '').trim();
    if (!cleanName) return showToast('El nombre del cliente no puede quedar vacío.', 'error');

    const now = new Date().toISOString();

    try {
      for (const entry of entries) {
        await updateDoc(doc(db, 'consignments', entry.id), {
          clientName: cleanName,
          clientPhone: String(consignmentClientDraft.clientPhone || '').trim(),
          clientDni: String(consignmentClientDraft.clientDni || '').trim(),
          clientType: String(consignmentClientDraft.clientType || '').trim(),
          updatedAt: now
        });
      }

      setExpandedConsignmentHistoryClient(prev => prev === client.clientName ? cleanName : prev);
      setExpandedConsignmentOrder(null);
      handleCancelEditConsignmentClient();
      showToast('Datos del cliente actualizados.', 'success');
    } catch (e) {
      showToast('Error editando datos del cliente: ' + e.message, 'error');
    }
  };

  const handleEditConsignmentEntry = (entry) => {
    setEditingConsignmentEntryId(entry.id);
    setConsignmentEntryDraft({
      unitPrice: String(entry.unitPrice || ''),
      dueDate: normalizeConsignmentDateInput(entry.dueDate || ''),
      note: entry.note || ''
    });
  };

  const handleCancelEditConsignmentEntry = () => {
    setEditingConsignmentEntryId(null);
    setConsignmentEntryDraft({ unitPrice: '', dueDate: '', note: '' });
  };

  const handleSaveConsignmentEntry = async (entry) => {
    const unitPrice = parseFloat(consignmentEntryDraft.unitPrice || 0);
    if (unitPrice <= 0 || Number.isNaN(unitPrice)) return showToast('El precio tiene que ser mayor a 0.', 'error');

    try {
      await updateDoc(doc(db, 'consignments', entry.id), {
        unitPrice,
        dueDate: normalizeConsignmentDateInput(consignmentEntryDraft.dueDate || ''),
        note: String(consignmentEntryDraft.note || '').trim(),
        updatedAt: new Date().toISOString()
      });

      handleCancelEditConsignmentEntry();
      showToast('Producto de consignación actualizado.', 'success');
    } catch (e) {
      showToast('Error editando producto: ' + e.message, 'error');
    }
  };

  const handleAddNeutralStock = async () => {
    if (!newNeutralStock.batchId) return showToast('Elegí el lote de donde sale el stock neutro.', 'error');
    if (!newNeutralStock.itemId) return showToast('Elegí el producto del lote.', 'error');

    const batch = batches.find(b => b.id === newNeutralStock.batchId);
    if (!batch) return showToast('Lote no encontrado.', 'error');

    const item = (batch.items || []).find(i => i.id === newNeutralStock.itemId);
    if (!item) return showToast('Producto no encontrado en el lote.', 'error');

    const quantity = parseInt(newNeutralStock.quantity) || 0;
    if (quantity <= 0) return showToast('La cantidad tiene que ser mayor a 0.', 'error');

    const currentStock = Number(item.currentStock) || 0;
    if (quantity > currentStock) return showToast(`Stock insuficiente. Disponible: ${currentStock}.`, 'error');

    const unitPrice = parseFloat(newNeutralStock.unitPrice || 0);
    if (unitPrice < 0 || Number.isNaN(unitPrice)) return showToast('Precio inválido.', 'error');

    const unitCost = Number(item.costArs) || 0;
    const totalSaleRaw = unitPrice * quantity;
    const totalCostRaw = unitCost * quantity;
    const grossProfitRaw = totalSaleRaw - totalCostRaw;

    const reason = newNeutralStock.reason || 'Stock perdido';
    const note = String(newNeutralStock.note || '').trim();

    if (!window.confirm(`Registrar ${quantity} unidad(es) como stock neutro? Se descuenta del lote, pero NO aparece como venta diaria ni mensual.`)) return;

    try {
      const newItems = (batch.items || []).map(i => {
        if (i.id !== item.id) return i;
        return { ...i, currentStock: Math.max(0, (Number(i.currentStock) || 0) - quantity) };
      });

      await updateDoc(doc(db, 'batches', batch.id), { items: newItems });

      await addDoc(collection(db, 'neutral_stock'), {
        createdAt: new Date().toISOString(),
        accountingType: 'neutral',
        reason,
        note,
        batchId: batch.id,
        batchName: batch.name || 'Sin lote',
        itemId: item.id,
        productName: item.product || 'Sin producto',
        variant: item.variant || 'Único',
        quantity,
        unitPrice,
        costArsAtEntry: unitCost,
        totalSaleRaw,
        totalCostRaw,
        grossProfitRaw,
        seller: '028 Import'
      });

      setNewNeutralStock({
        batchId: '',
        itemId: '',
        quantity: 1,
        unitPrice: '',
        reason: 'Stock perdido',
        note: ''
      });

      showToast(`Stock neutro registrado. Ganancia neutral: ${formatMoney(grossProfitRaw)}`, 'success');
    } catch (e) {
      showToast('Error registrando stock neutro: ' + e.message, 'error');
    }
  };

  const handleDeleteNeutralStock = async (entry) => {
    if (!window.confirm('¿Eliminar este registro neutro y devolver el stock al lote original si existe?\n\nUsá esto para recuperar stock descontado por error.')) return;

    try {
      if (entry.batchId && entry.itemId) {
        const batch = batches.find(b => b.id === entry.batchId);
        if (batch) {
          const newItems = (batch.items || []).map(item => {
            if (item.id !== entry.itemId) return item;
            return {
              ...item,
              currentStock: (Number(item.currentStock) || 0) + (Number(entry.quantity) || 0)
            };
          });
          await updateDoc(doc(db, 'batches', entry.batchId), { items: newItems });
        }
      }

      await deleteDoc(doc(db, 'neutral_stock', entry.id));
      showToast('Registro neutro eliminado y stock devuelto si correspondía.', 'success');
    } catch (e) {
      showToast('Error eliminando registro neutro: ' + e.message, 'error');
    }
  };


  const handleCreateBatch = async () => {
    if (!newBatchName) return showToast("Debes ingresar un nombre para el lote", 'error');
    if (!newBatchAccount) return showToast("Elegí de qué cuenta sale la compra del lote", 'error');
    try {
      await addDoc(collection(db, 'batches'), { name: newBatchName, createdAt: new Date().toISOString(), items: [], account: newBatchAccount, category: newBatchCategory || null, skipExpense: newBatchSkipExpense });
      setNewBatchName('');
      setNewBatchCategory('');
      setNewBatchSkipExpense(false);
      showToast("Lote creado correctamente", 'success');
    } catch (e) { showToast("Error: " + e.message, 'error'); }
  };

  const handleSaveEditBatchName = async (batchId) => {
    if (!editingBatchName.trim()) return showToast("El nombre no puede estar vacío", "error");
    try {
        const batch = batches.find(b => b.id === batchId);
        const oldAccount = batch?.account;
        const accountChanged = oldAccount !== editingBatchAccount;

        await updateDoc(doc(db, 'batches', batchId), { name: editingBatchName, account: editingBatchAccount, category: editingBatchCategory || null, skipExpense: editingBatchSkipExpense });

        const salesToUpdate = sales.filter(s => s.batchId === batchId);
        for (const s of salesToUpdate) {
            await updateDoc(doc(db, 'sales', s.id), { batchName: editingBatchName });
        }

        if (editingBatchSkipExpense) {
            // El lote no debe registrar gastos ni afectar ninguna billetera: se borra todo rastro
            // existente (viejo o nuevo) y se revierte la plata a la(s) cuenta(s) de donde se había restado.
            const stockEntries = cashFlow.filter(m => m.batchId === batchId && m.type === 'stock');
            const expensesToDelete = expenses.filter(e => e.batchId === batchId);
            const deltas = {};
            for (const entry of stockEntries) {
                await deleteDoc(doc(db, 'cashFlow', entry.id));
                if (entry.account && entry.amount) deltas[entry.account] = (deltas[entry.account] || 0) + entry.amount;
            }
            for (const exp of expensesToDelete) {
                await deleteDoc(doc(db, 'expenses', exp.id));
                if (exp.account && exp.amount) deltas[exp.account] = (deltas[exp.account] || 0) + exp.amount;
            }
            await applyWalletDeltas(deltas);
            setEditingBatchId(null);
            const removedCount = stockEntries.length + expensesToDelete.length;
            showToast("Lote actualizado" + (removedCount > 0 ? ` y se revirtieron ${removedCount} movimiento(s) de caja` : ""), "success");
            return;
        }

        const expensesToUpdate = expenses.filter(e => e.batchId === batchId);
        for (const e of expensesToUpdate) {
            await updateDoc(doc(db, 'expenses', e.id), { batchName: editingBatchName });
        }

        const stockEntries = cashFlow.filter(m => m.batchId === batchId && m.type === 'stock');
        for (const entry of stockEntries) {
            await updateDoc(doc(db, 'cashFlow', entry.id), { batchName: editingBatchName, ...(accountChanged ? { account: editingBatchAccount } : {}) });
        }

        if (accountChanged) {
            const total = stockEntries.reduce((s, e) => s + (e.amount || 0), 0);
            if (total > 0) {
                // La plata vuelve a la cuenta vieja y sale de la nueva. Si es la misma cuenta no
                // hay nada que mover, pero eso ya lo cubre `accountChanged` de más arriba.
                await applyWalletDeltas({
                    ...(oldAccount ? { [oldAccount]: total } : {}),
                    [editingBatchAccount]: -total,
                });
            }
        }

        setEditingBatchId(null);
        showToast("Lote actualizado" + (accountChanged ? " y movimientos migrados a la nueva cuenta" : ""), "success");
    } catch (e) {
        showToast("Error al actualizar: " + e.message, "error");
    }
  };

  const handleDeleteBatch = async (id) => {
    const salesCount = sales.filter(s => s.batchId === id).length;
    const confirmMsg = salesCount > 0
      ? `Este lote tiene ${salesCount} venta${salesCount > 1 ? 's' : ''} ya registrada${salesCount > 1 ? 's' : ''}. Si lo borrás, esas ventas van a quedar sin lote asociado (no se pierden ni afectan tus ingresos, pero perdés la referencia). ¿Borrar de todas formas?`
      : '¿Borrar carpeta completa? Se perderá el historial interno.';
    if (!window.confirm(confirmMsg)) return;
    const linkedEntries = cashFlow.filter(m => m.batchId === id && m.type === 'stock');
    if (linkedEntries.length > 0) {
      const deltas = {};
      for (const entry of linkedEntries) {
        await deleteDoc(doc(db, 'cashFlow', entry.id));
        if (entry.account && entry.amount) deltas[entry.account] = (deltas[entry.account] || 0) + entry.amount;
      }
      await applyWalletDeltas(deltas);
    }
    await deleteDoc(doc(db, 'batches', id));
  };

  const handleUpdateBatchStatus = async (batchId, isFinalizing) => {
    if (isFinalizing) {
        if (!manualFinalizeDate) return showToast("Selecciona una fecha", 'error');
        if (!window.confirm(`¿Confirmar que el stock se terminó el día ${manualFinalizeDate}?`)) return;
        const [year, month, day] = manualFinalizeDate.split('-').map(Number);
        const dateObj = new Date(year, month - 1, day, 12, 0, 0);
        try { await updateDoc(doc(db, 'batches', batchId), { finalizedAt: dateObj.toISOString(), finalizadoAuto: false }); showToast("Lote Finalizado", 'success'); } catch (e) { showToast("Error: " + e.message, 'error'); }
    } else {
        if (!window.confirm("¿Reactivar este lote? Volverá a contar los días para el promedio diario.")) return;
        try { await updateDoc(doc(db, 'batches', batchId), { finalizedAt: null, finalizadoAuto: false }); showToast("Lote Reactivado", 'success'); } catch (e) { showToast("Error: " + e.message, 'error'); }
    }
  };

  const handleAddItemToBatch = async (batchId) => {
    if (!newItem.product || !newItem.costArs || !newItem.initialStock) return showToast("Faltan datos esenciales", 'error');
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;
    const count = Math.max(1, Math.min(parseInt(newItem.repeatCount) || 1, 500));
    const now = Date.now();
    const unitCost = parseFloat(newItem.costArs) || 0;
    const qty = parseInt(newItem.initialStock) || 0;
    const newItems = Array.from({ length: count }, (_, i) => ({
      id: now + i + '-' + Math.random().toString(36).substr(2, 9),
      product: newItem.product, variant: newItem.variant || 'Único',
      costArs: unitCost,
      initialStock: qty,
      currentStock: qty,
    }));
    try {
      await updateDoc(doc(db, 'batches', batchId), { items: [...(batch.items || []), ...newItems] });
      const itemCost = unitCost * qty;
      if (!batch.skipExpense && itemCost > 0 && batch.account) {
        const nowIso = new Date().toISOString();
        for (const it of newItems) {
          await addDoc(collection(db, 'cashFlow'), {
            type: 'stock',
            account: batch.account,
            date: nowIso,
            description: `Compra stock: ${newItem.product}${newItem.variant ? ' / ' + newItem.variant : ''} (${batch.name})`,
            amount: itemCost,
            batchId: batch.id,
            batchName: batch.name,
            itemId: it.id,
          });
        }
        const totalCost = itemCost * count;
        await applyWalletDeltas({ [batch.account]: -totalCost });
      }
      setNewItem({ product: '', variant: '', costArs: '', initialStock: '', repeatCount: '1' });
      showToast(count > 1 ? `${count} entradas agregadas` : 'Producto agregado', 'success');
    } catch (e) { showToast("Error: " + e.message, 'error'); }
  };

  const handleDeleteItemFromBatch = async (batchId, itemId) => {
    if (!window.confirm('¿Eliminar este producto del lote?')) return;
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;
    const updatedItems = batch.items.filter(i => i.id !== itemId);
    try {
      await updateDoc(doc(db, 'batches', batchId), { items: updatedItems });
      const linkedEntries = cashFlow.filter(m => m.itemId === itemId);
      if (linkedEntries.length > 0) {
        const deltas = {};
        for (const entry of linkedEntries) {
          await deleteDoc(doc(db, 'cashFlow', entry.id));
          if (entry.account && entry.amount) deltas[entry.account] = (deltas[entry.account] || 0) + entry.amount;
        }
        await applyWalletDeltas(deltas);
      }
      showToast("Producto eliminado", 'success');
    } catch (e) { showToast("Error al borrar: " + e.message, 'error'); }
  };

  const handleConfirmRestore = async (batchId) => {
    if (!restoringItem) return;
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;
    const amount = parseInt(restoringItem.amount);
    if (isNaN(amount) || amount < 1) return showToast("Ingresá una cantidad válida", 'error');
    const item = batch.items.find(i => i.id === restoringItem.id);
    if (!item) return;
    const newStock = (item.currentStock || 0) + amount;
    const updatedItems = batch.items.map(i => i.id === restoringItem.id ? { ...i, currentStock: newStock } : i);
    try { await updateDoc(doc(db, 'batches', batchId), { items: updatedItems }); showToast(`+${amount} unidades restauradas`, 'success'); setRestoringItem(null); } catch (e) { showToast("Error: " + e.message, 'error'); }
  };

  const handleConfirmSubtract = async (batchId) => {
    if (!subtractingItem) return;
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;
    const amount = parseInt(subtractingItem.amount);
    if (isNaN(amount) || amount < 1) return showToast("Ingresá una cantidad válida", 'error');
    const item = batch.items.find(i => i.id === subtractingItem.id);
    if (!item) return;
    const newStock = Math.max(0, (item.currentStock || 0) - amount);
    const updatedItems = batch.items.map(i => i.id === subtractingItem.id ? { ...i, currentStock: newStock } : i);
    try { await updateDoc(doc(db, 'batches', batchId), { items: updatedItems }); showToast(`-${amount} unidades restadas`, 'success'); setSubtractingItem(null); } catch (e) { showToast("Error: " + e.message, 'error'); }
  };

  const handleSaveEditItem = async (batchId) => {
    if (!editingItem) return;
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;

    const oldItem = batch.items.find(i => i.id === editingItem.id);
    if (!oldItem) return;

    const newInitialStock = parseInt(editingItem.initialStock) || 0;
    const newCost = parseFloat(editingItem.costArs) || 0;
    
    const diffStock = newInitialStock - (oldItem.initialStock || 0);
    let newCurrentStock = (oldItem.currentStock || 0) + diffStock;
    if (newCurrentStock < 0) newCurrentStock = 0;

    const updatedItem = {
      ...oldItem,
      product: editingItem.product,
      variant: editingItem.variant,
      costArs: newCost,
      initialStock: newInitialStock,
      currentStock: newCurrentStock
    };

    const newItems = batch.items.map(i => i.id === oldItem.id ? updatedItem : i);
    
    try {
      await updateDoc(doc(db, 'batches', batchId), { items: newItems });
      
      const salesToUpdate = sales.filter(s => s.itemId === oldItem.id);
      for (const s of salesToUpdate) {
        await updateDoc(doc(db, 'sales', s.id), {
          productName: updatedItem.product,
          variant: updatedItem.variant,
          costArsAtSale: newCost,
        });
      }

      const linkedEntries = cashFlow.filter(m => m.itemId === oldItem.id && m.type === 'stock');
      if (linkedEntries.length > 0 && batch.account) {
        const oldRecordedTotal = linkedEntries.reduce((s, e) => s + (e.amount || 0), 0);
        const newTotal = newCost * newInitialStock;
        const diff = newTotal - oldRecordedTotal;
        if (linkedEntries.length === 1) {
          await updateDoc(doc(db, 'cashFlow', linkedEntries[0].id), {
            amount: newTotal,
            description: `Compra stock: ${updatedItem.product}${updatedItem.variant ? ' / ' + updatedItem.variant : ''} (${batch.name})`,
          });
        }
        await applyWalletDeltas({ [batch.account]: -diff });
      }

      setEditingItem(null);
      showToast(`Actualizado. Se reflejó en ${salesToUpdate.length} venta(s) histórica(s).`, "success");
    } catch (e) {
      showToast("Error al actualizar: " + e.message, "error");
    }
  };

  const handleAddSale = async () => {
    for (let i = 0; i < saleItems.length; i++) {
        const item = saleItems[i];
        if (!item.batchId) return showToast(`Falta seleccionar la carpeta en el producto ${i + 1}.`, 'error');
        if (!item.itemId) return showToast(`Falta seleccionar el artículo en el producto ${i + 1}.`, 'error');
        if (!item.unitPrice) return showToast(`Ingresa el precio del producto ${i + 1}.`, 'error');
        const qty = parseInt(item.quantity) || 1;
        if (qty < 1) return showToast(`La cantidad mínima es 1 en el producto ${i + 1}.`, 'error');
    }

    const stockNeeds = {};
    saleItems.forEach(si => {
        stockNeeds[si.itemId] = (stockNeeds[si.itemId] || 0) + (parseInt(si.quantity) || 1);
    });

    for (const itemId in stockNeeds) {
        let foundItem = null;
        batches.forEach(b => {
            const it = b.items?.find(i => i.id === itemId);
            if (it) foundItem = it;
        });
        if (!foundItem) return showToast("Producto no encontrado.", "error");
        if (foundItem.currentStock < stockNeeds[itemId]) {
            return showToast(`Stock insuficiente de ${foundItem.product}. Disponibles: ${foundItem.currentStock}.`, 'error');
        }
    }

    const isNeutralSale = (saleGeneral.accountingType || 'Normal') === 'Neutro';
    const shippingPriceNum = parseFloat(saleGeneral.shippingPrice || 0);
    const shippingCostNum = parseFloat(saleGeneral.shippingCost || 0);
    // Si solo se cargó uno de los dos (precio o costo), es solo informativo: no debe sumar ni restar a la ganancia.
    const shippingProfit = (isNeutralSale || !shippingPriceNum || !shippingCostNum) ? 0 : (shippingPriceNum - shippingCostNum);
    const [year, month, day] = saleGeneral.saleDate.split('-').map(Number);
    const saleDateObj = new Date(year, month - 1, day, new Date().getHours(), new Date().getMinutes());
    
    const createdAtStr = new Date().toISOString();
    const dateStr = saleDateObj.toISOString();
    const ticketId = Date.now().toString(); 

    // Los totales salen de la transacción en vez de acumularse sobre variables de acá afuera: una
    // transacción de Firestore se reintenta sola si alguien tocó el mismo lote mientras corría, y
    // si fuéramos sumando sobre variables externas, el reintento contaría todo dos veces.
    let resumen = { totalCashIn: 0, totalProductRaw: 0, totalFailedValue: 0, totalStolenValue: 0 };

    try {
        // Toda la venta entra en UNA transacción: las líneas de venta y el descuento de stock de
        // cada lote se guardan juntos, o no se guarda nada. Antes se hacía de a una escritura
        // suelta y un corte de internet a mitad de camino dejaba ventas guardadas sin stock
        // descontado (y volver a cargarla las duplicaba). Además el stock se lee acá adentro,
        // fresco del servidor: si el chatbot o /pedidos se llevaron la última unidad mientras se
        // completaba el formulario, la transacción lo ve y no deja pasar la venta.
        resumen = await runTransaction(db, async (t) => {
            // --- 1) LECTURAS (Firestore exige que todas vayan antes de cualquier escritura) ---
            const batchIds = [...new Set(saleItems.map(si => si.batchId))];
            const batchDocs = {};
            for (const bId of batchIds) {
                const snap = await t.get(doc(db, 'batches', bId));
                if (!snap.exists()) {
                    const err = new Error('El lote de uno de los productos ya no existe. Recargá la página.');
                    err.esValidacion = true;
                    throw err;
                }
                const data = snap.data();
                batchDocs[bId] = {
                    name: data.name,
                    finalizedAt: data.finalizedAt,
                    items: (data.items || []).map(it => ({ ...it })),
                };
            }

            // --- 2) VALIDACIÓN contra lo recién leído, no contra el estado de la pantalla ---
            const necesita = {};
            saleItems.forEach(si => { necesita[si.itemId] = (necesita[si.itemId] || 0) + (parseInt(si.quantity) || 1); });
            for (const si of saleItems) {
                const item = batchDocs[si.batchId].items.find(it => it.id === si.itemId);
                if (!item) {
                    const err = new Error('Uno de los productos ya no está en su lote. Recargá la página y volvé a cargar la venta.');
                    err.esValidacion = true;
                    throw err;
                }
                const need = necesita[si.itemId] || 0;
                if ((item.currentStock || 0) < need) {
                    const err = new Error(`Stock insuficiente de ${item.product}. Quedan ${item.currentStock || 0} y pediste ${need}.`);
                    err.esValidacion = true;
                    throw err;
                }
            }

            // --- 3) ESCRITURAS ---
            const out = { totalCashIn: 0, totalProductRaw: 0, totalFailedValue: 0, totalStolenValue: 0 };
            for (let i = 0; i < saleItems.length; i++) {
                const si = saleItems[i];
                const isFirstItem = i === 0;
                const qty = parseInt(si.quantity) || 1;
                const unitPriceNorm = String(si.unitPrice).trim().toLowerCase();
                const isFalla = unitPriceNorm === 'falla';
                const isRobo = unitPriceNorm === 'robo';
                const uPrice = (isFalla || isRobo) ? 0 : (parseFloat(si.unitPrice) || 0);

                const bData = batchDocs[si.batchId];
                const item = bData.items.find(it => it.id === si.itemId);

                const itemShippingProfit = (!isNeutralSale && isFirstItem && !isFalla && !isRobo) ? shippingProfit : 0;
                const itemTotalRaw = (isFalla || isRobo) ? 0 : (uPrice * qty) + itemShippingProfit;
                const itemFailedValue = isFalla ? (item.costArs || 0) * qty : 0;
                const itemStolenValue = isRobo ? (item.costArs || 0) * qty : 0;
                out.totalCashIn += itemTotalRaw;
                out.totalProductRaw += (isFalla || isRobo) ? 0 : (uPrice * qty);
                out.totalFailedValue += itemFailedValue;
                out.totalStolenValue += itemStolenValue;

                const saleData = {
                    ticketId,
                    createdAt: createdAtStr,
                    date: dateStr,
                    batchId: si.batchId,
                    batchName: bData.name,
                    itemId: item.id,
                    productName: item.product,
                    variant: item.variant,
                    quantity: qty,
                    unitPrice: uPrice,
                    totalSaleRaw: itemTotalRaw,
                    costArsAtSale: item.costArs,
                    isFalla,
                    failedValue: itemFailedValue,
                    isRobo,
                    stolenValue: itemStolenValue,
                    shippingCostArs: isFirstItem ? parseFloat(saleGeneral.shippingCost || 0) : 0,
                    shippingProfit: itemShippingProfit,
                    source: saleGeneral.source,
                    isReseller: saleGeneral.isReseller === 'Si',
                    isNewClient: saleGeneral.isNewClient,
                    adCampaign: (saleGeneral.isNewClient === 'Nuevo - Publicidad' || saleGeneral.isNewClient === 'Clientes - Publicidad') ? String(saleGeneral.adCampaign || '').trim() : '',
                    clientName: saleGeneral.isReseller === 'Si' ? String(saleGeneral.wholesaleClient || '').trim() : '',
                    operationType: saleGeneral.isReseller === 'Si' ? 'MAYORISTA' : 'VENTA',
                    medioPago: saleGeneral.medioPago || '',
                    seller: '028 Import'
                };

                // doc(collection(...)) sin id reserva una referencia nueva sin escribir nada — es la
                // forma de hacer un "addDoc" adentro de una transacción, que solo acepta refs.
                if (isNeutralSale) {
                    t.set(doc(collection(db, 'neutral_stock')), {
                        createdAt: createdAtStr,
                        accountingType: 'neutral',
                        reason: 'Venta neutra',
                        note: `Registrado desde Ventas · Canal: ${saleGeneral.source || 'Sin canal'}`,
                        batchId: si.batchId,
                        batchName: bData.name,
                        itemId: item.id,
                        productName: item.product,
                        variant: item.variant,
                        quantity: qty,
                        unitPrice: uPrice,
                        costArsAtEntry: item.costArs || 0,
                        totalSaleRaw: itemTotalRaw,
                        totalCostRaw: (item.costArs || 0) * qty,
                        grossProfitRaw: itemTotalRaw - ((item.costArs || 0) * qty),
                        source: 'Ventas / Neutro',
                        seller: '028 Import'
                    });
                } else {
                    t.set(doc(collection(db, 'sales')), saleData);
                }

                item.currentStock = (item.currentStock || 0) - qty;
            }

            for (const bId of batchIds) {
                const bData = batchDocs[bId];
                const allZero = bData.items.every(x => (x.currentStock || 0) <= 0);
                const updates = { items: bData.items };
                if (allZero && !bData.finalizedAt) updates.finalizedAt = new Date().toISOString();
                t.update(doc(db, 'batches', bId), updates);
            }

            return out;
        });

        const { totalCashIn, totalProductRaw, totalFailedValue, totalStolenValue } = resumen;

        // Acreditación de la billetera según el medio de pago — mismo mapeo y mismo criterio que
        // usan /pedidos y el chatbot de WhatsApp. Hasta ahora esta pantalla era la única de las tres
        // que registraba la venta pero no sumaba la plata a ninguna cuenta: los gastos siempre
        // restaban y las ventas cargadas acá no sumaban nunca, así que el saldo se iba quedando
        // corto un poco más cada día.
        // Cuánto entra:
        // - Cuenta Recaudadora (alias4): producto + envío cobrado completo (nunca se le resta nada).
        // - Efectivo: SOLO el producto — cuando una venta en efectivo lleva envío, esa plata va
        //   entera a la motomensajería, no queda un peso para el negocio.
        // - Resto de los alias: producto + ganancia neta del envío (lo cobrado menos lo que costó).
        // Las ventas neutras no acreditan nada, igual que no entran en ningún otro reporte.
        const wName = billeteraDeMedio(saleGeneral.medioPago);
        if (!isNeutralSale && wName && totalProductRaw > 0) {
            const wAmount = saleGeneral.medioPago === 'alias4'
                ? totalProductRaw + shippingPriceNum
                : saleGeneral.medioPago === 'efectivo'
                ? totalProductRaw
                : totalProductRaw + Math.max(0, shippingProfit);
            await applyWalletDeltas({ [wName]: wAmount });
        }

        const failaMsg = totalFailedValue > 0 ? ` · ${formatMoney(totalFailedValue)} perdidos por falla` : '';
        const roboMsg = totalStolenValue > 0 ? ` · ${formatMoney(totalStolenValue)} perdidos por robo` : '';
        showToast(isNeutralSale ? `Stock neutro registrado. Ganancia global estimada: ${formatMoney(totalCashIn)}` : `Pedido registrado. Ingreso total: ${formatMoney(totalCashIn)}${failaMsg}${roboMsg}`, 'success');
        
        setSaleGeneral({ ...saleGeneral, shippingCost: '', shippingPrice: '', wholesaleClient: '', adCampaign: '' });
        setSaleItems([{ id: Date.now(), batchId: '', itemId: '', quantity: 1, unitPrice: '' }]);

    } catch (e) {
        // Los errores de validación de la transacción (stock que se acabó mientras cargabas, lote
        // borrado) ya traen un mensaje escrito para el usuario — no hay que disfrazarlos de falla
        // técnica. Al llegar acá la transacción no escribió NADA, así que el formulario queda tal
        // cual estaba y se puede corregir y reintentar sin miedo a duplicar.
        showToast(e?.esValidacion ? e.message : 'Error al guardar: ' + e.message, 'error');
    }
  };

  // Ganancia por envío de una venta agrupada (Libro de Ventas): cobrado, costo y ganancia, sumando las
  // líneas internas de la venta (solo la primera línea del ticket suele llevar el envío cargado).
  const getGroupShipping = (group) => {
    const shipCost = group.originalSales.reduce((s, os) => s + (os.shippingCostArs || os.shippingCost || 0), 0);
    const shipProfit = group.originalSales.reduce((s, os) => s + (os.shippingProfit != null ? (os.shippingProfit || 0) : ((os.clientShippingCharge || 0) - (os.shippingCostArs || 0))), 0);
    const shipCharge = shipCost + shipProfit; // total cobrado al cliente por envío (costo + ganancia)
    // Plata cobrada solo por producto, sin importar si el envío ya venía sumado al total facturado
    // (ventas cargadas a mano) o no (ventas del chatbot de WhatsApp) — así no se duplica ni se pierde nada.
    const productRevenue = group.originalSales.reduce((s, os) => s + (os.unitPrice || 0) * (os.quantity || 0), 0);
    const cashIn = productRevenue + shipCharge; // plata que entró en total: producto + envío cobrado
    return { shipCost, shipProfit, shipCharge, productRevenue, cashIn };
  };

  // Borra únicamente la ganancia por envío de una venta (la deja en $0), sin tocar el producto vendido:
  // ni cantidad, ni precio unitario, ni el resto de la venta. Si el envío estaba sumado al total
  // facturado (como en las ventas cargadas a mano en Ventas), se lo resta para que el total no quede
  // inflado; si no estaba sumado (como en las ventas cargadas por el asistente de IA), el total no se toca.
  const handleRemoveShippingProfit = async (group) => {
    const shippingSales = group.originalSales.filter(s => (s.shippingProfit || 0) !== 0 || (s.shippingCostArs || s.shippingCost || 0) !== 0);
    if (!shippingSales.length) return;
    const { shipProfit } = getGroupShipping(group);
    if (!window.confirm(`¿Borrar la ganancia por envío de esta venta (${formatMoney(shipProfit)})? El producto vendido no se toca, solo se quita el envío.`)) return;
    try {
      await Promise.all(shippingSales.map(s => {
        const bakedIn = Math.abs((s.totalSaleRaw || 0) - ((s.unitPrice || 0) * (s.quantity || 0)) - (s.shippingProfit || 0)) < 0.01;
        const newTotal = bakedIn ? Math.max(0, (s.totalSaleRaw || 0) - (s.shippingProfit || 0)) : (s.totalSaleRaw || 0);
        const patch = { totalSaleRaw: newTotal, shippingProfit: 0, shippingCostArs: 0 };
        if (s.shippingCost !== undefined) patch.shippingCost = 0;
        if (s.shippingPrice !== undefined) patch.shippingPrice = 0;
        if (s.clientShippingCharge !== undefined) patch.clientShippingCharge = 0;
        return updateDoc(doc(db, 'sales', s.id), patch);
      }));
      showToast('Ganancia por envío borrada de la venta.', 'success');
    } catch (e) {
      showToast('Error al borrar la ganancia por envío: ' + e.message, 'error');
    }
  };

  // Cuánta plata hay que volver a sacar de cada cuenta al borrar estas ventas. Hasta el 12/12/2026
  // borrar una venta devolvía el stock pero la plata quedaba sumada en la cuenta: corregir un pedido
  // con productos de más borrando la venta en Ventas inflaba el saldo de Gastos.
  // - Ventas de /pedidos: sale de lo que el pedido acreditó (venta.acreditado), en proporción a lo
  //   borrado; si se borran todas las del pedido, sale todo lo acreditado (envío incluido). El pedido
  //   se actualiza (items y acreditado) para que "Editar venta" no lo vuelva a restar.
  // - Resto (Ventas, WhatsApp): mismo criterio con el que se acreditó cada medio de pago.
  // No se resta lo vendido antes del último «Ajuste manual» de esa cuenta: ese saldo ya se puso a mano.
  // Neutras, consignación, mixtos sin desglose y dólares no tocan ninguna cuenta (nunca sumaron).
  const calcularDevolucionCuentas = async (salesToDelete) => {
    const deltas = {};
    const pedidoUpdates = [];
    const ultimoAjuste = {};
    try {
      const snap = await getDocs(query(collection(db, 'cashFlow'), where('type', '==', 'ajuste')));
      snap.docs.forEach(d => { const m = d.data(); if (m.account && m.date && (!ultimoAjuste[m.account] || m.date > ultimoAjuste[m.account])) ultimoAjuste[m.account] = m.date; });
    } catch { /* sin conexión: se resta igual */ }
    const restar = (w, monto, fecha) => {
      if (!w || !(monto > 0)) return;
      if (ultimoAjuste[w] && (fecha || '') <= ultimoAjuste[w]) return;
      deltas[w] = (deltas[w] || 0) - monto;
    };
    const cuenta = salesToDelete.filter(s => !(s.collectionName === 'neutral_stock' || s.isNeutral || s.accountingType === 'neutral' || s.consignmentId || s.source === 'Consignación'));

    // Ventas de pedidos: se agrupan por el momento en que se finalizó el pedido (sale.createdAt es
    // el mismo que pedido.finalizadoAt).
    const porPedido = {};
    const sueltas = [];
    cuenta.forEach(s => { if (s.source === 'Pedidos' && s.createdAt) (porPedido[s.createdAt] = porPedido[s.createdAt] || []).push(s); else sueltas.push(s); });
    for (const [finalizadoAt, ventas] of Object.entries(porPedido)) {
      let pedidoDoc = null;
      try {
        const snap = await getDocs(query(collection(db, 'pedidos'), where('finalizadoAt', '==', finalizadoAt)));
        const ids = new Set(ventas.map(v => v.id));
        pedidoDoc = snap.docs.find(d => (d.data().venta?.items || []).some(it => ids.has(it.saleId))) || null;
      } catch { pedidoDoc = null; }
      const producto = ventas.reduce((s, v) => s + (Number(v.totalSaleRaw) || 0), 0);
      const venta = pedidoDoc?.data().venta;
      const acreditado = venta?.acreditado;
      if (!venta || !acreditado || !Object.keys(acreditado).length) {
        // Pedido viejo sin lo acreditado guardado: solo el producto, a la cuenta de su medio de pago.
        if (ventas[0].medioPago !== 'mixto') restar(billeteraDeMedioEn(ventas[0].medioPago, finalizadoAt), producto, finalizadoAt);
        continue;
      }
      const ids = new Set(ventas.map(v => v.id));
      const quedan = (venta.items || []).filter(it => !ids.has(it.saleId));
      const totalAcreditado = Object.values(acreditado).reduce((s, m) => s + (Number(m) || 0), 0);
      const nuevoAcreditado = {};
      for (const [w, m] of Object.entries(acreditado)) {
        const sale = quedan.some(it => it.saleId) ? (totalAcreditado > 0 ? (Number(m) || 0) / totalAcreditado * producto : 0) : (Number(m) || 0);
        const monto = Math.min(Number(m) || 0, Math.round(sale));
        restar(w, monto, finalizadoAt);
        nuevoAcreditado[w] = (Number(m) || 0) - monto;
      }
      pedidoUpdates.push({ id: pedidoDoc.id, items: quedan, acreditado: nuevoAcreditado });
    }

    // Ventas cargadas en Ventas o por WhatsApp.
    sueltas.forEach(s => {
      const w = billeteraDeMedioEn(s.medioPago, s.createdAt || s.date);
      if (!w) return;
      const producto = Number(s.totalSaleRaw) || 0;
      const costo = Number(s.shippingCostArs ?? s.shippingCost) || 0;
      const cobrado = Number(s.clientShippingCharge ?? s.shippingPrice ?? (costo + (Number(s.shippingProfit) || 0))) || 0;
      const ganancia = s.shippingProfit != null ? (Number(s.shippingProfit) || 0) : cobrado - costo;
      const monto = s.medioPago === 'efectivo' ? producto : s.medioPago === 'alias4' ? producto + cobrado : producto + Math.max(0, ganancia);
      restar(w, monto, s.createdAt || s.date);
    });
    return { deltas, pedidoUpdates };
  };

  const deleteSaleGroups = async (groupsToDelete, askConfirm = true) => {
    const validGroups = (groupsToDelete || []).filter(Boolean);
    if (!validGroups.length) return showToast('No hay ventas seleccionadas.', 'error');
    const devolucion = await calcularDevolucionCuentas(validGroups.flatMap(group => group.originalSales));
    const cuentasMsg = Object.entries(devolucion.deltas).filter(([, d]) => d).map(([w, d]) => `${accountLabel(w)} ${formatMoney(-d)}`).join(', ');

    const summary = validGroups.reduce((acc, group) => {
      acc.salesCount += 1;
      acc.linesCount += group.originalSales.length;
      acc.productsCount += group.originalSales.reduce((sum, sale) => sum + (Number(sale.quantity) || 0), 0);
      acc.revenue += group.totalSaleRaw || 0;
      acc.consignmentUnits += group.originalSales.reduce((sum, sale) => sum + (sale.consignmentId ? (Number(sale.quantity) || 0) : 0), 0);
      return acc;
    }, { salesCount: 0, linesCount: 0, productsCount: 0, revenue: 0, consignmentUnits: 0 });

    if (askConfirm) {
      const consignmentNote = summary.consignmentUnits > 0
        ? `\n\nOjo: ${summary.consignmentUnits} unidad(es) son pagos de consignación — al borrar, vuelven a quedar pendientes en la consignación (no se pierde el registro de a quién se le entregó).`
        : '';
      const msg = `¿Borrar ${summary.salesCount} registro(s) seleccionado(s)?\n\nProductos/unidades: ${summary.productsCount}\nLíneas internas: ${summary.linesCount}\nTotal facturado: ${formatMoney(summary.revenue)}\n\nSe eliminarán del historial y se devolverá el stock a sus lotes cuando corresponda.${cuentasMsg ? `\n\nSe resta de las cuentas: ${cuentasMsg}.` : ''}${consignmentNote}`;
      if (!window.confirm(msg)) return;
    }

    try {
      const stockToReturnByBatch = {};
      const salesToDelete = validGroups.flatMap(group => group.originalSales);

      salesToDelete.forEach(sale => {
        // Las ventas de consignación NO devuelven stock al lote al borrarlas,
        // porque el stock ya había salido cuando se entregó a consignación.
        if (sale.consignmentId || sale.source === 'Consignación') return;

        // Las ventas neutras sí devuelven stock al borrarlas, porque se descontaron del lote.
        if (!sale.batchId || !sale.itemId) return;
        if (!stockToReturnByBatch[sale.batchId]) stockToReturnByBatch[sale.batchId] = {};
        stockToReturnByBatch[sale.batchId][sale.itemId] = (stockToReturnByBatch[sale.batchId][sale.itemId] || 0) + (Number(sale.quantity) || 0);
      });

      for (const batchId of Object.keys(stockToReturnByBatch)) {
        const batch = batches.find(b => b.id === batchId);
        if (!batch) continue;

        const returns = stockToReturnByBatch[batchId];
        const newItems = (batch.items || []).map(item => ({
          ...item,
          currentStock: (Number(item.currentStock) || 0) + (Number(returns[item.id]) || 0)
        }));

        const updates = { items: newItems };
        if (batch.finalizedAt) updates.finalizedAt = deleteField();
        await updateDoc(doc(db, 'batches', batchId), updates);
      }

      for (const sale of salesToDelete) {
        if (sale.collectionName === 'neutral_stock' || sale.isNeutral || sale.accountingType === 'neutral') {
          await deleteDoc(doc(db, 'neutral_stock', sale.neutralDocId || sale.id));
        } else {
          await deleteDoc(doc(db, 'sales', sale.id));
        }
      }

      // La plata de esas ventas vuelve a salir de las cuentas, y los pedidos quedan sin esas líneas.
      await applyWalletDeltas(devolucion.deltas);
      for (const u of devolucion.pedidoUpdates) {
        await updateDoc(doc(db, 'pedidos', u.id), { 'venta.items': u.items, 'venta.acreditado': u.acreditado });
      }

      // Las ventas que vienen de un pago de consignación (sale.consignmentId) marcaron esas unidades
      // como "pagadas" en la consignación cuando se registró el pago. Si esa venta se borra (típicamente
      // porque el pago se anotó mal), esas unidades vuelven a quedar pendientes en la consignación en
      // vez de perderse del registro.
      const consignmentDeltas = {};
      salesToDelete.forEach(sale => {
        if (!sale.consignmentId) return;
        consignmentDeltas[sale.consignmentId] = (consignmentDeltas[sale.consignmentId] || 0) + (Number(sale.quantity) || 0);
      });
      for (const consignmentId of Object.keys(consignmentDeltas)) {
        const qty = consignmentDeltas[consignmentId];
        const entry = consignments.find(c => c.id === consignmentId);
        if (!entry) continue; // la consignación ya no existe (se borró aparte), no hay a dónde devolver
        await updateConsignmentStatus(entry, {
          quantityPending: (Number(entry.quantityPending) || 0) + qty,
          quantityPaid: Math.max(0, (Number(entry.quantityPaid) || 0) - qty),
        });
      }

      setSelectedSaleTickets(prev => {
        const next = { ...prev };
        validGroups.forEach(group => delete next[group.ticketId]);
        return next;
      });

      const consignmentMsg = summary.consignmentUnits > 0 ? ` ${summary.consignmentUnits} unidad(es) volvieron a quedar pendientes en consignación.` : '';
      showToast(`${summary.salesCount} registro(s) borrado(s). Se devolvieron ${summary.productsCount} producto(s) al stock.${cuentasMsg ? ` Se restó de las cuentas: ${cuentasMsg}.` : ''}${consignmentMsg}`, 'success');
    } catch (e) {
      showToast('Error al borrar ventas: ' + e.message, 'error');
    }
  };

  const handleDeleteTicket = async (group) => {
    await deleteSaleGroups([group], true);
  };

  const handleDeleteSelectedSales = async () => {
    await deleteSaleGroups(selectedSaleGroups, true);
  };

  const handleDeleteWholesaleOrder = async (orderGroup) => {
    await deleteSaleGroups([orderGroup], true);
  };

  // Borra UNA sola línea de producto de una venta mayorista con varios productos — para cuando se
  // anotó mal uno solo y no hace falta rehacer todo el pedido. Reutiliza deleteSaleGroups armando
  // un "grupo" de una sola venta (misma lógica de devolución de stock/consignación que "Borrar
  // venta" y "Borrar cliente", solo que acá el grupo tiene una única línea en vez de todas).
  const handleDeleteWholesaleProductLine = async (order, sale) => {
    if (order.originalSales.length <= 1) return handleDeleteWholesaleOrder(order);
    await deleteSaleGroups([{ ticketId: order.ticketId, originalSales: [sale], totalSaleRaw: sale.totalSaleRaw || 0 }], true);
  };

  const handleDeleteWholesaleClient = async (client) => {
    const orders = client?.orderGroups || [];
    if (!orders.length) return showToast('Este cliente no tiene ventas para borrar.', 'error');
    await deleteSaleGroups(orders, true);
  };

  const handleAddExpense = async () => {
    if (!newCashMovement.description.trim() || !newCashMovement.amount || !newCashMovement.date) return showToast('Completa descripción, fecha y monto', 'error');
    if (!newCashMovement.account) return showToast('Elegí de qué cuenta sale el gasto', 'error');
    let batchName = 'General';
    if (newCashMovement.batchId) {
        const foundBatch = batches.find(b => b.id === newCashMovement.batchId);
        if (foundBatch) batchName = foundBatch.name;
    }

    const [y, m, d] = newCashMovement.date.split('-');
    const expenseDateStr = new Date(y, m - 1, d, 12, 0, 0).toISOString();
    const amount = parseFloat(newCashMovement.amount);
    const account = newCashMovement.account;

    await addDoc(collection(db, 'expenses'), {
        date: expenseDateStr, description: newCashMovement.description.trim(), amount,
        batchId: newCashMovement.batchId || null, batchName: batchName, account,
        group: newCashMovement.group.trim() || null
    });
    await applyWalletDeltas({ [account]: -amount });
    setNewCashMovement(prev => ({ ...prev, description: '', amount: '', batchId: '', group: '' }));
    showToast('Gasto asentado', 'success');
  };

  const handleDeleteExpense = async (id) => {
      const exp = expenses.find(e => e.id === id);
      await deleteDoc(doc(db, 'expenses', id));
      if (exp?.account && exp?.amount) {
        await applyWalletDeltas({ [exp.account]: exp.amount });
      }
      showToast('Gasto eliminado', 'success');
  };

  // --- EQUIPO 028: CRUD de empleados y pagos ---
  const handleAddTeamMember = async (name, paymentType) => {
      if (!name.trim()) return showToast('Poné el nombre del empleado', 'error');
      await addDoc(collection(db, 'teamMembers'), {
          name: name.trim(), paymentType, monthlySalary: 0, salaryStartDate: getTodayDate(),
          commissionOwed: 0, commissionStartDate: null, nextPaymentDate: null, createdAt: new Date().toISOString(),
      });
      showToast('Empleado agregado', 'success');
  };

  const handleUpdateTeamMember = async (id, patch) => {
      await updateDoc(doc(db, 'teamMembers', id), patch);
  };

  const handleDeleteTeamMember = async (id) => {
      await deleteDoc(doc(db, 'teamMembers', id));
      const payments = teamPayments.filter(p => p.memberId === id);
      await Promise.all(payments.map(p => deleteDoc(doc(db, 'teamPayments', p.id))));
      showToast('Empleado eliminado', 'success');
  };

  const handleAddTeamPayment = async (member, { amount, date, concept, periodType, note }) => {
      const amt = parseFloat(amount);
      if (!amt || amt <= 0) { showToast('Poné un monto válido', 'error'); return false; }
      if (!date) { showToast('Elegí una fecha', 'error'); return false; }
      // Igual que el resto del archivo (ver handleAddExpense): un input type="date" da "YYYY-MM-DD",
      // y pasarlo tal cual a new Date()/toLocaleDateString() lo interpreta en UTC — en Argentina
      // (UTC-3) eso puede mostrar un día antes. Se reconstruye a mediodía local para evitar el corrimiento.
      const [py, pm, pd] = date.split('-');
      const dateISO = new Date(py, pm - 1, pd, 12, 0, 0).toISOString();
      await addDoc(collection(db, 'teamPayments'), {
          memberId: member.id, amount: amt, date: dateISO, concept, periodType: concept === 'salario' ? periodType : 'comision',
          note: note?.trim() || '', createdAt: new Date().toISOString(),
      });
      // El saldo manual "commissionOwed" solo es la fuente de verdad para empleados sin un % de
      // comisión conocido (TEAM_COMMISSION_RATES) — para Delfina/Bautista/Jeronimo, la comisión
      // pendiente se recalcula sola (ganado según ventas − pagado), no hace falta tocar este campo.
      if (concept === 'comision' && TEAM_COMMISSION_RATES[member.name] == null) {
          await updateDoc(doc(db, 'teamMembers', member.id), { commissionOwed: Math.max(0, (member.commissionOwed || 0) - amt) });
      }
      showToast('Pago registrado', 'success');
      return true;
  };

  const handleDeleteTeamPayment = async (payment) => {
      await deleteDoc(doc(db, 'teamPayments', payment.id));
      if (payment.concept === 'comision') {
          const member = teamMembers.find(m => m.id === payment.memberId);
          if (member && TEAM_COMMISSION_RATES[member.name] == null) {
              await updateDoc(doc(db, 'teamMembers', member.id), { commissionOwed: (member.commissionOwed || 0) + (payment.amount || 0) });
          }
      }
      showToast('Pago eliminado', 'success');
  };

  const handleAddTransfer = async () => {
    if (!newCashMovement.amount || !newCashMovement.date) return showToast('Completá el importe y la fecha', 'error');
    if (!newCashMovement.account) return showToast('Elegí la cuenta de origen', 'error');
    const fromAcc = newCashMovement.account;
    const toAcc = newCashMovement.accountTo;
    if (!toAcc) return showToast('Elegí la cuenta destino', 'error');
    if (fromAcc === toAcc) return showToast('La cuenta de origen y destino no pueden ser la misma', 'error');
    const [y, m, d] = newCashMovement.date.split('-');
    const amount = parseFloat(newCashMovement.amount);

    // Si la transferencia cruza pesos <-> dólares (USD/USDT), es en realidad una compra/venta
    // de dólares y necesita la cotización usada para calcular cuánto entra en la cuenta destino.
    const isConversion = isForeignAcc(fromAcc) !== isForeignAcc(toAcc);
    let exchangeRate = null;
    let amountTo = amount;
    if (isConversion) {
      exchangeRate = parseFloat(newCashMovement.exchangeRate);
      if (!exchangeRate || exchangeRate <= 0) return showToast('Ingresá la cotización del dólar usada en el cambio', 'error');
      // amount siempre está en la moneda de la cuenta ORIGEN.
      amountTo = isForeignAcc(fromAcc) ? amount * exchangeRate : amount / exchangeRate;
    }

    await addDoc(collection(db, 'cashFlow'), {
      type: 'transferencia',
      account: fromAcc,
      accountTo: toAcc,
      date: new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0).toISOString(),
      description: newCashMovement.description.trim() || `Transferencia ${accountLabel(fromAcc)} → ${accountLabel(toAcc)}`,
      amount,
      amountTo,
      exchangeRate,
    });
    await applyWalletDeltas({ [fromAcc]: -amount, [toAcc]: amountTo });
    setNewCashMovement(prev => ({ ...prev, description: '', amount: '', exchangeRate: '' }));
    showToast(`Transferencia registrada: ${accountLabel(fromAcc)} → ${accountLabel(toAcc)}`, 'success');
  };

  // Compra de stock que quedó sin asentar: cuando cargás un lote y te olvidás de asignarle cuenta
  // (o marcaste "no generar gasto"), la compra no queda registrada en ningún lado. Esto la asienta
  // a posteriori como "Compra Stock" del lote elegido, en vez de terminar cargada como Gasto suelto.
  const handleAddStockMovement = async () => {
    if (!newCashMovement.amount || !newCashMovement.date) return showToast('Completá el importe y la fecha', 'error');
    if (!newCashMovement.batchId) return showToast('Elegí a qué lote pertenece esta compra de stock', 'error');
    if (!newCashMovement.account) return showToast('Elegí de qué cuenta sale la compra', 'error');
    const batch = batches.find(b => b.id === newCashMovement.batchId);
    if (!batch) return showToast('No se encontró el lote seleccionado', 'error');
    const [y, m, d] = newCashMovement.date.split('-');
    const amount = parseFloat(newCashMovement.amount);
    const account = newCashMovement.account;
    await addDoc(collection(db, 'cashFlow'), {
      type: 'stock',
      account,
      date: new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0).toISOString(),
      description: newCashMovement.description.trim() || `Compra stock: ${batch.name}`,
      amount,
      batchId: batch.id,
      batchName: batch.name,
    });
    await applyWalletDeltas({ [account]: -amount });
    setNewCashMovement(prev => ({ ...prev, description: '', amount: '', batchId: '' }));
    showToast(`Compra de stock asentada en "${batch.name}"`, 'success');
  };

  const handleAddCashMovement = async () => {
    if (newCashMovement.type === 'gasto') return handleAddExpense();
    if (newCashMovement.type === 'transferencia') return handleAddTransfer();
    if (newCashMovement.type === 'stock') return handleAddStockMovement();
    if (!newCashMovement.description.trim() || !newCashMovement.amount || !newCashMovement.date) return showToast('Completá todos los campos', 'error');
    if (newCashMovement.type !== 'pago' && !newCashMovement.account) return showToast('Elegí la cuenta', 'error');
    const [y, m, d] = newCashMovement.date.split('-');
    const amount = parseFloat(newCashMovement.amount);
    // Los pagos salen siempre de Ahorros.
    const account = newCashMovement.type === 'pago' ? 'AHORROS' : newCashMovement.account;
    await addDoc(collection(db, 'cashFlow'), {
      type: newCashMovement.type,
      account,
      date: new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0).toISOString(),
      description: newCashMovement.description.trim(),
      amount,
      ...(newCashMovement.type === 'pago' ? { group: newCashMovement.group.trim() || null } : {}),
    });
    const delta = newCashMovement.type === 'ingreso' ? amount : -amount;
    await applyWalletDeltas({ [account]: delta });
    setNewCashMovement(prev => ({ ...prev, description: '', amount: '', group: '' }));
    showToast(`${newCashMovement.type === 'ingreso' ? 'Ingreso' : newCashMovement.type === 'pago' ? 'Pago' : 'Retiro'} registrado`, 'success');
  };

  const handleDeleteCashMovement = async (id) => {
    if (!window.confirm('¿Seguro que querés eliminar este movimiento?')) return;
    const mov = cashFlow.find(m => m.id === id);
    await deleteDoc(doc(db, 'cashFlow', id));
    if (mov?.type === 'transferencia' && mov.account && mov.accountTo && mov.amount) {
      await applyWalletDeltas({ [mov.account]: mov.amount, [mov.accountTo]: -(mov.amountTo ?? mov.amount) });
    } else if (mov?.account && mov?.amount && mov.type !== 'ajuste') {
      const delta = mov.type === 'ingreso' ? -mov.amount : mov.amount; // retiro y pago ambos restan
      await applyWalletDeltas({ [mov.account]: delta });
    }
    showToast('Movimiento eliminado', 'success');
  };

  // Asignarle (o sacarle) grupo a un gasto/pago que ya existía, para que se pueda agrupar
  // retroactivamente — no hace falta haberlo cargado con el grupo puesto desde el principio.
  const handleSetGroup = async (kind, id, group) => {
    const collectionName = kind === 'gasto' ? 'expenses' : 'cashFlow';
    await updateDoc(doc(db, collectionName, id), { group: group.trim() || null });
    setEditingGroupId(null);
  };

  const handleDeleteStockGroup = async (group) => {
    const label = group.entries.length > 1 ? `las ${group.entries.length} compras de stock` : 'esta compra de stock';
    if (!window.confirm(`¿Eliminar ${label} de "${group.batchName}"? Esto no borra los productos del lote, solo el registro de gasto.`)) return;
    const deltas = {};
    for (const entry of group.entries) {
      await deleteDoc(doc(db, 'cashFlow', entry.id));
      if (entry.account && entry.amount) deltas[entry.account] = (deltas[entry.account] || 0) + entry.amount;
    }
    await applyWalletDeltas(deltas);
    showToast('Registro de stock eliminado', 'success');
  };

  // Desvincula una venta de la cuenta/billetera a la que quedó asociada por su medio de pago (medioPago):
  // no borra la venta, pero le resta al saldo de esa cuenta lo que esa venta había aportado (total +
  // ganancia de envío), para que el saldo quede consistente con lo que se ve en Historial de Ingresos.
  const handleUnlinkSaleAccount = async (group) => {
    const amount = (group.totalSaleRaw || 0) + (group.shipProfit || 0);
    if (!window.confirm(`¿Quitar esta venta de "${accountLabel(group.account)}"? La venta no se borra, pero se va a restar ${formatMoney(amount)} del saldo de esa cuenta.`)) return;
    try {
      const targets = group.originalSales.filter(s => s.medioPago && s.id);
      await Promise.all(targets.map(s => updateDoc(doc(db, 'sales', s.id), { medioPago: deleteField() })));
      if (group.account && group.account !== 'SIN_CUENTA' && amount) {
        await applyWalletDeltas({ [group.account]: -amount });
      }
      showToast(`Venta desvinculada · -${formatMoney(amount)} del saldo de ${accountLabel(group.account)}`, 'success');
    } catch (e) {
      showToast('Error al desvincular: ' + e.message, 'error');
    }
  };

  const handleSaveWalletBalance = async (account) => {
    const val = parseFloat(editingWalletValue);
    if (isNaN(val)) return showToast('Ingresá un número válido', 'error');
    const prev = wallets[account] || 0;
    // Única escritura que fija un valor absoluto en vez de un incremento — es justamente lo que se
    // le está pidiendo: "el saldo de esta cuenta es este". Pero se escribe SOLO esa cuenta, no el
    // objeto entero como antes: así, corregir a mano un saldo no pisa lo que hayan movido las
    // demás cuentas mientras tanto.
    await setDoc(doc(db, 'settings', 'wallets'), { [account]: val }, { merge: true });
    await addDoc(collection(db, 'cashFlow'), {
      type: 'ajuste',
      account,
      date: new Date().toISOString(),
      description: `Ajuste manual: ${formatMoney(prev)} → ${formatMoney(val)}`,
      amount: val,
      previousAmount: prev,
    });
    setEditingWallet(null);
    setEditingWalletValue('');
    showToast(`Saldo de ${account} actualizado`, 'success');
  };


  // --- CONCILIADOR DE STOCK REAL ---
  const normalizeStockString = (value) => {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      // Correcciones comunes, pero no dependemos solo de esto: abajo hay fuzzy general.
      .replace(/\bpinneaple\b/g, 'pineapple')
      .replace(/\bpinnapple\b/g, 'pineapple')
      .replace(/\bpineaple\b/g, 'pineapple')
      .replace(/\bpinnaple\b/g, 'pineapple')
      .replace(/\bpacion\b/g, 'passion')
      .replace(/\bpasion\b/g, 'passion')
      .replace(/\bpasión\b/g, 'passion')
      .replace(/\bpassionfrut\b/g, 'passion fruit')
      .replace(/\bfrut\b/g, 'fruit')
      .replace(/\bstraberry\b/g, 'strawberry')
      .replace(/\bstrawbery\b/g, 'strawberry')
      .replace(/\bbluebery\b/g, 'blueberry')
      .replace(/\bwatermellon\b/g, 'watermelon')
      .replace(/\bfucking\b/g, '')
      .replace(/\bfcking\b/g, '')
      .replace(/\bsatica\b/g, 'sativa')
      .replace(/\bsativa\b/g, '')
      .replace(/\bindica\b/g, '')
      .replace(/\bhibrida\b/g, '')
      .replace(/\bhybrid\b/g, '')
      .replace(/\bv\s*400\s*mix\b/g, 'vmix')
      .replace(/\bv400\s*mix\b/g, 'vmix')
      .replace(/\bv\s*mix\b/g, 'vmix')
      .replace(/\b(nuevo|nueva|new|stock|real|actualizado|actualizada)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const cleanStockDisplayText = (value) => {
    return String(value || '')
      .replace(/\([^)]*\)\s*[a-zA-Z]*\s*$/g, '')
      .replace(/^\s*\d+\s*\|\s*/g, '')
      .replace(/\s*(→|->|>|-)\s*(sativa|indica|índica|hibrida|híbrida|hybrid|satica)\b.*$/i, '')
      .replace(/[^\p{L}\p{N}\s\-\/&+]/gu, ' ')
      .replace(/\b(nuevo|nueva|new|stock|real|actualizado|actualizada)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const getStockTokens = (value) => {
    const stop = new Set(['de', 'del', 'the', 'and', 'con', 'por', 'para', 'x', 'by']);
    return normalizeStockString(value)
      .split(' ')
      .filter(token => token.length > 1 && !stop.has(token));
  };

  const getSortedTokenKey = (value) => [...new Set(getStockTokens(value))].sort().join(' ');

  const levenshteinDistance = (a, b) => {
    const s = String(a || '');
    const t = String(b || '');
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;

    const previous = Array.from({ length: t.length + 1 }, (_, i) => i);
    const current = Array(t.length + 1);

    for (let i = 1; i <= s.length; i++) {
      current[0] = i;
      for (let j = 1; j <= t.length; j++) {
        const cost = s[i - 1] === t[j - 1] ? 0 : 1;
        current[j] = Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + cost
        );
      }
      for (let j = 0; j <= t.length; j++) previous[j] = current[j];
    }

    return previous[t.length];
  };

  const tokenSimilarity = (a, b) => {
    const x = normalizeStockString(a);
    const y = normalizeStockString(b);
    if (!x || !y) return 0;
    if (x === y) return 1;

    if ((x.includes(y) || y.includes(x)) && Math.min(x.length, y.length) >= 4) {
      return 0.92;
    }

    const maxLen = Math.max(x.length, y.length);
    const minLen = Math.min(x.length, y.length);
    if (maxLen <= 2) return x === y ? 1 : 0;

    const distance = levenshteinDistance(x, y);
    const rawRatio = 1 - (distance / maxLen);
    const lengthBalance = minLen / maxLen;

    return Math.max(0, rawRatio * (0.72 + lengthBalance * 0.28));
  };

  const fuzzyTokenCoverage = (tokensA, tokensB) => {
    if (!tokensA.length || !tokensB.length) return 0;

    const bestA = tokensA.map(a => Math.max(...tokensB.map(b => tokenSimilarity(a, b))));
    const bestB = tokensB.map(b => Math.max(...tokensA.map(a => tokenSimilarity(a, b))));

    const avgA = bestA.reduce((sum, val) => sum + val, 0) / bestA.length;
    const avgB = bestB.reduce((sum, val) => sum + val, 0) / bestB.length;

    return (avgA * 0.55) + (avgB * 0.45);
  };

  const similarityScore = (a, b) => {
    const normA = normalizeStockString(a);
    const normB = normalizeStockString(b);
    if (!normA || !normB) return 0;
    if (normA === normB) return 100;

    const sortedA = getSortedTokenKey(a);
    const sortedB = getSortedTokenKey(b);
    if (sortedA && sortedA === sortedB) return 98;

    const tokensA = [...new Set(getStockTokens(a))];
    const tokensB = [...new Set(getStockTokens(b))];
    if (!tokensA.length || !tokensB.length) return 0;

    const exactIntersection = tokensA.filter(t => tokensB.includes(t)).length;
    const exactUnion = new Set([...tokensA, ...tokensB]).size;
    const exactJaccard = exactUnion ? exactIntersection / exactUnion : 0;

    const fuzzyCoverage = fuzzyTokenCoverage(tokensA, tokensB);
    const containsBoost = normA.includes(normB) || normB.includes(normA) ? 0.10 : 0;

    const score = (exactJaccard * 0.35) + (fuzzyCoverage * 0.58) + containsBoost;
    return Math.round(Math.min(1, score) * 100);
  };

  const scoreRealAgainstWebGroup = (real, web) => {
    const fullScore = similarityScore(`${real.model} ${real.variant}`, `${web.product} ${web.variant}`);
    const modelScore = similarityScore(real.model, web.product);
    const variantScore = similarityScore(real.variant, web.variant);

    // Para stock, la variante/sabor pesa más que el modelo, pero el modelo evita confundir
    // "Miami Mint" de distintas líneas.
    let weightedScore = Math.round((variantScore * 0.66) + (modelScore * 0.34));

    // Si el sabor es casi igual y el modelo se parece razonablemente, empujamos a dudosa fuerte.
    if (variantScore >= 88 && modelScore >= 55) weightedScore += 6;

    // Si el modelo es muy fuerte pero falta una palabra secundaria en el sabor, también suma.
    if (modelScore >= 88 && variantScore >= 72) weightedScore += 4;

    return {
      score: Math.min(100, Math.max(fullScore, weightedScore)),
      fullScore,
      modelScore,
      variantScore
    };
  };

  const parseRealStockText = (rawText) => {
    const lines = String(rawText || '').split(/\r?\n/);
    let currentModel = '';
    const parsed = [];

    lines.forEach((rawLine) => {
      const originalLine = String(rawLine || '').trim();
      if (!originalLine) return;

      const line = originalLine.replace(/\s+/g, ' ').trim();

      // Formato 1: "Sabor (7)" o producto único "CÁPSULAS 028 1ml (4)"
      const qtyAtEnd = line.match(/\((\d+)\)\s*[a-zA-Z]*\s*$/);

      // Formato 2: "1| Lemon Hash", "1 | Durban Poison"
      const qtyAtStart = line.match(/^\s*(\d+)\s*\|\s*(.+)$/);

      if (qtyAtStart) {
        const quantity = parseInt(qtyAtStart[1], 10);
        const variant = cleanStockDisplayText(qtyAtStart[2]);
        if (!variant || !Number.isFinite(quantity)) return;

        parsed.push({
          id: `${currentModel}__${variant}__${parsed.length}`,
          model: currentModel || 'SIN MODELO',
          variant,
          quantity,
          raw: originalLine,
          normalized: normalizeStockString(`${currentModel} ${variant}`),
          sortedKey: getSortedTokenKey(`${currentModel} ${variant}`)
        });
        return;
      }

      if (qtyAtEnd) {
        const quantity = parseInt(qtyAtEnd[1], 10);
        const nameWithoutQty = cleanStockDisplayText(line.replace(qtyAtEnd[0], ''));
        if (!nameWithoutQty || !Number.isFinite(quantity)) return;

        const looksLikeSingleProduct =
          !currentModel ||
          /capsula|capsulas|cápsula|cápsulas|bateria|batería|pen|shroomz|mushroom/i.test(nameWithoutQty);

        const model = looksLikeSingleProduct ? nameWithoutQty : currentModel;
        const variant = looksLikeSingleProduct ? 'Único' : nameWithoutQty;

        parsed.push({
          id: `${model}__${variant}__${parsed.length}`,
          model,
          variant,
          quantity,
          raw: originalLine,
          normalized: normalizeStockString(`${model} ${variant}`),
          sortedKey: getSortedTokenKey(`${model} ${variant}`)
        });
        return;
      }

      // Sin cantidad: se toma como título padre/modelo.
      const header = cleanStockDisplayText(line);
      if (header) currentModel = header;
    });

    return parsed;
  };

  const getActiveWebStockItems = () => {
    const items = [];
    batches
      .filter(batch => !batch.finalizedAt)
      .forEach(batch => {
        (batch.items || []).forEach(item => {
          const currentStock = Number(item.currentStock) || 0;
          if (currentStock <= 0) return;
          const product = item.product || 'SIN PRODUCTO';
          const variant = item.variant || 'Único';
          items.push({
            batchId: batch.id,
            batchName: batch.name || 'Lote sin nombre',
            itemId: item.id,
            product,
            variant,
            costArs: Number(item.costArs) || 0,
            currentStock,
            initialStock: Number(item.initialStock) || 0,
            normalized: normalizeStockString(`${product} ${variant}`),
            sortedKey: getSortedTokenKey(`${product} ${variant}`)
          });
        });
      });
    return items;
  };

  const buildWebStockGroups = () => {
    const map = new Map();
    getActiveWebStockItems().forEach(item => {
      const key = item.sortedKey || item.normalized;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: `${item.product} / ${item.variant}`,
          product: item.product,
          variant: item.variant,
          normalized: item.normalized,
          sortedKey: item.sortedKey,
          totalStock: 0,
          entries: []
        });
      }
      const group = map.get(key);
      group.totalStock += item.currentStock;
      group.entries.push(item);
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  };

  const analyzeStockReconciliation = () => {
    const realItems = parseRealStockText(stockSyncText);
    const webGroups = buildWebStockGroups();

    if (!realItems.length) {
      showToast('Pegá un stock real con cantidades entre paréntesis. Ej: Miami Mint (2)', 'error');
      setStockSyncAnalysis(null);
      return;
    }

    const exact = [];
    const probable = [];
    const notFound = [];
    const matchedWebKeys = new Set();

    realItems.forEach(real => {
      const candidates = webGroups
        .map(web => {
          const scoreData = scoreRealAgainstWebGroup(real, web);
          const inverted = real.sortedKey && web.sortedKey && real.sortedKey === web.sortedKey && real.normalized !== web.normalized;
          return { web, ...scoreData, inverted };
        })
        .filter(candidate => candidate.score >= 58)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

      const best = candidates[0];

      if (!best) {
        notFound.push({ real, candidates: [] });
        return;
      }

      const row = {
        real,
        web: best.web,
        candidates,
        score: best.score,
        inverted: best.inverted,
        webStock: best.web.totalStock,
        realStock: real.quantity,
        diff: real.quantity - best.web.totalStock
      };

      if (best.score >= 94 && candidates.filter(c => c.score >= 90).length === 1) {
        exact.push(row);
        matchedWebKeys.add(best.web.key);
      } else {
        probable.push(row);
        // Si ya aparece como dudosa, no debe aparecer también como "en sistema pero no aparece".
        matchedWebKeys.add(best.web.key);
      }
    });

    const extraWeb = webGroups
      .filter(web => !matchedWebKeys.has(web.key))
      .map(web => ({ web, webStock: web.totalStock }));

    const duplicateGroups = [];
    for (let i = 0; i < webGroups.length; i++) {
      for (let j = i + 1; j < webGroups.length; j++) {
        const score = similarityScore(`${webGroups[i].product} ${webGroups[i].variant}`, `${webGroups[j].product} ${webGroups[j].variant}`);
        if (score >= 92) {
          duplicateGroups.push({ a: webGroups[i], b: webGroups[j], score });
        }
      }
    }

    const toAdd = exact.filter(r => r.diff > 0);
    const toRemove = exact.filter(r => r.diff < 0);
    const ok = exact.filter(r => r.diff === 0);

    setStockSyncAnalysis({
      createdAt: new Date().toISOString(),
      realItems,
      webGroups,
      exact,
      probable,
      notFound,
      extraWeb,
      duplicateGroups: duplicateGroups.slice(0, 30),
      summary: {
        parsed: realItems.length,
        exact: exact.length,
        probable: probable.length,
        notFound: notFound.length,
        extraWeb: extraWeb.length,
        duplicates: duplicateGroups.length,
        ok: ok.length,
        toAdd: toAdd.length,
        toRemove: toRemove.length
      }
    });

    showToast(`Análisis listo: ${exact.length} coincidencias exactas, ${probable.length} dudosas, ${notFound.length} no encontradas.`, 'success');
  };

  const applyExactStockReconciliation = async () => {
    if (!stockSyncAnalysis) return showToast('Primero analizá el stock real.', 'error');

    const changes = stockSyncAnalysis.exact.filter(row => row.diff !== 0);
    if (!changes.length) return showToast('No hay diferencias exactas para aplicar.', 'success');

    if (!window.confirm(`Aplicar ${changes.length} ajustes exactos de stock? No toca coincidencias dudosas ni productos no encontrados.`)) return;

    setIsApplyingStockSync(true);

    try {
      await addDoc(collection(db, 'stock_sync_logs'), {
        createdAt: new Date().toISOString(),
        mode: 'exact_only',
        sourceText: stockSyncText,
        summary: stockSyncAnalysis.summary,
        changes: changes.map(row => ({
          real: row.real,
          webLabel: row.web.label,
          webStock: row.webStock,
          realStock: row.realStock,
          diff: row.diff,
          entries: row.web.entries.map(entry => ({
            batchId: entry.batchId,
            batchName: entry.batchName,
            itemId: entry.itemId,
            product: entry.product,
            variant: entry.variant,
            currentStock: entry.currentStock,
            initialStock: entry.initialStock
          }))
        }))
      });

      const updatesByBatch = new Map();

      const getBatchItemsCopy = (batchId) => {
        if (!updatesByBatch.has(batchId)) {
          const batch = batches.find(b => b.id === batchId);
          updatesByBatch.set(batchId, (batch?.items || []).map(item => ({ ...item })));
        }
        return updatesByBatch.get(batchId);
      };

      changes.forEach(row => {
        let diff = row.diff;

        if (diff > 0) {
          const targetEntry = row.web.entries[0];
          const itemsCopy = getBatchItemsCopy(targetEntry.batchId);
          const idx = itemsCopy.findIndex(item => item.id === targetEntry.itemId);
          if (idx !== -1) {
            itemsCopy[idx].currentStock = (Number(itemsCopy[idx].currentStock) || 0) + diff;
            itemsCopy[idx].initialStock = (Number(itemsCopy[idx].initialStock) || 0) + diff;
          }
        }

        if (diff < 0) {
          let remainingToRemove = Math.abs(diff);
          const entries = [...row.web.entries].sort((a, b) => b.currentStock - a.currentStock);

          entries.forEach(entry => {
            if (remainingToRemove <= 0) return;
            const itemsCopy = getBatchItemsCopy(entry.batchId);
            const idx = itemsCopy.findIndex(item => item.id === entry.itemId);
            if (idx === -1) return;

            const current = Number(itemsCopy[idx].currentStock) || 0;
            const remove = Math.min(current, remainingToRemove);
            itemsCopy[idx].currentStock = current - remove;
            remainingToRemove -= remove;
          });
        }
      });

      for (const [batchId, items] of updatesByBatch.entries()) {
        await updateDoc(doc(db, 'batches', batchId), { items });
      }

      showToast(`Stock ajustado: ${changes.length} cambios aplicados.`, 'success');
      setStockSyncAnalysis(null);
    } catch (e) {
      showToast('Error aplicando ajustes: ' + e.message, 'error');
    } finally {
      setIsApplyingStockSync(false);
    }
  };


  const handleLogin = (e) => { 
    e.preventDefault(); 
    const val = e.target.password.value; 
    if(val === ADMIN_AUTH_PWD) { localStorage.setItem(ADMIN_AUTH_KEY, 'Admin'); setUser('Admin'); showToast('Bienvenido', 'success'); } 
    else showToast('Contraseña incorrecta', 'error');
  };

  if (!user) return (
    <div className={`min-h-screen flex flex-col items-center justify-center p-4 transition-colors duration-500 ${darkMode ? 'bg-[#030303]' : 'bg-slate-50'}`}>
      <div className={`p-8 rounded-2xl w-full max-w-md text-center border ${darkMode ? 'bg-[#0E0E0E] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-6" style={{background:'#6366f1'}}><Package size={32} className="text-white" /></div>
        <h1 className={`text-3xl font-black mb-2 tracking-tight ${darkMode ? 'text-white' : 'text-zinc-900'}`}>028 IMPORT</h1>
        <p className="text-zinc-500 mb-8 text-xs font-semibold uppercase tracking-widest">Workspace Empresarial</p>
        <form onSubmit={handleLogin} className="space-y-4">
          <input type="password" name="password" placeholder="Clave de seguridad" className={`h-12 w-full border p-3.5 rounded-xl text-center font-bold text-sm outline-none transition-colors ${darkMode ? 'bg-[#0E0E0E] border-white/[0.08] text-white focus:border-[#6366f1]/50' : 'bg-zinc-50 border-zinc-200 focus:border-blue-400 text-zinc-900'}`} autoFocus />
          <button className="h-12 w-full rounded-xl font-bold transition-all text-sm text-white" style={{background:'#6366f1'}}>Autenticar</button>
        </form>
      </div>
      <div className="mt-8 flex gap-4">
          <button onClick={() => setDarkMode(false)} className={`p-3 rounded-xl border transition-all ${!darkMode ? 'bg-white border-zinc-200 text-zinc-800' : 'bg-transparent border-transparent text-zinc-600'}`}><Sun size={18}/></button>
          <button onClick={() => setDarkMode(true)} className={`p-3 rounded-xl border transition-all ${darkMode ? 'bg-[#0E0E0E] border-white/[0.06] text-zinc-300' : 'bg-transparent border-transparent text-zinc-400'}`}><Moon size={18}/></button>
      </div>
    </div>
  );

  if (configError) return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-4 text-white">
      <div className="max-w-lg text-center space-y-4 border border-[#1D1D1D] p-8 rounded-lg bg-[#161616]">
        <AlertTriangle size={48} className="mx-auto text-amber-500" />
        <h1 className="text-xl font-bold tracking-tight">Falta Configuración</h1>
        <p className="text-zinc-400 text-sm">Debes configurar las claves de Firebase en el código fuente.</p>
      </div>
    </div>
  );

  // Construye el set completo de tarjetas de "Inicio" (las mismas de siempre) para un
  // rango de estadísticas dado. Se usa tanto para la vista normal como para cada columna
  // de la comparación mano a mano, así ninguna de las dos muestra datos recortados.
  const buildHomeCardNodes = (cur, comparisonStats, { rangeStart, rangeEnd, sparklines = null } = {}) => {
      const prev = comparisonStats;
      const pct = (c, p) => (p !== null && p !== undefined && p !== 0) ? ((c - p) / Math.abs(p)) * 100 : null;
      const curFilteredSales = cur.filteredSales || [];
      const newClientsListFor = curFilteredSales
          .filter(s => isNewClientStatus(s.isNewClient))
          .map(s => ({ ...s, seller: normalizeSellerName(s.seller) }));
      const newClientsOrganic = newClientsListFor.filter(s => s.isNewClient === 'Nuevo - Organico' || s.isNewClient === true).length;
      const newClientsAds = newClientsListFor.filter(s => s.isNewClient === 'Nuevo - Publicidad').length;
      const fixedAdsList = curFilteredSales.filter(s => s.isNewClient === 'Clientes - Publicidad');
      const fixedAdsCount = fixedAdsList.length;
      const fixedAdsRevenue = fixedAdsList.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
      const revendedoresList = curFilteredSales.filter(s => s.isNewClient === 'Revendedor');
      const revendedoresCount = revendedoresList.length;
      const revendedoresRevenue = revendedoresList.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
      const byMP = mp => curFilteredSales.filter(s => s.medioPago === mp).reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
      // Cuenta pedidos (tickets) distintos, no líneas de producto: una venta puede tener varios
      // productos y son el mismo pedido, así que se agrupa por ticketId (o id si no tiene ticketId).
      const countMP = mp => new Set(curFilteredSales.filter(s => s.medioPago === mp).map(s => s.ticketId || s.id)).size;
      const ingAlias1 = byMP('alias1');
      const ingAlias2 = byMP('alias2');
      const ingAlias3 = byMP('alias3');
      const ingAlias4 = byMP('alias4');
      const ingEfectivo = byMP('efectivo');
      const cntAlias1 = countMP('alias1');
      const cntAlias2 = countMP('alias2');
      const cntAlias3 = countMP('alias3');
      const cntAlias4 = countMP('alias4');
      const cntEfectivo = countMP('efectivo');
      const fVentas = v => `${v} pedido${v !== 1 ? 's' : ''}`;
      // Dos números distintos que antes estaban mezclados en una sola tarjeta:
      // - Ticket promedio: lo que gasta un cliente por COMPRA (facturación ÷ pedidos). Es el que
      //   sirve para decidir mínimo de compra o a partir de cuánto conviene regalar el envío.
      // - Precio por unidad: a cuánto se vende un producto en promedio (facturación ÷ unidades).
      // salesCount ya cuenta tickets únicos (no líneas de producto), ver calculateForRange.
      const avgTicket = cur.salesCount > 0 ? cur.totalRevenue / cur.salesCount : 0;
      const prevAvgTicket = prev && prev.salesCount > 0 ? prev.totalRevenue / prev.salesCount : null;
      const avgUnitPrice = cur.itemsSold > 0 ? cur.totalRevenue / cur.itemsSold : 0;
      const prevAvgUnitPrice = prev && prev.itemsSold > 0 ? prev.totalRevenue / prev.itemsSold : null;
      // Cuántos productos entran en un pedido promedio — el dato que explica la diferencia entre
      // las dos tarjetas de arriba, así que va como subtítulo de Ticket Promedio.
      const unitsPerOrder = cur.salesCount > 0 ? cur.itemsSold / cur.salesCount : 0;
      const L = sparklines?.labels;
      const fMoney = v => formatMoney(v);
      const fUds = v => `${v} uds`;
      const fClientes = v => `${v} cliente${v !== 1 ? 's' : ''}`;
      const homeAdSpend = (rangeStart && rangeEnd) ? homeMetaDailyData.reduce((sum, day) => {
          if (!day.date_start) return sum;
          const [y, m, d] = day.date_start.split('-').map(Number);
          const dayDate = new Date(y, m - 1, d, 12, 0, 0);
          return dayDate >= rangeStart && dayDate <= rangeEnd
              ? sum + parseFloat(day.spend || 0)
              : sum;
      }, 0) : 0;
      const totalExpWithAds = cur.totalGlobalExpenses + homeAdSpend;
      const netProfitWithAds = cur.netProfit - homeAdSpend;
      const netMarginWithAds = cur.totalRevenue > 0 ? (netProfitWithAds / cur.totalRevenue) * 100 : 0;
      return {
          facturacion:       <PremiumMetricCard key="facturacion" darkMode={darkMode} title="Facturación" value={formatMoney(cur.totalRevenue)} subtitle="Todo lo vendido, antes de costos" change={pct(cur.totalRevenue, prev?.totalRevenue)} sparkline={sparklines?.revenue} sparklineLabels={L} sparklineFormatter={fMoney} />,
          gananciaBruta:     <PremiumMetricCard key="gananciaBruta" darkMode={darkMode} title="Ganancia Bruta" value={showGananciaBrutaPct ? formatPercent(cur.grossMargin) : formatMoney(cur.grossProfit)} subtitle={`Ventas menos costo de mercadería · ${formatPercent(cur.grossMargin)}`} change={pct(cur.grossProfit, prev?.grossProfit)} sparkline={sparklines?.profit} sparklineLabels={L} sparklineFormatter={fMoney} onClick={() => setShowGananciaBrutaPct(v => !v)} />,
          gananciaNeta:      <PremiumMetricCard key="gananciaNeta" darkMode={darkMode} title="Ganancia Neta" value={showGananciaNetaPct ? formatPercent(netMarginWithAds) : formatMoney(netProfitWithAds)} subtitle={`Lo que queda después de todos los gastos · ${formatPercent(netMarginWithAds)}`} change={pct(cur.netProfit, prev?.netProfit)} sparkline={sparklines?.profit} sparklineLabels={L} sparklineFormatter={fMoney} onClick={() => setShowGananciaNetaPct(v => !v)} tooltip={homeAdSpend > 0 ? `Ganancia neta descontando el gasto en Meta Ads del período (${formatMoney(homeAdSpend)}). Gastos anotados por vos: ${formatMoney(cur.totalGlobalExpenses)}.` : undefined} />,
          gananciaEnvio:     <PremiumMetricCard key="gananciaEnvio" darkMode={darkMode} title="Ganancia Envío" value={formatMoney(cur.totalShippingProfit)} subtitle="Lo cobrado por envío menos lo que costó" change={pct(cur.totalShippingProfit, prev?.totalShippingProfit)} sparkline={sparklines?.shipProfit} sparklineLabels={L} sparklineFormatter={fMoney} tooltip="Diferencia entre lo que cobraste al cliente por envío y lo que te costó a vos el envío." />,
          gastosTotales:     <PremiumMetricCard key="gastosTotales" darkMode={darkMode} title="Gastos Totales" value={formatMoney(totalExpWithAds)} subtitle={homeAdSpend > 0 ? `Incluye ${formatMoney(homeAdSpend)} de Meta Ads` : 'Logística y operativos'} change={pct(cur.totalGlobalExpenses, prev?.totalGlobalExpenses)} bajarEsMejor sparkline={sparklines?.expensesWithAds} sparklineLabels={L} sparklineFormatter={fMoney} tooltip={homeAdSpend > 0 ? `Gastos anotados por vos (${formatMoney(cur.totalGlobalExpenses)}) + Meta Ads del período (${formatMoney(homeAdSpend)}). Cada uno se cuenta una sola vez.` : undefined}
            onClick={(e) => openGastosModal(e, { title: 'Gastos Totales', gasto: cur.expenseBreakdown.gasto, pago: cur.expenseBreakdown.pago, gastoEntries: cur.expenseBreakdown.gastoEntries, pagoEntries: cur.expenseBreakdown.pagoEntries, ...(homeAdSpend > 0 ? { ads: homeAdSpend } : {}) })} />,
          gastosEmpresa:     <PremiumMetricCard key="gastosEmpresa" darkMode={darkMode} title="Gastos Empresa" value={formatMoney(cur.totalGlobalExpenses)} subtitle="Los gastos que anotaste" change={pct(cur.totalGlobalExpenses, prev?.totalGlobalExpenses)} bajarEsMejor sparkline={sparklines?.expenses} sparklineLabels={L} sparklineFormatter={fMoney} tooltip="Gastos operativos, logística y fijos que cargaste vos, incluyendo los retiros del flujo de caja. No incluye Meta Ads (se muestra aparte, en su propia tarjeta y adentro de Gastos Totales). Los pagos no cuentan: salen de Ahorros (hasta el 06/12 era al revés). Los retiros por compra de stock no cuentan y los de dólares se pasan a pesos."
            onClick={(e) => openGastosModal(e, { title: 'Gastos Empresa', gasto: cur.expenseBreakdown.gasto, pago: cur.expenseBreakdown.pago, gastoEntries: cur.expenseBreakdown.gastoEntries, pagoEntries: cur.expenseBreakdown.pagoEntries })} />,
          gastoMetaAds:      <PremiumMetricCard key="gastoMetaAds" darkMode={darkMode} title="Gasto Meta Ads" value={homeAdSpend > 0 ? formatMoney(homeAdSpend) : '—'} subtitle="Publicidad en Facebook e Instagram" change={null} sparkline={sparklines?.adSpend} sparklineLabels={L} sparklineFormatter={fMoney} tooltip="Gasto total en publicidad de Meta Ads durante el período seleccionado" />,
          inversion:         <PremiumMetricCard key="inversion" darkMode={darkMode} title="Inversión" value={formatMoney(cur.totalInvestment)} subtitle="Mercadería comprada en el período" change={null} sparkline={sparklines?.investment} sparklineLabels={L} sparklineFormatter={fMoney} />,
          productosFallados: <PremiumMetricCard key="productosFallados" darkMode={darkMode} title="Productos Fallados" value={showFalladosUnidades ? `${cur.failedUnits ?? 0} ud${(cur.failedUnits ?? 0) !== 1 ? 's' : ''}` : formatMoney(cur.failedValue ?? 0)} subtitle={`${cur.failedUnits ?? 0} unidad${(cur.failedUnits ?? 0) !== 1 ? 'es' : ''} perdida${(cur.failedUnits ?? 0) !== 1 ? 's' : ''}`} change={null} sparkline={sparklines?.failedValue} sparklineLabels={L} sparklineFormatter={fMoney} onClick={() => setShowFalladosUnidades(v => !v)} tooltip="Productos marcados como 'falla' al cargar la venta: se descontaron del stock pero no se cuentan como venta real (no suman a facturación, ganancia ni productos vendidos)." />,
          productosRobados:  <PremiumMetricCard key="productosRobados" darkMode={darkMode} title="Productos Robados" value={showRobadosUnidades ? `${cur.stolenUnits ?? 0} ud${(cur.stolenUnits ?? 0) !== 1 ? 's' : ''}` : formatMoney(cur.stolenValue ?? 0)} subtitle={`${cur.stolenUnits ?? 0} unidad${(cur.stolenUnits ?? 0) !== 1 ? 'es' : ''} robada${(cur.stolenUnits ?? 0) !== 1 ? 's' : ''}`} change={null} sparkline={sparklines?.stolenValue} sparklineLabels={L} sparklineFormatter={fMoney} onClick={() => setShowRobadosUnidades(v => !v)} tooltip="Productos marcados como 'robo' al cargar la venta: se descontaron del stock pero no se cuentan como venta real (no suman a facturación, ganancia ni productos vendidos)." />,
          promedioVentas:    <PremiumMetricCard key="promedioVentas" darkMode={darkMode} title="Promedio de Ventas" value={cur.dailyAvgItems.toFixed(1).replace('.', ',')} subtitle="Productos vendidos por día" change={pct(cur.dailyAvgItems, prev?.dailyAvgItems)} sparkline={sparklines?.units} sparklineLabels={L} sparklineFormatter={fUds}
                              extra={cur.currentStreak > 0 && (
                                  <div className="flex items-center gap-1.5">
                                      <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-md" style={{background:'rgba(168,85,247,0.15)', border:'1px solid rgba(168,85,247,0.25)'}}>
                                          <Flame size={11} style={{color:'#a855f7'}}/>
                                          <span className="text-[11px] font-bold" style={{color:'#a855f7'}}>{cur.currentStreak}</span>
                                      </div>
                                  </div>
                              )}
                          />,
          productosVendidos: <PremiumMetricCard key="productosVendidos" darkMode={darkMode} title="Productos Vendidos" value={cur.itemsSold.toLocaleString('es-AR')} subtitle="Unidades vendidas en el período" change={pct(cur.itemsSold, prev?.itemsSold)} sparkline={sparklines?.units} sparklineLabels={L} sparklineFormatter={fUds} />,
          pedidosTotales:    <PremiumMetricCard key="pedidosTotales" darkMode={darkMode} title="Pedidos" value={cur.salesCount} subtitle="Compras distintas en el período" change={pct(cur.salesCount, prev?.salesCount)} sparkline={sparklines?.pedidos} sparklineLabels={L} sparklineFormatter={v => `${v} pedido${v !== 1 ? 's' : ''}`} />,
          ticketPromedio:    <PremiumMetricCard key="ticketPromedio" darkMode={darkMode} title="Ticket Promedio" value={formatMoney(avgTicket)} subtitle={unitsPerOrder > 0 ? `Por compra · ${unitsPerOrder.toFixed(1).replace('.', ',')} productos en promedio` : 'Por compra'} change={pct(avgTicket, prevAvgTicket)} sparkline={sparklines?.avgTicket} sparklineLabels={L} sparklineFormatter={fMoney} tooltip="Cuánto gasta un cliente por compra: facturación dividida por la cantidad de pedidos. Es el número que sirve para fijar un mínimo de compra o decidir a partir de cuánto conviene regalar el envío." />,
          precioPorUnidad:   <PremiumMetricCard key="precioPorUnidad" darkMode={darkMode} title="Precio por Unidad" value={formatMoney(avgUnitPrice)} subtitle="A cuánto se vende cada producto en promedio" change={pct(avgUnitPrice, prevAvgUnitPrice)} sparkline={sparklines?.avgUnitPrice} sparklineLabels={L} sparklineFormatter={fMoney} tooltip="A cuánto se vendió un producto en promedio: facturación dividida por unidades vendidas. Si sube sin que suba el Ticket Promedio, quiere decir que estás vendiendo menos productos por pedido." />,
          clientesNuevos:    <PremiumMetricCard key="clientesNuevos" darkMode={darkMode} title="Clientes Nuevos" value={newClientsListFor.length} subtitle="Compraron por primera vez" change={null} sparkline={sparklines?.clients} sparklineLabels={L} sparklineFormatter={fClientes} />,
          clientesOrganicos: <PremiumMetricCard key="clientesOrganicos" darkMode={darkMode} title="Clientes Orgánicos" value={newClientsOrganic} subtitle="Llegaron sin publicidad" change={null} sparkline={sparklines?.organicClients} sparklineLabels={L} sparklineFormatter={fClientes} />,
          clientesPorAds:    <PremiumMetricCard key="clientesPorAds" darkMode={darkMode} title="Clientes por Ads" value={newClientsAds} subtitle="Llegaron por un anuncio" change={null} sparkline={sparklines?.adsClients} sparklineLabels={L} sparklineFormatter={fClientes} />,
          clientesFijosAds:  <PremiumMetricCard key="clientesFijosAds" darkMode={darkMode} title="Clientes Fijos Ads" value={fixedAdsCount} subtitle={fixedAdsCount > 0 ? formatMoney(fixedAdsRevenue) : 'Sin ventas'} change={null} sparkline={sparklines?.fixedAdsClients} sparklineLabels={L} sparklineFormatter={fClientes} tooltip="Clientes que originalmente llegaron por publicidad y ya son clientes fijos/recurrentes" />,
          ventasRevendedor:  <PremiumMetricCard key="ventasRevendedor" darkMode={darkMode} title="Ventas Revendedor" value={revendedoresCount} subtitle={revendedoresCount > 0 ? formatMoney(revendedoresRevenue) : 'Sin ventas'} change={null} sparkline={sparklines?.resellerClients} sparklineLabels={L} sparklineFormatter={fClientes} />,
          alias1:            <PremiumMetricCard key="alias1" darkMode={darkMode} title="Alias 1" value={showWalletPedidos.alias1 ? fVentas(cntAlias1) : formatMoney(ingAlias1)} subtitle={`Ingresos · ${fVentas(cntAlias1)}`} change={null} sparkline={sparklines?.alias1} sparklineLabels={L} sparklineFormatter={fMoney} color="blue" onClick={() => toggleWalletPedidos('alias1')} />,
          alias2:            <PremiumMetricCard key="alias2" darkMode={darkMode} title="Alias 2" value={showWalletPedidos.alias2 ? fVentas(cntAlias2) : formatMoney(ingAlias2)} subtitle={`Ingresos · ${fVentas(cntAlias2)}`} change={null} sparkline={sparklines?.alias2} sparklineLabels={L} sparklineFormatter={fMoney} color="violet" onClick={() => toggleWalletPedidos('alias2')} />,
          alias3:            <PremiumMetricCard key="alias3" darkMode={darkMode} title="Alias 3" value={showWalletPedidos.alias3 ? fVentas(cntAlias3) : formatMoney(ingAlias3)} subtitle={`Ingresos · ${fVentas(cntAlias3)}`} change={null} sparkline={sparklines?.alias3} sparklineLabels={L} sparklineFormatter={fMoney} color="amber" onClick={() => toggleWalletPedidos('alias3')} />,
          alias4:            <PremiumMetricCard key="alias4" darkMode={darkMode} title="Alias 4" value={showWalletPedidos.alias4 ? fVentas(cntAlias4) : formatMoney(ingAlias4)} subtitle={`Ingresos · ${fVentas(cntAlias4)}`} change={null} sparkline={sparklines?.alias4} sparklineLabels={L} sparklineFormatter={fMoney} color="rose" onClick={() => toggleWalletPedidos('alias4')} />,
          efectivo:          <PremiumMetricCard key="efectivo" darkMode={darkMode} title="Efectivo" value={showWalletPedidos.efectivo ? fVentas(cntEfectivo) : formatMoney(ingEfectivo)} subtitle="Ingresos" change={null} sparkline={sparklines?.efectivo} sparklineLabels={L} sparklineFormatter={fMoney} color="emerald" onClick={() => toggleWalletPedidos('efectivo')} />,
          inversionActiva:   <PremiumMetricCard key="inversionActiva" darkMode={darkMode} title="Inversión Activa" value={showInversionUnidades ? `${cur.currentStockUnits.toLocaleString('es-AR')} ud${cur.currentStockUnits !== 1 ? 's' : ''}` : formatMoney(cur.currentStockValue)} subtitle={`Lo que vale hoy el stock, a costo · ${cur.currentStockUnits.toLocaleString('es-AR')} unidades`} change={null} sparkline={null} sparklineLabels={L} sparklineFormatter={fMoney} onClick={() => setShowInversionUnidades(v => !v)} tooltip="Valor a costo del stock disponible ahora mismo — es una foto del momento, no tenemos histórico día a día de cuánto valía en el pasado. Tocá la tarjeta para ver la cantidad de productos en stock." />,
      };
  };

  const renderHomeCardSectors = (cur, comparisonStats, opts) => {
      const { editable = false } = opts || {};
      const cardNodes = buildHomeCardNodes(cur, comparisonStats, opts);

      const sectorGrid = (sectorKey) => (
          <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3">
              {(homeCardOrder[sectorKey] || []).map(id => {
                  if (!cardNodes[id]) return null;
                  return editable
                      ? <SortableHomeCard key={id} id={id}>{cardNodes[id]}</SortableHomeCard>
                      : <React.Fragment key={id}>{cardNodes[id]}</React.Fragment>;
              })}
          </div>
      );

      if (!editable) {
          return (
              <div className="space-y-5">
                  {homeSectorOrder.map((sectorKey, i) => {
                      const cardIds = homeCardOrder[sectorKey] || [];
                      if (cardIds.length === 0) return null; // nada que mostrar de una sección vacía fuera del modo edición
                      const label = homeSectorLabels[sectorKey];
                      return (
                          <React.Fragment key={sectorKey}>
                              {i > 0 && <div className={`h-px w-full my-2 ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-200'}`} />}
                              <div>
                                  {label && (
                                      <div className="mb-3">
                                          <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{label}</h3>
                                          {label === DEFAULT_HOME_SECTOR_LABELS[sectorKey] && DEFAULT_HOME_SECTOR_DESCRIPTIONS[sectorKey] && (
                                              <p className="text-[13px] mt-0.5 text-zinc-500">{DEFAULT_HOME_SECTOR_DESCRIPTIONS[sectorKey]}</p>
                                          )}
                                      </div>
                                  )}
                                  {sectorGrid(sectorKey)}
                              </div>
                          </React.Fragment>
                      );
                  })}
              </div>
          );
      }

      // Modo edición: se puede tomar cualquier tarjeta con el mouse o el dedo y arrastrarla a
      // cualquier posición, incluso a otro sector, con animación de reacomodo automática. El
      // nombre de cada sección se puede editar ahí mismo (input inline), se pueden crear secciones
      // nuevas al final, y borrar las que estén vacías.
      // OJO: acá NO va <DndContext>/<DragOverlay> — este contenido termina metido dentro del
      // slider de Inicio (MetricSlider), que le pone `transform: translateX(...)` a su contenedor
      // para animar el swipe entre "tarjetas" y "Proyección". Un ancestro con `transform` crea un
      // nuevo "containing block" para todo lo `position: fixed` de sus descendientes (así es CSS) —
      // y <DragOverlay> es justamente `position: fixed`. Si quedara anidado ahí, su posición se
      // calcula relativa a ese contenedor trasladado en vez de a la ventana real, y por eso la
      // tarjeta arrastrada aparecía disparada lejos del cursor. <DndContext> y <DragOverlay> se
      // arman en el nivel de arriba (fuera del slider) y acá solo se devuelven las grillas.
      return (
          <div className="space-y-5">
              {homeSectorOrder.map((sectorKey, i) => {
                  const cardIds = homeCardOrder[sectorKey] || [];
                  const isEmpty = cardIds.length === 0;
                  return (
                      <React.Fragment key={sectorKey}>
                          {i > 0 && <div className={`h-px w-full ${darkMode ? 'bg-white/[0.07]' : 'bg-zinc-200'}`} />}
                          <div>
                              <div className="flex items-center gap-2 mb-2.5">
                                  <input
                                      value={homeSectorLabels[sectorKey] || ''}
                                      onChange={e => setHomeSectorLabels(prev => ({ ...prev, [sectorKey]: e.target.value }))}
                                      placeholder="Nombre de la sección"
                                      className={`min-w-0 flex-1 max-w-xs text-sm font-bold tracking-tight bg-transparent outline-none border-b pb-1 ${
                                          darkMode ? 'text-zinc-300 border-white/15 focus:border-indigo-400 placeholder:text-zinc-600 placeholder:font-medium'
                                                   : 'text-zinc-600 border-zinc-300 focus:border-indigo-400 placeholder:text-zinc-400 placeholder:font-medium'
                                      }`}
                                  />
                                  {homeSectorOrder.length > 1 && isEmpty && (
                                      <button type="button" onClick={() => handleDeleteHomeSector(sectorKey)}
                                          title="Borrar sección vacía"
                                          className={`p-1.5 rounded-lg transition-colors flex-shrink-0 ${darkMode ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
                                          <Trash2 size={13}/>
                                      </button>
                                  )}
                              </div>
                              <SortableContext items={cardIds} strategy={rectSortingStrategy}>
                                  <HomeSectorDropZone id={sectorKey} darkMode={darkMode} isEmpty={isEmpty}>
                                      {sectorGrid(sectorKey)}
                                  </HomeSectorDropZone>
                              </SortableContext>
                          </div>
                      </React.Fragment>
                  );
              })}
              <button type="button" onClick={handleAddHomeSector}
                  className={`w-full flex items-center justify-center gap-1.5 h-11 rounded-xl border-2 border-dashed text-xs font-bold transition-colors ${
                      darkMode ? 'border-white/10 text-zinc-500 hover:border-indigo-400 hover:text-indigo-300' : 'border-zinc-200 text-zinc-400 hover:border-indigo-400 hover:text-indigo-500'
                  }`}>
                  <Plus size={14}/> Agregar sección
              </button>
          </div>
      );
  };

  const TABS = [
      { id: 'home', icon: Activity, label: 'Inicio' },
      { id: 'sales', icon: ShoppingCart, label: 'Ventas' }, 
      // shortLabel es el nombre que usa la barra de abajo en el celular, donde cada botón tiene
      // menos de 40px: los nombres largos no entran y se montaban unos sobre otros.
      { id: 'wholesale', icon: UserCircle, label: 'Mayorista', shortLabel: 'Mayor.' },
      { id: 'batches', icon: FolderOpen, label: 'Lotes' },
      { id: 'consignment', icon: Users, label: 'Consignación', shortLabel: 'Consig.' },
      { id: 'analysis', icon: BarChart3, label: 'Análisis', shortLabel: 'Anál.' },
      { id: 'expenses', icon: Wallet, label: 'Gastos' },
      { id: 'comprobantes', icon: Receipt, label: 'Comprobantes', shortLabel: 'Compr.' },
      { id: 'bot', icon: Bot, label: 'Bot WhatsApp', shortLabel: 'Bot' },
      { id: 'metaads', icon: Target, label: 'Meta Ads', shortLabel: 'Ads' },
      { id: 'team', icon: UserCog, label: 'Equipo 028', shortLabel: 'Equipo' },
  ];

  return (
    <div className={`flex h-screen overflow-hidden transition-colors duration-300 ${darkMode ? 'bg-[#030303] text-zinc-100' : 'bg-slate-50 text-zinc-900'}`} style={{fontFamily:"'Inter', system-ui, sans-serif"}}>
      
      {escaneandoItem && (
          <EscanearCodigoModal darkMode={darkMode} item={escaneandoItem} codigosBarra={codigosBarra}
            onGuardar={guardarCodigoDeItem} onCerrar={() => setEscaneandoItem(null)} />
      )}

      {toast && (
          <div className={`fixed bottom-24 md:bottom-8 right-4 md:right-8 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 animate-in slide-in-from-bottom-5 z-50 border ${toast.type === 'error' ? 'bg-red-600/95 border-red-500 text-white' : 'bg-zinc-900/95 border-[#1D1D1D] text-white'}`}>
             {toast.type === 'error' ? <XCircle size={18} className="text-red-200"/> : <CheckCircle size={18} className="text-emerald-400"/>}
             <span className="font-medium text-sm tracking-wide">{toast.message}</span>
          </div>
      )}

      {gastosBreakdownModal && (
        <GastosBreakdownModal darkMode={darkMode} data={gastosBreakdownModal} origin={gastosBreakdownOrigin} onClose={() => { setGastosBreakdownModal(null); setGastosBreakdownOrigin(null); }} />
      )}

      <datalist id="products-list">{uniqueProducts.map(p => <option key={p} value={p} />)}</datalist>
      <datalist id="variants-list">{uniqueVariants.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="expense-groups-list">{existingExpenseGroups.map(g => <option key={g} value={g} />)}</datalist>

      {/* transform-gpu: promueve aside a su propia capa de composición — el navegador puede
          repintar/recomponer esta capa sola en cada cuadro sin tener que recalcular el pintado de
          toda la página debajo. Prueba distinta a las anteriores: antes solo se optimizaba QUÉ se
          animaba (evitar transiciones de más); esto ataca CÓMO el navegador pinta la animación. */}
      <aside className={`hidden md:flex flex-col relative transform-gpu ${sidebarCollapsed ? 'w-[76px]' : 'w-60'} border-r flex-shrink-0 transition-[width] duration-150 ease-out will-change-[width] z-20 ${darkMode ? 'bg-[#0E0E0E] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
        {/* Retraer/expandir: una flechita chica sobre el propio borde, centrada verticalmente, que
            no llama la atención (colores apagados, se resalta recién al pasar el mouse) — el mismo
            gesto de VS Code / Notion en vez de un botón grande. Un solo ícono que rota 180° en vez
            de intercambiar dos íconos distintos, para que el gesto de girar sea parte de la animación
            leve que pidió, no un cambio brusco. El estado se acuerda entre sesiones (como el modo oscuro). */}
        {/* El círculo visible mide 20px (a propósito, "que no se note tanto"), pero el botón real
            que responde al click mide 40px — si el área clickeable fuera del mismo tamaño que el
            círculo, es fácil no acertarle bien al pixel exacto sobre el borde, y ese click perdido
            se sentía como que "a veces tarda en funcionar". */}
        <button onClick={toggleSidebar}
            title={sidebarCollapsed ? 'Expandir barra lateral' : 'Retraer barra lateral'}
            className="absolute top-1/2 -right-5 -translate-y-1/2 w-10 h-10 flex items-center justify-center z-30">
            <span className={`w-5 h-5 rounded-full border flex items-center justify-center transition-colors duration-150 ${
                darkMode ? 'bg-[#161616] border-white/10 text-zinc-600 hover:text-zinc-200 hover:border-white/20' : 'bg-white border-zinc-300 text-zinc-400 hover:text-zinc-700 hover:border-zinc-400'
            }`}>
                <ChevronLeft size={11} className={`transition-transform duration-300 ${sidebarCollapsed ? 'rotate-180' : ''}`}/>
            </span>
        </button>

        <div className={`p-5 pb-4 border-b flex items-center ${sidebarCollapsed ? 'justify-center px-0' : ''} ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
            <div className="flex items-center gap-3 min-w-0">
                <img src="https://i.ibb.co/wh6spzwM/Dise-o-sin-t-tulo-14.png" alt="028 Import" className="w-10 h-10 rounded-xl object-cover flex-shrink-0" />
                {!sidebarCollapsed && (
                    <div className="min-w-0">
                        <h1 className={`text-sm font-black tracking-tight leading-none truncate ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>028 IMPORT</h1>
                        <p className="text-[10px] font-bold uppercase tracking-widest mt-0.5 text-zinc-500">Dashboard</p>
                    </div>
                )}
            </div>
        </div>

        {/* Nada de animar max-width/gap acá adentro: son propiedades de layout, y animar varias a
            la vez (7 tabs + 2 links, todas al mismo tiempo que el propio ancho de <aside>) fuerza un
            reflow de toda la página en cada frame — se sentía como que "la web iba lenta" en vez de
            una animación. El deslizamiento en sí ya lo da el ancho de <aside> (una sola propiedad,
            un solo elemento); el texto de acá adentro simplemente aparece/desaparece con el ancho. */}
        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-0.5 scrollbar-none">
            {!sidebarCollapsed && <div className="text-[9px] font-bold uppercase tracking-widest px-3 mb-3 text-zinc-600">Navegación</div>}
            {TABS.map(tab => (
            <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                title={sidebarCollapsed ? tab.label : undefined}
                className={`w-full flex items-center gap-3 py-2.5 rounded-xl font-medium text-sm transition-colors duration-150 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${
                    activeTab === tab.id
                        ? (darkMode ? 'bg-white/[0.06] text-zinc-100' : 'bg-zinc-100 text-zinc-900')
                        : (darkMode ? 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800')
                }`}
            >
                <tab.icon size={16} strokeWidth={activeTab === tab.id ? 2.5 : 2} className="flex-shrink-0"
                    style={activeTab === tab.id ? {color:'#6366f1'} : {}} />
                {!sidebarCollapsed && <span className={activeTab === tab.id ? 'font-semibold' : ''}>{tab.label}</span>}
                {!sidebarCollapsed && activeTab === tab.id && <div className="ml-auto w-1 h-4 rounded-full" style={{background:'#6366f1'}}/>}
            </button>
            ))}
            <div className={`my-2 border-t ${darkMode ? 'border-white/[0.04]' : 'border-zinc-100'}`} />
            <Link
                to="/facturas"
                title={sidebarCollapsed ? 'Facturas' : undefined}
                className={`flex items-center gap-3 py-2.5 rounded-xl font-medium text-sm transition-colors duration-150 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${
                    darkMode ? 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800'
                }`}
            >
                <Receipt size={16} strokeWidth={2} className="flex-shrink-0" />
                {!sidebarCollapsed && <span>Facturas</span>}
            </Link>
            <Link
                to="/pedidos"
                title={sidebarCollapsed ? 'Pedidos' : undefined}
                className={`flex items-center gap-3 py-2.5 rounded-xl font-medium text-sm transition-colors duration-150 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${
                    darkMode ? 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800'
                }`}
            >
                <ClipboardList size={16} strokeWidth={2} className="flex-shrink-0" />
                {!sidebarCollapsed && <span>Pedidos</span>}
            </Link>
            <Link
                to="/operativo"
                title={sidebarCollapsed ? 'Agente IA' : undefined}
                className={`flex items-center gap-3 py-2.5 rounded-xl font-medium text-sm transition-colors duration-150 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${
                    darkMode ? 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800'
                }`}
            >
                <Bot size={16} strokeWidth={2} className="flex-shrink-0" />
                {!sidebarCollapsed && <span>Agente IA</span>}
            </Link>
            <Link
                to="/escaner"
                title={sidebarCollapsed ? 'Escáner' : undefined}
                className={`flex items-center gap-3 py-2.5 rounded-xl font-medium text-sm transition-colors duration-150 ${sidebarCollapsed ? 'justify-center px-0' : 'px-3'} ${
                    darkMode ? 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100' : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800'
                }`}
            >
                <ScanBarcode size={16} strokeWidth={2} className="flex-shrink-0" />
                {!sidebarCollapsed && <span>Escáner</span>}
            </Link>
        </div>

        <div className={`p-4 border-t space-y-2 ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
            {isOffline && (
                sidebarCollapsed ? (
                    <div className="flex items-center justify-center text-red-400" title="Modo Offline"><WifiOff size={15}/></div>
                ) : (
                    <div className="flex items-center justify-center gap-2 text-xs font-bold text-red-400 bg-red-500/10 p-2 rounded-xl mb-2 border border-red-500/20">
                        <WifiOff size={13}/> Modo Offline
                    </div>
                )
            )}
            {sidebarCollapsed ? (
                <div className={`flex flex-col items-center gap-2 p-2.5 rounded-xl border ${darkMode ? 'bg-white/[0.03] border-white/[0.06]' : 'bg-zinc-50 border-zinc-200/80'}`}>
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs text-white flex-shrink-0" style={{background:'#6366f1'}} title={user}>{user?.charAt(0)?.toUpperCase()}</div>
                    <button onClick={() => { localStorage.removeItem(ADMIN_AUTH_KEY); setUser(null); }} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-600 hover:bg-red-500/10 hover:text-red-400' : 'text-zinc-400 hover:bg-red-50 hover:text-red-600'}`} title="Cerrar sesión">
                        <LogOut size={14} />
                    </button>
                </div>
            ) : (
                <div className={`flex items-center justify-between p-2.5 rounded-xl border ${darkMode ? 'bg-white/[0.03] border-white/[0.06]' : 'bg-zinc-50 border-zinc-200/80'}`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs text-white flex-shrink-0" style={{background:'#6366f1'}}>{user?.charAt(0)?.toUpperCase()}</div>
                        <div className="flex flex-col items-start min-w-0">
                            <span className="text-xs font-bold truncate">{user}</span>
                            <span className="text-[10px] text-zinc-500">Admin</span>
                        </div>
                    </div>
                    <button onClick={() => { localStorage.removeItem(ADMIN_AUTH_KEY); setUser(null); }} className={`p-1.5 rounded-lg transition-colors flex-shrink-0 ${darkMode ? 'text-zinc-600 hover:bg-red-500/10 hover:text-red-400' : 'text-zinc-400 hover:bg-red-50 hover:text-red-600'}`} title="Cerrar sesión">
                        <LogOut size={14} />
                    </button>
                </div>
            )}
            <button onClick={() => setDarkMode(!darkMode)} title={sidebarCollapsed ? (darkMode ? 'Modo Claro' : 'Modo Oscuro') : undefined}
                className={`w-full flex items-center justify-center gap-2 h-9 rounded-xl font-medium text-xs border transition-all ${darkMode ? 'border-white/[0.06] hover:bg-white/[0.04] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 hover:bg-zinc-50 text-zinc-500'}`}>
                {sidebarCollapsed
                    ? (darkMode ? <Sun size={14}/> : <Moon size={14}/>)
                    : (darkMode ? <><Sun size={13}/> Modo Claro</> : <><Moon size={13}/> Modo Oscuro</>)}
            </button>
        </div>
      </aside>

      <nav className={`md:hidden fixed bottom-0 w-full z-40 border-t transition-colors ${darkMode ? 'bg-[#0E0E0E]/95 backdrop-blur-xl border-white/[0.06] text-zinc-500' : 'bg-white/95 backdrop-blur-xl border-zinc-200/80 text-zinc-400'}`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="flex items-center h-16 px-1 overflow-x-auto scrollbar-none overscroll-x-contain">
            {TABS.map(tab => (
              <button
                  key={tab.id}
                  onClick={(e) => { setActiveTab(tab.id); e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }}
                  className="flex flex-col items-center justify-center flex-1 min-w-[60px] h-full gap-1 transition-all px-0.5"
                  style={activeTab === tab.id ? {color:'#6366f1'} : {}}
              >
                  <tab.icon size={19} strokeWidth={activeTab === tab.id ? 2.5 : 1.8} />
                  <span className={`text-[10px] leading-none w-full text-center whitespace-nowrap ${activeTab === tab.id ? 'font-bold' : 'font-medium'}`}>{tab.shortLabel || tab.label}</span>
              </button>
            ))}
          </div>
      </nav>

      {/* OJO: nunca ponerle transform/transform-gpu a <main> — adentro vive el <DragOverlay> del
          arrastre de tarjetas de Inicio, que depende de position:fixed relativo a toda la ventana.
          Cualquier transform en un ancestro (incluso translate3d(0,0,0) por will-change/GPU) rompe
          eso y la tarjeta arrastrada vuelve a salir disparada a un lugar random — ya pasó una vez. */}
      <main className="flex-1 overflow-y-auto relative w-full scrollbar-none">
        
        <header className={`md:hidden sticky top-0 z-30 flex justify-between items-center px-4 py-3 border-b backdrop-blur-xl ${darkMode ? 'bg-[#030303]/90 border-white/[0.06]' : 'bg-white/90 border-zinc-200/80'}`}>
            <div className="flex items-center gap-2.5">
                <img src="https://i.ibb.co/wh6spzwM/Dise-o-sin-t-tulo-14.png" alt="028 Import" className="w-8 h-8 rounded-xl object-cover flex-shrink-0" />
                <h1 className="font-black tracking-tight text-sm">028 IMPORT</h1>
            </div>
            <div className="flex items-center gap-2">
                {isOffline && <WifiOff size={15} className="text-red-400" />}
                {activeTab === 'home' && (
                    <button onClick={() => setHomeEditMode(v => !v)}
                        className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                            homeEditMode ? 'bg-emerald-500 text-white' : (darkMode ? 'bg-white/[0.08] text-zinc-200' : 'bg-zinc-900 text-white')
                        }`}>
                        {homeEditMode ? <><Check size={13}/> Confirmar</> : <><Pencil size={13}/> Editar</>}
                    </button>
                )}
                <button onClick={() => setDarkMode(!darkMode)} className={`p-1.5 rounded-lg transition-colors ${darkMode ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-400 hover:text-zinc-600'}`}>{darkMode ? <Sun size={16} /> : <Moon size={16} />}</button>
            </div>
        </header>

        <div className="p-4 md:pt-8 md:pr-20 md:pb-8 md:pl-20 pb-24 space-y-5">

            <div className="hidden md:flex justify-between items-center mb-2">
                <div>
                    <div className="flex items-center gap-2 mb-1">
                        <div className="w-1 h-4 rounded-full" style={{background:'#6366f1'}}/>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">028 Import</span>
                    </div>
                    <h2 className={`text-2xl font-black tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{TABS.find(t => t.id === activeTab)?.label}</h2>
                </div>
                {activeTab === 'home' && (
                    <div className="flex items-center gap-2">
                        {homeEditMode && (
                            <Button darkMode={darkMode} variant="outline" onClick={resetHomeCardOrder} className="h-10 text-xs">
                                <RotateCcw size={14}/> Restablecer orden
                            </Button>
                        )}
                        <button onClick={() => setHomeEditMode(v => !v)}
                            className={`flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-bold transition-all ${
                                homeEditMode
                                    ? 'bg-emerald-500 hover:bg-emerald-600 text-white'
                                    : (darkMode ? 'bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 border border-white/[0.08]' : 'bg-zinc-900 hover:bg-zinc-800 text-white')
                            }`}>
                            {homeEditMode ? <><Check size={15}/> Confirmar</> : <><Pencil size={15}/> Editar</>}
                        </button>
                    </div>
                )}
            </div>
            {homeEditMode && activeTab === 'home' && (
                <div className={`-mt-3 mb-2 text-[11px] font-medium px-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                    Modo edición: tocá una tarjeta y arrastrala a donde quieras, incluso a otro sector. Tocá "Confirmar" cuando termines.
                </div>
            )}

            {/* --- PESTAÑA INICIO --- */}
            {activeTab === 'home' && (
                <div className="space-y-5 animate-in fade-in duration-300">
                    {/* PERIOD SELECTOR */}
                    <div className={`p-4 rounded-2xl border flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200'}`}>
                        <div className="flex items-center gap-3 flex-shrink-0">
                            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{background:'rgba(99,102,241,0.12)'}}>
                                <Calendar size={16} style={{color:'#6366f1'}}/>
                            </div>
                            <div>
                                <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Período</h3>
                                <p className="text-[13px] text-zinc-500 mt-0.5">Todo lo de abajo se calcula para estas fechas y se compara con el período anterior.</p>
                            </div>
                        </div>
                        <div className="w-full lg:w-auto flex flex-col md:flex-row gap-3 lg:items-center">
                            <div className="w-full md:w-64 flex-shrink-0">
                                <Select darkMode={darkMode} value={globalMonth} onChange={e => setGlobalMonth(e.target.value)} options={periodOptions}/>
                            </div>
                            {globalMonth === 'custom' && (
                                <div className="flex items-center gap-2 animate-in slide-in-from-right-2 w-full md:w-auto">
                                    <Input darkMode={darkMode} type="date" value={customDateRange.start} onChange={e => setCustomDateRange({...customDateRange, start: e.target.value})} />
                                    <span className="text-zinc-500 font-bold">—</span>
                                    <Input darkMode={darkMode} type="date" value={customDateRange.end} onChange={e => setCustomDateRange({...customDateRange, end: e.target.value})} />
                                </div>
                            )}
                            {globalMonth === 'compare' && (
                                <div className="flex flex-col gap-2 animate-in slide-in-from-right-2 w-full md:w-auto">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-medium w-10 text-zinc-500">Base</span>
                                        <Input darkMode={darkMode} type="date" value={customDateRange.start} onChange={e => setCustomDateRange({...customDateRange, start: e.target.value})} />
                                        <span className="text-zinc-500 font-bold">—</span>
                                        <Input darkMode={darkMode} type="date" value={customDateRange.end} onChange={e => setCustomDateRange({...customDateRange, end: e.target.value})} />
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-medium w-10 text-rose-400">Vs</span>
                                        <Input darkMode={darkMode} type="date" value={compareDateRange.start} onChange={e => setCompareDateRange({...compareDateRange, start: e.target.value})} />
                                        <span className="text-zinc-500 font-bold">—</span>
                                        <Input darkMode={darkMode} type="date" value={compareDateRange.end} onChange={e => setCompareDateRange({...compareDateRange, end: e.target.value})} />
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* COMPARE / NORMAL */}
                    {globalMonth === 'compare' ? (
                        <MetricSlider
                          darkMode={darkMode}
                          ariaLabel="períodos a comparar"
                          initialIndex={compareViewIndex}
                          onIndexChange={setCompareViewIndex}
                          pages={[
                            { id: 'base', content: (
                                <div className="space-y-5 pr-1">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                        <h3 className="text-base font-semibold flex items-center gap-2" style={{color:'#6366f1'}}>
                                            <Calendar size={16}/> Período Base
                                        </h3>
                                        <span className="text-[11px] font-semibold text-zinc-500">{customDateRange.start} — {customDateRange.end}</span>
                                    </div>
                                    {renderHomeCardSectors(analysisData.baseStats, analysisData.compareStats, { rangeStart: analysisData.rangeStart, rangeEnd: analysisData.rangeEnd })}
                                    <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                                        <div className="flex items-center gap-2 mb-3">
                                            <TrendingUp size={13} className="text-zinc-500"/>
                                            <span className={`text-[13px] font-medium ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>Ingresos (Base)</span>
                                        </div>
                                        <SalesAreaChart sales={analysisData.baseStats.filteredSales} mode="custom" customRange={customDateRange} darkMode={darkMode} isCompareMode={false} />
                                    </div>
                                </div>
                            ) },
                            { id: 'vs', content: (
                                <div className="space-y-5 pl-1">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                        <h3 className="text-base font-semibold text-rose-500 flex items-center gap-2">
                                            <ArrowUpDown size={16}/> Período a Comparar
                                        </h3>
                                        <span className="text-[11px] font-semibold text-zinc-500">{compareDateRange.start} — {compareDateRange.end}</span>
                                    </div>
                                    {renderHomeCardSectors(analysisData.compareStats, analysisData.baseStats, { rangeStart: analysisData.compareRangeStart, rangeEnd: analysisData.compareRangeEnd })}
                                    <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                                        <div className="flex items-center gap-2 mb-3">
                                            <TrendingUp size={13} className="text-rose-500"/>
                                            <span className={`text-[13px] font-medium ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>Ingresos (Vs)</span>
                                        </div>
                                        <SalesAreaChart sales={analysisData.compareStats.filteredSales} mode="custom" customRange={compareDateRange} darkMode={darkMode} isCompareMode={true} />
                                    </div>
                                </div>
                            ) },
                          ]}
                        />
                    ) : (
                        /* VISTA NORMAL */
                        <>
                            {/* TARJETAS DE MÉTRICAS. DndContext/DragOverlay envuelven las tarjetas desde acá
                                afuera y no adentro de renderHomeCardSectors: DragOverlay usa position:fixed, y
                                cualquier ancestro con `transform` lo rompe (la tarjeta arrastrada "sale
                                disparada" lejos del cursor) — no envolver esto en nada que use transform.
                                pt-3 (no mt) para no chocar en especificidad con el margen que ya pone
                                space-y-5 entre este bloque y la tarjeta de Período de Análisis de arriba. */}
                            <div className="pt-3">
                            <DndContext sensors={homeDndSensors} collisionDetection={homeCollisionDetection}
                              onDragStart={handleHomeDragStart} onDragOver={handleHomeDragOver} onDragEnd={handleHomeDragEnd}>
                            {renderHomeCardSectors(analysisData.baseStats, analysisData.prevBaseStats, { rangeStart: analysisData.rangeStart, rangeEnd: analysisData.rangeEnd, sparklines: sparklineData7d, editable: homeEditMode })}
                            <DragOverlay>
                                {activeHomeDragId ? (
                                    <div style={{ opacity: 0.95, transform: 'scale(1.05)', boxShadow: '0 20px 40px rgba(0,0,0,0.4)', borderRadius: '1rem' }}>
                                        {buildHomeCardNodes(analysisData.baseStats, analysisData.prevBaseStats, { rangeStart: analysisData.rangeStart, rangeEnd: analysisData.rangeEnd })[activeHomeDragId]}
                                    </div>
                                ) : null}
                            </DragOverlay>
                            </DndContext>
                            </div>

                        </>
                    )}

                    {/* A partir de acá: los "bloques grandes" de Inicio (Evolución del Período, Equipo +
                        Nuevos Clientes, Top Productos, Fallados, Robados) — se arman en un objeto
                        `blocks` primero (con el contenido EXACTO que tenían antes, sin tocarlo) y
                        después se renderizan en el orden que diga `homeBlockOrder`, que en modo
                        Editar se puede arrastrar para reordenar (sistema aparte del de las tarjetas
                        chicas de arriba — ver comentario junto a HOME_BLOCK_META). */}
                    {(() => {
                    const blocks = {
                    // Métricas del bot de WhatsApp (src/inicio/MetricasBotInicio.jsx) para el mismo período de arriba.
                    botWhatsapp: globalMonth !== 'compare' && (
                        <MetricasBotInicio db={db} darkMode={darkMode} rangeStart={analysisData.rangeStart} rangeEnd={analysisData.rangeEnd} />
                    ),
                    evolucion: globalMonth !== 'compare' && (
                            <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                                    <div>
                                        <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Evolución del período</h3>
                                        <p className="text-[13px] text-zinc-500 mt-0.5 leading-relaxed">Cómo vinieron las ventas día por día. Elegí qué ver y de qué cuenta.</p>
                                    </div>
                                    <div className={`flex items-center gap-1 p-1 rounded-xl max-w-full overflow-x-auto scrollbar-none ${darkMode ? 'bg-zinc-900/60' : 'bg-zinc-100'}`}>
                                        {[
                                            { key: 'all',      label: 'Todos' },
                                            { key: 'alias1',   label: 'Alias 1' },
                                            { key: 'alias2',   label: 'Alias 2' },
                                            { key: 'alias3',   label: 'Alias 3' },
                                            { key: 'alias4',   label: 'Alias 4' },
                                            { key: 'efectivo', label: 'Efectivo' },
                                        ].map(({ key, label }) => (
                                            <button key={key} onClick={() => setChartMedioPago(key)}
                                                className={`flex-shrink-0 px-2.5 py-1.5 sm:py-1 text-[11px] sm:text-[10px] font-bold rounded-lg transition-all duration-150 ${
                                                    chartMedioPago === key
                                                        ? (darkMode ? 'bg-zinc-700 text-zinc-100 shadow-sm' : 'bg-white text-zinc-900 shadow-sm')
                                                        : 'text-zinc-500 hover:text-zinc-400'
                                                }`}>{label}</button>
                                        ))}
                                    </div>
                                </div>
                                <SalesAreaChart
                                    sales={chartMedioPago === 'all'
                                        ? analysisData.baseStats.filteredSales
                                        : analysisData.baseStats.filteredSales.filter(s => s.medioPago === chartMedioPago)}
                                    mode={globalMonth === 'custom' ? 'custom' : globalMonth}
                                    customRange={customDateRange}
                                    darkMode={darkMode}
                                />
                            </div>
                    ),
                    equipoClientes: (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        {/* EQUIPO */}
                        <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                            <div className="flex items-center justify-between mb-4">
                                <div className="flex items-center gap-2">
                                    <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Rendimiento del equipo</h3>
                                    {globalMonth === 'compare' && (
                                        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${compareViewIndex === 1 ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                                            {compareViewIndex === 1 ? 'VS' : 'BASE'}
                                        </span>
                                    )}
                                </div>
                                <button onClick={() => setShowBuono(v => !v)}
                                    className={`text-[10px] font-semibold px-2 py-1 rounded-lg transition-all ${darkMode ? 'text-zinc-500 hover:text-zinc-300 bg-white/[0.04]' : 'text-zinc-400 hover:text-zinc-600 bg-zinc-100'}`}>
                                    {showBuono ? 'Ocultar Buono' : 'Ver Buono'}
                                </button>
                            </div>
                            {(() => {
                                const visibleTeam = teamStats.filter(m => m.name !== 'Buono' || showBuono);
                                return (
                                <div className={`divide-y ${darkMode ? 'divide-white/[0.06]' : 'divide-zinc-100'}`}>
                                    {visibleTeam.map((member, i) => {
                                        // La barra usa member.share directamente (mismo % que se muestra al lado, "X% del
                                        // total") — no relativo al líder, para que el largo de la barra coincida con el
                                        // número que tiene al lado. Antes se medía contra el que más vendió, así que el
                                        // líder siempre llenaba el 100% aunque su participación real fuera, por ej., 51%.
                                        const pct = member.share;
                                        const rate = member.name === 'Delfina' ? 6 : (member.name === 'Jeronimo' || member.name === 'Bautista') ? 5 : 3;
                                        const isBuono = member.name === 'Buono';
                                        return (
                                        <div key={member.name} className="py-4 first:pt-0 last:pb-0">
                                            <div className="flex items-center gap-2.5 mb-2">
                                                <div className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-semibold flex-shrink-0"
                                                    style={i === 0 ? { background: '#6366f1', color: '#fff' } : { background: darkMode ? 'rgba(255,255,255,0.06)' : '#f4f4f5', color: darkMode ? '#a1a1aa' : '#71717a' }}>
                                                    {i + 1}
                                                </div>
                                                <span className={`text-sm font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{member.name}</span>
                                                <span className="ml-auto text-[10px] font-bold text-zinc-500">{member.share.toFixed(1)}% del total</span>
                                            </div>
                                            <div className={`h-1.5 rounded-full overflow-hidden mb-3 ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: i === 0 ? '#6366f1' : darkMode ? 'rgba(99,102,241,0.4)' : '#c7d2fe' }}/>
                                            </div>
                                            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                                                <div>
                                                    <div className="text-[11px] font-medium text-zinc-500 mb-0.5">Facturación</div>
                                                    <div className={`text-[15px] font-semibold leading-none ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(member.revenue)}</div>
                                                </div>
                                                <div>
                                                    <div className="text-[11px] font-medium text-zinc-500 mb-0.5">Ganancia bruta</div>
                                                    <div className={`text-[15px] font-semibold leading-none ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(member.profit)}</div>
                                                </div>
                                                <div>
                                                    <div className="text-[11px] font-medium text-zinc-500 mb-0.5">Pedidos · Unidades</div>
                                                    <div className={`text-sm font-bold leading-none ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>{member.count} · {member.items} un.</div>
                                                </div>
                                                <div>
                                                    <div className="text-[11px] font-medium text-zinc-500 mb-0.5">Ticket promedio</div>
                                                    <div className={`text-sm font-bold leading-none ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>{formatMoney(member.avgTicket)}</div>
                                                </div>
                                                {member.commission !== null && (
                                                    <div className="col-span-2">
                                                        <div className="text-[11px] font-medium text-zinc-500 mb-0.5">Comisión ({rate}%)</div>
                                                        {isBuono ? (
                                                            <div className="flex items-center gap-1.5">
                                                                <span className="text-[15px] font-semibold leading-none text-amber-400">
                                                                    {showBuonoCommission ? formatMoney(member.commission) : '••••••'}
                                                                </span>
                                                                <button onClick={() => setShowBuonoCommission(v => !v)}
                                                                    className={`text-[9px] px-1.5 py-0.5 rounded font-semibold transition-all ${darkMode ? 'text-zinc-500 hover:text-zinc-300 bg-white/[0.05]' : 'text-zinc-400 hover:text-zinc-600 bg-zinc-100'}`}>
                                                                    {showBuonoCommission ? 'ocultar' : 'ver'}
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <div className="text-[15px] font-semibold leading-none text-amber-400">{formatMoney(member.commission)}</div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        );
                                    })}
                                    {teamStats.length === 0 && <div className="text-sm text-zinc-500 text-center py-6 opacity-50">Sin datos de vendedores</div>}
                                </div>
                                );
                            })()}

                            {/* MOTOMENSAJERÍA — no son vendedores (no facturan ni cobran comisión),
                                pero comparte esta tarjeta con el resto del equipo porque es la otra persona
                                a los que hay que pagarles. Mismo panel que en Equipo 028 (ver MotoPagosPanel). */}
                            {REPARTIDORES.map(r => (
                              <MotoPagosPanel key={r.id} darkMode={darkMode} repartidor={r.id}
                                deuda={deudasMoto[r.id] || { cantidad: 0, total: 0, desde: null, hasta: null, porDia: [] }}
                                ultimoPago={ultimosPagosMoto[r.id] || null}
                                onPagar={(rango) => handleMarcarMotoPagado(r.id, rango)} variant="inline" />
                            ))}
                        </div>

                        {/* NUEVOS CLIENTES + ÚLTIMO COSTO POR PRODUCTO (columna derecha, apiladas para
                            aprovechar el espacio que deja Equipo, más alto, en la columna izquierda —
                            h-full para que el wrapper tome el alto completo de la fila del grid, y así
                            "Último Costo" (flex-1 más abajo) pueda estirarse hasta llenarlo) */}
                        <div className="flex flex-col gap-5 h-full">
                        <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                            {(() => {
                                const orgList = newClientsList.filter(s => s.isNewClient === 'Nuevo - Organico' || s.isNewClient === true);
                                const adsList = newClientsList.filter(s => s.isNewClient === 'Nuevo - Publicidad');
                                const org = orgList.length;
                                const ads = adsList.length;
                                const total = org + ads;
                                const orgRevenue = orgList.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
                                const adsRevenue = adsList.reduce((a, s) => a + (s.totalSaleRaw || 0), 0);
                                const totalRevenue = orgRevenue + adsRevenue;

                                // Variación vs. el período equivalente inmediatamente anterior (mismo dato que
                                // alimenta el "+X%" de las tarjetas chicas de arriba), para que el bloque no
                                // muestre solo una foto fija sino si está mejorando o empeorando.
                                const prevSales = analysisData.prevBaseStats?.filteredSales || [];
                                const prevTotal = prevSales.filter(s => isNewClientStatus(s.isNewClient)).length;
                                const change = prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : (total > 0 ? 100 : 0);
                                const showChange = globalMonth !== 'compare' && globalMonth !== 'all' && prevSales.length >= 0 && (prevTotal > 0 || total > 0);

                                const legendItems = [
                                    { key: 'org', icon: Sparkles, label: 'Nuevos clientes orgánicos', value: org, revenue: orgRevenue, color: '#34d399' },
                                    { key: 'ads', icon: Target,   label: 'Nuevos clientes por anuncios', value: ads, revenue: adsRevenue, color: '#60a5fa' },
                                ];

                                return (<>
                                    <div className="flex items-center justify-between gap-2 mb-4">
                                        <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Clientes nuevos</h3>
                                        {globalMonth === 'compare' ? (
                                            <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${compareViewIndex === 1 ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                                                {compareViewIndex === 1 ? 'VS' : 'BASE'}
                                            </span>
                                        ) : showChange && (
                                            <span
                                                title="Variación de nuevos clientes vs. el período anterior equivalente"
                                                className={`flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full cursor-help ${
                                                    change >= 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'
                                                }`}>
                                                {change >= 0 ? <ChevronUp size={11}/> : <ChevronDown size={11}/>}
                                                {change >= 0 ? '+' : '−'}{Math.abs(change).toFixed(0)}% vs. anterior
                                            </span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-5">
                                        <DonutChart darkMode={darkMode} centerLabel={total} centerSublabel="nuevos"
                                            activeIndex={newClientsHoverIndex} onHoverIndex={setNewClientsHoverIndex}
                                            segments={legendItems.map(it => ({ label: it.label, value: it.value, color: it.color }))} />
                                        <div className="flex-1 min-w-0 space-y-3">
                                            {legendItems.map((item, i) => {
                                                const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;
                                                const Icon = item.icon;
                                                return (
                                                    <div key={item.key} className="flex items-center justify-between gap-2 -mx-1 px-1 py-0.5 rounded-lg transition-colors duration-150"
                                                        style={{ backgroundColor: newClientsHoverIndex === i ? (darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)') : 'transparent' }}
                                                        onMouseEnter={() => setNewClientsHoverIndex(i)} onMouseLeave={() => setNewClientsHoverIndex(null)}>
                                                        <div className="flex items-center gap-2 min-w-0">
                                                            <span className="w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: `${item.color}1A`, color: item.color }}>
                                                                <Icon size={12} strokeWidth={2.5}/>
                                                            </span>
                                                            <div className="min-w-0">
                                                                <div className={`text-[11px] font-semibold truncate ${darkMode ? 'text-zinc-300' : 'text-zinc-600'}`}>{item.label}</div>
                                                                <div className="text-[10px] text-zinc-500 truncate">{formatMoney(item.revenue)} facturados</div>
                                                            </div>
                                                        </div>
                                                        <div className="flex flex-col items-end flex-shrink-0">
                                                            <span className={`text-xs font-semibold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{item.value}</span>
                                                            <span className="text-[10px] text-zinc-500">{pct}%</span>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                    <div className={`flex items-center justify-between mt-4 pt-3 border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
                                        <div>
                                            <div className="text-[11px] font-medium text-zinc-500">Facturación generada</div>
                                            <div className={`text-sm font-semibold mt-0.5 ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(totalRevenue)}</div>
                                        </div>
                                        <div className="text-right">
                                            <div className="text-[11px] font-medium text-zinc-500">Ticket promedio</div>
                                            <div className={`text-sm font-semibold mt-0.5 ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(total > 0 ? totalRevenue / total : 0)}</div>
                                        </div>
                                    </div>
                                </>);
                            })()}
                        </div>

                        {/* COSTO PROMEDIO POR PRODUCTO */}
                        {topProductsByAvgCost.length > 0 && (() => {
                            const sortOptions = [
                                { key: 'costDesc',  label: '+ costo' },
                                { key: 'costAsc',   label: '- costo' },
                                { key: 'stockDesc', label: 'Más stock' },
                            ];
                            const sorted = [...topProductsByAvgCost].sort((a, b) => {
                                if (avgCostSort === 'costAsc') return a.lastCost - b.lastCost;
                                if (avgCostSort === 'stockDesc') return b.stock - a.stock;
                                return b.lastCost - a.lastCost;
                            }).filter(p => p.name.toLowerCase().includes(avgCostSearch.trim().toLowerCase()));
                            return (
                            <div className={`rounded-2xl p-5 flex-1 flex flex-col ${darkMode ? 'bg-[#0A0A0A]' : 'bg-white'}`}>
                                <div className="flex items-center gap-2 mb-1 flex-wrap">
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Último costo por producto</h3>
                                    </div>
                                    <div className="flex-1 min-w-[110px] relative">
                                        <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none"/>
                                        <input type="text" value={avgCostSearch} onChange={e => setAvgCostSearch(e.target.value)}
                                            placeholder="Buscar producto..."
                                            className={`w-full pl-7 pr-2 py-1.5 text-[11px] font-medium rounded-lg outline-none transition-colors ${
                                                darkMode ? 'bg-zinc-900/60 text-zinc-200 placeholder:text-zinc-600 focus:bg-zinc-900' : 'bg-zinc-100 text-zinc-800 placeholder:text-zinc-400 focus:bg-zinc-200/70'
                                            }`} />
                                    </div>
                                    <div className="relative flex-shrink-0" ref={avgCostFilterRef}>
                                        <button onClick={() => setAvgCostFilterOpen(v => !v)}
                                            className={`flex items-center gap-1 text-[10px] font-bold px-2.5 py-1.5 rounded-lg transition-all ${
                                                avgCostFilterOpen ? (darkMode ? 'bg-zinc-700 text-zinc-100' : 'bg-zinc-900 text-white') : (darkMode ? 'bg-zinc-900/60 text-zinc-400 hover:text-zinc-200' : 'bg-zinc-100 text-zinc-500 hover:text-zinc-700')
                                            }`}>
                                            <ArrowUpDown size={11}/> Filtrar
                                        </button>
                                        {avgCostFilterOpen && (
                                            <div className={`absolute right-0 top-full mt-1.5 z-20 rounded-xl py-1 min-w-[150px] shadow-xl ${darkMode ? 'bg-zinc-900 border border-zinc-800' : 'bg-white border border-zinc-200'}`}>
                                                {sortOptions.map(o => (
                                                    <button key={o.key} onClick={() => { setAvgCostSort(o.key); setAvgCostFilterOpen(false); }}
                                                        className={`w-full text-left px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                                                            avgCostSort === o.key ? 'text-indigo-400' : (darkMode ? 'text-zinc-300 hover:bg-white/[0.05]' : 'text-zinc-600 hover:bg-zinc-50')
                                                        }`}>{o.label}</button>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                <div className="relative flex-1 min-h-[240px] mt-3">
                                    <div className={`absolute inset-0 overflow-y-auto custom-scrollbar divide-y pr-1 ${darkMode ? 'divide-white/[0.06]' : 'divide-zinc-100'}`}>
                                        {sorted.length === 0 && (
                                            <div className="flex flex-col items-center justify-center py-8 opacity-50">
                                                <Search size={24} className="mb-2 text-zinc-500"/>
                                                <span className="text-sm text-zinc-500">Ningún producto coincide con la búsqueda</span>
                                            </div>
                                        )}
                                        {sorted.map((p) => (
                                            <div key={p.name} className="flex items-center justify-between py-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${darkMode ? 'bg-white/[0.05] text-zinc-400' : 'bg-zinc-100 text-zinc-500'}`}>
                                                        <Package size={13} />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className={`text-xs font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</div>
                                                    </div>
                                                </div>
                                                <div className={`text-[13px] font-semibold tabular-nums flex-shrink-0 ml-2 ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(p.lastCost)}</div>
                                            </div>
                                        ))}
                                    </div>
                                    {sorted.length > 0 && (
                                        <div className={`pointer-events-none absolute bottom-0 left-0 right-0 h-6 bg-gradient-to-t ${darkMode ? 'from-[#0E0E0E]' : 'from-white'} to-transparent`} />
                                    )}
                                </div>
                            </div>
                            );
                        })()}
                        </div>
                    </div>
                    ),
                    topProductos: topProducts.length > 0 && (() => {
                        const activeList = topProductsBySeñaView ? topProductsBySeña : topProducts;
                        const activeProfitList = topProfitBySeñaView ? topProductsByProfitBySeña : topProductsByProfit;
                        return (
                        <div className={`relative overflow-hidden rounded-2xl ${darkMode ? 'bg-[#0A0A0A]' : 'bg-white'}`}>
                            <div className="flex transition-transform duration-500 ease-in-out" style={{ transform: `translateX(-${productsCardPage * 100}%)` }}>

                                {/* Slide 1: Más vendidos (por unidades) */}
                                <div className="w-full shrink-0 p-5">
                                    <div className="flex items-center justify-between mb-4">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Productos más vendidos</h3>
                                                {globalMonth === 'compare' && (
                                                    <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${compareViewIndex === 1 ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                                                        {compareViewIndex === 1 ? 'VS' : 'BASE'}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[13px] text-zinc-500 mt-0.5">{topProductsBySeñaView ? 'por seña de lote · período seleccionado' : 'por unidades · período seleccionado'}</p>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={() => setTopProductsBySeñaView(v => !v)}
                                                aria-label={topProductsBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                                className={`flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                                                    topProductsBySeñaView
                                                        ? 'border-indigo-400 text-indigo-400 bg-indigo-500/10'
                                                        : (darkMode ? 'border-indigo-500/40 text-indigo-400 hover:border-indigo-400 hover:bg-indigo-500/10' : 'border-indigo-300 text-indigo-500 hover:border-indigo-400 hover:bg-indigo-50')
                                                }`}>
                                                <BarChart3 size={11} />
                                                {topProductsBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                            </button>
                                            {!topProductsBySeñaView && topProducts.length > 5 && (
                                                <button onClick={() => setShowAllTopProducts(v => !v)}
                                                    className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg transition-all ${darkMode ? 'text-zinc-400 hover:text-zinc-200 bg-white/[0.04]' : 'text-zinc-500 hover:text-zinc-700 bg-zinc-100'}`}>
                                                    {showAllTopProducts ? 'Ver menos' : `Ver más (${topProducts.length - 5} más)`}
                                                </button>
                                            )}
                                            <button onClick={() => setProductsCardPage(1)}
                                                aria-label="Ver rentabilidad de productos"
                                                className={`flex items-center justify-center w-6 h-6 rounded-lg border transition-colors ${darkMode ? 'border-emerald-500/40 text-emerald-400 hover:border-emerald-400 hover:bg-emerald-500/10' : 'border-emerald-300 text-emerald-600 hover:border-emerald-400 hover:bg-emerald-50'}`}>
                                                <ChevronRight size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        {(topProductsBySeñaView ? activeList : (showAllTopProducts ? activeList : activeList.slice(0, 5))).map((p, i) => {
                                            const maxUnits = activeList[0].units;
                                            const pct = maxUnits > 0 ? (p.units / maxUnits) * 100 : 0;
                                            return (
                                                <div key={p.name} className="flex items-center gap-3">
                                                    <div className={`w-5 text-[10px] font-semibold text-right shrink-0 ${i === 0 ? 'text-indigo-400' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                                        {i + 1}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center justify-between mb-1">
                                                            <span className={`text-xs font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                                            <div className="flex items-center gap-3 shrink-0 ml-2">
                                                                <span className={`text-[10px] font-bold ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>{p.units} uds</span>
                                                                <span className={`text-[10px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{formatMoney(p.revenue)}</span>
                                                            </div>
                                                        </div>
                                                        <div className={`h-1 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                            <div className="h-full rounded-full transition-all duration-500"
                                                                style={{ width: `${pct}%`, background: i === 0 ? '#6366f1' : darkMode ? 'rgba(255,255,255,0.15)' : '#d4d4d8' }}/>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Slide 2: Rentabilidad (por ganancia) */}
                                <div className="w-full shrink-0 p-5">
                                    <div className="flex items-center justify-between mb-4">
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Rentabilidad de productos</h3>
                                                {globalMonth === 'compare' && (
                                                    <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${compareViewIndex === 1 ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
                                                        {compareViewIndex === 1 ? 'VS' : 'BASE'}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[13px] text-zinc-500 mt-0.5">{topProfitBySeñaView ? 'por seña de lote · ganancia · período seleccionado' : 'por ganancia · período seleccionado'}</p>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                onClick={() => setTopProfitBySeñaView(v => !v)}
                                                aria-label={topProfitBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                                className={`flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                                                    topProfitBySeñaView
                                                        ? 'border-emerald-400 text-emerald-400 bg-emerald-500/10'
                                                        : (darkMode ? 'border-emerald-500/40 text-emerald-400 hover:border-emerald-400 hover:bg-emerald-500/10' : 'border-emerald-300 text-emerald-600 hover:border-emerald-400 hover:bg-emerald-50')
                                                }`}>
                                                <BarChart3 size={11} />
                                                {topProfitBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                            </button>
                                            {!topProfitBySeñaView && topProductsByProfit.length > 5 && (
                                                <button onClick={() => setShowAllTopProfit(v => !v)}
                                                    className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg transition-all ${darkMode ? 'text-zinc-400 hover:text-zinc-200 bg-white/[0.04]' : 'text-zinc-500 hover:text-zinc-700 bg-zinc-100'}`}>
                                                    {showAllTopProfit ? 'Ver menos' : `Ver más (${topProductsByProfit.length - 5} más)`}
                                                </button>
                                            )}
                                            <button onClick={() => setProductsCardPage(0)}
                                                aria-label="Ver más vendidos"
                                                className={`flex items-center justify-center w-6 h-6 rounded-lg border transition-colors ${darkMode ? 'border-indigo-500/40 text-indigo-400 hover:border-indigo-400 hover:bg-indigo-500/10' : 'border-indigo-300 text-indigo-500 hover:border-indigo-400 hover:bg-indigo-50'}`}>
                                                <ChevronLeft size={14} />
                                            </button>
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        {(topProfitBySeñaView ? activeProfitList : (showAllTopProfit ? activeProfitList : activeProfitList.slice(0, 5))).map((p, i) => {
                                            const maxProfit = activeProfitList[0].profit;
                                            const pct = maxProfit > 0 ? (p.profit / maxProfit) * 100 : 0;
                                            const margin = p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0;
                                            return (
                                                <div key={p.name} className="flex items-center gap-3">
                                                    <div className={`w-5 text-[10px] font-semibold text-right shrink-0 ${i === 0 ? 'text-emerald-400' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                                        {i + 1}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center justify-between mb-1">
                                                            <span className={`text-xs font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                                            <div className="flex items-center gap-2 shrink-0 ml-2">
                                                                <span className={`text-[10px] font-bold ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>{p.units} uds</span>
                                                                <span className="text-[10px] font-bold text-emerald-400">{formatMoney(p.profit)}</span>
                                                                <span
                                                                    title="Margen de ganancia: qué porcentaje de lo facturado por este producto quedó como ganancia después de descontar el costo"
                                                                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full cursor-help ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-100 text-emerald-600'}`}>{margin.toFixed(1)}%</span>
                                                            </div>
                                                        </div>
                                                        <div className={`h-1 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                            <div className="h-full rounded-full transition-all duration-500"
                                                                style={{ width: `${Math.max(0, pct)}%`, background: i === 0 ? '#34d399' : darkMode ? 'rgba(52,211,153,0.3)' : '#a7f3d0' }}/>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                            </div>
                            <div className="flex items-center justify-center gap-1.5 pb-3">
                                <button onClick={() => setProductsCardPage(0)} aria-label="Más vendidos" className={`h-1.5 rounded-full transition-all ${productsCardPage === 0 ? 'w-4 bg-indigo-500' : `w-1.5 ${darkMode ? 'bg-zinc-700' : 'bg-zinc-300'}`}`} />
                                <button onClick={() => setProductsCardPage(1)} aria-label="Rentabilidad" className={`h-1.5 rounded-full transition-all ${productsCardPage === 1 ? 'w-4 bg-emerald-500' : `w-1.5 ${darkMode ? 'bg-zinc-700' : 'bg-zinc-300'}`}`} />
                            </div>
                        </div>
                        );
                    })(),
                    fallosRobos: (topFailedProducts.length > 0 || topStolenProducts.length > 0) && (() => {
                        const activeFailedList = topFailedBySeñaView ? topFailedProductsBySeña : topFailedProducts;
                        const activeStolenList = topStolenBySeñaView ? topStolenProductsBySeña : topStolenProducts;
                        return (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                            {topFailedProducts.length > 0 && (
                            <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                                <div className="flex items-center justify-between mb-4">
                                    <div>
                                        <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Productos con más fallas</h3>
                                        <p className="text-[13px] text-zinc-500 mt-0.5">{topFailedBySeñaView ? 'por seña de lote · período seleccionado' : 'por unidades falladas · período seleccionado'}</p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={() => setTopFailedBySeñaView(v => !v)}
                                            aria-label={topFailedBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                            className={`flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                                                topFailedBySeñaView
                                                    ? 'border-red-400 text-red-400 bg-red-500/10'
                                                    : (darkMode ? 'border-red-500/40 text-red-400 hover:border-red-400 hover:bg-red-500/10' : 'border-red-300 text-red-500 hover:border-red-400 hover:bg-red-50')
                                            }`}>
                                            <BarChart3 size={11} />
                                            {topFailedBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                        </button>
                                        {!topFailedBySeñaView && topFailedProducts.length > 5 && (
                                            <button onClick={() => setShowAllTopFailed(v => !v)}
                                                className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg transition-all ${darkMode ? 'text-zinc-400 hover:text-zinc-200 bg-white/[0.04]' : 'text-zinc-500 hover:text-zinc-700 bg-zinc-100'}`}>
                                                {showAllTopFailed ? 'Ver menos' : `Ver más (${topFailedProducts.length - 5} más)`}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    {(topFailedBySeñaView ? activeFailedList : (showAllTopFailed ? activeFailedList : activeFailedList.slice(0, 5))).map((p, i) => {
                                        const maxUnits = activeFailedList[0].units;
                                        const pct = maxUnits > 0 ? (p.units / maxUnits) * 100 : 0;
                                        return (
                                            <div key={p.name} className="flex items-center gap-3">
                                                <div className={`w-5 text-[10px] font-semibold text-right shrink-0 ${i === 0 ? 'text-red-400' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                                    {i + 1}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between mb-1">
                                                        <span className={`text-xs font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                                        <div className="flex items-center gap-3 shrink-0 ml-2">
                                                            <span className={`text-[10px] font-bold ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>{p.units} uds</span>
                                                            <span className={`text-[10px] font-medium text-red-400`}>-{formatMoney(p.revenue)}</span>
                                                        </div>
                                                    </div>
                                                    <div className={`h-1 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                        <div className="h-full rounded-full transition-all duration-500"
                                                            style={{ width: `${pct}%`, background: i === 0 ? '#f87171' : darkMode ? 'rgba(248,113,113,0.3)' : '#fca5a5' }}/>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            )}
                            {topStolenProducts.length > 0 && (
                            <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                                <div className="flex items-center justify-between mb-4">
                                    <div>
                                        <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Productos con más robos</h3>
                                        <p className="text-[13px] text-zinc-500 mt-0.5">{topStolenBySeñaView ? 'por seña de lote · período seleccionado' : 'por unidades robadas · período seleccionado'}</p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={() => setTopStolenBySeñaView(v => !v)}
                                            aria-label={topStolenBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                            className={`flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg border transition-colors ${
                                                topStolenBySeñaView
                                                    ? 'border-orange-400 text-orange-400 bg-orange-500/10'
                                                    : (darkMode ? 'border-orange-500/40 text-orange-400 hover:border-orange-400 hover:bg-orange-500/10' : 'border-orange-300 text-orange-500 hover:border-orange-400 hover:bg-orange-50')
                                            }`}>
                                            <BarChart3 size={11} />
                                            {topStolenBySeñaView ? 'Ver por producto' : 'Ver por categoría'}
                                        </button>
                                        {!topStolenBySeñaView && topStolenProducts.length > 5 && (
                                            <button onClick={() => setShowAllTopStolen(v => !v)}
                                                className={`text-[10px] font-semibold px-2.5 py-1 rounded-lg transition-all ${darkMode ? 'text-zinc-400 hover:text-zinc-200 bg-white/[0.04]' : 'text-zinc-500 hover:text-zinc-700 bg-zinc-100'}`}>
                                                {showAllTopStolen ? 'Ver menos' : `Ver más (${topStolenProducts.length - 5} más)`}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    {(topStolenBySeñaView ? activeStolenList : (showAllTopStolen ? activeStolenList : activeStolenList.slice(0, 5))).map((p, i) => {
                                        const maxUnits = activeStolenList[0].units;
                                        const pct = maxUnits > 0 ? (p.units / maxUnits) * 100 : 0;
                                        return (
                                            <div key={p.name} className="flex items-center gap-3">
                                                <div className={`w-5 text-[10px] font-semibold text-right shrink-0 ${i === 0 ? 'text-orange-400' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                                    {i + 1}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <div className="flex items-center justify-between mb-1">
                                                        <span className={`text-xs font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                                        <div className="flex items-center gap-3 shrink-0 ml-2">
                                                            <span className={`text-[10px] font-bold ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>{p.units} uds</span>
                                                            <span className={`text-[10px] font-medium text-orange-400`}>-{formatMoney(p.revenue)}</span>
                                                        </div>
                                                    </div>
                                                    <div className={`h-1 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                        <div className="h-full rounded-full transition-all duration-500"
                                                            style={{ width: `${pct}%`, background: i === 0 ? '#fb923c' : darkMode ? 'rgba(251,146,60,0.3)' : '#fdba74' }}/>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            )}
                        </div>
                        );
                    })(),
                    cotizaciones: cotizacionesDolar && (() => {
                        const casaMeta = COTIZACIONES_DISPLAY.find(c => c.key === cotizacionSelected) || COTIZACIONES_DISPLAY[0];
                        const data = cotizacionesDolar.cotizaciones?.[cotizacionSelected];
                        const gridColor = darkMode ? '#1D1D1D' : '#e4e4e7';
                        const textColor = darkMode ? '#71717a' : '#a1a1aa';
                        return (
                        <div className={`rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`}>
                            <h3 className={`text-[15px] font-semibold tracking-tight text-center mb-3 ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Cotización del Dólar</h3>

                            {/* Selector para elegir el dólar y Recargo: uno al lado del otro, a la misma altura,
                                sin fondo, cada uno con una línea gris oscuro abajo del ancho justo de su contenido. */}
                            <div className="flex items-center justify-center gap-8 flex-wrap mb-4">
                                <div className="relative" ref={cotizacionSelectorRef}>
                                    <button onClick={() => setCotizacionSelectorOpen(v => !v)}
                                        className={`flex items-center gap-2 px-1 py-2 border-b-2 transition-colors ${darkMode ? 'border-zinc-700 hover:border-zinc-500' : 'border-zinc-300 hover:border-zinc-400'}`}>
                                        <span className="text-xs font-medium text-zinc-500">Dólar</span>
                                        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: casaMeta.color }}/>
                                        <span className={`text-sm font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{casaMeta.label}</span>
                                        <ChevronDown size={14} className={`text-zinc-500 transition-transform duration-200 ${cotizacionSelectorOpen ? 'rotate-180' : ''}`}/>
                                    </button>
                                    {cotizacionSelectorOpen && (
                                        <div className={`absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-20 rounded-xl py-1 min-w-[170px] shadow-xl max-h-64 overflow-y-auto custom-scrollbar ${darkMode ? 'bg-zinc-900 border border-zinc-800' : 'bg-white border border-zinc-200'}`}>
                                            {COTIZACIONES_DISPLAY.map(casa => (
                                                <button key={casa.key} onClick={() => { setCotizacionSelected(casa.key); setCotizacionSelectorOpen(false); }}
                                                    className={`w-full flex items-center gap-2 px-3 py-2 text-sm font-semibold transition-colors ${
                                                        cotizacionSelected === casa.key ? (darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100') : (darkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-zinc-50')
                                                    } ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>
                                                    <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: casa.color }}/>
                                                    {casa.label}
                                                    {cotizacionSelected === casa.key && <Check size={13} className="ml-auto text-emerald-400"/>}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className={`flex items-center gap-2 border-b-2 px-1 py-2 ${darkMode ? 'border-zinc-700' : 'border-zinc-300'}`}>
                                    <span className="text-xs font-medium text-zinc-500">Recargo</span>
                                    <div className={`flex items-center justify-center gap-0.5 w-12 h-5 rounded-md ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                        <input type="number" step="0.5" value={cotizacionMarkupPct}
                                            onChange={e => setCotizacionMarkupPct(parseFloat(e.target.value) || 0)}
                                            className={`w-8 text-right text-sm font-bold bg-transparent outline-none ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`} />
                                        <span className="text-xs font-bold text-zinc-500">%</span>
                                    </div>
                                </div>
                            </div>

                            {!data ? (
                                <div className="text-sm text-zinc-500 text-center py-8 opacity-50">Todavía no hay datos de {casaMeta.label}</div>
                            ) : (<>
                                {/* Precio del dólar elegido, solo, centrado abajo del selector y el recargo */}
                                <div className="flex justify-center mb-4">
                                    <div className={`flex flex-col items-center gap-1 border-b-2 px-1 py-2 ${darkMode ? 'border-zinc-700' : 'border-zinc-300'}`}>
                                        <div className="text-4xl font-semibold tracking-tight" style={{ color: casaMeta.color }}>
                                            {formatMoney(data.venta * (1 + cotizacionMarkupPct / 100))}
                                        </div>
                                        <div className="flex items-center justify-center flex-wrap gap-x-2 gap-y-1 text-[11px] text-zinc-500">
                                            <span>{casaMeta.label} venta{cotizacionMarkupPct !== 0 ? ` ${cotizacionMarkupPct >= 0 ? '+' : ''}${cotizacionMarkupPct}%` : ''}</span>
                                            <span>·</span>
                                            <span>Compra {formatMoney(data.compra)}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Evolución de los últimos 30 días, mismo estilo que Evolución del Período */}
                                <div className={`w-full h-[230px] p-2 rounded-xl ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                    <ResponsiveContainer width="100%" height="100%" debounce={200}>
                                        <AreaChart data={dolarChartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                            <defs>
                                                <linearGradient id={`colorDolar-${cotizacionSelected}`} x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="0%" stopColor={casaMeta.color} stopOpacity={0.4}/>
                                                    <stop offset="60%" stopColor={casaMeta.color} stopOpacity={0.08}/>
                                                    <stop offset="100%" stopColor={casaMeta.color} stopOpacity={0}/>
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                                            <XAxis dataKey="name" stroke={textColor} fontSize={10} tickLine={false} axisLine={false} dy={10} minTickGap={20} />
                                            <YAxis stroke={textColor} fontSize={10} tickLine={false} axisLine={false} domain={['auto', 'auto']} tickFormatter={(v) => formatMoney(v)} width={60} />
                                            <RechartsTooltip content={<CustomTooltip darkMode={darkMode} />} cursor={{ stroke: textColor, strokeWidth: 1, strokeDasharray: '3 3' }} />
                                            <Area type="monotone" dataKey="Venta" stroke={casaMeta.color} strokeWidth={3} fillOpacity={1} fill={`url(#colorDolar-${cotizacionSelected})`} connectNulls activeDot={{ r: 6, strokeWidth: 0 }} />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            </>)}
                        </div>
                        );
                    })(),
                    };
                    return (
                    <DndContext sensors={homeBlockDndSensors} collisionDetection={closestCenter} onDragEnd={handleHomeBlockDragEnd}>
                        <SortableContext items={homeBlockOrder} strategy={verticalListSortingStrategy}>
                            <div className="space-y-5">
                                {homeBlockOrder.map(blockId => {
                                    const node = blocks[blockId];
                                    if (!node) return null;
                                    const hidden = hiddenHomeCharts.includes(blockId);
                                    if (hidden && !homeEditMode) return null;
                                    return homeEditMode
                                        ? <DraggableHomeBlock key={blockId} id={blockId} darkMode={darkMode} hidden={hidden} onToggleHide={() => toggleHomeChart(blockId)}>{node}</DraggableHomeBlock>
                                        : <React.Fragment key={blockId}>{node}</React.Fragment>;
                                })}
                            </div>
                        </SortableContext>
                    </DndContext>
                    );
                    })()}

                    {/* --- GRÁFICOS NUEVOS (auditoría, oportunidades "ya tenés los datos") ---
                        Fijos, no forman parte del sistema de tarjetas arrastrables de arriba —
                        viven siempre al final de Inicio, en el mismo orden. */}
                    {(() => {
                        const gridColor = darkMode ? '#1D1D1D' : '#e4e4e7';
                        const textColor = darkMode ? '#71717a' : '#a1a1aa';
                        const DIAS_SEMANA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
                        // Envoltorio de cada gráfico fijo de Inicio: header con título/subtítulo + el botón de
                        // ojo para ocultar/mostrar (solo visible en modo Editar). Oculto y NO editando = no se
                        // renderiza (desaparece del todo); oculto y editando = se ve atenuado con badge "OCULTO"
                        // para poder encontrarlo y volver a mostrarlo — nunca queda "perdido" sin forma de volver.
                        const HomeChartCard = ({ id, title, subtitle, wide, children }) => {
                            const hidden = hiddenHomeCharts.includes(id);
                            if (hidden && !homeEditMode) return null;
                            return (
                                <div className={`rounded-2xl p-4 sm:p-5 border ${wide ? 'lg:col-span-2' : ''} ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'} ${hidden ? 'opacity-40' : ''}`}>
                                    <div className="flex items-start justify-between gap-3 mb-3">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h3 className={`text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{title}</h3>
                                                {hidden && <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-zinc-500/10 text-zinc-500 shrink-0">OCULTO</span>}
                                            </div>
                                            {subtitle && <p className="text-[13px] text-zinc-500 mt-0.5 leading-relaxed">{subtitle}</p>}
                                        </div>
                                        {homeEditMode && (
                                            <button onClick={() => toggleHomeChart(id)} title={hidden ? 'Mostrar este gráfico' : 'Ocultar este gráfico'}
                                                className={`flex items-center justify-center w-6 h-6 rounded-lg border shrink-0 transition-colors ${hidden ? (darkMode ? 'border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10' : 'border-emerald-300 text-emerald-600 hover:bg-emerald-50') : (darkMode ? 'border-white/10 text-zinc-400 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-500 hover:bg-zinc-100')}`}>
                                                {hidden ? <Eye size={12}/> : <EyeOff size={12}/>}
                                            </button>
                                        )}
                                    </div>
                                    {children}
                                </div>
                            );
                        };
                        return (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mt-5">

                            {/* Margen % en el tiempo */}
                            <HomeChartCard id="margenPct" title="Margen día por día" subtitle={`Qué parte de cada peso vendido es ganancia (sin contar gastos), en los últimos 60 días. La línea gris es el promedio del período elegido: ${formatPercent(analysisData.baseStats.grossMargin)}. Si la curva baja aunque se venda más, algo se está comiendo el margen.`}>
                                <div className="w-full h-[220px]">
                                    <ResponsiveContainer width="100%" height="100%" debounce={200}>
                                        <AreaChart data={margenDiario} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                            <defs>
                                                <linearGradient id="colorMargenHome" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="0%" stopColor="#6366f1" stopOpacity={0.2}/>
                                                    <stop offset="100%" stopColor="#6366f1" stopOpacity={0}/>
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid vertical={false} stroke={gridColor} />
                                            <XAxis dataKey="label" stroke={textColor} fontSize={10} tickLine={false} axisLine={false} minTickGap={30} />
                                            <YAxis stroke={textColor} fontSize={10} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}%`} width={40} />
                                            <ReferenceLine y={analysisData.baseStats.grossMargin} stroke="#a1a1aa" strokeOpacity={0.6} strokeWidth={1} label={{ value: `Promedio ${formatPercent(analysisData.baseStats.grossMargin)}`, position: 'insideTopRight', fill: textColor, fontSize: 10 }} />
                                            <RechartsTooltip content={({ active, payload, label }) => (active && payload?.[0]) ? (
                                                <div className={`p-3 rounded-lg shadow-xl border ${darkMode ? 'bg-zinc-800 border-zinc-700 text-white' : 'bg-white border-zinc-200 text-zinc-900'}`}>
                                                    <p className="text-xs font-semibold mb-1 opacity-70">{label}</p>
                                                    <p className="text-sm font-bold" style={{ color: payload[0].color }}>
                                                        Margen: {payload[0].value == null ? '—' : `${payload[0].value.toFixed(1)}%`}
                                                    </p>
                                                </div>
                                            ) : null} />
                                            <Area type="monotone" dataKey="margen" stroke="#6366f1" strokeWidth={2} fillOpacity={1} fill="url(#colorMargenHome)" connectNulls activeDot={{ r: 4, strokeWidth: 2, stroke: darkMode ? '#0E0E0E' : '#fff' }} />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                </div>
                            </HomeChartCard>

                            {/* Composición de la facturación */}
                            <HomeChartCard id="composicion" title="En qué se fue la facturación" subtitle="De todo lo que se vendió, cuánto se fue en cada costo y cuánto quedó de ganancia.">
                                <div className="space-y-3">
                                    {/* Facturación arriba de todo, como referencia — siempre la barra más larga (100%). */}
                                    <div>
                                        <div className="flex items-center justify-between text-xs mb-1 gap-2">
                                            <span className={`font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>Facturación</span>
                                            <span className={`font-bold ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(composicionFacturacion.facturacion)}</span>
                                        </div>
                                        <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                            <div className="h-full rounded-full" style={{ width: '100%', background: '#6366f1' }} />
                                        </div>
                                    </div>
                                    {composicionFacturacion.segmentos.map(s => {
                                        const pctBar = composicionFacturacion.facturacion > 0 ? Math.max(0, Math.min(100, (s.valor / composicionFacturacion.facturacion) * 100)) : 0;
                                        return (
                                            <div key={s.label}>
                                                <div className="flex items-center justify-between text-xs mb-1 gap-2">
                                                    <span className={`font-semibold truncate ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>
                                                        {s.label}{s.sublabel && <span className="text-[10px] font-normal text-zinc-500"> ({s.sublabel})</span>}
                                                    </span>
                                                    <span className={`font-semibold shrink-0 tabular-nums ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{formatMoney(s.valor)} <span className="text-[11px] font-medium text-zinc-500">· {s.pct.toFixed(1).replace('.', ',')}%</span></span>
                                                </div>
                                                <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                    <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pctBar}%`, background: s.color }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                <p className="text-[11px] leading-relaxed text-zinc-500 mt-4">* Esta Ganancia Neta ya descuenta fallas y robos — la tarjeta "Ganancia Neta" de Inicio todavía no los resta (hueco pendiente del sistema, no un error de este gráfico).</p>
                            </HomeChartCard>

                            {/* Días de stock por producto */}
                            <HomeChartCard id="diasStock" title="Días de stock por producto" subtitle="Si se sigue vendiendo como en los últimos 30 días, para cuántos días alcanza el stock. Los más urgentes primero.">
                                {diasDeStock.length === 0 ? (
                                    <p className="text-sm text-zinc-500 text-center py-8 opacity-60">Sin stock activo para calcular.</p>
                                ) : (
                                    <div className="space-y-2.5 max-h-[280px] overflow-y-auto custom-scrollbar pr-1">
                                        {diasDeStock.slice(0, 12).map(p => {
                                            const urgente = p.diasRestantes != null && p.diasRestantes <= 7;
                                            const alerta = p.diasRestantes != null && p.diasRestantes > 7 && p.diasRestantes <= 14;
                                            const color = p.diasRestantes == null ? (darkMode ? '#52525b' : '#a1a1aa') : urgente ? '#ef4444' : alerta ? '#f59e0b' : '#10b981';
                                            const pctBar = p.diasRestantes == null ? 100 : Math.min(100, (p.diasRestantes / 30) * 100);
                                            return (
                                                <div key={p.name}>
                                                    <div className="flex items-center justify-between text-xs mb-1 gap-2">
                                                        <span className={`font-semibold truncate ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                                        <span className="font-bold flex-shrink-0" style={{ color }}>{p.diasRestantes == null ? 'sin ventas recientes' : `${p.diasRestantes.toFixed(0)} días`}</span>
                                                    </div>
                                                    <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                                        <div className="h-full rounded-full" style={{ width: `${pctBar}%`, background: color }} />
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </HomeChartCard>

                            {/* Pareto de productos */}
                            <HomeChartCard id="pareto" title="Qué productos dejan la ganancia" subtitle={paretoProductos.totalProductos === 0 ? 'Sin ganancia en el período elegido.' : `${paretoProductos.n80} de ${paretoProductos.totalProductos} productos (en color) hacen el 80% de la ganancia del período. Los demás, en gris, suman el 20% restante.`}>
                                {paretoProductos.totalProductos === 0 ? (
                                    <p className="text-sm text-zinc-500 text-center py-8 opacity-60">Sin datos para este período.</p>
                                ) : (
                                    <div className="w-full h-[250px]">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <ComposedChart data={paretoProductos.filas} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                                                <CartesianGrid vertical={false} stroke={gridColor} />
                                                <XAxis dataKey="name" stroke={textColor} fontSize={10} tickLine={false} axisLine={false} interval={0} angle={-30} textAnchor="end" height={55} />
                                                <YAxis yAxisId="left" stroke={textColor} fontSize={10} tickLine={false} axisLine={false} tickFormatter={formatCompact} width={45} />
                                                <RechartsTooltip content={({ active, payload, label }) => (active && payload?.[0]) ? (
                                                    <div className={`p-3 rounded-lg shadow-xl border ${darkMode ? 'bg-zinc-800 border-zinc-700 text-white' : 'bg-white border-zinc-200 text-zinc-900'}`}>
                                                        <p className="text-xs font-semibold mb-1 opacity-70">{label}</p>
                                                        <p className="text-sm font-semibold">Ganancia: {formatMoney(payload[0].payload.profit)}</p>
                                                        <p className="text-xs opacity-80">{payload[0].payload.pctIndividual.toFixed(1).replace('.', ',')}% de la ganancia total</p>
                                                        <p className="text-[11px] mt-1 opacity-60">Acumulado hasta acá: {payload[0].payload.pctAcumulado.toFixed(1)}%</p>
                                                    </div>
                                                ) : null} />
                                                <Bar yAxisId="left" dataKey="profit" radius={[4, 4, 0, 0]} name="Ganancia" maxBarSize={36}>
                                                    {paretoProductos.filas.map((fila, i) => <Cell key={fila.name + i} fill={i < paretoProductos.n80 ? '#6366f1' : (darkMode ? '#3f3f46' : '#d4d4d8')} />)}
                                                </Bar>
                                            </ComposedChart>
                                        </ResponsiveContainer>
                                    </div>
                                )}
                            </HomeChartCard>

                            {/* Mapa de calor día×hora — ancho completo, necesita las 24 columnas */}
                            <HomeChartCard id="heatmap" wide title="Cuándo entran los pedidos" subtitle={`Cuanto más fuerte el color, más pedidos se cargan ese día a esa hora. Últimos 2 meses, ${mapaCalorPedidos.total.toLocaleString('es-AR')} pedido${mapaCalorPedidos.total === 1 ? '' : 's'}.`}>
                                {mapaCalorPedidos.total === 0 ? (
                                    <p className="text-sm text-zinc-500 text-center py-8 opacity-60">Todavía no hay pedidos en la ventana reciente.</p>
                                ) : (
                                    <div className="overflow-x-auto custom-scrollbar">
                                        <div style={{ minWidth: '640px' }}>
                                            <div className="flex gap-[3px] mb-1 pl-9">
                                                {Array.from({ length: 24 }).map((_, h) => (
                                                    <div key={h} className="flex-1 text-center text-[8px] text-zinc-500" style={{ minWidth: '20px' }}>{h % 3 === 0 ? h : ''}</div>
                                                ))}
                                            </div>
                                            {DIAS_SEMANA.map((label, dow) => (
                                                <div key={dow} className="flex items-center gap-[3px] mb-[3px]">
                                                    <div className="w-9 flex-shrink-0 text-[9px] font-bold text-zinc-500">{label}</div>
                                                    {mapaCalorPedidos.grid[dow].map((count, hour) => {
                                                        const intensity = mapaCalorPedidos.max > 0 ? count / mapaCalorPedidos.max : 0;
                                                        return (
                                                            <div key={hour} title={`${label} ${hour}:00 — ${count} pedido${count === 1 ? '' : 's'}`}
                                                                className="flex-1 rounded-sm" style={{ minWidth: '20px', height: '20px', background: intensity === 0 ? (darkMode ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)') : `rgba(99,102,241,${0.15 + intensity * 0.85})` }} />
                                                        );
                                                    })}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </HomeChartCard>

                        </div>
                        );
                    })()}

                </div>
            )}

            {/* --- PESTAÑA VENTAS (SISTEMA MULTIPRODUCTO + TABLA AGRUPADA) --- */}
            {activeTab === 'sales' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 animate-in fade-in duration-300">
                
                {/* Columna Izquierda: Formulario Multiproducto con SCROLL INTERNO */}
                <div className="lg:col-span-4">
                    <div className="sticky top-6 space-y-4 max-h-[calc(100vh-100px)] overflow-y-auto custom-scrollbar pr-2 pb-4">
                        <Card darkMode={darkMode} className="p-5">
                            <h2 className="text-base font-bold mb-4 flex items-center gap-2"><ShoppingCart size={18} className="text-indigo-500"/> Nuevo Pedido</h2>
                            
                            <div className="space-y-4">
                                <Input darkMode={darkMode} label="Fecha de Operación" type="date" value={saleGeneral.saleDate} onChange={e => setSaleGeneral({...saleGeneral, saleDate: e.target.value})} />
                                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                                    <Select darkMode={darkMode} label="Registro" value={saleGeneral.accountingType || 'Normal'} onChange={e => setSaleGeneral({...saleGeneral, accountingType: e.target.value})} options={[{value:'Normal', label:'Venta normal'}, {value:'Neutro', label:'Neutro / Global'}]} />
                                    <Select darkMode={darkMode} label="Canal" value={saleGeneral.source} onChange={e => setSaleGeneral({...saleGeneral, source: e.target.value})} options={[{value:'Instagram', label:'Instagram'}, {value:'Whatsapp', label:'Whatsapp'}, {value:'Personal', label:'Personal'}, {value:'Web', label:'Web'}]} />
                                    <Select darkMode={darkMode} label="Tipo" value={saleGeneral.isReseller} onChange={e => setSaleGeneral({...saleGeneral, isReseller: e.target.value})} options={[{value:'No', label:'Consumidor'}, {value:'Si', label:'Revendedor'}]} />
                                    <Select darkMode={darkMode} label="Cliente" value={saleGeneral.isNewClient} onChange={e => setSaleGeneral({...saleGeneral, isNewClient: e.target.value})} options={[{value:'Frecuente', label:'Frecuente'}, {value:'Nuevo - Organico', label:'Nuevo - Orgánico'}, {value:'Nuevo - Publicidad', label:'Nuevo - Publicidad'}, {value:'Clientes - Publicidad', label:'Clientes - Publicidad'}, {value:'Revendedor', label:'Revendedor'}, {value:'Dropdeal', label:'Dropdeal'}]} />
                                    <Select darkMode={darkMode} label="Forma de pago" value={saleGeneral.medioPago || ''} onChange={e => setSaleGeneral({...saleGeneral, medioPago: e.target.value})} options={PAYMENT_METHOD_OPTIONS} />
                                </div>

                                {saleGeneral.isReseller === 'Si' && (
                                  <Input
                                    darkMode={darkMode}
                                    label="Nombre del cliente mayorista"
                                    placeholder="Ej: Juan, local, revendedor..."
                                    value={saleGeneral.wholesaleClient || ''}
                                    onChange={e => setSaleGeneral({...saleGeneral, wholesaleClient: e.target.value})}
                                  />
                                )}

                                {(saleGeneral.isNewClient === 'Nuevo - Publicidad' || saleGeneral.isNewClient === 'Clientes - Publicidad') && (
                                  <>
                                    <datalist id="ad-campaign-suggestions">
                                      {metaAllCampaignNames.map(name => <option key={name} value={name} />)}
                                    </datalist>
                                    <Input
                                      darkMode={darkMode}
                                      label="Campaña de Meta Ads"
                                      placeholder="Ej: Mensajes - Promo verano..."
                                      list="ad-campaign-suggestions"
                                      value={saleGeneral.adCampaign || ''}
                                      onChange={e => setSaleGeneral({...saleGeneral, adCampaign: e.target.value})}
                                    />
                                  </>
                                )}

                                {(saleGeneral.accountingType || 'Normal') === 'Neutro' && (
                                  <div className={`p-3 rounded-xl border text-xs font-semibold ${darkMode ? 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300' : 'bg-indigo-50 border-indigo-100 text-indigo-700'}`}>
                                    Modo neutro: descuenta stock y guarda la ganancia para el histórico global, pero NO crea venta, NO aparece en días, meses, gráficos ni resumen normal.
                                  </div>
                                )}
                                
                                <hr className={`border-dashed ${darkMode ? 'border-[#1D1D1D]' : 'border-zinc-200'}`} />

                                <div className="space-y-4">
                                    {saleItems.map((item, index) => (
                                        <div key={item.id} className={`p-4 rounded-xl border relative ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
                                            <div className="flex justify-between items-center mb-3">
                                                <span className={`text-xs font-bold uppercase tracking-wider ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Producto {index + 1}</span>
                                                {saleItems.length > 1 && (
                                                    <button onClick={() => removeSaleItem(item.id)} className="text-red-500 hover:bg-red-500/10 p-1 rounded-md transition-colors">
                                                        <XCircle size={14} />
                                                    </button>
                                                )}
                                            </div>

                                            <div className="space-y-3">
                                                <CustomSelect 
                                                    darkMode={darkMode} 
                                                    label="Carpeta de Origen" 
                                                    value={item.batchId} 
                                                    onChange={e => {
                                                        updateSaleItem(item.id, 'batchId', e.target.value);
                                                        updateSaleItem(item.id, 'itemId', ''); 
                                                    }} 
                                                    options={batches.map(b => ({
                                                        value: b.id, 
                                                        label: b.name || 'Sin nombre',
                                                        renderDropdown: (
                                                            <div className="flex items-center justify-between w-full">
                                                                <span className="font-medium text-xs truncate">{b.name || 'Sin nombre'}</span>
                                                                {b.finalizedAt && <span className="text-[9px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-zinc-500/20 text-zinc-500 ml-2">Archivado</span>}
                                                            </div>
                                                        )
                                                    }))} 
                                                />
                                                
                                                {item.batchId && (
                                                    <div className="animate-in slide-in-from-top-2">
                                                        <CustomSelect 
                                                            darkMode={darkMode} 
                                                            label="Artículo Vendido" 
                                                            value={item.itemId} 
                                                            onChange={e => updateSaleItem(item.id, 'itemId', e.target.value)} 
                                                            options={(batches.find(b => b.id === item.batchId)?.items || []).map(bItem => ({
                                                                value: bItem.id, 
                                                                label: `${bItem.product || 'Desconocido'} - ${bItem.variant || ''} (${bItem.currentStock || 0})`, 
                                                                disabled: (bItem.currentStock || 0) <= 0,
                                                                renderDropdown: (
                                                                    <div className="flex flex-col w-full gap-0.5">
                                                                        <div className="flex justify-between items-center">
                                                                            <span className={`font-semibold text-xs truncate ${item.itemId === bItem.id ? 'text-indigo-400' : ''}`}>{bItem.product || 'Desconocido'}</span>
                                                                            <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase whitespace-nowrap ml-2 ${(bItem.currentStock || 0) > 0 ? 'bg-emerald-500/10 text-emerald-500' : 'bg-red-500/10 text-red-500'}`}>
                                                                                Disp: {bItem.currentStock || 0}
                                                                            </span>
                                                                        </div>
                                                                        {bItem.variant && <span className="text-[10px] opacity-60 leading-tight">{bItem.variant}</span>}
                                                                    </div>
                                                                )
                                                            }))} 
                                                        />
                                                    </div>
                                                )}

                                                <div className="grid grid-cols-2 gap-3">
                                                    <Input darkMode={darkMode} label="Cantidad" type="number" value={item.quantity} onChange={e => updateSaleItem(item.id, 'quantity', e.target.value)} />
                                                    <Input darkMode={darkMode} label="Precio Un." type="text" inputMode="decimal" placeholder="$, 'falla' o 'robo'" symbol="$" value={item.unitPrice} onChange={e => updateSaleItem(item.id, 'unitPrice', e.target.value)} />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                    
                                    <Button darkMode={darkMode} onClick={addSaleItem} variant="outline" className="w-full text-xs h-9 border-dashed"><Plus size={14}/> Sumar otro producto</Button>
                                </div>

                                <hr className={`border-dashed ${darkMode ? 'border-[#1D1D1D]' : 'border-zinc-200'}`} />

                                {(saleGeneral.accountingType || 'Normal') !== 'Neutro' && (
                                  <div className={`p-3 rounded-lg border grid grid-cols-2 gap-3 ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
                                      <Input darkMode={darkMode} label="Costo Envío" type="number" symbol="$" value={saleGeneral.shippingCost} onChange={e => setSaleGeneral({...saleGeneral, shippingCost: e.target.value})} />
                                      <Input darkMode={darkMode} label="Cobro Envío" type="number" symbol="$" value={saleGeneral.shippingPrice} onChange={e => setSaleGeneral({...saleGeneral, shippingPrice: e.target.value})} />
                                  </div>
                                )}

                                <Button darkMode={darkMode} onClick={handleAddSale} className="w-full mt-4 h-12 text-base shadow-lg shadow-indigo-600/30">
                                  {(saleGeneral.accountingType || 'Normal') === 'Neutro' ? 'Registrar Neutro' : 'Procesar Venta'}
                                </Button>
                            </div>
                        </Card>
                    </div>
                </div>

                {/* Columna Derecha: Historial Agrupado */}
                <div className="lg:col-span-8">
                  <Card darkMode={darkMode} className="h-full flex flex-col p-0 overflow-hidden border-zinc-200 dark:border-[#1D1D1D]">
                    <div className={`p-4 border-b flex flex-col sm:flex-row justify-between gap-4 sm:items-center ${darkMode ? 'bg-[#161616] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                        <div className="flex flex-col">
                            <h3 className="font-bold text-base flex-shrink-0">Libro de Ventas</h3>
                            <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                              Mostrando {Math.min(visibleGroupedSales.length, groupedSales.length)} de {groupedSales.length} registros
                              {!salesSearchHistorico && <span className="ml-1">(últimos ~2 meses — tildá "Todo el historial" para buscar más atrás)</span>}
                            </span>
                        </div>
                        <div className="flex gap-2 w-full sm:w-auto">
                            <div className="flex-1 sm:w-64">
                                <Input
                                  darkMode={darkMode}
                                  type="search"
                                  placeholder="Buscar producto, sabor, precio, vendedor, origen..."
                                  value={salesSearch}
                                  onChange={(e) => setSalesSearch(e.target.value)}
                                />
                            </div>
                            <label className={`flex items-center gap-1.5 px-2 rounded-lg text-[11px] font-bold flex-shrink-0 cursor-pointer select-none ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`} title="Trae también las ventas de hace más de ~2 meses (puede tardar un instante la primera vez)">
                                <input type="checkbox" checked={salesSearchHistorico} onChange={(e) => setSalesSearchHistorico(e.target.checked)} />
                                Todo el historial
                            </label>
                            <Button darkMode={darkMode} onClick={handleExportSales} variant="outline" className="h-10 px-3 flex-shrink-0" title="Exportar CSV"><Download size={16}/></Button>
                        </div>
                    </div>

                    {/* Filtro por medio de pago: ver solo las ventas de un alias/efectivo puntual */}
                    <div className={`px-4 py-3 border-b flex items-center gap-1.5 flex-wrap ${darkMode ? 'bg-[#121212] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mr-1">Medio de pago:</span>
                        {[
                          { key: 'TODOS', label: 'Todos' },
                          { key: 'alias1', label: 'Alias 1' },
                          { key: 'alias2', label: 'Alias 2' },
                          { key: 'alias3', label: 'Alias 3' },
                          { key: 'alias4', label: 'Alias 4' },
                          { key: 'efectivo', label: 'Efectivo' },
                          { key: 'SIN_ESPECIFICAR', label: 'Sin especificar' },
                        ].map(f => (
                          <button key={f.key} onClick={() => setSalesMedioPagoFilter(f.key)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                              salesMedioPagoFilter === f.key
                                ? (darkMode ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/40' : 'bg-indigo-50 text-indigo-700 border-indigo-300')
                                : (darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600')
                            }`}>
                            {f.label}
                          </button>
                        ))}
                    </div>

                    <div className={`px-4 py-3 border-b flex items-center gap-1.5 flex-wrap ${darkMode ? 'bg-[#121212] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
                        <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mr-1">Ordenar:</span>
                        {[
                          { key: 'date', label: 'Fecha de venta' },
                          { key: 'createdAt', label: 'Orden de carga' },
                        ].map(o => {
                          const activo = salesSort.key === o.key;
                          return (
                            <button key={o.key} onClick={() => elegirOrdenVentas(o.key)}
                              title={activo ? 'Tocá de nuevo para invertir el orden' : undefined}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                                activo
                                  ? (darkMode ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/40' : 'bg-indigo-50 text-indigo-700 border-indigo-300')
                                  : (darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600')
                              }`}>
                              {o.label}{activo ? (salesSort.direction === 'desc' ? ' · más nuevas ↓' : ' · más viejas ↑') : ''}
                            </button>
                          );
                        })}
                    </div>

                    {selectedSalesSummary.salesCount > 0 && (
                      <div className={`px-4 py-3 border-b flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${darkMode ? 'bg-red-500/10 border-red-500/20' : 'bg-red-50 border-red-100'}`}>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                          <span className={`px-2.5 py-1 rounded-lg ${darkMode ? 'bg-red-500/15 text-red-300' : 'bg-white text-red-700 border border-red-100'}`}>
                            {selectedSalesSummary.salesCount} registro(s) seleccionado(s)
                          </span>
                          <span className={`px-2.5 py-1 rounded-lg ${darkMode ? 'bg-black/25 text-zinc-300' : 'bg-white text-zinc-700 border border-red-100'}`}>
                            {selectedSalesSummary.productsCount} producto(s) / unidad(es)
                          </span>
                          <span className={`px-2.5 py-1 rounded-lg ${darkMode ? 'bg-black/25 text-zinc-300' : 'bg-white text-zinc-700 border border-red-100'}`}>
                            {selectedSalesSummary.linesCount} línea(s)
                          </span>
                          <span className={`px-2.5 py-1 rounded-lg ${darkMode ? 'bg-black/25 text-zinc-300' : 'bg-white text-zinc-700 border border-red-100'}`}>
                            Total: {formatMoney(selectedSalesSummary.revenue)}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Button darkMode={darkMode} onClick={clearSelectedSales} variant="outline" className="h-9 text-xs">Limpiar</Button>
                          <Button darkMode={darkMode} onClick={handleDeleteSelectedSales} variant="danger" className="h-9 text-xs">
                            <Trash2 size={14}/> Borrar seleccionadas
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="overflow-x-auto flex-1 h-[700px] custom-scrollbar">
                      <table className="w-full text-left text-sm border-collapse">
                          <thead className={`sticky top-0 z-10 text-xs font-semibold ${darkMode ? 'bg-[#0E0E0E] text-zinc-400 border-b border-[#1D1D1D] shadow-sm' : 'bg-zinc-50 text-zinc-500 border-b border-zinc-200 shadow-sm'}`}>
                              <tr>
                                <th className="px-4 py-3 w-10">
                                  <input
                                    type="checkbox"
                                    checked={allVisibleSalesSelected}
                                    onChange={toggleAllVisibleSalesSelection}
                                    disabled={groupedSales.length === 0}
                                    title={allVisibleSalesSelected ? 'Deseleccionar ventas visibles' : 'Seleccionar ventas visibles'}
                                    className="w-4 h-4 accent-indigo-600 cursor-pointer disabled:opacity-30"
                                  />
                                </th>
                                <th className="px-4 py-3 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors" onClick={() => elegirOrdenVentas('date')}>
                                  <div className="flex items-center gap-1">Fecha <span className="opacity-50">{salesSort.key === 'date' ? (salesSort.direction === 'asc' ? '↑' : '↓') : '↕'}</span></div>
                                </th>
                                <th className="px-4 py-3 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors" onClick={() => toggleSort('productName')}>
                                  <div className="flex items-center gap-1">Operación <span className="opacity-50">{salesSort.key === 'productName' ? (salesSort.direction === 'asc' ? '↑' : '↓') : '↕'}</span></div>
                                </th>
                                <th className="px-4 py-3 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-emerald-500" onClick={() => toggleSort('profit')}>
                                  <div className="flex items-center gap-1">Neto <span className="opacity-50">{salesSort.key === 'profit' ? (salesSort.direction === 'asc' ? '↑' : '↓') : '↕'}</span></div>
                                </th>
                                <th className="px-4 py-3 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors" onClick={() => toggleSort('totalSaleRaw')}>
                                  <div className="flex items-center gap-1">Total Fac. <span className="opacity-50">{salesSort.key === 'totalSaleRaw' ? (salesSort.direction === 'asc' ? '↑' : '↓') : '↕'}</span></div>
                                </th>
                                <th className="px-4 py-3 text-sky-500" title="Plata que entró en total: producto cobrado + envío cobrado al cliente">
                                  <div className="flex items-center gap-1">Ingresado</div>
                                </th>
                                <th className="px-4 py-3"></th>
                              </tr>
                          </thead>
                          <tbody className={`divide-y ${darkMode ? 'divide-zinc-800/80' : 'divide-zinc-100'}`}>
                            {groupedSales.length === 0 && <tr><td colSpan="7" className="p-8 text-center text-sm font-medium opacity-50 italic">No se encontraron ventas con esos filtros.</td></tr>}
                            {visibleGroupedSales.map(group => {
                              const { shipCost, shipProfit, shipCharge, productRevenue, cashIn } = getGroupShipping(group);
                              return (
                              <React.Fragment key={group.ticketId}>
                                <tr className={`transition-colors group ${selectedSaleTickets[group.ticketId] ? (darkMode ? 'bg-indigo-500/10 hover:bg-indigo-500/15' : 'bg-indigo-50 hover:bg-indigo-100/70') : (darkMode ? 'hover:bg-[#161616]' : 'hover:bg-zinc-50')}`}>
                                  <td className="px-4 py-3 align-top pt-4">
                                    <input
                                      type="checkbox"
                                      checked={!!selectedSaleTickets[group.ticketId]}
                                      onChange={() => toggleSaleTicketSelection(group.ticketId)}
                                      className="w-4 h-4 accent-indigo-600 cursor-pointer"
                                      title="Seleccionar venta"
                                    />
                                  </td>
                                  <td className={`px-4 py-3 text-xs font-medium whitespace-nowrap align-top pt-4 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                      {safeDateStr(group.date, {month:'short', day:'numeric'})}
                                      {safeTimeStr(group.createdAt) && <span className="opacity-60"> · {safeTimeStr(group.createdAt)}</span>}
                                      {/* ETIQUETAS VISUALES */}
                                      <div className="flex flex-col gap-1 mt-1.5 items-start">
                                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200 text-zinc-700'}`}>👤 {group.seller}</span>
                                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-100 text-emerald-700'}`}>💳 {PAYMENT_METHOD_LABELS[group.medioPago] || 'Sin especificar'}</span>
                                          {group.isNeutral && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-100 text-indigo-700'}`}>Neutro</span>}
                                          {group.isFalla && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-red-500/10 text-red-400' : 'bg-red-100 text-red-700'}`} title={`${formatMoney(group.failedValue)} perdidos`}>⚠ Falla</span>}
                                          {group.isRobo && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-orange-500/10 text-orange-400' : 'bg-orange-100 text-orange-700'}`} title={`${formatMoney(group.stolenValue)} perdidos`}>🚨 Robo</span>}
                                          {shipProfit !== 0 && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-sky-500/10 text-sky-400' : 'bg-sky-100 text-sky-700'}`} title={`Ganancia por envío: ${formatMoney(shipProfit)}`}>🚚 Envío</span>}
                                          {(isNewClientStatus(group.isNewClient) || group.isNewClient === 'Revendedor' || group.isNewClient === 'Clientes - Publicidad' || group.isNewClient === 'Dropdeal') && (
                                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                              group.isNewClient === 'Revendedor'
                                                ? (darkMode ? 'bg-violet-500/10 text-violet-400' : 'bg-violet-100 text-violet-700')
                                                : group.isNewClient === 'Clientes - Publicidad'
                                                ? (darkMode ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-100 text-blue-700')
                                                : group.isNewClient === 'Dropdeal'
                                                ? (darkMode ? 'bg-fuchsia-500/10 text-fuchsia-400' : 'bg-fuchsia-100 text-fuchsia-700')
                                                : (darkMode ? 'bg-amber-500/10 text-amber-400' : 'bg-amber-100 text-amber-600')
                                            }`}>{getClientStatusLabel(group.isNewClient)}</span>
                                          )}
                                          {group.isReseller && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-100 text-indigo-600'}`}>Revendedor</span>}
                                      </div>
                                  </td>
                                  <td className="px-4 py-3">
                                      <div className="flex flex-col gap-2 mt-1">
                                          {group.items.map((item, idx) => (
                                              <div key={idx} className="flex flex-col">
                                                  <div className="font-semibold text-sm">
                                                      {item.quantity || 0}x {item.productName || 'Sin nombre'} <span className="font-normal opacity-70 ml-1">{item.variant || ''}</span>
                                                      {item.isNeutral && <span className={`ml-2 px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${darkMode ? 'bg-indigo-500/10 text-indigo-400' : 'bg-indigo-50 text-indigo-700'}`}>Neutro</span>}
                                                  </div>
                                                  <div className={`text-[10px] font-medium mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>Lote: {item.batchName || 'S/N'}{item.neutralReason ? ` · ${item.neutralReason}` : ''}</div>
                                              </div>
                                          ))}
                                      </div>
                                  </td>
                                  <td className="px-4 py-3 font-medium text-emerald-500 text-sm align-top pt-4">{formatMoney(group.totalProfit)}</td>
                                  <td className="px-4 py-3 font-bold font-mono tracking-tight align-top pt-4">{formatMoney(group.totalSaleRaw)}</td>
                                  <td className="px-4 py-3 font-bold font-mono tracking-tight align-top pt-4 text-sky-500" title={shipCharge !== 0 ? `Producto: ${formatMoney(productRevenue)} · Envío cobrado: ${formatMoney(shipCharge)}` : 'Sin envío cobrado'}>{formatMoney(cashIn)}</td>
                                  <td className="px-4 py-3 text-right align-top pt-3">
                                      <div className="flex items-center justify-end gap-1">
                                        <button onClick={() => setExpandedSaleTicket(expandedSaleTicket === group.ticketId ? null : group.ticketId)}
                                          className={`flex items-center gap-1 text-[10px] font-bold px-2 py-1.5 rounded-lg transition-all ${darkMode ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06]' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}>
                                          {expandedSaleTicket === group.ticketId ? 'Ver menos' : 'Ver más'}
                                          {expandedSaleTicket === group.ticketId ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
                                        </button>
                                        <button onClick={() => handleDeleteTicket(group)} className={`p-2 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:bg-red-500/10 hover:text-red-400' : 'text-zinc-400 hover:bg-red-50 hover:text-red-600'}`}><Trash2 size={16} /></button>
                                      </div>
                                  </td>
                                </tr>
                                {expandedSaleTicket === group.ticketId && (
                                    <tr className={darkMode ? 'bg-black/20' : 'bg-zinc-50'}>
                                      <td></td>
                                      <td colSpan={6} className="px-4 pb-4 pt-1">
                                        <div className={`rounded-xl border divide-y ${darkMode ? 'border-white/[0.07] divide-zinc-800' : 'border-zinc-200 divide-zinc-100'}`}>
                                          {group.items.map((item, idx) => (
                                            <div key={idx} className="flex justify-between items-center p-3">
                                              <div>
                                                <div className="text-sm font-semibold">{item.productName}{item.variant ? ` · ${item.variant}` : ''}</div>
                                                <div className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{item.quantity || 0} un. · {formatMoney(item.unitPrice)} c/u · Lote {item.batchName || 'S/N'}</div>
                                              </div>
                                              <div className="text-sm font-bold">{formatMoney((item.unitPrice || 0) * (item.quantity || 0))}</div>
                                            </div>
                                          ))}
                                          {shipProfit !== 0 || shipCost !== 0 ? (
                                            <div className={`flex justify-between items-center p-3 ${darkMode ? 'bg-sky-500/[0.05]' : 'bg-sky-50/60'}`}>
                                              <div className="flex items-center gap-2">
                                                <Truck size={14} className="text-sky-400"/>
                                                <div>
                                                  <div className="text-xs font-bold uppercase tracking-widest text-sky-400">Ganancia por envío</div>
                                                  <div className={`text-[11px] ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Cobrado {formatMoney(shipCharge)} · Costo {formatMoney(shipCost)}</div>
                                                </div>
                                              </div>
                                              <div className="flex items-center gap-3">
                                                <span className="text-sm font-black text-sky-400">+{formatMoney(shipProfit)}</span>
                                                <button onClick={() => handleRemoveShippingProfit(group)}
                                                  title="Borrar solo la ganancia por envío (no borra el producto vendido)"
                                                  className={`flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg border transition-all ${darkMode ? 'border-red-500/30 text-red-400 hover:bg-red-500/10' : 'border-red-200 text-red-600 hover:bg-red-50'}`}>
                                                  <Trash2 size={12}/> Quitar envío
                                                </button>
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="p-3 text-xs text-center opacity-50">Esta venta no tiene envío cargado.</div>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                )}
                              </React.Fragment>
                              );
                            })}
                          </tbody>
                      </table>

                      {hasMoreGroupedSales && (
                        <div className={`sticky bottom-0 p-3 border-t text-center ${darkMode ? 'bg-[#0E0E0E]/95 border-[#1D1D1D]' : 'bg-white/95 border-zinc-200'} backdrop-blur`}>
                          <Button
                            darkMode={darkMode}
                            variant="outline"
                            onClick={() => setSalesDisplayLimit(prev => prev + 120)}
                            className="h-9 text-xs"
                          >
                            Mostrar 120 registros más ({groupedSales.length - visibleGroupedSales.length} restantes)
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>


                </div>
              </div>
            )}

            {/* --- PESTAÑA MAYORISTA --- */}
            {activeTab === 'wholesale' && (
              <div className="space-y-6 animate-in fade-in duration-300">
                <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div>
                    {/* Sin <h2> acá — el título "Mayorista" ya lo pone el header general de arriba
                        (mismo que en todas las pestañas), repetirlo quedaba dos veces. */}
                    <p className={`text-sm ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                      Clientes revendedores, compras acumuladas y ventas. Los detalles quedan cerrados para que no se haga infinito.
                    </p>
                  </div>
                  <div className={`rounded-xl border px-4 py-3 text-xs font-semibold ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D] text-zinc-400' : 'bg-indigo-50 border-indigo-100 text-indigo-700'}`}>
                    Tip: cargá el nombre del cliente en ventas mayoristas para que aparezca ordenado.
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
                  <PremiumMetricCard darkMode={darkMode} title="Clientes" value={wholesaleData.activeClients} subtitle="Con compras registradas" />
                  <PremiumMetricCard darkMode={darkMode} title="Pedidos" value={wholesaleData.orders} subtitle={`${wholesaleData.totalUnits} unidades`} />
                  <PremiumMetricCard darkMode={darkMode} title="Productos Vendidos" value={wholesaleData.totalUnits} subtitle="Unidades totales" />
                  <PremiumMetricCard darkMode={darkMode} title="Facturación" value={formatMoney(wholesaleData.totalRevenue)} subtitle="Total vendido" />
                  <PremiumMetricCard darkMode={darkMode} title="Ganancia" value={formatMoney(wholesaleData.totalProfit)} subtitle={`Margen ${wholesaleData.marginPct.toFixed(1)}%`} />
                  <PremiumMetricCard darkMode={darkMode} title="Ticket prom." value={formatMoney(wholesaleData.avgTicketGlobal)} subtitle="Por pedido" />
                </div>

                {wholesaleData.clients.length === 0 ? (
                  <Card darkMode={darkMode} className="p-12 text-center">
                    <Users size={42} className="mx-auto mb-4 opacity-40"/>
                    <p className="text-sm font-medium opacity-60">Todavía no hay ventas mayoristas registradas.</p>
                    <p className={`text-xs mt-2 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Las ventas aparecen acá cuando tienen Tipo: Revendedor.</p>
                  </Card>
                ) : (
                  <>
                    {/* Distribuciones, mismo componente y estilo que Inicio/Lotes */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      <div className={`rounded-2xl overflow-hidden ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                        <h3 className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 px-5 pt-5">Medios de pago</h3>
                        <ModernDistribution data={wholesaleData.paymentDistribution} colors={['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#3b82f6']} darkMode={darkMode} />
                      </div>
                      <div className={`rounded-2xl overflow-hidden ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                        <h3 className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 px-5 pt-5">Vendedores</h3>
                        <ModernDistribution data={wholesaleData.sellerDistribution} colors={['#a855f7', '#14b8a6', '#f43f5e', '#6366f1', '#84cc16']} darkMode={darkMode} />
                      </div>
                    </div>

                    {/* Búsqueda + orden del listado de clientes */}
                    <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                      <div className="flex-1">
                        <Input darkMode={darkMode} type="search" placeholder="Buscar cliente por nombre..." value={wholesaleSearch} onChange={e => setWholesaleSearch(e.target.value)} />
                      </div>
                      <div className="w-full sm:w-60">
                        <Select darkMode={darkMode} value={wholesaleSort} onChange={e => setWholesaleSort(e.target.value)}
                          options={[
                            { value: 'revenue', label: 'Orden: más facturación' },
                            { value: 'units', label: 'Orden: más unidades' },
                            { value: 'lastDate', label: 'Orden: compra más reciente' },
                            { value: 'name', label: 'Orden: nombre (A-Z)' },
                          ]} />
                      </div>
                    </div>

                    <div className="space-y-4 max-w-5xl">
                      {visibleWholesaleClients.length === 0 ? (
                        <Card darkMode={darkMode} className="p-10 text-center">
                          <Search size={32} className="mx-auto mb-3 opacity-40"/>
                          <p className="text-sm font-medium opacity-60">Ningún cliente coincide con "{wholesaleSearch}".</p>
                        </Card>
                      ) : visibleWholesaleClients.map(client => {
                      const isOpen = expandedWholesaleClient === client.name;
                      const rank = wholesaleData.clients.indexOf(client); // ranking real (por facturación), no el de la vista ordenada/filtrada
                      return (
                        <Card key={client.name} darkMode={darkMode} className="p-0 overflow-hidden">
                          <div className={`p-5 border-b ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                              <div className="flex items-start gap-4 min-w-0 xl:w-64 xl:shrink-0">
                                <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${darkMode ? 'bg-indigo-500/10 text-indigo-300' : 'bg-indigo-100 text-indigo-700'}`}>
                                  {rank === 0 ? <Award size={21} className="text-amber-400"/> : <UserCircle size={23}/>}
                                </div>
                                <div className="min-w-0">
                                  <h3 className="font-black text-lg truncate">{client.name}</h3>
                                  <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                    {client.orders} pedido(s) · {client.units} unidad(es) · {client.daysSinceLastOrder != null ? `hace ${client.daysSinceLastOrder}d` : 'sin fecha'}
                                  </p>
                                  <p className={`text-[10px] mt-0.5 ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                    {client.sharePct.toFixed(1)}% del total mayorista{client.avgDaysBetween != null && <> · pide cada ~{Math.round(client.avgDaysBetween)}d</>}
                                  </p>
                                  <div className="flex flex-wrap gap-1.5 mt-2">
                                    {client.topSeller && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200 text-zinc-700'}`}>👤 {client.topSeller}</span>}
                                    {client.topPayment && <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-100 text-emerald-700'}`}>💳 {client.topPayment}</span>}
                                  </div>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs w-full">
                                <div className={`rounded-xl p-3 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Compró</p>
                                  <p className="font-black text-emerald-500">{formatMoney(client.revenue)}</p>
                                </div>
                                <div className={`rounded-xl p-3 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Ganancia</p>
                                  <p className="font-black">{formatMoney(client.profit)}</p>
                                </div>
                                <div className={`rounded-xl p-3 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Ticket prom.</p>
                                  <p className="font-black">{formatMoney(client.avgTicket)}</p>
                                </div>
                                <div className={`rounded-xl p-3 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Unidades</p>
                                  <p className="font-black">{client.units}</p>
                                </div>
                              </div>

                              {client.trend.length >= 2 && (
                                <div className={`hidden xl:block xl:w-28 shrink-0 rounded-xl px-2.5 pt-2 pb-1 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-zinc-50'}`}>
                                  <p className="text-[9px] font-bold uppercase tracking-wider opacity-50">Tendencia</p>
                                  <MiniLineChart data={client.trend} formatter={formatMoney} showArea />
                                </div>
                              )}

                              <div className="flex flex-col sm:flex-row xl:flex-col gap-2 xl:w-40">
                                <Button
                                  darkMode={darkMode}
                                  onClick={() => setExpandedWholesaleClient(isOpen ? null : client.name)}
                                  variant="outline"
                                  className="h-9 text-xs justify-center"
                                >
                                  {isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
                                  {isOpen ? 'Ocultar detalle' : 'Ver detalle'}
                                </Button>
                                <Button darkMode={darkMode} onClick={() => handleDeleteWholesaleClient(client)} variant="outline" className="h-9 text-xs justify-center text-red-500 border-red-500/30 hover:bg-red-500/10">
                                  <Trash2 size={13}/> Borrar cliente
                                </Button>
                              </div>
                            </div>
                          </div>

                          {isOpen && (
                            <div className={`p-5 space-y-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-zinc-50'}`}>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                <div>
                                  <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-1">Cliente desde</p>
                                  <p className="font-bold">{client.firstDate ? safeDateStr(client.firstDate, {month:'short', day:'numeric', year:'numeric'}) : '—'}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-1">Frecuencia</p>
                                  <p className="font-bold">{client.avgDaysBetween != null ? `Cada ~${Math.round(client.avgDaysBetween)} días` : 'Un solo pedido'}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-1">Vendedor principal</p>
                                  <p className="font-bold">{client.topSeller || '—'}</p>
                                </div>
                                <div>
                                  <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-1">Ganancia por envío</p>
                                  <p className={`font-bold ${client.shippingProfit > 0 ? 'text-emerald-500' : ''}`}>{formatMoney(client.shippingProfit)}</p>
                                </div>
                              </div>

                              <div>
                                <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-2">Productos (por unidades)</p>
                                {client.topProducts.length === 0 ? (
                                  <span className="text-xs opacity-50">Sin productos para mostrar.</span>
                                ) : (() => {
                                  const maxQty = Math.max(...client.topProducts.map(p => p.quantity), 1);
                                  return (
                                    <div className={`rounded-2xl p-4 space-y-3 ${darkMode ? 'bg-[#0B0B0B]' : 'bg-white border border-zinc-200'}`}>
                                      {client.topProducts.map(p => (
                                        <div key={p.name} className="flex flex-col gap-1.5">
                                          <div className="flex items-center justify-between gap-3 text-sm">
                                            <span className={`font-bold ${darkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>{p.name}</span>
                                            <span className="font-black shrink-0">{p.quantity}u</span>
                                          </div>
                                          <div className={`h-1.5 rounded-full overflow-hidden ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                                            <div className="h-full rounded-full" style={{ width: `${(p.quantity / maxQty) * 100}%`, background: '#1e3a8a' }} />
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  );
                                })()}
                              </div>

                              <div>
                                <p className="text-[10px] font-black uppercase tracking-wider opacity-50 mb-2">Ventas del cliente</p>
                                <div className="space-y-2 max-h-[420px] overflow-y-auto custom-scrollbar pr-1">
                                  {client.orderGroups.map(order => {
                                    const orderKey = `${client.name}::${order.ticketId}`;
                                    const isOrderOpen = expandedWholesaleOrder === orderKey;
                                    return (
                                    <div key={order.ticketId} className={`rounded-2xl border p-4 ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                                        <div className="min-w-0">
                                          <p className="text-sm font-black">{safeDateStr(order.date, {month:'short', day:'numeric', year:'numeric'})}</p>
                                          <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                            {order.quantity} unidad(es) · {order.originalSales.length} línea(s) · {formatMoney(order.totalSaleRaw)}
                                          </p>
                                          <div className="flex flex-wrap gap-1.5 mt-2">
                                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-200 text-zinc-700'}`}>👤 {order.seller}</span>
                                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-100 text-emerald-700'}`}>💳 {PAYMENT_METHOD_LABELS[order.medioPago] || 'Sin especificar'}</span>
                                            {order.shippingProfit !== 0 && (
                                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${darkMode ? 'bg-sky-500/10 text-sky-400' : 'bg-sky-100 text-sky-700'}`} title={`Ganancia por envío: ${formatMoney(order.shippingProfit)}`}>🚚 Envío</span>
                                            )}
                                          </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                          <Button darkMode={darkMode} onClick={() => setExpandedWholesaleOrder(isOrderOpen ? null : orderKey)} variant="outline" className="h-8 text-xs">
                                            {isOrderOpen ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
                                            {isOrderOpen ? 'Ocultar' : 'Ver detalle'}
                                          </Button>
                                          <Button darkMode={darkMode} onClick={() => handleDeleteWholesaleOrder(order)} variant="outline" className="h-8 text-xs text-red-500 border-red-500/30 hover:bg-red-500/10">
                                            <Trash2 size={13}/> Borrar venta
                                          </Button>
                                        </div>
                                      </div>

                                      {isOrderOpen && (
                                        <div className={`mt-3 pt-3 border-t space-y-1.5 ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
                                          {/* Línea por línea (no agrupado por nombre como el resumen de arriba) para
                                              poder borrar UNA sola si se cargó mal, sin tocar el resto del pedido. */}
                                          {order.originalSales.map(sale => (
                                            <div key={sale.id} className="flex items-center justify-between gap-3 text-xs">
                                              <span className={darkMode ? 'text-zinc-300' : 'text-zinc-700'}>
                                                {sale.productName}{sale.variant ? ` · ${sale.variant}` : ''}
                                              </span>
                                              <div className="flex items-center gap-2 shrink-0">
                                                <span className="font-bold">{sale.quantity}u · {formatMoney(sale.totalSaleRaw || 0)}</span>
                                                <button onClick={() => handleDeleteWholesaleProductLine(order, sale)} title="Borrar este producto de la venta"
                                                  className={`p-1 rounded-md transition-colors ${darkMode ? 'text-zinc-600 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-500 hover:bg-red-50'}`}>
                                                  <Trash2 size={12}/>
                                                </button>
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                        </Card>
                      );
                    })}
                    </div>
                  </>
                )}
              </div>
            )}



            {/* --- PESTAÑA LOTES (CON EDICIÓN DE LOTE) --- */}
            {activeTab === 'batches' && (
              <div className="space-y-6 animate-in fade-in duration-300">
                <Card darkMode={darkMode} className="p-0 overflow-hidden">
                  <div className={`p-5 border-b flex flex-col md:flex-row justify-between md:items-center gap-4 ${darkMode ? 'bg-[#161616] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                      <div>
                          <h2 className="text-xl font-bold mb-1">Inventario de Lotes</h2>
                          <p className={`text-sm ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Administra tus importaciones y catálogos de productos.</p>
                      </div>
                      <div className="flex flex-wrap gap-3 items-end w-full md:w-auto">
                        <div className="flex-1 md:w-56"><Input darkMode={darkMode} placeholder="Nombre del nuevo lote..." value={newBatchName} onChange={e => setNewBatchName(e.target.value)} /></div>
                        <div className="w-full sm:w-40">
                          <Select darkMode={darkMode} label="Cuenta de compra" value={newBatchAccount} onChange={e => setNewBatchAccount(e.target.value)}
                            options={[{ value: '', label: '-- Elegir cuenta --' }, ...['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD', 'SIN_CUENTA'].map(acc => ({ value: acc, label: accountLabel(acc) }))]} />
                        </div>
                        <div className="w-full sm:w-40">
                          <Select darkMode={darkMode} label="Categoría" value={newBatchCategory} onChange={e => setNewBatchCategory(e.target.value)}
                            options={[{ value: '', label: 'Sin categoría' }, ...BATCH_CATEGORIES.map(cat => ({ value: cat, label: cat }))]} />
                        </div>
                        <label className={`flex items-center gap-2 text-xs font-medium cursor-pointer select-none pb-2 ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                          <input
                            type="checkbox"
                            checked={newBatchSkipExpense}
                            onChange={e => setNewBatchSkipExpense(e.target.checked)}
                            className="w-4 h-4 accent-indigo-600 cursor-pointer"
                          />
                          No registrar como gasto en la billetera
                        </label>
                        <Button darkMode={darkMode} onClick={handleCreateBatch} className="shrink-0"><Plus size={16}/> Crear Lote</Button>
                      </div>
                  </div>
                  <div className={`px-5 py-3 flex flex-wrap justify-between items-center gap-2 bg-zinc-50 dark:bg-[#0B0B0B]`}>
                      <button onClick={() => setVerTodosLotes(v => !v)}
                        className={`h-9 px-3.5 rounded-lg text-sm font-semibold border transition-colors ${verTodosLotes
                          ? (darkMode ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300' : 'bg-indigo-50 border-indigo-300 text-indigo-700')
                          : (darkMode ? 'border-white/[0.1] text-zinc-300 hover:bg-white/[0.05]' : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100')}`}>
                        {verTodosLotes
                          ? 'Ver solo activos'
                          : `Ver todos los lotes (${batches.filter(b => b.finalizedAt).length} terminados)`}
                      </button>
                      <div className="flex flex-wrap gap-2">
                      <Button darkMode={darkMode} onClick={() => copyAllBatchesToClipboard(true)} variant="outline" className="h-9"><Copy size={14}/> Copiar activos</Button>
                      <Button darkMode={darkMode} onClick={() => copyAllBatchesToClipboard(false)} variant="outline" className="h-9"><Copy size={14}/> Copiar todos</Button>
                      <Button darkMode={darkMode} onClick={handleExportBatches} variant="outline" className="h-9"><Download size={14}/> Bajar CSV Completo</Button>
                      </div>
                  </div>
                </Card>

                <div className="grid grid-cols-1 gap-4">
                  {!verTodosLotes && batches.every(b => b.finalizedAt) && (
                    <div className={`rounded-2xl border-2 border-dashed p-8 text-center text-sm font-medium ${darkMode ? 'border-white/[0.08] text-zinc-500' : 'border-zinc-200 text-zinc-500'}`}>
                      No hay lotes activos. Tocá "Ver todos los lotes" para ver los terminados.
                    </div>
                  )}
                  {(verTodosLotes ? batches : batches.filter(b => !b.finalizedAt)).map((b) => (
                    <Card key={b.id} darkMode={darkMode} className={`p-0 overflow-hidden transition-all duration-300 group ${expandedBatchId === b.id ? 'ring-2 ring-indigo-500/50 border-transparent' : ''}`}>
                      <div className={`p-5 flex justify-between items-center cursor-pointer transition-colors ${darkMode ? 'hover:bg-[#161616]' : 'hover:bg-zinc-50'}`} onClick={() => setExpandedBatchId(expandedBatchId === b.id ? null : b.id)}>
                        <div className="flex items-center gap-4">
                            <div className={`w-12 h-12 flex items-center justify-center rounded-xl ${b.finalizedAt ? (darkMode ? 'bg-emerald-500/10 text-emerald-500' : 'bg-emerald-100 text-emerald-600') : (darkMode ? 'bg-indigo-500/10 text-indigo-500' : 'bg-indigo-100 text-indigo-600')}`}>
                                <FolderOpen size={24} strokeWidth={2} />
                            </div>
                            
                            {/* LÓGICA AGREGADA: EDICIÓN DE NOMBRE DE LOTE */}
                            <div>
                                {editingBatchId === b.id ? (
                                    <div className="flex items-center gap-2 mb-1" onClick={e => e.stopPropagation()}>
                                        <input
                                            autoFocus
                                            className={`px-2 py-1 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`}
                                            value={editingBatchName}
                                            onChange={(e) => setEditingBatchName(e.target.value)}
                                        />
                                        <select
                                            value={editingBatchAccount}
                                            onChange={(e) => setEditingBatchAccount(e.target.value)}
                                            className={`px-2 py-1 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`}
                                        >
                                            {['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD', 'SIN_CUENTA'].map(acc => (
                                                <option key={acc} value={acc}>{accountLabel(acc)}</option>
                                            ))}
                                        </select>
                                        <select
                                            value={editingBatchCategory}
                                            onChange={(e) => setEditingBatchCategory(e.target.value)}
                                            className={`px-2 py-1 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`}
                                        >
                                            <option value="">Sin categoría</option>
                                            {BATCH_CATEGORIES.map(cat => (
                                                <option key={cat} value={cat}>{cat}</option>
                                            ))}
                                        </select>
                                        <label className={`flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none whitespace-nowrap ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                                            <input
                                                type="checkbox"
                                                checked={editingBatchSkipExpense}
                                                onChange={(e) => setEditingBatchSkipExpense(e.target.checked)}
                                                className="w-4 h-4 accent-indigo-600 cursor-pointer"
                                            />
                                            No registrar en ninguna billetera
                                        </label>
                                        <button onClick={() => handleSaveEditBatchName(b.id)} className={`p-1.5 rounded-lg ${darkMode ? 'bg-emerald-500/20 text-emerald-400' : 'bg-emerald-100 text-emerald-600'}`}><Save size={14}/></button>
                                        <button onClick={() => setEditingBatchId(null)} className={`p-1.5 rounded-lg ${darkMode ? 'bg-zinc-800 text-zinc-400' : 'bg-zinc-200 text-zinc-600'}`}><XCircle size={14}/></button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2">
                                        <h3 className={`font-bold text-base ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`}>{b.name || 'Sin nombre'}</h3>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setEditingBatchId(b.id); setEditingBatchName(b.name || ''); setEditingBatchAccount(b.account || 'LEMON'); setEditingBatchCategory(b.category || ''); setEditingBatchSkipExpense(b.skipExpense || false); }}
                                            className={`opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity p-1 rounded-md ${darkMode ? 'hover:bg-zinc-800 text-zinc-400' : 'hover:bg-zinc-200 text-zinc-500'}`}
                                        >
                                            <Settings size={14}/>
                                        </button>
                                    </div>
                                )}

                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                                    <span className={`text-xs font-medium whitespace-nowrap ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{(b.items || []).length} Ítems</span>
                                    <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                    <span className={`text-xs font-bold whitespace-nowrap ${b.finalizedAt ? (darkMode ? 'text-zinc-500' : 'text-zinc-500') : (darkMode ? 'text-emerald-400' : 'text-emerald-600')}`}>{b.finalizedAt ? 'Archivado' : 'En Venta'}</span>
                                    {b.account && (<>
                                      <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-fuchsia-500/30 text-fuchsia-400' : 'border-fuchsia-200 text-fuchsia-600'}`}>{accountLabel(b.account)}</span>
                                    </>)}
                                    {b.category && (<>
                                      <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>{b.category}</span>
                                    </>)}
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                              onClick={(e) => { e.stopPropagation(); copyBatchToClipboard(b); }}
                              className={`hidden sm:flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors ${darkMode ? 'text-zinc-300 bg-[#0E0E0E] hover:bg-indigo-500/10 hover:text-indigo-400' : 'text-zinc-600 bg-zinc-100 hover:bg-indigo-50 hover:text-indigo-600'}`}
                              title="Copiar contenido del lote"
                            >
                              <Copy size={14}/> Copiar
                            </button>
                            <div className={`p-2 rounded-full transition-colors ${darkMode ? 'text-zinc-500 bg-[#0E0E0E]' : 'text-zinc-400 bg-zinc-100'}`}>
                                {expandedBatchId === b.id ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                            </div>
                        </div>
                      </div>
                      
                      {expandedBatchId === b.id && (
                        <div className={`border-t animate-in slide-in-from-top-2 ${darkMode ? 'border-[#1D1D1D] bg-[#0E0E0E]' : 'border-zinc-200 bg-zinc-50/50'}`}>
                          
                          <div className={`p-5 m-5 rounded-xl border border-dashed ${darkMode ? 'border-zinc-700 bg-[#161616]' : 'border-zinc-300 bg-white'}`}>
                            <h4 className={`text-xs font-bold uppercase tracking-wider mb-4 flex items-center gap-2 ${darkMode ? 'text-indigo-400' : 'text-indigo-600'}`}><Plus size={14}/> Agregar Mercadería</h4>
                            <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
                              <div className="col-span-2 md:col-span-3"><Input darkMode={darkMode} list="products-list" label="Producto" placeholder="Ej: Cherry Fuse" value={newItem.product} onChange={e => setNewItem({...newItem, product: e.target.value})} /></div>
                              <div className="col-span-2 md:col-span-3"><Input darkMode={darkMode} list="variants-list" label="Variante" placeholder="Ej: Blanco" value={newItem.variant} onChange={e => setNewItem({...newItem, variant: e.target.value})} /></div>
                              <div className="col-span-1 md:col-span-2"><Input darkMode={darkMode} label="Costo ($)" type="number" value={newItem.costArs} onChange={e => setNewItem({...newItem, costArs: e.target.value})} /></div>
                              <div className="col-span-1 md:col-span-1"><Input darkMode={darkMode} label="Cant." type="number" value={newItem.initialStock} onChange={e => setNewItem({...newItem, initialStock: e.target.value})} /></div>
                              <div className="col-span-1 md:col-span-1">
                                <Input
                                  darkMode={darkMode}
                                  label="Veces"
                                  type="number"
                                  value={newItem.repeatCount}
                                  onChange={e => setNewItem({...newItem, repeatCount: e.target.value})}
                                />
                              </div>
                              <div className="col-span-2 md:col-span-2">
                                <Button darkMode={darkMode} onClick={() => handleAddItemToBatch(b.id)} className="w-full">
                                  {parseInt(newItem.repeatCount) > 1 ? `Añadir ×${parseInt(newItem.repeatCount)}` : 'Añadir'}
                                </Button>
                              </div>
                            </div>
                          </div>

                          <table className="w-full text-left text-sm border-t dark:border-[#1D1D1D]">
                            <thead className={`text-xs font-semibold ${darkMode ? 'bg-[#161616] text-zinc-500' : 'bg-zinc-100 text-zinc-500'}`}>
                                <tr><th className="px-5 py-3">Descripción del Artículo</th><th className="px-5 py-3">Costo Un.</th><th className="px-5 py-3">Disponibilidad</th><th className="px-5 py-3 text-right"></th></tr>
                            </thead>
                            <tbody className={`divide-y ${darkMode ? 'divide-zinc-800/50' : 'divide-zinc-200'}`}>
                              {(b.items || []).length === 0 && <tr><td colSpan="4" className="p-8 text-center text-sm font-medium opacity-50 italic">La carpeta está vacía.</td></tr>}
                              {(b.items || []).map((item, idx) => {
                                const isEditing = editingItem?.id === item.id;
                                const isRestoring = restoringItem?.id === item.id;
                                const isSubtracting = subtractingItem?.id === item.id;
                                return (
                                <tr key={item.id} className={`transition-colors group/item ${darkMode ? 'hover:bg-[#161616]' : 'hover:bg-white'}`}>
                                  {isSubtracting ? (
                                      <>
                                          <td className="px-5 py-3">
                                              <div className="font-semibold text-sm">{item.product || 'Sin nombre'}</div>
                                              <div className={`text-xs font-medium mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{item.variant || ''}</div>
                                          </td>
                                          <td className="px-5 py-3 font-mono font-medium text-sm text-zinc-500">{formatMoney(item.costArs)}</td>
                                          <td className="px-5 py-3">
                                              <div className="flex items-center gap-2">
                                                  <input
                                                      autoFocus
                                                      type="number" min="1" max={item.currentStock || 0}
                                                      placeholder="Cant."
                                                      className={`w-20 p-1.5 text-sm border rounded outline-none focus:border-rose-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`}
                                                      value={subtractingItem.amount}
                                                      onChange={e => setSubtractingItem({ ...subtractingItem, amount: e.target.value })}
                                                      onKeyDown={e => { if (e.key === 'Enter') handleConfirmSubtract(b.id); if (e.key === 'Escape') setSubtractingItem(null); }}
                                                  />
                                                  <span className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>actual: {item.currentStock || 0}</span>
                                              </div>
                                          </td>
                                          <td className="px-5 py-3 text-right">
                                              <div className="flex justify-end gap-1">
                                                  <button onClick={() => handleConfirmSubtract(b.id)} className={`p-2 rounded-lg ${darkMode ? 'text-rose-400 hover:bg-rose-500/10' : 'text-rose-600 hover:bg-rose-50'}`} title="Confirmar resta"><Save size={16} /></button>
                                                  <button onClick={() => setSubtractingItem(null)} className={`p-2 rounded-lg ${darkMode ? 'text-zinc-500 hover:bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-100'}`} title="Cancelar"><XCircle size={16} /></button>
                                              </div>
                                          </td>
                                      </>
                                  ) : isRestoring ? (
                                      <>
                                          <td className="px-5 py-3">
                                              <div className="font-semibold text-sm">{item.product || 'Sin nombre'}</div>
                                              <div className={`text-xs font-medium mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{item.variant || ''}</div>
                                          </td>
                                          <td className="px-5 py-3 font-mono font-medium text-sm text-zinc-500">{formatMoney(item.costArs)}</td>
                                          <td className="px-5 py-3">
                                              <div className="flex items-center gap-2">
                                                  <input
                                                      autoFocus
                                                      type="number" min="1"
                                                      placeholder="Cant."
                                                      className={`w-20 p-1.5 text-sm border rounded outline-none focus:border-amber-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`}
                                                      value={restoringItem.amount}
                                                      onChange={e => setRestoringItem({ ...restoringItem, amount: e.target.value })}
                                                      onKeyDown={e => { if (e.key === 'Enter') handleConfirmRestore(b.id); if (e.key === 'Escape') setRestoringItem(null); }}
                                                  />
                                                  <span className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>actual: {item.currentStock || 0}</span>
                                              </div>
                                          </td>
                                          <td className="px-5 py-3 text-right">
                                              <div className="flex justify-end gap-1">
                                                  <button onClick={() => handleConfirmRestore(b.id)} className={`p-2 rounded-lg ${darkMode ? 'text-amber-400 hover:bg-amber-500/10' : 'text-amber-600 hover:bg-amber-50'}`} title="Confirmar restauración"><Save size={16} /></button>
                                                  <button onClick={() => setRestoringItem(null)} className={`p-2 rounded-lg ${darkMode ? 'text-zinc-500 hover:bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-100'}`} title="Cancelar"><XCircle size={16} /></button>
                                              </div>
                                          </td>
                                      </>
                                  ) : isEditing ? (
                                      <>
                                          <td className="px-5 py-3">
                                              <input className={`w-full p-1.5 mb-1 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`} value={editingItem.product} onChange={e => setEditingItem({...editingItem, product: e.target.value})} placeholder="Producto"/>
                                              <input className={`w-full p-1.5 text-xs border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`} value={editingItem.variant} onChange={e => setEditingItem({...editingItem, variant: e.target.value})} placeholder="Variante"/>
                                          </td>
                                          <td className="px-5 py-3">
                                              <input type="number" className={`w-20 p-1.5 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`} value={editingItem.costArs} onChange={e => setEditingItem({...editingItem, costArs: e.target.value})} />
                                          </td>
                                          <td className="px-5 py-3">
                                              <input type="number" className={`w-16 p-1.5 text-sm border rounded outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#0B0B0B] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`} value={editingItem.initialStock} onChange={e => setEditingItem({...editingItem, initialStock: e.target.value})} title="Editar stock total comprado"/>
                                          </td>
                                          <td className="px-5 py-3 text-right">
                                              <div className="flex justify-end gap-1">
                                                  <button onClick={() => handleSaveEditItem(b.id)} className={`p-2 rounded-lg ${darkMode ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-emerald-600 hover:bg-emerald-50'}`} title="Guardar Cambios"><Save size={16} /></button>
                                                  <button onClick={() => setEditingItem(null)} className={`p-2 rounded-lg ${darkMode ? 'text-zinc-500 hover:bg-zinc-800' : 'text-zinc-400 hover:bg-zinc-100'}`} title="Cancelar"><XCircle size={16} /></button>
                                              </div>
                                          </td>
                                      </>
                                  ) : (
                                      <>
                                          <td className="px-5 py-3">
                                              <div className="font-semibold text-sm">{item.product || 'Sin nombre'}</div>
                                              <div className={`text-xs font-medium mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{item.variant || ''}</div>
                                          </td>
                                          <td className="px-5 py-3 font-mono font-medium text-sm text-zinc-500">{formatMoney(item.costArs)}</td>
                                          <td className="px-5 py-3">
                                              <div className="flex items-center gap-2">
                                                  <div className={`h-2 w-16 rounded-full overflow-hidden ${darkMode ? 'bg-zinc-800' : 'bg-zinc-200'}`}>
                                                      <div className={`h-full rounded-full ${(item.currentStock || 0) === 0 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{width: `${((item.currentStock || 0)/(item.initialStock || 1))*100}%`}}></div>
                                                  </div>
                                                  <span className="font-bold text-xs">{item.currentStock || 0} <span className="opacity-50 font-normal">/ {item.initialStock || 0}</span></span>
                                              </div>
                                          </td>
                                          <td className="px-5 py-3 text-right">
                                              <div className="flex justify-end items-center gap-1.5">
                                                  {!itemTieneCodigo(item) && (
                                                      <button onClick={() => setEscaneandoItem(item)} title="Asignarle un código de barra a este producto"
                                                          className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap transition-colors ${darkMode ? 'text-indigo-300 bg-indigo-500/10 hover:bg-indigo-500/20' : 'text-indigo-600 bg-indigo-50 hover:bg-indigo-100'}`}>
                                                          <ScanBarcode size={14} /> Escanear
                                                      </button>
                                                  )}
                                                  <div className="flex justify-end gap-1 opacity-100 md:opacity-0 md:group-hover/item:opacity-100 transition-all">
                                                      <button onClick={() => setRestoringItem({ ...item, amount: '' })} className={`p-2 rounded-lg ${darkMode ? 'text-amber-400 hover:bg-amber-500/10' : 'text-amber-600 hover:bg-amber-50'}`} title="Restaurar unidades"><RotateCcw size={16} /></button>
                                                      <button onClick={() => setSubtractingItem({ ...item, amount: '' })} className={`p-2 rounded-lg ${darkMode ? 'text-rose-400 hover:bg-rose-500/10' : 'text-rose-600 hover:bg-rose-50'}`} title="Restar unidades"><Minus size={16} /></button>
                                                      <button onClick={() => setEditingItem(item)} className={`p-2 rounded-lg ${darkMode ? 'text-indigo-400 hover:bg-indigo-500/10' : 'text-indigo-600 hover:bg-indigo-50'}`} title="Editar Producto"><Settings size={16} /></button>
                                                      <button onClick={() => handleDeleteItemFromBatch(b.id, item.id)} className={`p-2 rounded-lg ${darkMode ? 'text-red-400 hover:bg-red-500/10' : 'text-red-600 hover:bg-red-50'}`} title="Eliminar Producto"><Trash2 size={16} /></button>
                                                  </div>
                                              </div>
                                          </td>
                                      </>
                                  )}
                                </tr>
                              )})}
                            </tbody>
                          </table>
                          
                          <div className={`p-4 flex flex-wrap justify-between items-center gap-3 border-t ${darkMode ? 'border-[#1D1D1D] bg-[#0B0B0B]' : 'border-zinc-200 bg-zinc-100'}`}>
                              {b.finalizedAt ? (
                                <div className="flex items-center gap-3">
                                  <span className={`text-xs font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Archivado el {safeDateStr(b.finalizedAt)}</span>
                                  <button onClick={(e) => { e.stopPropagation(); handleUpdateBatchStatus(b.id, false); }} className={`text-sm font-semibold flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${darkMode ? 'text-indigo-400 hover:bg-indigo-500/10' : 'text-indigo-600 hover:bg-indigo-50'}`}>🔄 Reabrir Lote</button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                                  <input type="date" value={manualFinalizeDate} onChange={e => setManualFinalizeDate(e.target.value)} className={`px-3 py-1.5 text-sm border rounded-lg outline-none focus:border-indigo-500 ${darkMode ? 'bg-[#161616] border-zinc-700 text-white' : 'bg-white border-zinc-300 text-black'}`} />
                                  <button onClick={() => handleUpdateBatchStatus(b.id, true)} className={`text-sm font-semibold flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${darkMode ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-emerald-700 hover:bg-emerald-50'}`}>✓ Finalizar Lote</button>
                                </div>
                              )}
                              <button onClick={(e) => { e.stopPropagation(); handleDeleteBatch(b.id); }} className={`text-sm font-semibold flex items-center gap-2 px-4 py-2 rounded-lg transition-colors ${darkMode ? 'text-red-500 hover:bg-red-500/10' : 'text-red-600 hover:bg-red-50'}`}><Trash2 size={16}/> Eliminar Carpeta Definitivamente</button>
                          </div>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              </div>
            )}


            {/* --- PESTAÑA AJUSTAR STOCK REAL --- */}
            {activeTab === 'stockSync' && (
              <div className="space-y-6 animate-in fade-in duration-300">
                <Card darkMode={darkMode} className="p-0 overflow-hidden">
                  <div className={`p-5 border-b flex flex-col lg:flex-row justify-between lg:items-start gap-4 ${darkMode ? 'bg-[#161616] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                    <div>
                      <div className="flex items-center gap-3 mb-2">
                        <div className="p-2.5 rounded-lg bg-indigo-500/10 text-indigo-500"><ArrowUpDown size={20}/></div>
                        <h2 className="text-xl font-bold">Ajustar Stock Real</h2>
                      </div>
                      <p className={`text-sm max-w-3xl ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                        Pegá tu stock real tal cual lo escribís por WhatsApp. El sistema compara contra los lotes activos, detecta nombres parecidos aunque tengan letras mal escritas, productos invertidos, posibles duplicados y diferencias de cantidad.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button darkMode={darkMode} onClick={analyzeStockReconciliation} className="h-10"><Search size={16}/> Analizar</Button>
                      <Button darkMode={darkMode} onClick={applyExactStockReconciliation} disabled={!stockSyncAnalysis || isApplyingStockSync} variant="success" className="h-10">
                        <CheckCircle size={16}/> Aplicar exactos
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] gap-0">
                    <div className={`p-5 border-r ${darkMode ? 'border-[#1D1D1D] bg-[#0E0E0E]' : 'border-zinc-200 bg-zinc-50/60'}`}>
                      <label className={`text-xs font-bold uppercase tracking-wider ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>Stock real contado</label>
                      <textarea
                        value={stockSyncText}
                        onChange={e => setStockSyncText(e.target.value)}
                        placeholder={`Ejemplo:\n\n🧊 ELFBAR ICE KING\nCherry Strazz 🍒🍓 (8)\nWatermelon Ice 🍉🧊 (6)\nMiami Mint 🌴🌿❄️ (2)\n\n🧬 IGNITE V400 MIX\nGrape Ice - Watermelon Ice (2)`}
                        className={`mt-2 w-full min-h-[430px] rounded-xl border p-4 text-sm font-mono leading-relaxed outline-none resize-y custom-scrollbar ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D] text-zinc-100 placeholder:text-zinc-600 focus:border-indigo-500' : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400 focus:border-indigo-500'}`}
                      />
                      <div className={`mt-4 p-4 rounded-xl border ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D] text-zinc-400' : 'bg-white border-zinc-200 text-zinc-600'}`}>
                        <p className="text-xs font-bold uppercase tracking-wider mb-2">Reglas de seguridad</p>
                        <ul className="text-xs space-y-1.5">
                          <li>• No borra productos.</li>
                          <li>• No toca coincidencias dudosas: palabras parecidas como “pasion/passion” o modelos como “V400 MIX/VMIX” se muestran para revisar.</li>
                          <li>• Si falta stock en sistema, suma unidades al lote encontrado.</li>
                          <li>• Si sobra stock en sistema, descuenta desde los lotes con más unidades.</li>
                          <li>• Guarda backup en <span className="font-mono">stock_sync_logs</span>.</li>
                        </ul>
                      </div>
                    </div>

                    <div className="p-5 space-y-5">
                      {!stockSyncAnalysis ? (
                        <div className={`h-full min-h-[430px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center text-center p-8 ${darkMode ? 'border-[#1D1D1D] text-zinc-500' : 'border-zinc-300 text-zinc-400'}`}>
                          <Package size={44} className="mb-4 opacity-50"/>
                          <h3 className="font-bold text-lg mb-2">Pegá el stock y tocá Analizar</h3>
                          <p className="text-sm max-w-md">Todavía no se modifica nada. Primero vas a ver qué falta, qué sobra, qué no se encontró y qué parece duplicado.</p>
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                            <MetricCard darkMode={darkMode} color="emerald" title="Exactas" value={stockSyncAnalysis.summary.exact} subtitle={`${stockSyncAnalysis.summary.ok} OK`} icon={CheckCircle} />
                            <MetricCard darkMode={darkMode} color="amber" title="Dudosas" value={stockSyncAnalysis.summary.probable} subtitle="Revisar manual" icon={AlertTriangle} />
                            <MetricCard darkMode={darkMode} color="rose" title="No encontradas" value={stockSyncAnalysis.summary.notFound} subtitle="Faltan en sistema" icon={XCircle} />
                            <MetricCard darkMode={darkMode} color="violet" title="Duplicados" value={stockSyncAnalysis.summary.duplicates} subtitle="Posibles repetidos" icon={Package} />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <Card darkMode={darkMode} className="p-4">
                              <p className="text-xs font-bold uppercase tracking-wider text-emerald-500 mb-1">Falta agregar en sistema</p>
                              <p className="text-2xl font-black">{stockSyncAnalysis.summary.toAdd}</p>
                              <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Productos donde stock real &gt; stock cargado.</p>
                            </Card>
                            <Card darkMode={darkMode} className="p-4">
                              <p className="text-xs font-bold uppercase tracking-wider text-red-500 mb-1">Sobra en sistema</p>
                              <p className="text-2xl font-black">{stockSyncAnalysis.summary.toRemove}</p>
                              <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Productos donde stock cargado &gt; stock real.</p>
                            </Card>
                          </div>

                          <div className="space-y-4 max-h-[720px] overflow-y-auto custom-scrollbar pr-1">
                            <div>
                              <h3 className="text-sm font-black uppercase tracking-wider mb-3 flex items-center gap-2 text-emerald-500"><CheckCircle size={16}/> Coincidencias exactas aplicables</h3>
                              <div className="space-y-2">
                                {stockSyncAnalysis.exact.length === 0 && <p className="text-sm opacity-50">No hay coincidencias exactas.</p>}
                                {stockSyncAnalysis.exact.map((row, idx) => (
                                  <div key={`exact-${idx}`} className={`p-4 rounded-xl border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                    <div className="flex flex-col md:flex-row md:justify-between gap-3">
                                      <div>
                                        <p className="font-bold text-sm">{row.real.model} / {row.real.variant}</p>
                                        <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Detectado como: {row.web.label} · Score {row.score}%</p>
                                      </div>
                                      <div className="flex items-center gap-2 text-xs font-bold">
                                        <span className="px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-800">Sistema: {row.webStock}</span>
                                        <span className="px-2 py-1 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-400">Real: {row.realStock}</span>
                                        <span className={`px-2 py-1 rounded ${row.diff === 0 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400' : row.diff > 0 ? 'bg-blue-100 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400' : 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-400'}`}>{row.diff > 0 ? `Agregar ${row.diff}` : row.diff < 0 ? `Sacar ${Math.abs(row.diff)}` : 'OK'}</span>
                                      </div>
                                    </div>
                                    <div className="mt-3 grid gap-1.5">
                                      {row.web.entries.map(entry => (
                                        <div key={`${entry.batchId}-${entry.itemId}`} className={`text-xs px-3 py-2 rounded-lg ${darkMode ? 'bg-[#0B0B0B] text-zinc-400' : 'bg-zinc-50 text-zinc-600'}`}>
                                          {entry.batchName}: <strong>{entry.currentStock}</strong> unidades · {entry.product} / {entry.variant}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <h3 className="text-sm font-black uppercase tracking-wider mb-3 flex items-center gap-2 text-amber-500"><AlertTriangle size={16}/> Coincidencias dudosas</h3>
                              <div className="space-y-2">
                                {stockSyncAnalysis.probable.length === 0 && <p className="text-sm opacity-50">No hay coincidencias dudosas.</p>}
                                {stockSyncAnalysis.probable.map((row, idx) => (
                                  <div key={`prob-${idx}`} className={`p-4 rounded-xl border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                    <p className="font-bold text-sm">{row.real.model} / {row.real.variant} <span className="text-amber-500">({row.realStock})</span></p>
                                    <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Mejor coincidencia: {row.web.label} · Stock sistema {row.webStock} · Score {row.score}% · Modelo {row.modelScore}% · Sabor {row.variantScore}%</p>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                      {row.candidates.map((candidate, cidx) => (
                                        <span key={cidx} className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${darkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-100 text-zinc-700'}`}>{candidate.web.label} · {candidate.score}%</span>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <h3 className="text-sm font-black uppercase tracking-wider mb-3 flex items-center gap-2 text-red-500"><XCircle size={16}/> No encontrados en sistema</h3>
                              <div className="space-y-2">
                                {stockSyncAnalysis.notFound.length === 0 && <p className="text-sm opacity-50">Todos los productos reales tuvieron alguna coincidencia.</p>}
                                {stockSyncAnalysis.notFound.map((row, idx) => (
                                  <div key={`nf-${idx}`} className={`p-4 rounded-xl border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                    <p className="font-bold text-sm">{row.real.model} / {row.real.variant}</p>
                                    <p className="text-xs text-red-500 mt-1">Stock real: {row.real.quantity}. No se encontró en lotes activos.</p>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <h3 className="text-sm font-black uppercase tracking-wider mb-3 flex items-center gap-2 text-violet-500"><AlertTriangle size={16}/> Posibles duplicados en sistema</h3>
                              <div className="space-y-2">
                                {stockSyncAnalysis.duplicateGroups.length === 0 && <p className="text-sm opacity-50">No detecté duplicados fuertes.</p>}
                                {stockSyncAnalysis.duplicateGroups.map((dup, idx) => (
                                  <div key={`dup-${idx}`} className={`p-4 rounded-xl border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                    <p className="font-bold text-sm">Posible duplicado · Score {dup.score}%</p>
                                    <p className={`text-xs mt-2 ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>1. {dup.a.label} · Stock {dup.a.totalStock}</p>
                                    <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>2. {dup.b.label} · Stock {dup.b.totalStock}</p>
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div>
                              <h3 className="text-sm font-black uppercase tracking-wider mb-3 flex items-center gap-2 text-zinc-500"><Package size={16}/> En sistema pero no aparece en stock real</h3>
                              <div className="space-y-2">
                                {stockSyncAnalysis.extraWeb.length === 0 && <p className="text-sm opacity-50">No sobran productos sin relación.</p>}
                                {stockSyncAnalysis.extraWeb.slice(0, 50).map((row, idx) => (
                                  <div key={`extra-${idx}`} className={`p-4 rounded-xl border ${darkMode ? 'bg-[#0E0E0E] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                                    <p className="font-bold text-sm">{row.web.label}</p>
                                    <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Stock sistema: {row.webStock}. Revisar si corresponde llevar a 0 o si faltó escribirlo en el stock real.</p>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </Card>
              </div>
            )}


            {/* --- PESTAÑA ANÁLISIS DE LOTE --- */}
            {activeTab === 'analysis' && (
              <div className="space-y-6 animate-in fade-in duration-300">
                <Card darkMode={darkMode} className="p-5">
                    <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
                        <div>
                            <h2 className="text-xl font-bold tracking-tight flex items-center gap-2"><BarChart3 size={20} className="text-indigo-500"/> Auditoría de Lotes</h2>
                            <p className={`text-sm font-medium mt-1 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>Selecciona una importación para ver su rendimiento exacto.</p>
                        </div>
                        <div className="w-full md:w-80">
                            <Select
                                darkMode={darkMode}
                                onChange={(e) => setSelectedBatchStats(e.target.value)}
                                value={selectedBatchStats || ''}
                                options={[{value: '', label: '-- Selecciona un lote de la lista --'}, ...batches.map(b => ({value: b.id, label: `${b.name || 'Sin nombre'} ${b.finalizedAt ? '(Archivado)' : ''}`}))]}
                            />
                        </div>
                    </div>
                </Card>

                {batchAnalysis ? (
                    <div className="space-y-6 animate-in slide-in-from-bottom-4">
                       <div className={`p-4 rounded-xl border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 ${batchAnalysis.batch.finalizedAt ? (darkMode ? 'border-[#1D1D1D] bg-[#0E0E0E]' : 'border-zinc-300 bg-zinc-100') : (darkMode ? 'border-indigo-500/30 bg-indigo-500/5' : 'border-indigo-200 bg-indigo-50')}`}>
                          <div>
                            <h3 className="font-bold text-sm flex items-center gap-2">
                                <Settings size={18} className={darkMode ? 'text-zinc-400' : 'text-zinc-500'}/> Estado Operativo: 
                                <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${batchAnalysis.batch.finalizedAt ? 'bg-zinc-500/20 text-zinc-500' : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'}`}>
                                    {batchAnalysis.batch.finalizedAt ? "Archivado" : "Activo"}
                                </span>
                            </h3>
                            {batchAnalysis.batch.finalizedAt && <div className={`text-xs font-medium mt-2 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Se marcó como agotado el {safeDateStr(batchAnalysis.batch.finalizedAt)}</div>}
                          </div>

                          {batchAnalysis.batch.finalizedAt ? (
                              <Button darkMode={darkMode} onClick={() => handleUpdateBatchStatus(batchAnalysis.batch.id, false)} variant="outline">🔄 Reabrir Operación</Button>
                              ) : (
                              <div className="flex gap-3 items-end w-full sm:w-auto">
                                  <Input darkMode={darkMode} type="date" label="Cierre Manual" value={manualFinalizeDate} onChange={e => setManualFinalizeDate(e.target.value)} />
                                  <Button darkMode={darkMode} onClick={() => handleUpdateBatchStatus(batchAnalysis.batch.id, true)}>Archivar Lote</Button>
                              </div>
                          )}
                       </div>

                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                          <MetricCard color="amber" darkMode={darkMode} title="Inversión Base" value={formatMoney(batchAnalysis.totalInvestment)} subtitle="Costo original" icon={Box} />
                          <MetricCard color="blue" darkMode={darkMode} title="Retorno Bruto" value={formatMoney(batchAnalysis.totalRevenue)} subtitle="Ventas totales" icon={DollarSign} />
                          <MetricCard color="rose" darkMode={darkMode} title="Gastos Adicionales" value={formatMoney(batchAnalysis.totalBatchExpenses)} subtitle="Costos operativos" icon={Wallet} />
                          <MetricCard color="emerald" darkMode={darkMode} title="Flujo Efectivo" value={formatMoney(batchAnalysis.cashBalance)} subtitle="Liquidez generada" icon={Activity} />
                          <MetricCard color="indigo" darkMode={darkMode} title="Stock Remanente" value={formatMoney(batchAnalysis.currentStockValue)} subtitle="Activo sin liquidar" icon={Package} />
                          
                          <MetricCard 
                              color="emerald" darkMode={darkMode} title="Beneficio Bruto" value={formatMoney(batchAnalysis.grossProfit)} subtitle="Previo a gastos" icon={TrendingUp}
                              trend={<span className="text-xs font-bold px-2 py-0.5 rounded-md bg-white/50 text-emerald-700 dark:bg-black/50 dark:text-emerald-400">{formatPercent(batchAnalysis.grossMargin)}</span>}
                          />

                            <MetricCard color="amber" darkMode={darkMode} title="Resultado Envíos" value={formatMoney(batchAnalysis.totalShippingProfit)} subtitle="Cobrado vs Pagado" icon={Truck} />
                          
                          <MetricCard 
                              color="violet" darkMode={darkMode} title="Beneficio Neto" value={formatMoney(batchAnalysis.netProfit)} subtitle="Utilidad limpia" icon={Award}
                              trend={<span className={`text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/50 text-violet-700 dark:bg-black/50 dark:text-violet-400`}>{formatPercent(batchAnalysis.netMargin)}</span>}
                          />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <Card darkMode={darkMode} className="p-0 overflow-hidden">
                          <div className={`p-5 border-b flex items-center gap-3 ${darkMode ? 'border-[#1D1D1D]' : 'border-zinc-200'}`}>
                              <div className="bg-indigo-500/10 text-indigo-500 p-2 rounded-lg"><Users size={18}/></div>
                              <h3 className="font-bold tracking-tight text-sm">Distribución de Canales</h3>
                          </div>
                          <ModernDistribution data={batchAnalysis.pieSourceData} colors={['#6366f1', '#a855f7', '#ec4899', '#14b8a6', '#f59e0b']} darkMode={darkMode} />
                        </Card>

                        <Card darkMode={darkMode} className="p-0 overflow-hidden">
                          <div className={`p-5 border-b flex items-center gap-3 ${darkMode ? 'border-[#1D1D1D]' : 'border-zinc-200'}`}>
                              <div className="bg-indigo-500/10 text-indigo-500 p-2 rounded-lg"><BarChart3 size={18}/></div>
                              <h3 className="font-bold tracking-tight text-sm">Perfil de Comprador</h3>
                          </div>
                          <ModernDistribution data={batchAnalysis.pieTypeData} colors={['#10b981', '#6366f1']} darkMode={darkMode} />
                        </Card>
                      </div>
                    </div>
                ) : (
                    <div className={`py-24 text-center rounded-xl border border-dashed ${darkMode ? 'border-[#1D1D1D] bg-[#0E0E0E]' : 'border-zinc-300 bg-zinc-50'}`}>
                        <BarChart3 size={48} className={`mx-auto mb-4 ${darkMode ? 'text-zinc-800' : 'text-zinc-200'}`}/>
                        <p className={`text-sm font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Elige un lote en el menú superior para comenzar el análisis.</p>
                    </div>
                )}
              </div>
            )}



            {/* --- PESTAÑA CONSIGNACIÓN --- */}
            {activeTab === 'consignment' && (
              <div className="animate-in fade-in duration-300 max-w-[1540px] space-y-8">
                <div className={`relative overflow-hidden rounded-[2rem] p-7 md:p-8 shadow-[0_28px_90px_rgba(0,0,0,0.18)] backdrop-blur-xl ring-1 ${darkMode ? 'bg-white/[0.018] ring-white/[0.06]' : 'bg-white/80 ring-zinc-200/70'}`}>
                  <div className="absolute inset-0 pointer-events-none">
                    <div className={`absolute -top-40 -right-28 h-80 w-80 rounded-full blur-3xl ${darkMode ? 'bg-amber-500/10' : 'bg-amber-200/50'}`}></div>
                    <div className={`absolute -bottom-44 -left-28 h-80 w-80 rounded-full blur-3xl ${darkMode ? 'bg-indigo-500/10' : 'bg-indigo-200/40'}`}></div>
                  </div>

                  <div className="relative flex flex-col xl:flex-row xl:items-end justify-between gap-8">
                    <div>
                      <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-[0.18em] mb-4 ${darkMode ? 'bg-white/5 text-zinc-400 ring-1 ring-white/[0.06]' : 'bg-zinc-100 text-zinc-500 ring-1 ring-zinc-200'}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-amber-400"></span>
                        Control
                      </div>
                      <h2 className="text-4xl md:text-5xl font-black tracking-[-0.04em] leading-none">
                        Consignación
                      </h2>
                      <p className={`text-sm md:text-base mt-4 max-w-xl leading-relaxed ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        Stock afuera, cobros pendientes y movimientos por cliente.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 w-full xl:w-auto xl:min-w-[760px]">
                      {[
                        { label: 'Pendiente', value: consignmentStats.pending, sub: 'unidades', icon: Package, tone: 'text-amber-400' },
                        { label: 'Por cobrar', value: formatMoney(consignmentStats.valuePending), sub: 'pendiente', icon: Clock, tone: 'text-blue-400' },
                        { label: 'Cobrado', value: formatMoney(consignmentStats.valuePaid), sub: `${consignmentStats.paid} unidades`, icon: CheckCircle, tone: 'text-emerald-400' },
                        { label: 'Ganancia', value: formatMoney(consignmentStats.profitPaid), sub: 'real', icon: TrendingUp, tone: 'text-violet-400' }
                      ].map(metric => (
                        <div key={metric.label} className={`rounded-[1.4rem] p-3 sm:p-4 backdrop-blur-xl ring-1 overflow-hidden min-w-0 ${darkMode ? 'bg-black/12 ring-white/[0.06]' : 'bg-white/70 ring-zinc-200 shadow-sm'}`}>
                          <div className="flex items-center justify-between mb-2 sm:mb-3 gap-1">
                            <p className={`text-[9px] sm:text-[10px] font-black uppercase tracking-[0.16em] truncate ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{metric.label}</p>
                            <metric.icon size={14} className={`flex-shrink-0 ${metric.tone}`}/>
                          </div>
                          <p className="text-base sm:text-xl lg:text-2xl font-black tracking-[-0.03em] break-all leading-tight">{metric.value}</p>
                          <p className={`text-[10px] sm:text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{metric.sub}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className={`inline-flex rounded-full p-1 ring-1 backdrop-blur-xl ${darkMode ? 'bg-white/[0.035] ring-white/[0.06]' : 'bg-white/80 ring-zinc-200 shadow-sm'}`}>
                  <button
                    type="button"
                    onClick={() => setConsignmentSubView('movimientos')}
                    className={`h-10 px-5 rounded-full text-xs font-black transition-all ${consignmentSubView === 'movimientos' ? (darkMode ? 'bg-white text-black' : 'bg-black text-white') : (darkMode ? 'text-zinc-400 hover:text-white' : 'text-zinc-500 hover:text-zinc-900')}`}
                  >
                    Consignación
                  </button>
                  <button
                    type="button"
                    onClick={() => setConsignmentSubView('clientes')}
                    className={`h-10 px-5 rounded-full text-xs font-black transition-all ${consignmentSubView === 'clientes' ? (darkMode ? 'bg-white text-black' : 'bg-black text-white') : (darkMode ? 'text-zinc-400 hover:text-white' : 'text-zinc-500 hover:text-zinc-900')}`}
                  >
                    Clientes a Consignación
                    <span className={`ml-2 px-2 py-0.5 rounded-full text-[10px] ${consignmentSubView === 'clientes' ? (darkMode ? 'bg-black/10 text-black' : 'bg-white/20 text-white') : (darkMode ? 'bg-white/[0.06] text-zinc-400' : 'bg-zinc-100 text-zinc-500')}`}>{consignmentClientHistory.length}</span>
                  </button>
                </div>

                <div
                  style={{ display: consignmentSubView === 'movimientos' ? 'grid' : 'none' }}
                  className="grid-cols-1 2xl:grid-cols-[460px_1fr] gap-6 items-start"
                >
                  <div className={`rounded-[2rem] overflow-hidden ring-1 backdrop-blur-xl shadow-[0_28px_90px_rgba(0,0,0,0.18)] ${darkMode ? 'bg-white/[0.026] ring-white/[0.06]' : 'bg-white/90 ring-zinc-200'}`}>
                    <div className={`px-6 py-5 border-b ${darkMode ? 'border-white/[0.06]' : 'border-zinc-200'}`}>
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <h3 className="text-2xl font-black tracking-[-0.03em]">Nueva entrega</h3>
                          <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Cliente y productos.</p>
                        </div>
                        <button
                          onClick={addConsignmentLine}
                          className={`h-10 px-4 rounded-full text-xs font-black transition-all active:scale-95 ${darkMode ? 'bg-white text-black hover:bg-zinc-200' : 'bg-black text-white hover:bg-zinc-800'}`}
                        >
                          + Producto
                        </button>
                      </div>
                    </div>

                    <div className="p-6 space-y-5">
                      <div className={`rounded-[1.5rem] p-4 ring-1 ${darkMode ? 'bg-black/12 ring-white/[0.06]' : 'bg-zinc-50 ring-zinc-200'}`}>
                        <div className="space-y-3">
                          <Input
                            darkMode={darkMode}
                            label="Cliente"
                            placeholder="Ej: Juan"
                            value={newConsignment.clientName}
                            onChange={e => setNewConsignment({ ...newConsignment, clientName: e.target.value })}
                          />

                          <div className="grid grid-cols-2 gap-3">
                            <Input
                              darkMode={darkMode}
                              label="Teléfono"
                              placeholder="+54 9..."
                              value={newConsignment.clientPhone}
                              onChange={e => setNewConsignment({ ...newConsignment, clientPhone: e.target.value })}
                            />

                            <Input
                              darkMode={darkMode}
                              label="DNI"
                              placeholder="37375216"
                              value={newConsignment.clientDni}
                              onChange={e => setNewConsignment({ ...newConsignment, clientDni: e.target.value })}
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <Input
                              darkMode={darkMode}
                              label="Fecha límite"
                              type="date"
                              value={newConsignment.dueDate}
                              onChange={e => setNewConsignment({ ...newConsignment, dueDate: e.target.value })}
                            />

                            <Input
                              darkMode={darkMode}
                              label="Nota"
                              placeholder="Opcional"
                              value={newConsignment.note}
                              onChange={e => setNewConsignment({ ...newConsignment, note: e.target.value })}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {(newConsignment.lines || []).map((line, index) => {
                          const selectedBatch = getConsignmentBatchById(line.batchId);
                          const availableItems = getConsignmentAvailableItems(line.batchId);
                          const selectedItem = getConsignmentItemById(line.batchId, line.itemId);
                          const qty = parseInt(line.quantity) || 0;
                          const unitPrice = parseFloat(line.unitPrice) || 0;
                          const value = qty * unitPrice;
                          const estimatedProfit = ((unitPrice - (Number(selectedItem?.costArs) || 0)) * qty);

                          return (
                            <div key={line.id} className={`rounded-[1.5rem] overflow-hidden ring-1 ${darkMode ? 'bg-black/12 ring-white/[0.06]' : 'bg-white ring-zinc-200 shadow-sm'}`}>
                              <div className={`px-4 py-3 flex items-center justify-between gap-3 border-b ${darkMode ? 'border-white/[0.06] bg-white/[0.025]' : 'border-zinc-100 bg-zinc-50/80'}`}>
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${darkMode ? 'bg-white/[0.055] text-zinc-200' : 'bg-black text-white'}`}>{index + 1}</span>
                                  <div className="min-w-0">
                                    <p className="text-sm font-black truncate">{selectedItem ? `${selectedItem.product} / ${selectedItem.variant || 'Único'}` : 'Producto sin elegir'}</p>
                                    <p className={`text-[11px] ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                      {selectedItem ? `${qty || 0} u. · ${formatMoney(value)}` : 'Seleccioná lote y producto'}
                                    </p>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => removeConsignmentLine(line.id)}
                                  className={`p-2 rounded-full transition-all ${darkMode ? 'text-zinc-500 hover:text-red-300 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}
                                  title="Quitar producto"
                                >
                                  <Trash2 size={15}/>
                                </button>
                              </div>

                              <div className="p-4 space-y-3">
                                <div className="grid grid-cols-2 gap-3">
                                  <Select
                                    darkMode={darkMode}
                                    label="Lote"
                                    value={line.batchId}
                                    onChange={e => updateConsignmentLine(line.id, 'batchId', e.target.value)}
                                    options={[
                                      { value: '', label: '-- Lote --' },
                                      ...batches.filter(b => !b.finalizedAt).map(b => ({ value: b.id, label: b.name || 'Sin nombre' }))
                                    ]}
                                  />

                                  <Select
                                    darkMode={darkMode}
                                    label="Producto"
                                    value={line.itemId}
                                    onChange={e => updateConsignmentLine(line.id, 'itemId', e.target.value)}
                                    options={[
                                      { value: '', label: selectedBatch ? '-- Producto --' : 'Primero lote' },
                                      ...availableItems.map(item => ({
                                        value: item.id,
                                        label: `${item.product || 'Sin producto'} / ${item.variant || 'Único'} · stock ${item.currentStock || 0}`
                                      }))
                                    ]}
                                  />
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                  <Input
                                    darkMode={darkMode}
                                    label="Cantidad"
                                    type="number"
                                    min="1"
                                    value={line.quantity}
                                    onChange={e => updateConsignmentLine(line.id, 'quantity', e.target.value)}
                                  />

                                  <Input
                                    darkMode={darkMode}
                                    label="Precio"
                                    type="number"
                                    symbol="$"
                                    value={line.unitPrice}
                                    onChange={e => updateConsignmentLine(line.id, 'unitPrice', e.target.value)}
                                  />
                                </div>

                                {selectedItem && (
                                  <div className={`rounded-2xl px-4 py-3 flex items-center justify-between text-xs font-black ${darkMode ? 'bg-white/[0.028] text-zinc-300' : 'bg-zinc-50 text-zinc-700'}`}>
                                    <span>Stock {selectedItem.currentStock || 0}</span>
                                    <span className={estimatedProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}>{formatMoney(estimatedProfit)}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className={`rounded-[1.5rem] p-5 ring-1 ${darkMode ? 'bg-white/[0.028] ring-white/[0.06]' : 'bg-zinc-50 ring-zinc-200'}`}>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                          <div className="min-w-0">
                            <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>Prod.</p>
                            <p className="font-black text-base sm:text-lg">{consignmentDraftSummary.rows}</p>
                          </div>
                          <div className="min-w-0">
                            <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>Unid.</p>
                            <p className="font-black text-base sm:text-lg">{consignmentDraftSummary.units}</p>
                          </div>
                          <div className="min-w-0">
                            <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>Cobrar</p>
                            <p className="font-black text-sm sm:text-base lg:text-lg break-all">{formatMoney(consignmentDraftSummary.value)}</p>
                          </div>
                          <div className="min-w-0">
                            <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>Gan.</p>
                            <p className="font-black text-sm sm:text-base lg:text-lg text-emerald-400 break-all">{formatMoney(consignmentDraftSummary.profit)}</p>
                          </div>
                        </div>

                        <button
                          onClick={handleCreateConsignment}
                          className={`w-full h-12 rounded-full font-black text-sm transition-all active:scale-[0.98] ${darkMode ? 'bg-white text-black hover:bg-zinc-200' : 'bg-black text-white hover:bg-zinc-800'}`}
                        >
                          Guardar entrega
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className={`rounded-[2rem] overflow-hidden ring-1 backdrop-blur-xl shadow-[0_28px_90px_rgba(0,0,0,0.18)] ${darkMode ? 'bg-white/[0.026] ring-white/[0.06]' : 'bg-white/90 ring-zinc-200'}`}>
                    <div className={`px-6 py-5 border-b ${darkMode ? 'border-white/[0.06]' : 'border-zinc-200'}`}>
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div>
                          <h3 className="text-2xl font-black tracking-[-0.03em]">Ventas a consignación</h3>
                          <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                            {consignmentOrders.length} registro(s). Cada entrega queda separada aunque sea el mismo cliente.
                          </p>
                        </div>

                        <div className="md:w-80">
                          <Input
                            darkMode={darkMode}
                            placeholder="Buscar cliente, producto, teléfono o DNI..."
                            value={consignmentSearch}
                            onChange={e => setConsignmentSearch(e.target.value)}
                          />
                        </div>
                      </div>
                    </div>

                    <div className={`${darkMode ? 'bg-black/[0.045]' : 'bg-white/90'} max-h-[calc(100vh-275px)] overflow-y-auto custom-scrollbar p-3`}>
                      {consignmentOrders.filter(order => `${order.clientName || ''} ${order.clientPhone || ''} ${order.clientDni || ''} ${order.entries.map(e => `${e.productName || ''} ${e.variant || ''} ${e.batchName || ''}`).join(' ')}`.toLowerCase().includes(consignmentSearch.toLowerCase())).length === 0 && (
                        <div className="p-20 text-center">
                          <Package size={42} className="mx-auto mb-4 opacity-25"/>
                          <p className="text-sm font-bold opacity-50">No hay ventas a consignación cargadas.</p>
                        </div>
                      )}

                      <div className="space-y-3">
                        {consignmentOrders
                          .filter(order => `${order.clientName || ''} ${order.clientPhone || ''} ${order.clientDni || ''} ${order.entries.map(e => `${e.productName || ''} ${e.variant || ''} ${e.batchName || ''}`).join(' ')}`.toLowerCase().includes(consignmentSearch.toLowerCase()))
                          .map(order => {
                            const isOpen = expandedConsignmentOrder === order.id;
                            const totalProducts = order.entries.length;
                            const orderDate = order.createdAt || order.updatedAt;

                            return (
                              <div
                                key={order.id}
                                className={`rounded-[1.7rem] overflow-hidden ring-1 transition-all ${darkMode ? 'bg-white/[0.024] ring-white/[0.055] hover:ring-white/[0.09]' : 'bg-white ring-zinc-200 shadow-sm shadow-black/5 hover:shadow-md'}`}
                              >
                                <div
                                  className={`p-5 cursor-pointer transition-colors ${darkMode ? 'hover:bg-white/[0.026]' : 'hover:bg-zinc-50'}`}
                                  onClick={() => setExpandedConsignmentOrder(isOpen ? null : order.id)}
                                >
                                  <div className="space-y-4">
                                    <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                                      <div className="flex items-center gap-4 min-w-0">
                                        <div className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${darkMode ? 'bg-white/[0.035] text-zinc-300 ring-1 ring-white/[0.05]' : 'bg-zinc-50 text-zinc-700 ring-1 ring-zinc-200'}`}>
                                          <Package size={22}/>
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <h3 className="font-black text-xl tracking-[-0.03em] truncate">{order.clientName}</h3>
                                          <p className={`text-xs mt-1 truncate ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                            {formatConsignmentDueDateShort(orderDate)} · {totalProducts} producto(s) · {order.pending} pendientes · {order.paid} pagadas
                                          </p>
                                          {(order.clientType || order.clientPhone || order.clientDni) && (
                                            <p className={`text-[11px] mt-1 truncate ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                              {order.clientType ? `Tipo: ${order.clientType}` : ''}{order.clientType && (order.clientPhone || order.clientDni) ? ' · ' : ''}{order.clientPhone ? `Tel: ${order.clientPhone}` : ''}{(order.clientPhone && order.clientDni) ? ' · ' : ''}{order.clientDni ? `DNI: ${order.clientDni}` : ''}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex items-center justify-end gap-2 shrink-0">
                                        <button
                                          type="button"
                                          onClick={(e) => { e.stopPropagation(); handleEditConsignmentOrderDueDate(order); }}
                                          className={`h-8 px-3 rounded-full text-xs font-black whitespace-nowrap transition-all ${darkMode ? 'bg-white/[0.035] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.07]' : 'bg-white text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 ring-1 ring-zinc-200'}`}
                                        >
                                          Editar
                                        </button>
                                        <div className={`flex items-center gap-1.5 text-xs font-black whitespace-nowrap ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                                          {isOpen ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                                          {isOpen ? 'Cerrar' : 'Abrir'}
                                        </div>
                                      </div>
                                    </div>

                                    <div className={`grid grid-cols-2 md:grid-cols-4 gap-3 pt-4 border-t ${darkMode ? 'border-white/[0.045]' : 'border-zinc-100'}`}>
                                      <div className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.018]' : 'bg-white/70 shadow-sm shadow-black/5'}`}>
                                        <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Vence</p>
                                        <p className={`mt-1 text-sm font-black tracking-[-0.02em] whitespace-nowrap ${order.dueDate ? (darkMode ? 'text-zinc-200' : 'text-zinc-900') : (darkMode ? 'text-zinc-600' : 'text-zinc-400')}`}>
                                          {order.dueDate ? formatConsignmentDueDateShort(order.dueDate) : 'Sin límite'}
                                        </p>
                                      </div>
                                      <div className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.018]' : 'bg-white/70 shadow-sm shadow-black/5'}`}>
                                        <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Debe</p>
                                        <p className={`mt-1 text-sm font-black tracking-[-0.02em] truncate ${darkMode ? 'text-amber-300/90' : 'text-amber-700'}`}>{formatMoney(order.valuePending)}</p>
                                      </div>
                                      <div className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.018]' : 'bg-white/70 shadow-sm shadow-black/5'}`}>
                                        <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Cobrado</p>
                                        <p className={`mt-1 text-sm font-black tracking-[-0.02em] truncate ${darkMode ? 'text-emerald-300/90' : 'text-emerald-700'}`}>{formatMoney(order.valuePaid)}</p>
                                      </div>
                                      <div className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.018]' : 'bg-white/70 shadow-sm shadow-black/5'}`}>
                                        <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Ganancia</p>
                                        <p className={`mt-1 text-sm font-black tracking-[-0.02em] truncate ${darkMode ? 'text-violet-300/90' : 'text-violet-700'}`}>{formatMoney(order.profitPaid)}</p>
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                {isOpen && (
                                  <div className={`${darkMode ? 'bg-black/[0.16]' : 'bg-zinc-50/80'} border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
                                    {order.entries.map(entry => {
                                      const pending = Number(entry.quantityPending) || 0;
                                      const paid = Number(entry.quantityPaid) || 0;
                                      const returned = Number(entry.quantityReturned) || 0;
                                      const lost = Number(entry.quantityLost) || 0;
                                      const delivered = Number(entry.quantityDelivered) || 0;
                                      const unitPrice = Number(entry.unitPrice) || 0;
                                      const unitCost = Number(entry.unitCost) || 0;
                                      const isClosed = pending <= 0;

                                      return (
                                        <div key={entry.id} className={`p-5 border-b last:border-b-0 ${darkMode ? 'border-white/[0.045]' : 'border-zinc-100'} ${isClosed ? 'opacity-70' : ''}`}>
                                          <div className="grid grid-cols-1 2xl:grid-cols-12 gap-4 items-center">
                                            <div className="2xl:col-span-4 min-w-0">
                                              <div className="font-black text-sm truncate">{entry.productName || 'Sin producto'} / {entry.variant || 'Único'}</div>
                                              <div className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                                {entry.batchName || 'Sin lote'} · {formatMoney(unitPrice)}
                                              </div>
                                            </div>

                                            <div className="2xl:col-span-4 grid grid-cols-5 gap-2 text-xs">
                                              {[
                                                ['Ent.', delivered, ''],
                                                ['Debe', pending, 'text-amber-400'],
                                                ['Pagó', paid, 'text-emerald-400'],
                                                ['Dev.', returned, 'text-blue-400'],
                                                ['Perd.', lost, 'text-red-400']
                                              ].map(([label, value, color]) => (
                                                <div key={label} className={`rounded-2xl p-2.5 ${darkMode ? 'bg-white/[0.022]' : 'bg-white/80 shadow-sm shadow-black/5'}`}>
                                                  <p className={`font-black uppercase text-[9px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>{label}</p>
                                                  <p className={`font-black ${color}`}>{value}</p>
                                                </div>
                                              ))}
                                            </div>

                                            <div className="2xl:col-span-2 text-xs">
                                              <p className={`font-black uppercase text-[9px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Por cobrar</p>
                                              <p className="font-black">{formatMoney(pending * unitPrice)}</p>
                                              <p className={`font-black uppercase text-[9px] mt-2 ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Ganancia</p>
                                              <p className="font-black text-emerald-400">{formatMoney(pending * (unitPrice - unitCost))}</p>
                                            </div>

                                            <div className="2xl:col-span-2 grid grid-cols-2 gap-2">
                                              <button disabled={pending <= 0} onClick={() => handleConsignmentPayment(entry)} className={`h-8 rounded-full text-xs font-black transition-all ${pending <= 0 ? 'opacity-40 cursor-not-allowed' : ''} ${darkMode ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}>
                                                Pago
                                              </button>
                                              <button disabled={pending <= 0} onClick={() => handleConsignmentReturn(entry)} className={`h-8 rounded-full text-xs font-black transition-all ${pending <= 0 ? 'opacity-40 cursor-not-allowed' : ''} ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.055]' : 'bg-white text-zinc-700 hover:bg-zinc-100 ring-1 ring-zinc-200'}`}>
                                                Dev.
                                              </button>
                                              <button disabled={pending <= 0} onClick={() => handleConsignmentLost(entry)} className={`h-8 rounded-full text-xs font-black transition-all ${pending <= 0 ? 'opacity-40 cursor-not-allowed' : ''} ${darkMode ? 'bg-red-500/15 text-red-300 hover:bg-red-500/25' : 'bg-red-50 text-red-700 hover:bg-red-100'}`}>
                                                Perdido
                                              </button>
                                              <button onClick={() => handleDeleteConsignmentEntry(entry)} className={`h-8 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-red-300 hover:bg-red-500/15' : 'bg-white text-red-600 hover:bg-red-50 ring-1 ring-zinc-200'}`}>
                                                Borrar
                                              </button>
                                            </div>
                                          </div>

                                          {entry.note && <div className={`text-xs mt-3 italic ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>“{entry.note}”</div>}
                                        </div>
                                      );
                                    })}

                                    <div className={`p-5 ${darkMode ? 'bg-black/10' : 'bg-white'}`} onClick={e => e.stopPropagation()}>
                                      {addProductOrderId === order.id ? (
                                        <div className={`rounded-[1.5rem] overflow-hidden ring-1 ${darkMode ? 'bg-black/12 ring-white/[0.06]' : 'bg-zinc-50 ring-zinc-200'}`}>
                                          <div className="p-4 space-y-3">
                                            <div className="grid grid-cols-2 gap-3">
                                              <Select
                                                darkMode={darkMode}
                                                label="Lote"
                                                value={addProductDraft.batchId}
                                                onChange={e => setAddProductDraft(d => ({ ...d, batchId: e.target.value, itemId: '' }))}
                                                options={[
                                                  { value: '', label: '-- Lote --' },
                                                  ...batches.filter(b => !b.finalizedAt).map(b => ({ value: b.id, label: b.name || 'Sin nombre' }))
                                                ]}
                                              />
                                              <Select
                                                darkMode={darkMode}
                                                label="Producto"
                                                value={addProductDraft.itemId}
                                                onChange={e => setAddProductDraft(d => ({ ...d, itemId: e.target.value }))}
                                                options={[
                                                  { value: '', label: addProductDraft.batchId ? '-- Producto --' : 'Primero lote' },
                                                  ...getConsignmentAvailableItems(addProductDraft.batchId).map(item => ({
                                                    value: item.id,
                                                    label: `${item.product || 'Sin producto'} / ${item.variant || 'Único'} · stock ${item.currentStock || 0}`
                                                  }))
                                                ]}
                                              />
                                            </div>
                                            <div className="grid grid-cols-2 gap-3">
                                              <Input
                                                darkMode={darkMode}
                                                label="Cantidad"
                                                type="number"
                                                value={addProductDraft.quantity}
                                                onChange={e => setAddProductDraft(d => ({ ...d, quantity: e.target.value }))}
                                              />
                                              <Input
                                                darkMode={darkMode}
                                                label="Precio unitario"
                                                type="number"
                                                symbol="$"
                                                value={addProductDraft.unitPrice}
                                                onChange={e => setAddProductDraft(d => ({ ...d, unitPrice: e.target.value }))}
                                              />
                                            </div>
                                            <div className="grid grid-cols-2 gap-2 pt-1">
                                              <button
                                                type="button"
                                                onClick={() => { setAddProductOrderId(null); setAddProductDraft({ batchId: '', itemId: '', quantity: 1, unitPrice: '' }); }}
                                                className={`h-9 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-100 ring-1 ring-zinc-200'}`}
                                              >
                                                Cancelar
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleAddProductToConsignmentOrder(order)}
                                                className={`h-9 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white text-black hover:bg-zinc-200' : 'bg-black text-white hover:bg-zinc-800'}`}
                                              >
                                                Agregar producto
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => { setAddProductOrderId(order.id); setAddProductDraft({ batchId: '', itemId: '', quantity: 1, unitPrice: '' }); }}
                                          className={`w-full h-10 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/[0.035] text-zinc-300 hover:bg-white/[0.07]' : 'bg-white text-zinc-700 hover:bg-zinc-100 ring-1 ring-zinc-200'}`}
                                        >
                                          + Agregar producto a esta entrega
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </div>
                  </div>

                </div>

                <div
                  style={{ display: consignmentSubView === 'clientes' ? 'block' : 'none' }}
                  className={`rounded-[2rem] overflow-hidden ring-1 backdrop-blur-xl shadow-[0_28px_90px_rgba(0,0,0,0.18)] ${darkMode ? 'bg-white/[0.026] ring-white/[0.06]' : 'bg-white/90 ring-zinc-200'}`}
                >
                  <div className={`px-6 py-5 border-b ${darkMode ? 'border-white/[0.06]' : 'border-zinc-200'}`}>
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div>
                        <h3 className="text-2xl font-black tracking-[-0.03em]">Clientes a Consignación</h3>
                        <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                          Fichas de clientes con datos destacados e historial completo.
                        </p>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        <div className="sm:w-72">
                          <Input
                            darkMode={darkMode}
                            placeholder="Buscar cliente, teléfono o DNI..."
                            value={consignmentSearch}
                            onChange={e => setConsignmentSearch(e.target.value)}
                          />
                        </div>
                        <p className={`text-xs font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                          {consignmentClientHistory.length} cliente(s)
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className={`${darkMode ? 'bg-black/[0.045]' : 'bg-white/90'} p-3 space-y-3`}>
                    {consignmentClientHistory.filter(client => `${client.clientName || ''} ${client.clientPhone || ''} ${client.clientDni || ''}`.toLowerCase().includes(consignmentSearch.toLowerCase())).length === 0 && (
                      <div className="p-16 text-center">
                        <UserCircle size={42} className="mx-auto mb-4 opacity-25"/>
                        <p className="text-sm font-bold opacity-50">No hay clientes para mostrar.</p>
                      </div>
                    )}

                    {consignmentClientHistory
                      .filter(client => `${client.clientName || ''} ${client.clientPhone || ''} ${client.clientDni || ''}`.toLowerCase().includes(consignmentSearch.toLowerCase()))
                      .map(client => {
                        const isHistoryOpen = expandedConsignmentHistoryClient === client.clientName;
                        const isInfoOpen = expandedConsignmentInfoClient === client.clientName;
                        const isEditingClient = editingConsignmentClientKey === client.clientName;
                        return (
                          <div
                            key={`history-${client.clientName}`}
                            className={`rounded-[1.7rem] overflow-hidden ring-1 transition-all ${darkMode ? 'bg-white/[0.024] ring-white/[0.055]' : 'bg-white ring-zinc-200 shadow-sm shadow-black/5'}`}
                          >
                            <div className="p-5">
                              {isEditingClient ? (
                                <div className={`rounded-[1.4rem] p-4 ring-1 ${darkMode ? 'bg-white/[0.024] ring-white/[0.055]' : 'bg-zinc-50 ring-zinc-200'}`}>
                                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                    <Input
                                      darkMode={darkMode}
                                      label="Nombre"
                                      value={consignmentClientDraft.clientName}
                                      onChange={e => setConsignmentClientDraft({ ...consignmentClientDraft, clientName: e.target.value })}
                                    />
                                    <Input
                                      darkMode={darkMode}
                                      label="Tipo"
                                      value={consignmentClientDraft.clientType}
                                      onChange={e => setConsignmentClientDraft({ ...consignmentClientDraft, clientType: e.target.value })}
                                    />
                                    <Input
                                      darkMode={darkMode}
                                      label="Teléfono"
                                      value={consignmentClientDraft.clientPhone}
                                      onChange={e => setConsignmentClientDraft({ ...consignmentClientDraft, clientPhone: e.target.value })}
                                    />
                                    <Input
                                      darkMode={darkMode}
                                      label="DNI"
                                      value={consignmentClientDraft.clientDni}
                                      onChange={e => setConsignmentClientDraft({ ...consignmentClientDraft, clientDni: e.target.value })}
                                    />
                                  </div>
                                  <div className="flex justify-end gap-2 mt-4">
                                    <button
                                      type="button"
                                      onClick={handleCancelEditConsignmentClient}
                                      className={`h-9 px-4 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200'}`}
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveConsignmentClientData(client)}
                                      className="h-9 px-4 rounded-full text-xs font-black bg-indigo-600 text-white hover:bg-indigo-500 transition-all"
                                    >
                                      Guardar cambios
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                                  <div className="flex items-center gap-4 min-w-0">
                                    <div className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${darkMode ? 'bg-white/[0.035] text-zinc-300 ring-1 ring-white/[0.05]' : 'bg-zinc-50 text-zinc-700 ring-1 ring-zinc-200'}`}>
                                      <UserCircle size={22}/>
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3 min-w-0">
                                        <h3 className="font-black text-xl tracking-[-0.03em] truncate">{client.clientName}</h3>
                                        <p className={`text-xs font-black whitespace-nowrap ${darkMode ? 'text-amber-300/90' : 'text-amber-700'}`}>
                                          {formatMoney(client.valuePending)} por cobrar
                                        </p>
                                      </div>
                                      <p className={`text-xs mt-1 truncate ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                        {(client.clientType || 'Sin tipo')} · {client.clientPhone ? `Tel: ${client.clientPhone}` : 'Sin teléfono'} · {client.clientDni ? `DNI ${client.clientDni}` : 'Sin DNI'}
                                      </p>
                                      <p className={`text-xs mt-1 truncate ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                        {client.pending} productos afuera · {client.delivered} prestados · último {safeDateStr(client.lastMovement, {day:'2-digit', month:'short'})}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap xl:flex-nowrap items-center justify-end gap-2 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingConsignmentClientKey(null);
                                        setExpandedConsignmentInfoClient(null);
                                        setExpandedConsignmentHistoryClient(isHistoryOpen ? null : client.clientName);
                                      }}
                                      className={`h-9 px-4 rounded-full text-xs font-black transition-all ${isHistoryOpen ? 'bg-white text-black' : (darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200')}`}
                                    >
                                      {isHistoryOpen ? 'Ocultar historial' : 'Ver historial'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingConsignmentClientKey(null);
                                        setExpandedConsignmentHistoryClient(null);
                                        setExpandedConsignmentInfoClient(isInfoOpen ? null : client.clientName);
                                      }}
                                      className={`h-9 px-4 rounded-full text-xs font-black transition-all ${isInfoOpen ? 'bg-white text-black' : (darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200')}`}
                                    >
                                      {isInfoOpen ? 'Ocultar info' : 'Ver info'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleEditConsignmentClientData(client)}
                                      className={`h-9 px-4 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200'}`}
                                    >
                                      Editar
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            {isInfoOpen && (
                              <div className={`${darkMode ? 'bg-black/[0.16]' : 'bg-zinc-50/80'} border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
                                <div className="p-5 space-y-5">
                                  <div>
                                    <h4 className="text-sm font-black tracking-[-0.02em] mb-3">Datos del cliente</h4>
                                    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                                      {[
                                        ['Tipo', client.clientType || 'Sin tipo'],
                                        ['Teléfono', client.clientPhone || 'Sin teléfono'],
                                        ['DNI', client.clientDni || 'Sin DNI'],
                                        ['Último movimiento', safeDateStr(client.lastMovement, {day:'2-digit', month:'short'})]
                                      ].map(([label, value]) => (
                                        <div key={label} className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.022]' : 'bg-white/80 shadow-sm shadow-black/5'}`}>
                                          <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>{label}</p>
                                          <p className={`mt-1 text-sm font-black truncate ${value && !String(value).startsWith('Sin') ? (darkMode ? 'text-zinc-200' : 'text-zinc-900') : (darkMode ? 'text-zinc-600' : 'text-zinc-400')}`}>
                                            {value}
                                          </p>
                                        </div>
                                      ))}
                                    </div>
                                  </div>

                                  <div>
                                    <h4 className="text-sm font-black tracking-[-0.02em] mb-3">Resumen financiero</h4>
                                    <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
                                      {[
                                        ['Prestados', client.delivered, ''],
                                        ['Pendientes', client.pending, 'text-amber-400'],
                                        ['Plata afuera', formatMoney(client.valuePending), 'text-amber-300'],
                                        ['Cobrado', formatMoney(client.valuePaid), 'text-emerald-400'],
                                        ['Ganancia real', formatMoney(client.profitPaid), 'text-violet-300']
                                      ].map(([label, value, color]) => (
                                        <div key={label} className={`rounded-2xl p-3 ${darkMode ? 'bg-white/[0.022]' : 'bg-white/80 shadow-sm shadow-black/5'}`}>
                                          <p className={`text-[9px] font-black uppercase tracking-[0.16em] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>{label}</p>
                                          <p className={`mt-1 text-sm font-black truncate ${color}`}>{value}</p>
                                        </div>
                                      ))}
                                    </div>
                                  </div>

                                  <div className={`rounded-2xl p-4 ring-1 ${darkMode ? 'bg-red-500/[0.035] ring-red-500/10' : 'bg-red-50 ring-red-100'}`}>
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                      <div>
                                        <h4 className={`text-sm font-black ${darkMode ? 'text-red-300' : 'text-red-700'}`}>Zona peligrosa</h4>
                                        <p className={`text-xs mt-1 ${darkMode ? 'text-red-300/60' : 'text-red-700/70'}`}>Borra el cliente completo y devuelve productos pendientes al stock.</p>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteConsignmentClient(client)}
                                        className={`h-9 px-4 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-red-500/15 text-red-300 hover:bg-red-500/25' : 'bg-red-100 text-red-700 hover:bg-red-200'}`}
                                      >
                                        Borrar cliente
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {isHistoryOpen && (
                              <div className={`${darkMode ? 'bg-black/[0.16]' : 'bg-zinc-50/80'} border-t ${darkMode ? 'border-white/[0.06]' : 'border-zinc-100'}`}>
                                <div className="px-5 pt-5">
                                  <h4 className="text-sm font-black tracking-[-0.02em] mb-3">Historial de productos</h4>
                                </div>
                                <div className={`px-5 pb-5 divide-y ${darkMode ? 'divide-white/[0.045]' : 'divide-zinc-100'}`}>
                                  {client.entries.map(entry => {
                                    const pending = Number(entry.quantityPending) || 0;
                                    const paid = Number(entry.quantityPaid) || 0;
                                    const returned = Number(entry.quantityReturned) || 0;
                                    const lost = Number(entry.quantityLost) || 0;
                                    const delivered = Number(entry.quantityDelivered) || 0;
                                    const unitPrice = Number(entry.unitPrice) || 0;
                                    const movementDate = entry.updatedAt || entry.createdAt;

                                    return (
                                      <div key={`history-row-${entry.id}`} className="py-4">
                                        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center">
                                          <div className="xl:col-span-4 min-w-0">
                                            <p className="font-black text-sm truncate">{entry.productName || 'Sin producto'} / {entry.variant || 'Único'}</p>
                                            <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                              {entry.batchName || 'Sin lote'} · {safeDateStr(movementDate, {day:'2-digit', month:'short', year:'numeric'})}
                                            </p>
                                            <p className={`text-[11px] mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                              Vence: <span className={darkMode ? 'text-zinc-300' : 'text-zinc-700'}>{entry.dueDate ? formatConsignmentDueDateShort(entry.dueDate) : 'Sin límite'}</span>
                                            </p>
                                          </div>

                                          <div className="xl:col-span-5 grid grid-cols-5 gap-2 text-xs">
                                            {[
                                              ['Ent.', delivered, ''],
                                              ['Debe', pending, 'text-amber-400'],
                                              ['Pagó', paid, 'text-emerald-400'],
                                              ['Dev.', returned, 'text-blue-400'],
                                              ['Perd.', lost, 'text-red-400']
                                            ].map(([label, value, color]) => (
                                              <div key={label} className={`rounded-2xl p-2.5 ${darkMode ? 'bg-white/[0.022]' : 'bg-white/80 shadow-sm shadow-black/5'}`}>
                                                <p className={`font-black uppercase text-[9px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>{label}</p>
                                                <p className={`font-black ${color}`}>{value}</p>
                                              </div>
                                            ))}
                                          </div>

                                          <div className="xl:col-span-3 grid grid-cols-2 gap-3 text-xs">
                                            <div>
                                              <p className={`font-black uppercase text-[9px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Precio</p>
                                              <p className="font-black">{formatMoney(unitPrice)}</p>
                                            </div>
                                            <div>
                                              <p className={`font-black uppercase text-[9px] ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>Estado</p>
                                              <p className={`font-black ${pending > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>{pending > 0 ? 'Abierto' : 'Cerrado'}</p>
                                            </div>
                                          </div>
                                        </div>

                                        {editingConsignmentEntryId === entry.id ? (
                                          <div className={`mt-4 rounded-2xl p-4 ring-1 ${darkMode ? 'bg-white/[0.024] ring-white/[0.055]' : 'bg-white ring-zinc-200'}`}>
                                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                              <Input
                                                darkMode={darkMode}
                                                label="Precio acordado"
                                                type="number"
                                                symbol="$"
                                                value={consignmentEntryDraft.unitPrice}
                                                onChange={e => setConsignmentEntryDraft({ ...consignmentEntryDraft, unitPrice: e.target.value })}
                                              />
                                              <Input
                                                darkMode={darkMode}
                                                label="Fecha límite"
                                                type="date"
                                                value={consignmentEntryDraft.dueDate}
                                                onChange={e => setConsignmentEntryDraft({ ...consignmentEntryDraft, dueDate: e.target.value })}
                                              />
                                              <Input
                                                darkMode={darkMode}
                                                label="Nota"
                                                value={consignmentEntryDraft.note}
                                                onChange={e => setConsignmentEntryDraft({ ...consignmentEntryDraft, note: e.target.value })}
                                              />
                                            </div>
                                            <div className="flex justify-end gap-2 mt-4">
                                              <button
                                                type="button"
                                                onClick={handleCancelEditConsignmentEntry}
                                                className={`h-8 px-3 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200'}`}
                                              >
                                                Cancelar
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleSaveConsignmentEntry(entry)}
                                                className="h-8 px-3 rounded-full text-xs font-black bg-indigo-600 text-white hover:bg-indigo-500 transition-all"
                                              >
                                                Guardar producto
                                              </button>
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="mt-3 flex justify-end">
                                            <button
                                              type="button"
                                              onClick={() => handleEditConsignmentEntry(entry)}
                                              className={`h-8 px-3 rounded-full text-xs font-black transition-all ${darkMode ? 'bg-white/5 text-zinc-300 hover:bg-white/[0.08]' : 'bg-white text-zinc-700 hover:bg-zinc-50 ring-1 ring-zinc-200'}`}
                                            >
                                              Editar producto
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>

              </div>
            )}



            {/* --- PESTAÑA STOCK NEUTRO --- */}
            {activeTab === 'neutralStock' && (
              <div className="space-y-6 animate-in fade-in duration-300">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <MetricCard color="indigo" darkMode={darkMode} title="Registros neutros" value={neutralStockStats.count} subtitle="No son ventas" icon={Box} />
                  <MetricCard color="blue" darkMode={darkMode} title="Unidades neutras" value={neutralStockStats.quantity} subtitle="Stock descontado" icon={Package} />
                  <MetricCard color="emerald" darkMode={darkMode} title="Ganancia neutral" value={formatMoney(neutralStockStats.profit)} subtitle="No entra en meses/días" icon={TrendingUp} />
                  <MetricCard color="amber" darkMode={darkMode} title="Ingreso neutral" value={formatMoney(neutralStockStats.revenue)} subtitle="Control interno" icon={DollarSign} />
                </div>

                <Card darkMode={darkMode} className="border-t-4 border-t-indigo-500 p-5 md:p-6">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 mb-5">
                    <div>
                      <h2 className="text-xl font-bold tracking-tight mb-2 flex items-center gap-2">
                        <Box size={20} className="text-indigo-500"/> Stock Neutro
                      </h2>
                      <p className={`text-sm max-w-3xl ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                        Para stock perdido, ventas viejas no registradas o ajustes que querés contar con ganancia, pero sin adjudicarlo a ningún día ni mes de ventas. Se descuenta del lote, se guarda aparte y no entra en gráficos ni promedio diario.
                      </p>
                    </div>
                    <div className={`rounded-xl border px-4 py-3 text-xs font-semibold ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D] text-zinc-400' : 'bg-indigo-50 border-indigo-100 text-indigo-700'}`}>
                      No crea ventas. No toca historial. No aparece en análisis mensual.
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                    <div className="lg:col-span-3">
                      <Select
                        darkMode={darkMode}
                        label="Lote de origen"
                        value={newNeutralStock.batchId}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, batchId: e.target.value, itemId: '' })}
                        options={[
                          { value: '', label: '-- Elegir lote activo --' },
                          ...batches.filter(b => !b.finalizedAt).map(b => ({ value: b.id, label: b.name || 'Sin nombre' }))
                        ]}
                      />
                    </div>

                    <div className="lg:col-span-4">
                      <Select
                        darkMode={darkMode}
                        label="Producto"
                        value={newNeutralStock.itemId}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, itemId: e.target.value })}
                        options={[
                          { value: '', label: neutralSelectedBatch ? '-- Elegir producto --' : 'Primero elegí un lote' },
                          ...neutralAvailableItems.map(item => ({
                            value: item.id,
                            label: `${item.product || 'Sin producto'} / ${item.variant || 'Único'} · stock ${item.currentStock || 0}`
                          }))
                        ]}
                      />
                    </div>

                    <div className="lg:col-span-1">
                      <Input
                        darkMode={darkMode}
                        label="Cant."
                        type="number"
                        min="1"
                        value={newNeutralStock.quantity}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, quantity: e.target.value })}
                      />
                    </div>

                    <div className="lg:col-span-2">
                      <Input
                        darkMode={darkMode}
                        label="Precio vendido / estimado"
                        type="number"
                        symbol="$"
                        value={newNeutralStock.unitPrice}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, unitPrice: e.target.value })}
                      />
                    </div>

                    <div className="lg:col-span-2">
                      <Select
                        darkMode={darkMode}
                        label="Motivo"
                        value={newNeutralStock.reason}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, reason: e.target.value })}
                        options={[
                          { value: 'Stock perdido', label: 'Stock perdido' },
                          { value: 'Venta no registrada', label: 'Venta no registrada' },
                          { value: 'Ajuste neutral', label: 'Ajuste neutral' },
                          { value: 'Reposición / cambio', label: 'Reposición / cambio' },
                          { value: 'Otro', label: 'Otro' }
                        ]}
                      />
                    </div>

                    <div className="lg:col-span-10">
                      <Input
                        darkMode={darkMode}
                        label="Nota opcional"
                        placeholder="Ej: diferencia de conteo, venta vieja recuperada, producto perdido, etc."
                        value={newNeutralStock.note}
                        onChange={e => setNewNeutralStock({ ...newNeutralStock, note: e.target.value })}
                      />
                    </div>

                    <div className="lg:col-span-2">
                      <Button darkMode={darkMode} onClick={handleAddNeutralStock} className="w-full h-10">
                        <Save size={16}/> Registrar
                      </Button>
                    </div>
                  </div>

                  {neutralSelectedItem && (
                    <div className={`mt-5 grid grid-cols-1 md:grid-cols-4 gap-3 rounded-xl border p-4 ${darkMode ? 'bg-[#0B0B0B] border-[#1D1D1D]' : 'bg-zinc-50 border-zinc-200'}`}>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Producto elegido</p>
                        <p className="font-bold text-sm mt-1">{neutralSelectedItem.product} / {neutralSelectedItem.variant || 'Único'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Stock disponible</p>
                        <p className="font-bold text-sm mt-1">{neutralSelectedItem.currentStock || 0} unidades</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Costo unitario</p>
                        <p className="font-bold text-sm mt-1">{formatMoney(neutralSelectedItem.costArs || 0)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Ganancia estimada</p>
                        <p className="font-black text-sm mt-1 text-emerald-500">
                          {formatMoney(((parseFloat(newNeutralStock.unitPrice || 0) - (Number(neutralSelectedItem.costArs) || 0)) * (parseInt(newNeutralStock.quantity) || 0)))}
                        </p>
                      </div>
                    </div>
                  )}
                </Card>

                <Card darkMode={darkMode} className="p-0 overflow-hidden">
                  <div className={`p-4 md:p-5 border-b flex flex-col md:flex-row justify-between md:items-center gap-3 ${darkMode ? 'bg-[#161616] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                    <div>
                      <h3 className="font-bold text-base tracking-tight">Registro de Stock Neutro</h3>
                      <p className={`text-xs mt-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Estos movimientos se guardan aparte. La fecha es solo auditoría, no contabilidad mensual.</p>
                    </div>
                  </div>

                  <div className={`divide-y ${darkMode ? 'divide-zinc-800' : 'divide-zinc-100'}`}>
                    {neutralStockEntries.length === 0 && (
                      <div className="p-12 text-center text-sm font-medium opacity-50">Todavía no hay registros neutros.</div>
                    )}

                    {neutralStockEntries.map(entry => (
                      <div key={entry.id} className={`p-4 md:p-5 transition-colors group ${darkMode ? 'hover:bg-zinc-900/50 bg-[#0E0E0E]' : 'hover:bg-zinc-50 bg-white'}`}>
                        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${darkMode ? 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20' : 'bg-indigo-50 text-indigo-700 border border-indigo-100'}`}>{entry.reason || 'Stock neutro'}</span>
                              <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(entry.createdAt, {month:'long', day:'numeric', hour:'2-digit', minute:'2-digit'})}</span>
                            </div>
                            <div className="font-bold text-sm mt-2">{entry.productName || 'Sin producto'}</div>
                            <div className={`text-xs mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                              {entry.variant || 'Único'} · {entry.batchName || 'Sin lote'} · {entry.quantity || 0} unidad(es)
                            </div>
                            {entry.note && <div className={`text-xs mt-2 italic ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>“{entry.note}”</div>}
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <div className="text-right">
                              <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Ingreso neutral</p>
                              <p className="font-bold">{formatMoney(entry.totalSaleRaw || 0)}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-[10px] font-bold uppercase tracking-wider opacity-50">Ganancia</p>
                              <p className={`font-black ${(entry.grossProfitRaw || 0) >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>{formatMoney(entry.grossProfitRaw || 0)}</p>
                            </div>
                            <button
                              onClick={() => handleDeleteNeutralStock(entry)}
                              className={`p-2.5 rounded-lg opacity-100 md:opacity-0 group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}
                              title="Eliminar y devolver stock"
                            >
                              <Trash2 size={18}/>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            )}


            {/* --- PESTAÑA GASTOS (Gastos + Movimientos unificados) --- */}
            {activeTab === 'expenses' && (() => {
                  const totalWallets = ['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'SIN_CUENTA'].reduce((s, acc) => s + (wallets[acc] || 0), 0);
                  const totalWalletsUsd = ['USDT', 'USD'].reduce((s, acc) => s + (wallets[acc] || 0), 0);
                  // Transferencia entre una cuenta en pesos y una en dólares (USD/USDT): es una compra/venta
                  // de dólares, requiere cotización para saber cuánto entra del otro lado.
                  const isTransferConversion = newCashMovement.type === 'transferencia' && newCashMovement.accountTo &&
                    isForeignAcc(newCashMovement.account) !== isForeignAcc(newCashMovement.accountTo);
                  const transferRateNum = parseFloat(newCashMovement.exchangeRate) || 0;
                  const transferAmountNum = parseFloat(newCashMovement.amount) || 0;
                  const transferAmountTo = isTransferConversion && transferRateNum > 0
                    ? (isForeignAcc(newCashMovement.account) ? transferAmountNum * transferRateNum : transferAmountNum / transferRateNum)
                    : transferAmountNum;
                  const feed = [
                    ...cashFlow.map(m => ({ ...m, kind: 'movimiento' })),
                    ...expenses.map(e => ({ ...e, kind: 'gasto' })),
                  ].sort((a, b) => new Date(b.date) - new Date(a.date));
                  const filteredFeed = feed.filter(item => {
                    if (showStockHistory) return item.type === 'stock';
                    if (showAjustesHistory) return item.type === 'ajuste';
                    if (item.type === 'ajuste' || item.type === 'stock') return false;
                    if (cashFlowFilter === 'TODAS') return true;
                    if (cashFlowFilter === 'GASTOS') return item.kind === 'gasto';
                    return item.account === cashFlowFilter || item.accountTo === cashFlowFilter;
                  });
                  // Historial de Ingresos: ingresos manuales (cashFlow tipo "ingreso") + ventas reales (agrupadas
                  // por ticket, sin las "Neutro" que no son plata real). Cada venta expone por separado lo
                  // cobrado/costo/ganancia de envío para poder verlo al abrir la flechita, y a qué cuenta
                  // entró la plata (según el medio de pago cargado; si no tiene, va a "Sin cuenta").
                  const incomeFeed = showIncomeHistory ? [
                    ...cashFlow.filter(m => m.type === 'ingreso').map(m => ({ ...m, kind: 'movimiento', account: m.account || 'SIN_CUENTA' })),
                    ...groupedSales
                      .filter(g => !g.isNeutral && (g.totalSaleRaw || 0) > 0)
                      .map(g => {
                        // shippingCostArs: campo del formulario manual. shippingCost: campo que usa el asistente de IA. Cubrimos ambos.
                        const shipCost = g.originalSales.reduce((s, os) => s + (os.shippingCostArs || os.shippingCost || 0), 0);
                        const shipProfit = g.originalSales.reduce((s, os) => s + (os.shippingProfit != null ? (os.shippingProfit || 0) : ((os.clientShippingCharge || 0) - (os.shippingCostArs || 0))), 0);
                        const medioPago = g.originalSales[0]?.medioPago;
                        const account = billeteraDeMedioEn(medioPago, g.originalSales[0]?.createdAt || g.date) || 'SIN_CUENTA';
                        return { ...g, kind: 'venta', shipCost, shipProfit, shipCharge: shipCost + shipProfit, account };
                      }),
                  ].sort((a, b) => new Date(b.date) - new Date(a.date)) : [];
                  const filteredIncomeFeed = incomeAccountFilter === 'TODAS' ? incomeFeed : incomeFeed.filter(item => item.account === incomeAccountFilter);
                  const stockGroups = showStockHistory ? Object.values(
                    filteredFeed.reduce((acc, item) => {
                      const key = item.batchId || item.id;
                      if (!acc[key]) acc[key] = { key, batchId: item.batchId, batchName: item.batchName || item.description, account: item.account, entries: [], total: 0 };
                      acc[key].entries.push(item);
                      acc[key].total += item.amount || 0;
                      return acc;
                    }, {})
                  ).sort((a, b) => new Date(b.entries[0].date) - new Date(a.entries[0].date)) : [];
                  return (
                    <div className="space-y-6 animate-in fade-in duration-300">

                      {/* Acá vivía el botón "Sincronizar con ventas". Se sacó a propósito: pisaba
                          los saldos con la suma de las ventas históricas de Alias 1 y 3 solamente
                          (mandando Alias 3 a Lemon en vez de a Mercado Pago), dejaba Efectivo en
                          cero, no restaba ningún gasto y no guardaba el saldo anterior en ningún
                          lado, así que no había forma de deshacerlo. Ya no hace falta: las ventas
                          acreditan la billetera solas por los cuatro caminos por los que entran
                          (Ventas, /pedidos, el chatbot de WhatsApp y el asistente de IA), así que
                          el saldo se mantiene al día sin tener que recalcular nada a mano. Si
                          alguna vez hay que corregir un saldo, se edita la billetera — eso sí deja
                          registrado un movimiento de "ajuste" con el valor anterior. */}

                      {/* Total en caja */}
                      <div className={`rounded-2xl border p-4 md:p-5 flex items-center justify-between ${darkMode ? 'border-white/[0.07]' : 'bg-white border-zinc-200'}`}
                        style={darkMode ? {background:'linear-gradient(145deg,#121212,#1A1A1A)'} : {}}>
                        <div className="flex items-center gap-2.5">
                          <div className={`p-2 rounded-lg ${totalWallets >= 0 ? 'bg-indigo-500/10' : 'bg-rose-500/10'}`}>
                            <Landmark size={16} className={totalWallets >= 0 ? 'text-indigo-400' : 'text-rose-400'}/>
                          </div>
                          <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Total en Caja (todas las cuentas)</span>
                        </div>
                        <div className={`text-2xl font-black tracking-tight ${totalWallets >= 0 ? 'text-indigo-400' : 'text-rose-400'}`}>
                          {totalWallets < 0 ? '-' : ''}{formatMoney(Math.abs(totalWallets))}
                        </div>
                      </div>

                      {/* Total en caja USD */}
                      <div className={`rounded-2xl border p-4 md:p-5 flex items-center justify-between ${darkMode ? 'border-white/[0.07]' : 'bg-white border-zinc-200'}`}
                        style={darkMode ? {background:'linear-gradient(145deg,#121212,#1A1A1A)'} : {}}>
                        <div className="flex items-center gap-2.5">
                          <div className={`p-2 rounded-lg ${totalWalletsUsd >= 0 ? 'bg-emerald-500/10' : 'bg-rose-500/10'}`}>
                            <Landmark size={16} className={totalWalletsUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}/>
                          </div>
                          <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Total en Caja (USD)</span>
                        </div>
                        <div className={`text-2xl font-black tracking-tight ${totalWalletsUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {totalWalletsUsd < 0 ? '-' : ''}{formatUsd(Math.abs(totalWalletsUsd))}
                        </div>
                      </div>

                      {/* Billeteras */}
                      <div className="relative group/wallets">
                        <button type="button" onClick={() => walletsScrollRef.current?.scrollBy({ left: -240, behavior: 'smooth' })}
                          className={`hidden sm:flex items-center justify-center absolute -left-3 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full border shadow-lg opacity-0 group-hover/wallets:opacity-100 transition-opacity ${darkMode ? 'bg-[#161616] border-white/10 text-zinc-300 hover:bg-[#222]' : 'bg-white border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}
                          aria-label="Ver billeteras anteriores">
                          <ChevronLeft size={15}/>
                        </button>
                        <button type="button" onClick={() => walletsScrollRef.current?.scrollBy({ left: 240, behavior: 'smooth' })}
                          className={`hidden sm:flex items-center justify-center absolute -right-3 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full border shadow-lg opacity-0 group-hover/wallets:opacity-100 transition-opacity ${darkMode ? 'bg-[#161616] border-white/10 text-zinc-300 hover:bg-[#222]' : 'bg-white border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}
                          aria-label="Ver más billeteras">
                          <ChevronRight size={15}/>
                        </button>
                        <div ref={walletsScrollRef} className="overflow-x-auto scrollbar-none -mx-1 px-1 pb-1" style={{ scrollSnapType: 'x mandatory' }}>
                        <div className="flex gap-3">
                        {['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD'].map(acc => {
                          const saldo = wallets[acc] || 0;
                          const isEditing = editingWallet === acc;
                          const meta = editingWalletMeta?.acc === acc ? editingWalletMeta : null;
                          const admiteAlias = BILLETERAS_CON_ALIAS.includes(acc);
                          const aliasAsociados = aliasDeBilletera(acc);
                          const asociadaA = acc === 'EFECTIVO' ? 'Pagos en efectivo'
                            : aliasAsociados.length ? aliasAsociados.map(a => NOMBRE_ALIAS[a]).join(' · ')
                            : admiteAlias ? 'Sin alias asociado' : (acc === 'USD' || acc === 'USDT') ? 'Dólares' : '';
                          return (
                            <div key={acc} className={`rounded-2xl border p-4 flex-shrink-0 w-[calc(50%-6px)] sm:w-[calc(25%-9px)] ${darkMode ? 'border-white/[0.07]' : 'bg-white border-zinc-200'}`}
                              style={{ scrollSnapAlign: 'start', ...(darkMode ? {background:'linear-gradient(145deg,#0E0E0E,#161616)'} : {}) }}>
                              {/* A qué está asociada la billetera (qué alias suma acá). Se cambia con el lápiz. */}
                              <div className={`text-[10px] font-semibold mb-1.5 truncate ${aliasAsociados.length ? 'text-indigo-400' : darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}
                                title="A qué está asociada esta billetera">
                                {asociadaA || '\u00a0'}
                              </div>
                              <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className={`p-1.5 rounded-lg ${saldo >= 0 ? 'bg-emerald-500/10' : 'bg-rose-500/10'}`}>
                                    <Landmark size={14} className={saldo >= 0 ? 'text-emerald-400' : 'text-rose-400'}/>
                                  </div>
                                  <span className="text-[9px] font-bold uppercase tracking-widest text-zinc-500 truncate">{accountLabel(acc)}</span>
                                </div>
                                {!isEditing && !meta && (
                                  <div className="flex items-center">
                                  <button onClick={() => { setEditingWallet(null); setEditingWalletMeta({ acc, nombre: accountLabel(acc), aliases: aliasAsociados }); }}
                                    className={`p-1 rounded-lg text-xs transition-all ${darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/5' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}
                                    title="Cambiar nombre y alias asociado">
                                    <Pencil size={12}/>
                                  </button>
                                  <button onClick={() => { setEditingWalletMeta(null); setEditingWallet(acc); setEditingWalletValue(String(saldo)); }}
                                    className={`p-1 rounded-lg text-xs transition-all ${darkMode ? 'text-zinc-600 hover:text-zinc-300 hover:bg-white/5' : 'text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100'}`}
                                    title="Editar saldo">
                                    <Settings size={13}/>
                                  </button>
                                  </div>
                                )}
                              </div>
                              {meta ? (
                                <div className="flex flex-col gap-2">
                                  <input
                                    value={meta.nombre}
                                    onChange={e => setEditingWalletMeta({ ...meta, nombre: e.target.value })}
                                    onKeyDown={e => { if (e.key === 'Enter') handleSaveWalletMeta(); if (e.key === 'Escape') setEditingWalletMeta(null); }}
                                    autoFocus
                                    className={`w-full px-3 py-1.5 rounded-xl text-sm font-bold border outline-none ${darkMode ? 'bg-zinc-800 border-zinc-600 text-zinc-100' : 'bg-zinc-50 border-zinc-300 text-zinc-900'}`}
                                    placeholder="Nombre de la billetera"
                                  />
                                  {admiteAlias && (
                                    <div>
                                      <div className={`text-[10px] mb-1 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Asociada a (las ventas de ese alias suman acá):</div>
                                      <div className="flex flex-wrap gap-1">
                                        {ALIASES.map(a => {
                                          const on = meta.aliases.includes(a);
                                          return (
                                            <button key={a} type="button"
                                              onClick={() => setEditingWalletMeta({ ...meta, aliases: on ? meta.aliases.filter(x => x !== a) : [...meta.aliases, a] })}
                                              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all ${on ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300' : darkMode ? 'border-white/10 text-zinc-500 hover:text-zinc-300' : 'border-zinc-300 text-zinc-500 hover:text-zinc-800'}`}>
                                              {NOMBRE_ALIAS[a]}
                                            </button>
                                          );
                                        })}
                                      </div>
                                      {(() => {
                                        const pasan = meta.aliases.filter(a => billeteraDeMedio(a) && billeteraDeMedio(a) !== acc);
                                        const quedanSin = aliasAsociados.filter(a => !meta.aliases.includes(a));
                                        return (
                                          <>
                                            {pasan.map(a => <div key={a} className="text-[10px] mt-1 text-amber-400">{NOMBRE_ALIAS[a]} deja de sumar a {accountLabel(billeteraDeMedio(a))}.</div>)}
                                            {quedanSin.map(a => <div key={a} className="text-[10px] mt-1 text-rose-400">{NOMBRE_ALIAS[a]} queda sin billetera: sus ventas no van a sumar a ninguna cuenta.</div>)}
                                          </>
                                        );
                                      })()}
                                    </div>
                                  )}
                                  <div className="flex gap-1.5">
                                    <button onClick={handleSaveWalletMeta} disabled={savingWalletMeta}
                                      className="flex-1 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 transition-all disabled:opacity-50">
                                      {savingWalletMeta ? 'Guardando…' : 'Guardar'}
                                    </button>
                                    <button onClick={() => setEditingWalletMeta(null)}
                                      className={`flex-1 py-1 rounded-lg text-[11px] font-bold transition-all ${darkMode ? 'bg-white/5 text-zinc-400 hover:bg-white/10' : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'}`}>
                                      Cancelar
                                    </button>
                                  </div>
                                </div>
                              ) : isEditing ? (
                                <div className="flex flex-col gap-2">
                                  <input
                                    type="number"
                                    value={editingWalletValue}
                                    onChange={e => setEditingWalletValue(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') handleSaveWalletBalance(acc); if (e.key === 'Escape') setEditingWallet(null); }}
                                    autoFocus
                                    className={`w-full px-3 py-1.5 rounded-xl text-sm font-bold border outline-none ${darkMode ? 'bg-zinc-800 border-zinc-600 text-zinc-100' : 'bg-zinc-50 border-zinc-300 text-zinc-900'}`}
                                    placeholder="Saldo actual"
                                  />
                                  <div className="flex gap-1.5">
                                    <button onClick={() => handleSaveWalletBalance(acc)}
                                      className="flex-1 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 transition-all">
                                      Guardar
                                    </button>
                                    <button onClick={() => setEditingWallet(null)}
                                      className={`flex-1 py-1 rounded-lg text-[11px] font-bold transition-all ${darkMode ? 'bg-white/5 text-zinc-400 hover:bg-white/10' : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'}`}>
                                      Cancelar
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className={`text-lg font-black tracking-tight ${saldo >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                    {saldo < 0 ? '-' : ''}{formatByAcc(acc, Math.abs(saldo))}
                                  </div>
                                  <div className={`text-[10px] mt-1 ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}>
                                    {(() => {
                                      const ing = cashFlow.filter(m => m.account === acc && m.type === 'ingreso').reduce((s, m) => s + (m.amount || 0), 0);
                                      const ret = cashFlow.filter(m => m.account === acc && m.type === 'retiro').reduce((s, m) => s + (m.amount || 0), 0);
                                      return `+${formatByAcc(acc, ing)} / -${formatByAcc(acc, ret)}`;
                                    })()}
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                        </div>
                        </div>
                      </div>

                      <Card darkMode={darkMode} className="p-5 md:p-6">
                        <h2 className="text-xl font-bold tracking-tight mb-6 flex items-center gap-2">
                          <Landmark size={20} className="text-indigo-400"/> Registrar Movimiento
                        </h2>

                        <div className="space-y-4">
                          {/* Tipo de movimiento */}
                          <div className={`rounded-2xl p-4 border ${darkMode ? 'border-white/[0.06] bg-white/[0.02]' : 'border-zinc-100 bg-zinc-50'}`}>
                            <p className={`text-xs font-bold uppercase tracking-widest mb-3 flex items-center gap-1.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>
                              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${darkMode ? 'bg-white/10 text-zinc-300' : 'bg-zinc-200 text-zinc-600'}`}>1</span>
                              Tipo de movimiento
                            </p>
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                              {[
                                { type: 'ingreso', label: 'Ingreso', icon: ArrowDownLeft, active: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
                                { type: 'retiro',  label: 'Retiro',  icon: ArrowUpRight,  active: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
                                { type: 'pago',    label: 'Pago',    icon: CreditCard,    active: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
                                { type: 'gasto',   label: 'Gasto',   icon: Wallet,        active: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
                                { type: 'stock',   label: 'Compra Stock', icon: FolderOpen, active: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30' },
                                { type: 'transferencia', label: 'Transferencia', icon: ArrowLeftRight, active: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
                              ].map(({ type, label, icon: Icon, active }) => (
                                <button key={type} onClick={() => setNewCashMovement(p => ({ ...p, type, ...(type === 'pago' ? { account: 'AHORROS' } : {}) }))}
                                  className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-bold transition-all ${newCashMovement.type === type ? active : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-700'}`}>
                                  <Icon size={15}/>{label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Wallet */}
                          <div className={`rounded-2xl p-4 border ${darkMode ? 'border-white/[0.06] bg-white/[0.02]' : 'border-zinc-100 bg-zinc-50'}`}>
                            <p className={`text-xs font-bold uppercase tracking-widest mb-3 flex items-center gap-1.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>
                              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${darkMode ? 'bg-white/10 text-zinc-300' : 'bg-zinc-200 text-zinc-600'}`}>2</span>
                              {newCashMovement.type === 'transferencia' ? 'Cuenta origen' : 'Cuenta / Wallet'}
                            </p>
                            {newCashMovement.type === 'pago' && (
                              <p className={`text-xs mb-2 ${darkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>Los pagos salen siempre de Ahorros.</p>
                            )}
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD'].filter(acc => newCashMovement.type !== 'pago' || acc === 'AHORROS').map(acc => (
                                <button key={acc} onClick={() => setNewCashMovement(p => ({ ...p, account: acc, accountTo: p.accountTo === acc ? '' : p.accountTo }))}
                                  className={`px-3 py-2.5 rounded-xl border text-sm font-bold transition-all ${newCashMovement.account === acc ? (darkMode ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/40' : 'bg-indigo-50 text-indigo-700 border-indigo-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-700'}`}>
                                  {accountLabel(acc)}
                                </button>
                              ))}
                            </div>
                            {newCashMovement.type === 'transferencia' && (
                              <>
                                <p className={`text-xs font-bold uppercase tracking-widest mb-3 mt-4 flex items-center gap-1.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>
                                  <ArrowLeftRight size={12}/> Cuenta destino
                                </p>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                  {['LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD'].filter(acc => acc !== newCashMovement.account).map(acc => (
                                    <button key={acc} onClick={() => setNewCashMovement(p => ({ ...p, accountTo: acc }))}
                                      className={`px-3 py-2.5 rounded-xl border text-sm font-bold transition-all ${newCashMovement.accountTo === acc ? (darkMode ? 'bg-sky-500/20 text-sky-400 border-sky-500/40' : 'bg-sky-50 text-sky-700 border-sky-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-700'}`}>
                                      {accountLabel(acc)}
                                    </button>
                                  ))}
                                </div>

                                {isTransferConversion && (
                                  <div className={`mt-4 rounded-xl p-3 border ${darkMode ? 'border-emerald-500/20 bg-emerald-500/[0.04]' : 'border-emerald-200 bg-emerald-50/60'}`}>
                                    <div className="flex items-center gap-2 mb-2.5">
                                      <ArrowLeftRight size={12} className="text-emerald-400"/>
                                      <p className={`text-xs font-bold uppercase tracking-widest ${darkMode ? 'text-emerald-400/80' : 'text-emerald-600'}`}>
                                        {isForeignAcc(newCashMovement.account) ? 'Venta de dólares — cotización usada' : 'Compra de dólares — cotización usada'}
                                      </p>
                                    </div>
                                    <Input darkMode={darkMode} label={`Cotización (pesos por 1 ${isForeignAcc(newCashMovement.account) ? newCashMovement.account : newCashMovement.accountTo})`}
                                      type="number" symbol="$" placeholder="Ej: 1550"
                                      value={newCashMovement.exchangeRate}
                                      onChange={e => setNewCashMovement(p => ({ ...p, exchangeRate: e.target.value }))} />
                                    {transferAmountNum > 0 && (
                                      <div className={`text-xs mt-2.5 ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                                        {formatByAcc(newCashMovement.account, transferAmountNum)} → {transferRateNum > 0
                                          ? <span className="font-bold text-emerald-400">{formatByAcc(newCashMovement.accountTo, transferAmountTo)}</span>
                                          : <span className="italic opacity-60">ingresá la cotización</span>}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {/* Detalle */}
                          <div className={`rounded-2xl p-4 border ${darkMode ? 'border-white/[0.06] bg-white/[0.02]' : 'border-zinc-100 bg-zinc-50'}`}>
                            <p className={`text-xs font-bold uppercase tracking-widest mb-3 flex items-center gap-1.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>
                              <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${darkMode ? 'bg-white/10 text-zinc-300' : 'bg-zinc-200 text-zinc-600'}`}>3</span>
                              Detalle
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                              <div className="sm:col-span-3"><Input darkMode={darkMode} type="date" label="Fecha" value={newCashMovement.date} onChange={e => setNewCashMovement(p => ({ ...p, date: e.target.value }))} /></div>
                              <div className="sm:col-span-6"><Input darkMode={darkMode} label="Descripción" placeholder={newCashMovement.type === 'ingreso' ? 'Ej: Transferencia cliente, Venta efectivo...' : newCashMovement.type === 'pago' ? 'Ej: Pago proveedor, Servicio...' : newCashMovement.type === 'gasto' ? 'Ej: Publicidad Ads, Envío Extra...' : newCashMovement.type === 'stock' ? 'Opcional: se completa con el nombre del lote...' : newCashMovement.type === 'transferencia' ? 'Opcional: motivo de la transferencia...' : 'Ej: Retiro personal...'} value={newCashMovement.description} onChange={e => setNewCashMovement(p => ({ ...p, description: e.target.value }))} /></div>
                              <div className="sm:col-span-3"><Input darkMode={darkMode} label={newCashMovement.type === 'transferencia' && isForeignAcc(newCashMovement.account) ? 'Importe (US$)' : 'Importe'} type="number" symbol={newCashMovement.type === 'transferencia' && isForeignAcc(newCashMovement.account) ? 'US$' : '$'} value={newCashMovement.amount} onChange={e => setNewCashMovement(p => ({ ...p, amount: e.target.value }))} /></div>
                              {(newCashMovement.type === 'gasto' || newCashMovement.type === 'pago') && (
                                <div className="sm:col-span-12">
                                  <Input darkMode={darkMode} label="Grupo (opcional)" list="expense-groups-list"
                                    placeholder="Ej: Bauti — para agrupar pagos repetidos y que en el detalle aparezca el total, no cada pago suelto"
                                    value={newCashMovement.group} onChange={e => setNewCashMovement(p => ({ ...p, group: e.target.value }))} />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Asignación contable (gasto / compra stock) + confirmación */}
                          {newCashMovement.type === 'gasto' ? (
                            <div className={`rounded-2xl p-4 border ${darkMode ? 'border-rose-500/20 bg-rose-500/[0.04]' : 'border-rose-200 bg-rose-50/60'}`}>
                              <p className={`text-xs font-bold uppercase tracking-widest mb-3 flex items-center gap-1.5 ${darkMode ? 'text-rose-400/80' : 'text-rose-500'}`}>
                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${darkMode ? 'bg-rose-500/20 text-rose-300' : 'bg-rose-200 text-rose-700'}`}>4</span>
                                Asignación contable (opcional)
                              </p>
                              <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                                <div className="flex-1 w-full">
                                  <Select darkMode={darkMode} value={newCashMovement.batchId} onChange={e => setNewCashMovement(p => ({ ...p, batchId: e.target.value }))}
                                      options={[{ value: '', label: '-- Gasto General del Negocio --' }, ...batches.map(b => ({ value: b.id, label: b.name || 'Sin nombre' }))]} />
                                </div>
                                <Button darkMode={darkMode} onClick={handleAddCashMovement} variant="danger" className="w-full sm:w-56 flex-shrink-0">
                                  <Wallet size={15}/> Registrar Gasto
                                </Button>
                              </div>
                            </div>
                          ) : newCashMovement.type === 'stock' ? (
                            <div className={`rounded-2xl p-4 border ${darkMode ? 'border-fuchsia-500/20 bg-fuchsia-500/[0.04]' : 'border-fuchsia-200 bg-fuchsia-50/60'}`}>
                              <p className={`text-xs font-bold uppercase tracking-widest mb-3 flex items-center gap-1.5 ${darkMode ? 'text-fuchsia-400/80' : 'text-fuchsia-600'}`}>
                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] ${darkMode ? 'bg-fuchsia-500/20 text-fuchsia-300' : 'bg-fuchsia-200 text-fuchsia-700'}`}>4</span>
                                ¿De qué lote es esta compra? (obligatorio)
                              </p>
                              <p className="text-[11px] text-zinc-500 mb-3 -mt-1.5">Para asentar una compra de stock que quedó sin cuenta asignada al cargar el lote.</p>
                              <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                                <div className="flex-1 w-full">
                                  <Select darkMode={darkMode} value={newCashMovement.batchId} onChange={e => setNewCashMovement(p => ({ ...p, batchId: e.target.value }))}
                                      options={[{ value: '', label: '-- Elegí un lote --' }, ...batches.map(b => ({ value: b.id, label: b.name || 'Sin nombre' }))]} />
                                </div>
                                <Button darkMode={darkMode} onClick={handleAddCashMovement} variant="stock" className="w-full sm:w-56 flex-shrink-0">
                                  <FolderOpen size={15}/> Registrar Compra Stock
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex justify-end pt-1">
                              <Button darkMode={darkMode} onClick={handleAddCashMovement}
                                variant={newCashMovement.type === 'ingreso' ? 'primary' : newCashMovement.type === 'pago' ? 'secondary' : newCashMovement.type === 'transferencia' ? 'secondary' : 'danger'}
                                className="w-full sm:w-56">
                                {newCashMovement.type === 'ingreso' ? <ArrowDownLeft size={15}/> : newCashMovement.type === 'pago' ? <CreditCard size={15}/> : newCashMovement.type === 'transferencia' ? <ArrowLeftRight size={15}/> : <ArrowUpRight size={15}/>}
                                Registrar {newCashMovement.type === 'ingreso' ? 'Ingreso' : newCashMovement.type === 'pago' ? 'Pago' : newCashMovement.type === 'transferencia' ? 'Transferencia' : 'Retiro'}
                              </Button>
                            </div>
                          )}
                        </div>
                      </Card>

                      <Card darkMode={darkMode} className="p-0 overflow-hidden">
                        <div className={`p-4 md:p-5 border-b flex flex-wrap items-center justify-between gap-3 ${darkMode ? 'bg-[#161616] border-[#1D1D1D]' : 'bg-white border-zinc-200'}`}>
                          <div className="flex items-center gap-3 flex-wrap">
                            <h3 className="font-bold text-base tracking-tight">Historial (Movimientos y Gastos)</h3>
                            <button onClick={() => { setShowAjustesHistory(v => !v); setShowStockHistory(false); setShowIncomeHistory(false); }}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-all ${showAjustesHistory ? (darkMode ? 'bg-violet-500/20 text-violet-400 border-violet-500/40' : 'bg-violet-50 text-violet-600 border-violet-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600'}`}>
                              Historial de saldos
                            </button>
                            <button onClick={() => { setShowStockHistory(v => !v); setShowAjustesHistory(false); setShowIncomeHistory(false); }}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-all ${showStockHistory ? (darkMode ? 'bg-fuchsia-500/20 text-fuchsia-400 border-fuchsia-500/40' : 'bg-fuchsia-50 text-fuchsia-600 border-fuchsia-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600'}`}>
                              Historial de Stock
                            </button>
                            <button onClick={() => { setShowIncomeHistory(v => !v); setShowAjustesHistory(false); setShowStockHistory(false); }}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-all ${showIncomeHistory ? (darkMode ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40' : 'bg-emerald-50 text-emerald-600 border-emerald-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600'}`}>
                              Historial de Ingresos
                            </button>
                          </div>
                          {showIncomeHistory ? (
                            <div className="flex gap-1.5 flex-wrap">
                              {['TODAS', 'LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD', 'SIN_CUENTA'].map(f => (
                                <button key={f} onClick={() => setIncomeAccountFilter(f)}
                                  className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition-all ${incomeAccountFilter === f ? (darkMode ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40' : 'bg-emerald-50 text-emerald-700 border-emerald-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600'}`}>
                                  {f === 'TODAS' ? 'Todas' : accountLabel(f)}
                                </button>
                              ))}
                            </div>
                          ) : !showAjustesHistory && !showStockHistory && <div className="flex gap-1.5 flex-wrap">
                            {['TODAS', 'GASTOS', 'LEMON', 'AHORROS', 'GALICIA', 'GALICIA_GIECO', 'MERCADO_PAGO', 'CUENTA_RECAUDADORA', 'EFECTIVO', 'USDT', 'USD', 'SIN_CUENTA'].map(f => (
                              <button key={f} onClick={() => setCashFlowFilter(f)}
                                className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition-all ${cashFlowFilter === f ? (darkMode ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/40' : 'bg-indigo-50 text-indigo-700 border-indigo-300') : darkMode ? 'border-white/[0.08] text-zinc-500 hover:text-zinc-300' : 'border-zinc-200 text-zinc-400 hover:text-zinc-600'}`}>
                                {accountLabel(f)}
                              </button>
                            ))}
                          </div>}
                        </div>
                        <div className={`divide-y ${darkMode ? 'divide-zinc-800' : 'divide-zinc-100'}`}>
                          {showIncomeHistory ? (
                            <>
                              {filteredIncomeFeed.length === 0 && (
                                <div className="p-12 text-center text-sm font-medium opacity-50">No hay ingresos registrados{incomeAccountFilter !== 'TODAS' ? ' en esta cuenta' : ''}.</div>
                              )}
                              {filteredIncomeFeed.map(item => {
                                if (item.kind === 'movimiento') {
                                  return (
                                    <div key={`ing-${item.id}`} className={`flex justify-between items-center p-4 md:p-5 transition-colors group ${darkMode ? 'hover:bg-zinc-900/50 bg-[#0E0E0E]' : 'hover:bg-zinc-50 bg-white'}`}>
                                      <div className="flex items-center gap-4">
                                        <div className={`p-2.5 rounded-lg ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}><ArrowDownLeft size={20}/></div>
                                        <div>
                                          <div className="font-semibold text-sm">{item.description || 'Sin descripción'}</div>
                                          <div className="flex items-center gap-2 mt-1">
                                            <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(item.date, {month:'long', day:'numeric'})}</span>
                                            <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-emerald-500/30 text-emerald-400' : 'border-emerald-200 text-emerald-600'}`}>Ingreso</span>
                                            {item.account && (
                                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                                {accountLabel(item.account)}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-6">
                                        <span className="font-bold tracking-tight text-emerald-400 text-lg">+{formatMoney(item.amount)}</span>
                                        <button onClick={() => handleDeleteCashMovement(item.id)} className={`p-2.5 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}><Trash2 size={18}/></button>
                                      </div>
                                    </div>
                                  );
                                }
                                // Venta agrupada por ticket
                                const group = item;
                                const isExpanded = expandedIncomeSale === group.ticketId;
                                const mainProduct = group.items[0]?.productName || 'Venta';
                                const extraItems = group.items.length - 1;
                                return (
                                  <div key={`venta-${group.ticketId}`} className={darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}>
                                    <div className="flex flex-wrap justify-between items-center gap-3 p-4 md:p-5 transition-colors group">
                                      <div className="flex items-center gap-4">
                                        <div className={`p-2.5 rounded-lg ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}><ShoppingCart size={20}/></div>
                                        <div>
                                          <div className="font-semibold text-sm">{mainProduct}{extraItems > 0 ? ` +${extraItems} más` : ''}</div>
                                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                                            <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(group.date, {month:'long', day:'numeric'})}</span>
                                            <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-emerald-500/30 text-emerald-400' : 'border-emerald-200 text-emerald-600'}`}>Venta</span>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                              {accountLabel(group.account)}
                                            </span>
                                            {group.seller && (
                                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-zinc-700 text-zinc-400' : 'border-zinc-200 text-zinc-500'}`}>{group.seller}</span>
                                            )}
                                            {group.shipProfit !== 0 && (
                                              <span className={`flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md border ${darkMode ? 'border-sky-500/30 text-sky-400' : 'border-sky-200 text-sky-600'}`}>
                                                <Truck size={10}/> Envío
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-3">
                                        <span className="font-bold tracking-tight text-emerald-400 text-lg">+{formatMoney(group.totalSaleRaw)}</span>
                                        <button onClick={() => setExpandedIncomeSale(isExpanded ? null : group.ticketId)}
                                          className={`flex items-center gap-1 text-[11px] font-bold px-3 py-1.5 rounded-lg border transition-all ${darkMode ? 'border-white/[0.08] text-zinc-400 hover:text-zinc-200' : 'border-zinc-200 text-zinc-500 hover:text-zinc-800'}`}>
                                          {isExpanded ? 'Ver menos' : 'Ver más'}
                                          {isExpanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
                                        </button>
                                        {group.account !== 'SIN_CUENTA' && (
                                          <button onClick={() => handleUnlinkSaleAccount(group)}
                                            title={`Quitar de ${accountLabel(group.account)} (no borra la venta)`}
                                            className={`p-2.5 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-amber-400 hover:bg-amber-500/10' : 'text-zinc-400 hover:text-amber-600 hover:bg-amber-50'}`}>
                                            <XCircle size={18}/>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    {isExpanded && (
                                      <div className="px-4 md:px-5 pb-5">
                                        <div className={`rounded-xl border divide-y ${darkMode ? 'border-white/[0.07] divide-zinc-800' : 'border-zinc-200 divide-zinc-100'}`}>
                                          {group.items.map((it, i) => (
                                            <div key={i} className="flex justify-between items-center p-3">
                                              <div>
                                                <div className="text-sm font-semibold">{it.productName}</div>
                                                <div className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{it.variant || 'Único'} · {it.quantity} un. · {formatMoney(it.unitPrice)} c/u</div>
                                              </div>
                                              <div className="text-sm font-bold">{formatMoney((it.unitPrice || 0) * (it.quantity || 0))}</div>
                                            </div>
                                          ))}
                                          {group.shipProfit !== 0 && (
                                            <div className={`flex justify-between items-center p-3 ${darkMode ? 'bg-sky-500/[0.05]' : 'bg-sky-50/60'}`}>
                                              <div className="flex items-center gap-2">
                                                <Truck size={14} className="text-sky-400"/>
                                                <div>
                                                  <div className="text-xs font-bold uppercase tracking-widest text-sky-400">Ganancia por envío</div>
                                                  <div className={`text-[11px] ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>Cobrado {formatMoney(group.shipCharge)} · Costo {formatMoney(group.shipCost)}</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-black text-sky-400">+{formatMoney(group.shipProfit)}</div>
                                            </div>
                                          )}
                                          <div className={`flex justify-between items-center p-3 ${darkMode ? 'bg-white/[0.03]' : 'bg-zinc-50'}`}>
                                            <div className="text-xs font-bold uppercase tracking-widest opacity-60">Total venta</div>
                                            <div className="text-sm font-black text-emerald-400">{formatMoney(group.totalSaleRaw)}</div>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </>
                          ) : showStockHistory ? (
                            <>
                              {stockGroups.length === 0 && (
                                <div className="p-12 text-center text-sm font-medium opacity-50">No hay compras de stock registradas.</div>
                              )}
                              {stockGroups.map(group => {
                                const batch = batches.find(b => b.id === group.batchId);
                                const isExpanded = expandedStockGroup === group.key;
                                return (
                                  <div key={group.key} className={darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}>
                                    <div className="flex flex-wrap justify-between items-center gap-3 p-4 md:p-5 transition-colors group">
                                      <div className="flex items-center gap-4">
                                        <div className={`p-2.5 rounded-lg ${darkMode ? 'bg-fuchsia-500/10 text-fuchsia-400' : 'bg-fuchsia-50 text-fuchsia-600'}`}><FolderOpen size={20}/></div>
                                        <div>
                                          <div className="font-semibold text-sm">{group.batchName || 'Sin lote'}</div>
                                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                                            <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(group.entries[0].date, {month:'long', day:'numeric'})}</span>
                                            <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-fuchsia-500/30 text-fuchsia-400' : 'border-fuchsia-200 text-fuchsia-600'}`}>Compra Stock</span>
                                            {group.account && (
                                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                                {accountLabel(group.account)}
                                              </span>
                                            )}
                                            {group.entries.length > 1 && (
                                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-zinc-700 text-zinc-400' : 'border-zinc-200 text-zinc-500'}`}>{group.entries.length} compras</span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-3">
                                        <span className="font-bold tracking-tight text-fuchsia-500 text-lg">-{formatMoney(group.total)}</span>
                                        <button onClick={() => setExpandedStockGroup(isExpanded ? null : group.key)}
                                          className={`flex items-center gap-1 text-[11px] font-bold px-3 py-1.5 rounded-lg border transition-all ${darkMode ? 'border-white/[0.08] text-zinc-400 hover:text-zinc-200' : 'border-zinc-200 text-zinc-500 hover:text-zinc-800'}`}>
                                          {isExpanded ? 'Ver menos' : 'Ver más'}
                                          {isExpanded ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
                                        </button>
                                        <button onClick={() => handleDeleteStockGroup(group)}
                                          className={`p-2.5 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}>
                                          <Trash2 size={18}/>
                                        </button>
                                      </div>
                                    </div>
                                    {isExpanded && (() => {
                                      const items = batch?.items || [];
                                      const itemsTotal = items.reduce((s, it) => s + ((it.costArs || 0) * (it.initialStock || 0)), 0);
                                      return (
                                      <div className="px-5 pb-5">
                                        <div className={`rounded-xl border divide-y ${darkMode ? 'border-white/[0.07] divide-zinc-800' : 'border-zinc-200 divide-zinc-100'}`}>
                                          {items.length === 0 && (
                                            <div className="p-4 text-xs text-center opacity-50">Este lote no tiene productos cargados.</div>
                                          )}
                                          {items.map(it => (
                                            <div key={it.id} className="flex justify-between items-center p-3">
                                              <div>
                                                <div className="text-sm font-semibold">{it.product}</div>
                                                <div className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>{it.variant || 'Único'} · {it.currentStock ?? 0}/{it.initialStock ?? 0} unidades · {formatMoney(it.costArs)} c/u</div>
                                              </div>
                                              <div className="text-sm font-bold">{formatMoney((it.costArs || 0) * (it.initialStock || 0))}</div>
                                            </div>
                                          ))}
                                          {items.length > 0 && (
                                            <div className={`flex justify-between items-center p-3 ${darkMode ? 'bg-white/[0.03]' : 'bg-zinc-50'}`}>
                                              <div className="text-xs font-bold uppercase tracking-widest opacity-60">Total productos</div>
                                              <div className="text-sm font-black">{formatMoney(itemsTotal)}</div>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                      );
                                    })()}
                                  </div>
                                );
                              })}
                            </>
                          ) : (
                          <>
                          {filteredFeed.length === 0 && (
                            <div className="p-12 text-center text-sm font-medium opacity-50">
                              {showAjustesHistory ? 'No hay ajustes de saldo registrados.' : 'No hay registros para este filtro.'}
                            </div>
                          )}
                          {filteredFeed.slice(0, historyDisplayLimit).map(item => {
                            if (item.kind === 'gasto') {
                              return (
                                <div key={`gasto-${item.id}`} className={`flex justify-between items-center p-4 md:p-5 transition-colors group ${darkMode ? 'hover:bg-zinc-900/50 bg-[#0E0E0E]' : 'hover:bg-zinc-50 bg-white'}`}>
                                  <div className="flex items-center gap-4">
                                    <div className={`p-2.5 rounded-lg ${darkMode ? 'bg-red-500/10 text-red-500' : 'bg-red-50 text-red-600'}`}><Wallet size={20}/></div>
                                    <div>
                                      <div className="font-semibold text-sm">{item.description || 'Sin descripción'}</div>
                                      <div className="flex items-center gap-2 mt-1">
                                        <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(item.date, {month:'long', day:'numeric'})}</span>
                                        <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-red-500/30 text-red-400' : 'border-red-200 text-red-600'}`}>Gasto</span>
                                        {item.account && (
                                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                            {accountLabel(item.account)}
                                          </span>
                                        )}
                                        {item.batchName && (<span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-zinc-700 text-zinc-400' : 'border-zinc-200 text-zinc-500'}`}>{item.batchName}</span>)}
                                        <GroupBadge darkMode={darkMode} group={item.group}
                                          isEditing={editingGroupId === `gasto-${item.id}`}
                                          editValue={editingGroupValue}
                                          onStartEdit={() => { setEditingGroupId(`gasto-${item.id}`); setEditingGroupValue(item.group || ''); }}
                                          onChangeEdit={setEditingGroupValue}
                                          onSave={() => handleSetGroup('gasto', item.id, editingGroupValue)}
                                          onCancel={() => setEditingGroupId(null)} />
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-6">
                                    <span className="font-bold tracking-tight text-red-500 text-lg">-{formatMoney(item.amount)}</span>
                                    <button onClick={() => handleDeleteExpense(item.id)} className={`p-2.5 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}><Trash2 size={18}/></button>
                                  </div>
                                </div>
                              );
                            }
                            const m = item;
                            const isIngreso = m.type === 'ingreso';
                            const isAjuste  = m.type === 'ajuste';
                            const isPago    = m.type === 'pago';
                            const isStock   = m.type === 'stock';
                            const isTransferencia = m.type === 'transferencia';
                            const iconEl    = isAjuste ? <Settings size={20}/> : isIngreso ? <ArrowDownLeft size={20}/> : isPago ? <CreditCard size={20}/> : isStock ? <FolderOpen size={20}/> : isTransferencia ? <ArrowLeftRight size={20}/> : <ArrowUpRight size={20}/>;
                            const colorIcon = isAjuste ? (darkMode ? 'bg-violet-500/10 text-violet-400' : 'bg-violet-50 text-violet-600') : isIngreso ? (darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600') : isPago ? (darkMode ? 'bg-blue-500/10 text-blue-400' : 'bg-blue-50 text-blue-600') : isStock ? (darkMode ? 'bg-fuchsia-500/10 text-fuchsia-400' : 'bg-fuchsia-50 text-fuchsia-600') : isTransferencia ? (darkMode ? 'bg-sky-500/10 text-sky-400' : 'bg-sky-50 text-sky-600') : (darkMode ? 'bg-amber-500/10 text-amber-400' : 'bg-amber-50 text-amber-600');
                            const colorBadge = isAjuste ? (darkMode ? 'border-violet-500/30 text-violet-400' : 'border-violet-200 text-violet-600') : isIngreso ? (darkMode ? 'border-emerald-500/30 text-emerald-400' : 'border-emerald-200 text-emerald-600') : isPago ? (darkMode ? 'border-blue-500/30 text-blue-400' : 'border-blue-200 text-blue-600') : isStock ? (darkMode ? 'border-fuchsia-500/30 text-fuchsia-400' : 'border-fuchsia-200 text-fuchsia-600') : isTransferencia ? (darkMode ? 'border-sky-500/30 text-sky-400' : 'border-sky-200 text-sky-600') : (darkMode ? 'border-amber-500/30 text-amber-400' : 'border-amber-200 text-amber-600');
                            const colorAmt  = isAjuste ? (darkMode ? 'text-violet-400' : 'text-violet-600') : isIngreso ? 'text-emerald-400' : isPago ? (darkMode ? 'text-blue-400' : 'text-blue-600') : isStock ? (darkMode ? 'text-fuchsia-400' : 'text-fuchsia-600') : isTransferencia ? (darkMode ? 'text-sky-400' : 'text-sky-600') : 'text-amber-400';
                            const badgeLabel = isAjuste ? 'Ajuste' : isIngreso ? 'Ingreso' : isPago ? 'Pago' : isStock ? 'Compra Stock' : isTransferencia ? 'Transferencia' : 'Retiro';
                            const isConversion = isTransferencia && !!m.exchangeRate;
                            const amtLabel   = isAjuste ? formatMoney(m.amount) : isIngreso ? '+' + formatMoney(m.amount) : isTransferencia ? formatByAcc(m.account, m.amount) : '-' + formatMoney(m.amount);
                            return (
                              <div key={`mov-${m.id}`} className={`flex justify-between items-center p-4 md:p-5 transition-colors group ${darkMode ? 'hover:bg-zinc-900/50 bg-[#0E0E0E]' : 'hover:bg-zinc-50 bg-white'}`}>
                                <div className="flex items-center gap-4">
                                  <div className={`p-2.5 rounded-lg ${colorIcon}`}>{iconEl}</div>
                                  <div>
                                    <div className="font-semibold text-sm">{m.description || 'Sin descripción'}</div>
                                    <div className="flex items-center gap-2 mt-1">
                                      <span className={`text-[11px] font-medium ${darkMode ? 'text-zinc-500' : 'text-zinc-400'}`}>{safeDateStr(m.date, {month:'long', day:'numeric'})}</span>
                                      <span className="text-zinc-300 dark:text-zinc-700">•</span>
                                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${colorBadge}`}>{badgeLabel}</span>
                                      {isTransferencia ? (
                                        <>
                                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                            {accountLabel(m.account)} → {accountLabel(m.accountTo)}
                                          </span>
                                          {isConversion && (
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-emerald-500/30 text-emerald-400' : 'border-emerald-200 text-emerald-600'}`}>
                                              Cotización {formatMoney(m.exchangeRate)}
                                            </span>
                                          )}
                                        </>
                                      ) : m.account && (
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${darkMode ? 'border-indigo-500/30 text-indigo-400' : 'border-indigo-200 text-indigo-600'}`}>
                                          {accountLabel(m.account)}
                                        </span>
                                      )}
                                      {isPago && (
                                        <GroupBadge darkMode={darkMode} group={m.group}
                                          isEditing={editingGroupId === `pago-${m.id}`}
                                          editValue={editingGroupValue}
                                          onStartEdit={() => { setEditingGroupId(`pago-${m.id}`); setEditingGroupValue(m.group || ''); }}
                                          onChangeEdit={setEditingGroupValue}
                                          onSave={() => handleSetGroup('pago', m.id, editingGroupValue)}
                                          onCancel={() => setEditingGroupId(null)} />
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-6">
                                  {isConversion ? (
                                    <div className="text-right">
                                      <div className={`font-bold tracking-tight text-base ${colorAmt}`}>{formatByAcc(m.account, m.amount)} → {formatByAcc(m.accountTo, m.amountTo)}</div>
                                    </div>
                                  ) : (
                                    <span className={`font-bold tracking-tight text-lg ${colorAmt}`}>{amtLabel}</span>
                                  )}
                                  {!isAjuste && <button onClick={() => handleDeleteCashMovement(m.id)} className={`p-2.5 rounded-lg opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-all ${darkMode ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:text-red-600 hover:bg-red-50'}`}><Trash2 size={18}/></button>}
                                </div>
                              </div>
                            );
                          })}
                          {filteredFeed.length > historyDisplayLimit && (
                            <div className="p-3 text-center">
                              <Button darkMode={darkMode} variant="outline" onClick={() => setHistoryDisplayLimit(prev => prev + 10)} className="h-9 text-xs">
                                Ver 10 más ({filteredFeed.length - historyDisplayLimit} restantes)
                              </Button>
                            </div>
                          )}
                          </>
                          )}
                        </div>
                      </Card>

                    </div>
                  );
                })()}

            {/* --- PESTAÑA META ADS --- */}
            {activeTab === 'metaads' && (() => {
              // Mismo lenguaje visual que Inicio: paneles planos #0A0A0A, títulos de sección de 15px con
              // una línea de explicación, tarjetas PremiumMetricCard agrupadas por tema.
              const panel = `rounded-2xl p-4 sm:p-5 border ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200/80'}`;
              const tituloSeccion = `text-[15px] font-semibold tracking-tight ${darkMode ? 'text-zinc-100' : 'text-zinc-900'}`;
              const fuerte = darkMode ? 'text-zinc-100' : 'text-zinc-900';
              const seccion = (titulo, descripcion, children) => (
                <div>
                  <div className="mb-3">
                    <h3 className={tituloSeccion}>{titulo}</h3>
                    {descripcion && <p className="text-[13px] mt-0.5 text-zinc-500">{descripcion}</p>}
                  </div>
                  {children}
                </div>
              );
              const separador = <div className={`h-px w-full my-2 ${darkMode ? 'bg-white/[0.06]' : 'bg-zinc-200'}`} />;
              return (
              <div className="space-y-5 animate-in fade-in duration-300">

                {/* Encabezado + período (igual que el selector de Inicio) */}
                <div className={`p-4 rounded-2xl border flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 ${darkMode ? 'bg-[#0A0A0A] border-white/[0.06]' : 'bg-white border-zinc-200'}`}>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{background:'rgba(99,102,241,0.12)'}}>
                      <Target size={16} style={{color:'#6366f1'}}/>
                    </div>
                    <div>
                      <h3 className={`text-[15px] font-semibold tracking-tight ${fuerte}`}>Publicidad en Meta</h3>
                      <p className="text-[13px] text-zinc-500 mt-0.5">Lo que gastaste en Facebook e Instagram cruzado con las ventas reales.</p>
                    </div>
                  </div>
                  <div className="w-full lg:w-auto flex flex-col md:flex-row gap-3 md:items-center">
                    <div className="w-full md:w-64 flex-shrink-0">
                      <Select darkMode={darkMode} value={metaPeriod} onChange={e => setMetaPeriod(e.target.value)}
                        options={[
                          {value:'today',      label:'Hoy'},
                          {value:'yesterday',  label:'Ayer'},
                          {value:'last_7d',    label:'Últimos 7 días'},
                          {value:'last_14d',   label:'Últimos 14 días'},
                          {value:'last_30d',   label:'Últimos 30 días'},
                          {value:'this_month', label:'Este mes'},
                          {value:'last_month', label:'Mes anterior'},
                          {value:'last_90d',   label:'Últimos 90 días'},
                          {value:'historico',  label:'Histórico completo'},
                          {value:'custom',     label:'Rango personalizado'},
                        ]}
                      />
                    </div>
                    {metaPeriod === 'custom' && (
                      <div className="flex items-center gap-2 animate-in slide-in-from-right-2 w-full md:w-auto">
                        <Input darkMode={darkMode} type="date" value={metaCustomRange.start}
                          onChange={e => setMetaCustomRange(r => ({...r, start: e.target.value}))} />
                        <span className="text-zinc-500 font-bold flex-shrink-0">—</span>
                        <Input darkMode={darkMode} type="date" value={metaCustomRange.end}
                          onChange={e => setMetaCustomRange(r => ({...r, end: e.target.value}))} />
                      </div>
                    )}
                    <Button darkMode={darkMode} onClick={fetchMetaInsights} disabled={metaLoading} className="flex-shrink-0">
                      <RefreshCw size={14} className={metaLoading ? 'animate-spin' : ''}/>
                      {metaLoading ? 'Cargando...' : 'Actualizar'}
                    </Button>
                  </div>
                </div>

                {/* Error */}
                {metaError && (
                  <div className={`p-4 rounded-2xl border text-sm flex items-center gap-3 ${darkMode ? 'border-red-500/20 bg-red-500/[0.06] text-red-300' : 'border-red-200 bg-red-50 text-red-600'}`}>
                    <XCircle size={16} className="flex-shrink-0"/>
                    <span>{metaError}</span>
                  </div>
                )}

                {/* Cargando por primera vez */}
                {metaLoading && !metaData && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3">
                    {Array.from({length:10}).map((_,i) => (
                      <div key={i} className={`rounded-xl h-[124px] animate-pulse ${darkMode ? 'bg-[#0A0A0A]' : 'bg-zinc-100'}`}/>
                    ))}
                  </div>
                )}

                {/* Estado vacío */}
                {!metaData && !metaLoading && !metaError && (
                  <div className={`${panel} py-14 text-center`}>
                    <div className="w-11 h-11 rounded-xl mx-auto mb-4 flex items-center justify-center" style={{background:'rgba(99,102,241,0.12)'}}>
                      <Target size={18} style={{color:'#6366f1'}}/>
                    </div>
                    <p className={`text-[15px] font-semibold ${fuerte}`}>Todavía no hay datos de Meta</p>
                    <p className="text-[13px] text-zinc-500 mt-1 mb-5">Elegí un período y tocá Actualizar.</p>
                    <Button darkMode={darkMode} onClick={fetchMetaInsights}>Cargar datos de Meta</Button>
                  </div>
                )}

                {/* Datos */}
                {metaData && (() => {
                  const adSpend    = parseFloat(metaData.spend || 0);
                  const reach      = parseInt(metaData.reach || 0);
                  const frequency  = parseFloat(metaData.frequency || 0);
                  const ctr        = parseFloat(metaData.ctr || 0);
                  const cpm        = parseFloat(metaData.cpm || 0);
                  const impressions= parseInt(metaData.impressions || 0);
                  const clicks     = parseInt(metaData.clicks || 0);
                  const purchases  = parseInt(
                    metaData.actions?.find(a => ['purchase','offsite_conversion.fb_pixel_purchase','omni_purchase'].includes(a.action_type))?.value || 0
                  );
                  const { revenue, grossProfit, totalAllRevenue, adsByDate, allByDate, salesCount, adsByCampaign, byAdType } = metaFirebaseStats;
                  const roas = adSpend > 0 ? revenue / adSpend : 0;
                  const roasProfit = adSpend > 0 ? grossProfit / adSpend : 0;
                  const mer  = adSpend > 0 ? totalAllRevenue / adSpend : 0;
                  const cpa  = purchases > 0 ? adSpend / purchases : 0;
                  const newAdsCount = byAdType['Nuevo - Publicidad'].count;
                  const cacNuevo = newAdsCount > 0 ? adSpend / newAdsCount : 0;
                  const cpvAds   = salesCount > 0 ? adSpend / salesCount : 0;

                  const dailySpend       = metaDailyData.map(d => parseFloat(d.spend||0));
                  const dailyCtr         = metaDailyData.map(d => parseFloat(d.ctr||0));
                  const dailyReach       = metaDailyData.map(d => parseInt(d.reach||0));
                  const dailyFrequency   = metaDailyData.map(d => parseFloat(d.frequency||0));
                  const dailyCpm         = metaDailyData.map(d => parseFloat(d.cpm||0));
                  const dailyPurchases   = metaDailyData.map(d => parseInt(d.actions?.find(a => ['purchase','offsite_conversion.fb_pixel_purchase','omni_purchase'].includes(a.action_type))?.value||0));
                  const dailyLabels      = metaDailyData.map(d => d.date_start ? d.date_start.slice(5).replace('-','/') : '');

                  const dailyRoas     = metaDailyData.map((d, i) => { const sp = dailySpend[i]; const r = adsByDate[d.date_start]?.revenue || 0; return sp > 0 ? r / sp : 0; });
                  const dailyRoasP    = metaDailyData.map((d, i) => { const sp = dailySpend[i]; const e = adsByDate[d.date_start]; const gp = e ? e.revenue - e.cost : 0; return sp > 0 ? gp / sp : 0; });
                  const dailyMer      = metaDailyData.map((d, i) => { const sp = dailySpend[i]; const r = allByDate[d.date_start] || 0; return sp > 0 ? r / sp : 0; });
                  const dailyCpa         = metaDailyData.map((d, i) => { const p = dailyPurchases[i]; return p > 0 ? dailySpend[i] / p : 0; });
                  const dailySalesCount  = metaDailyData.map(d => adsByDate[d.date_start]?.count || 0);
                  const dailyTicketAvg   = metaDailyData.map(d => { const e = adsByDate[d.date_start]; return e && e.count > 0 ? e.revenue / e.count : 0; });
                  const monthlyLabels    = monthlyAdsCostTrend.map(m => m.label);
                  const monthlyCacNuevo  = monthlyAdsCostTrend.map(m => m.cacNuevo || 0);
                  const monthlyCpvAds    = monthlyAdsCostTrend.map(m => m.cpvAds || 0);

                  const fARS = v => formatMoney(v);
                  const linea = (arr) => arr.length >= 2 ? arr : null;
                  const fVeces = v => `${v.toFixed(2)}×`;
                  const grilla = 'grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-3';
                  const grilla4 = 'grid grid-cols-2 lg:grid-cols-4 gap-3';

                  // Tablas (campañas): mismo estilo en las dos.
                  const th = 'pb-3 text-[12px] font-medium text-zinc-500';
                  const fila = `border-t text-[13px] transition-colors ${darkMode ? 'border-white/[0.05] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50'}`;
                  const celda = `py-3 px-3 text-right tabular-nums ${darkMode ? 'text-zinc-300' : 'text-zinc-600'}`;

                  // Ganancia real por campaña (cruce Meta + Firebase)
                  const campaignNames = new Set([...metaCampaigns.map(c => c.name), ...Object.keys(adsByCampaign)]);
                  const filasCampania = Array.from(campaignNames).map(name => {
                    const metaC = metaCampaigns.find(c => c.name === name);
                    const spend = metaC ? parseFloat(metaC.insights?.spend || 0) : null;
                    const fb = adsByCampaign[name] || { revenue: 0, cost: 0, count: 0 };
                    const realProfit = fb.revenue - fb.cost;
                    const rent = spend != null ? realProfit - spend : null;
                    return { name, spend, ...fb, realProfit, rentabilidad: rent };
                  }).sort((a, b) => b.realProfit - a.realProfit);


                  return (
                    <>
                      {/* Tarjetas + Proyecciones (slider, igual que en Inicio) */}
                      <MetricSlider
                        darkMode={darkMode}
                        ariaLabel="métricas y proyecciones de Meta Ads"
                        pages={[
                          { id: 'metrics', content: (
                            <div className="space-y-5">
                              {seccion("Inversión y retorno", "Cuánto pusiste en anuncios y cuánto volvió en ventas.", (
                                <div className={grilla}>
                                  <PremiumMetricCard darkMode={darkMode} title="Gasto en Ads" value={fARS(adSpend)} subtitle="Facebook e Instagram" lineSparkline={linea(dailySpend)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fARS} tooltip="Plata total que gastaste en publicidad en Meta durante el período" />
                                  <PremiumMetricCard darkMode={darkMode} title="ROAS" value={fVeces(roas)} subtitle="ventas por cada $1 de ads" lineSparkline={linea(dailyRoas)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fVeces} tooltip="Por cada peso que invertís en ads, cuántos pesos en ventas generás. Arriba de 3x es bueno, arriba de 5x es excelente" />
                                  <PremiumMetricCard darkMode={darkMode} title="ROAS (Ganancia)" value={fVeces(roasProfit)} subtitle="ganancia por cada $1 de ads" lineSparkline={linea(dailyRoasP)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fVeces} tooltip="Por cada peso invertido en ads, cuánto ganás neto descontando el costo del producto. Arriba de 1x significa que los ads son rentables" />
                                  <PremiumMetricCard darkMode={darkMode} title="MER" value={fVeces(mer)} subtitle="facturación total ÷ gasto" lineSparkline={linea(dailyMer)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fVeces} tooltip="Cuánto factura el negocio en total por cada peso que gastás en publicidad. Mide el impacto general de los ads" />
                                  <PremiumMetricCard darkMode={darkMode} title="Ventas por Ads" value={salesCount.toLocaleString('es-AR')} subtitle="pedidos de clientes de publicidad" lineSparkline={linea(dailySalesCount)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={v => `${v} pedido${v !== 1 ? 's' : ''}`} tooltip="Total de ventas registradas como provenientes de publicidad en el período seleccionado" />
                                </div>
                              ))}
                              {separador}
                              {seccion("Costo por cliente", "Cuánto te sale conseguir cada cliente y cada venta.", (
                                <div className={grilla4}>
                                  <PremiumMetricCard darkMode={darkMode} title="CAC — Cliente nuevo" value={newAdsCount > 0 ? fARS(cacNuevo) : '—'} subtitle={`${newAdsCount} cliente${newAdsCount !== 1 ? 's' : ''} nuevo${newAdsCount !== 1 ? 's' : ''} · por mes`} lineSparkline={monthlyCacNuevo.filter(v => v > 0).length >= 2 ? monthlyCacNuevo : null} lineSparklineLabels={monthlyLabels} lineSparklineFormatter={fARS} tooltip="Gasto en Meta Ads del período ÷ cantidad de clientes en su PRIMERA compra marcados como 'Nuevo - Publicidad'. Solo primera compra, no cuenta recompras. El gráfico muestra la evolución mes a mes." />
                                  <PremiumMetricCard darkMode={darkMode} title="Costo por venta" value={salesCount > 0 ? fARS(cpvAds) : '—'} subtitle={`${salesCount} pedido${salesCount !== 1 ? 's' : ''} · por mes`} lineSparkline={monthlyCpvAds.filter(v => v > 0).length >= 2 ? monthlyCpvAds : null} lineSparklineLabels={monthlyLabels} lineSparklineFormatter={fARS} tooltip="Gasto en Meta Ads del período ÷ TOTAL de pedidos de clientes de origen ads (primera compra 'Nuevo - Publicidad' + recompras 'Clientes - Publicidad'). Incluye recompras. El gráfico muestra la evolución mes a mes." />
                                  <PremiumMetricCard darkMode={darkMode} title="Ticket promedio" value={salesCount > 0 ? fARS(revenue / salesCount) : '—'} subtitle="por pedido de publicidad" lineSparkline={linea(dailyTicketAvg)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fARS} tooltip="Valor promedio de cada venta atribuida a ads. Cuanto más alto, más eficiente es la inversión publicitaria" />
                                  <PremiumMetricCard darkMode={darkMode} title="CPA (píxel de Meta)" value={cpa > 0 ? fARS(cpa) : '—'} subtitle={`${purchases} conversión${purchases !== 1 ? 'es' : ''} según Meta`} lineSparkline={linea(dailyCpa)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fARS} tooltip="Cuánto te cuesta conseguir un cliente según el píxel de Meta. Mientras más bajo mejor, ideal que sea menor al margen de ganancia del producto" />
                                </div>
                              ))}
                              {separador}
                              {seccion("Alcance de los anuncios", "Cuánta gente los vio y cuánto interés generaron.", (
                                <div className={grilla4}>
                                  <PremiumMetricCard darkMode={darkMode} title="Alcance" value={reach.toLocaleString('es-AR')} subtitle="personas distintas" lineSparkline={linea(dailyReach)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={v => v.toLocaleString('es-AR')} tooltip="Cantidad de personas distintas que vieron tu anuncio al menos una vez" />
                                  <PremiumMetricCard darkMode={darkMode} title="Frecuencia" value={frequency.toFixed(2)} subtitle="veces que lo vio cada uno" lineSparkline={linea(dailyFrequency)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={v => v.toFixed(2)} tooltip="Cuántas veces en promedio vio tu anuncio cada persona. Entre 1.5 y 3 es ideal, más de 3 puede cansar a la audiencia" />
                                  <PremiumMetricCard darkMode={darkMode} title="CTR" value={`${ctr.toFixed(2)}%`} subtitle={`${clicks.toLocaleString('es-AR')} clics · ${impressions.toLocaleString('es-AR')} impr.`} lineSparkline={linea(dailyCtr)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={v => `${v.toFixed(2)}%`} tooltip="De cada 100 personas que vieron tu anuncio, cuántas hicieron click. Arriba de 1% es aceptable, arriba de 2% es bueno" />
                                  <PremiumMetricCard darkMode={darkMode} title="CPM" value={fARS(cpm)} subtitle="cada 1.000 impresiones" lineSparkline={linea(dailyCpm)} lineSparklineLabels={dailyLabels} lineSparklineFormatter={fARS} tooltip="Cuánto pagás para que 1000 personas vean tu anuncio. Mientras más bajo, más barato es llegar a la gente" />
                                </div>
                              ))}
                            </div>
                          ) },
                          { id: 'gasto', content: (
                            <ProjectionChart darkMode={darkMode} title="Gasto en Ads Proyectado"
                              subtitle="Desde el 1 de junio de 2026" projection={metaAdsSpendProjection}
                              valueFormatter={fARS} axisFormatter={formatCompact} />
                          ) },
                          { id: 'facturacion', content: (
                            <ProjectionChart darkMode={darkMode} title="Facturación por Ads Proyectada"
                              subtitle="Ventas atribuidas a publicidad, desde el 1 de junio de 2026" projection={metaAdsRevenueProjection}
                              valueFormatter={fARS} axisFormatter={formatCompact} />
                          ) },
                          { id: 'cpa', content: (
                            <ProjectionChart darkMode={darkMode} title="CPA — Tendencia Proyectada"
                              subtitle="Gasto ÷ clientes nuevos por ads, desde el 1 de junio de 2026" projection={metaAdsCpaProjection}
                              valueFormatter={fARS} axisFormatter={fARS} />
                          ) },
                        ]}
                      />

                      {/* ¿Los anuncios dejan plata? — se elige qué clientes mirar (nuevos / los que vuelven / todos)
                          y se cuenta en palabras: cuántos compraron, cuánto pagaron, cuánto quedó después de la
                          mercadería y, restando lo gastado en Meta, cuánto quedó al final. */}
                      {(() => {
                        const nuevos = byAdType['Nuevo - Publicidad'];
                        const vuelven = byAdType['Clientes - Publicidad'];
                        const todos = {
                          revenue: nuevos.revenue + vuelven.revenue,
                          netProfit: nuevos.netProfit + vuelven.netProfit,
                          count: nuevos.count + vuelven.count,
                        };
                        const periodoTexto = {
                          today: 'Hoy', yesterday: 'Ayer', last_7d: 'En los últimos 7 días', last_14d: 'En los últimos 14 días',
                          last_30d: 'En los últimos 30 días', this_month: 'Este mes', last_month: 'El mes pasado',
                          last_90d: 'En los últimos 90 días', historico: 'Desde que hay datos', custom: 'En el rango elegido',
                        }[metaPeriod] || 'En el período';
                        const vistas = [
                          { key: 'nuevos', label: 'Clientes nuevos', punto: 'bg-blue-500' },
                          { key: 'vuelven', label: 'Clientes que vuelven', punto: 'bg-violet-500' },
                          { key: 'todos', label: 'Todos', punto: darkMode ? 'bg-zinc-400' : 'bg-zinc-500' },
                        ];
                        const vista = metaVistaClientes;
                        const d = vista === 'nuevos' ? nuevos : vista === 'vuelven' ? vuelven : todos;
                        const restaGasto = vista !== 'vuelven';
                        const final = restaGasto ? d.netProfit - adSpend : d.netProfit;
                        const gana = final >= 0;
                        const plural = (n, uno, varios) => `${n.toLocaleString('es-AR')} ${n === 1 ? uno : varios}`;
                        const titular = vista === 'nuevos'
                          ? <>{periodoTexto} te compraron <b className={fuerte}>{plural(d.count, 'cliente nuevo', 'clientes nuevos')}</b> que llegaron por un anuncio.</>
                          : vista === 'vuelven'
                            ? <>{periodoTexto} te volvieron a comprar <b className={fuerte}>{plural(d.count, 'vez', 'veces')}</b> clientes que en su momento llegaron por un anuncio.</>
                            : <>{periodoTexto} hubo <b className={fuerte}>{plural(d.count, 'pedido', 'pedidos')}</b> de clientes que vinieron por anuncios ({nuevos.count} de clientes nuevos y {vuelven.count} de clientes que vuelven).</>;
                        const caja = `rounded-xl p-4 ${darkMode ? 'bg-white/[0.03]' : 'bg-zinc-50'}`;
                        const etiqueta = `text-[13px] font-medium ${darkMode ? 'text-zinc-300' : 'text-zinc-600'}`;
                        const numero = 'text-[22px] sm:text-[24px] font-bold tracking-tight tabular-nums mt-1';
                        const signo = <div className="hidden lg:flex items-center justify-center text-xl font-bold text-zinc-500 px-1" />;
                        return (
                          <div className={panel}>
                            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3 mb-4">
                              <div>
                                <h3 className={tituloSeccion}>¿Los anuncios dejan plata?</h3>
                                <p className="text-[13px] mt-0.5 text-zinc-500">Elegí qué clientes querés mirar.</p>
                              </div>
                              <div className={`inline-flex p-1 rounded-xl self-start ${darkMode ? 'bg-white/[0.04]' : 'bg-zinc-100'}`}>
                                {vistas.map(v => (
                                  <button key={v.key} type="button" onClick={() => setMetaVistaClientes(v.key)}
                                    className={`px-3 h-8 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-colors ${vista === v.key
                                      ? (darkMode ? 'bg-[#1a1a1a] text-zinc-100' : 'bg-white text-zinc-900 shadow-sm')
                                      : (darkMode ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-500 hover:text-zinc-800')}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${v.punto}`} />{v.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <p className={`text-[15px] leading-relaxed mb-4 ${darkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>{titular}</p>

                            <div className={`grid grid-cols-1 sm:grid-cols-2 ${restaGasto ? 'lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]' : 'lg:grid-cols-[1fr_auto_1fr]'} gap-2 lg:gap-0 items-stretch`}>
                              <div className={caja}>
                                <p className={etiqueta}>Te pagaron</p>
                                <p className={`${numero} ${fuerte}`}>{fARS(d.revenue)}</p>
                                <p className="text-[12px] text-zinc-500 mt-1">lo que facturaste con estas ventas</p>
                              </div>
                              {React.cloneElement(signo, {}, '→')}
                              <div className={caja}>
                                <p className={etiqueta}>Ganancia de esas ventas</p>
                                <p className={`${numero} ${fuerte}`}>{fARS(d.netProfit)}</p>
                                <p className="text-[12px] text-zinc-500 mt-1">después de pagar la mercadería</p>
                              </div>
                              {restaGasto && <>
                                {React.cloneElement(signo, {}, '−')}
                                <div className={caja}>
                                  <p className={etiqueta}>Gastaste en anuncios</p>
                                  <p className={`${numero} ${darkMode ? 'text-rose-300' : 'text-rose-600'}`}>{fARS(adSpend)}</p>
                                  <p className="text-[12px] text-zinc-500 mt-1">{vista === 'nuevos' ? 'todo lo de Meta, como si fuera solo para traer nuevos' : 'todo lo de Meta en el período'}</p>
                                </div>
                                {React.cloneElement(signo, {}, '=')}
                                <div className={`rounded-xl p-4 ${gana ? (darkMode ? 'bg-emerald-500/[0.08]' : 'bg-emerald-50') : (darkMode ? 'bg-rose-500/[0.08]' : 'bg-rose-50')}`}>
                                  <p className={`text-[13px] font-medium ${gana ? (darkMode ? 'text-emerald-300' : 'text-emerald-700') : (darkMode ? 'text-rose-300' : 'text-rose-700')}`}>{gana ? 'Te quedó' : 'Perdiste'}</p>
                                  <p className={`${numero} ${gana ? (darkMode ? 'text-emerald-400' : 'text-emerald-600') : (darkMode ? 'text-rose-400' : 'text-rose-600')}`}>{fARS(Math.abs(final))}</p>
                                  <p className="text-[12px] text-zinc-500 mt-1">{gana ? 'limpio, después de los anuncios' : 'los anuncios costaron más de lo que dejaron'}</p>
                                </div>
                              </>}
                            </div>

                            {/* Por cliente / por pedido: la cuenta que importa para saber si conviene seguir pautando */}
                            {d.count > 0 && (
                              <div className={`mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2`}>
                                {vista === 'nuevos' && (
                                  <div className={caja}>
                                    <p className={etiqueta}>Cada cliente nuevo te costó</p>
                                    <p className={`text-[18px] font-bold tabular-nums mt-1 ${fuerte}`}>{fARS(adSpend / d.count)}</p>
                                    <p className="text-[12px] text-zinc-500 mt-1">en anuncios</p>
                                  </div>
                                )}
                                <div className={caja}>
                                  <p className={etiqueta}>{vista === 'nuevos' ? 'Y te dejó de ganancia' : 'Ganancia por pedido'}</p>
                                  <p className={`text-[18px] font-bold tabular-nums mt-1 ${fuerte}`}>{fARS(d.netProfit / d.count)}</p>
                                  <p className="text-[12px] text-zinc-500 mt-1">{vista === 'nuevos' ? 'en su primera compra' : 'en promedio'}</p>
                                </div>
                                <div className={caja}>
                                  <p className={etiqueta}>Compra promedio</p>
                                  <p className={`text-[18px] font-bold tabular-nums mt-1 ${fuerte}`}>{fARS(d.revenue / d.count)}</p>
                                  <p className="text-[12px] text-zinc-500 mt-1">lo que paga cada uno</p>
                                </div>
                                {vista !== 'nuevos' && (
                                  <div className={caja}>
                                    <p className={etiqueta}>{vista === 'vuelven' ? 'Sobre el total de ventas por ads' : 'Clientes nuevos en el total'}</p>
                                    <p className={`text-[18px] font-bold tabular-nums mt-1 ${fuerte}`}>{todos.revenue > 0 ? `${Math.round(((vista === 'vuelven' ? vuelven.revenue : nuevos.revenue) / todos.revenue) * 100)}%` : '—'}</p>
                                    <p className="text-[12px] text-zinc-500 mt-1">de lo facturado por publicidad</p>
                                  </div>
                                )}
                              </div>
                            )}

                            {vista === 'vuelven' && (
                              <p className="text-[12px] text-zinc-500 mt-3">Acá no se resta el gasto en anuncios: estos clientes ya los habías conseguido antes. Son la plata que siguen dejando los clientes que trajo la publicidad.</p>
                            )}
                          </div>
                        );
                      })()}

                      {/* Anuncios cruzados con el bot de WhatsApp: gasto, clientes, ventas y ROAS por anuncio */}
                      <AnunciosWhatsApp db={db} darkMode={darkMode} metaPeriod={metaPeriod} metaCustomRange={metaCustomRange} />

                      {/* Campañas activas */}
                      {metaCampaignsLoading && (
                        <div className={panel}>
                          <h3 className={`${tituloSeccion} mb-4`}>Campañas activas</h3>
                          <div className="space-y-2">
                            {[0,1,2].map(i => (
                              <div key={i} className={`h-10 rounded-lg animate-pulse ${darkMode ? 'bg-white/[0.04]' : 'bg-zinc-100'}`}/>
                            ))}
                          </div>
                        </div>
                      )}
                      {!metaCampaignsLoading && metaCampaigns.length > 0 && (
                        <div className={panel}>
                          <div className="flex items-start justify-between gap-3 mb-4">
                            <div>
                              <h3 className={tituloSeccion}>Campañas activas</h3>
                              <p className="text-[13px] mt-0.5 text-zinc-500">Lo que reporta Meta de cada campaña en el período.</p>
                            </div>
                            <span className={`shrink-0 text-[12px] px-2 py-0.5 rounded-full font-semibold ${darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}>
                              {metaCampaigns.length} activa{metaCampaigns.length !== 1 ? 's' : ''}
                            </span>
                          </div>
                          <div className="overflow-x-auto -mx-1">
                            <table className="w-full min-w-[520px]">
                              <thead>
                                <tr>
                                  <th className={`${th} text-left pr-4 pl-1`}>Campaña</th>
                                  <th className={`${th} text-right px-3`}>Gasto</th>
                                  <th className={`${th} text-right px-3`}>ROAS</th>
                                  <th className={`${th} text-right px-3`}>CTR</th>
                                  <th className={`${th} text-right px-3`}>CPA</th>
                                  <th className={`${th} text-right pl-3 pr-1`}>Conv.</th>
                                </tr>
                              </thead>
                              <tbody>
                                {metaCampaigns.map(c => {
                                  const ins = c.insights;
                                  const spend = parseFloat(ins?.spend || 0);
                                  const cctr = parseFloat(ins?.ctr || 0);
                                  const cpur = parseInt(ins?.actions?.find(a => ['purchase','offsite_conversion.fb_pixel_purchase','omni_purchase'].includes(a.action_type))?.value || 0);
                                  const ccpa = cpur > 0 ? spend / cpur : 0;
                                  const roasRaw = ins?.purchase_roas?.find?.(r => ['omni_purchase','offsite_conversion.fb_pixel_purchase','purchase'].includes(r.action_type))?.value ?? ins?.purchase_roas?.[0]?.value ?? null;
                                  return (
                                    <tr key={c.id} className={fila}>
                                      <td className="py-3 pr-4 pl-1">
                                        <div className="flex items-center gap-2">
                                          <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-400"/>
                                          <span className={`font-medium truncate max-w-[240px] ${fuerte}`} title={c.name}>{c.name}</span>
                                        </div>
                                      </td>
                                      <td className={`py-3 px-3 text-right font-semibold tabular-nums ${fuerte}`}>{fARS(spend)}</td>
                                      <td className={celda}>{roasRaw ? `${parseFloat(roasRaw).toFixed(2)}×` : '—'}</td>
                                      <td className={celda}>{cctr.toFixed(2)}%</td>
                                      <td className={celda}>{ccpa > 0 ? fARS(ccpa) : '—'}</td>
                                      <td className={`${celda} pl-3 pr-1`}>{cpur || '—'}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Ganancia real por campaña (cruce Meta + Firebase) */}
                      {filasCampania.length > 0 && (
                        <div className={panel}>
                          <div className="mb-4">
                            <h3 className={tituloSeccion}>Ganancia real por campaña</h3>
                            <p className="text-[13px] mt-0.5 text-zinc-500">Cruza el gasto de Meta con las ventas que cargaste marcadas con esa campaña.</p>
                          </div>
                          <div className="overflow-x-auto -mx-1">
                            <table className="w-full min-w-[560px]">
                              <thead>
                                <tr>
                                  <th className={`${th} text-left pr-4 pl-1`}>Campaña</th>
                                  <th className={`${th} text-right px-3`}>Gasto</th>
                                  <th className={`${th} text-right px-3`}>Ganancia real</th>
                                  <th className={`${th} text-right px-3`}>Rentabilidad</th>
                                  <th className={`${th} text-right pl-3 pr-1`}>Pedidos</th>
                                </tr>
                              </thead>
                              <tbody>
                                {filasCampania.map(r => (
                                  <tr key={r.name} className={fila}>
                                    <td className="py-3 pr-4 pl-1">
                                      <span className={`font-medium truncate max-w-[240px] inline-block align-middle ${fuerte}`} title={r.name}>{r.name}</span>
                                    </td>
                                    <td className={celda}>{r.spend != null ? fARS(r.spend) : '—'}</td>
                                    <td className={`py-3 px-3 text-right font-semibold tabular-nums ${fuerte}`}>{fARS(r.realProfit)}</td>
                                    <td className="py-3 px-3 text-right">
                                      {r.rentabilidad == null ? <span className="text-zinc-500">—</span> : (
                                        <span className={`inline-block px-2 py-0.5 rounded-full text-[12px] font-bold tabular-nums ${r.rentabilidad >= 0 ? (darkMode ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-50 text-emerald-600') : (darkMode ? 'bg-rose-500/10 text-rose-400' : 'bg-rose-50 text-rose-600')}`}>{fARS(r.rentabilidad)}</span>
                                      )}
                                    </td>
                                    <td className={`${celda} pl-3 pr-1`}>{r.count}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}

                {/* Sin datos de Meta igual se ve el cruce con WhatsApp (sale del bot, no de Meta) */}
                {!metaData && !metaLoading && (
                  <AnunciosWhatsApp db={db} darkMode={darkMode} metaPeriod={metaPeriod} metaCustomRange={metaCustomRange} />
                )}

              </div>
              );
            })()}

            {/* --- PESTAÑA BOT (estadísticas del bot de WhatsApp) --- */}
            {activeTab === 'bot' && <BotEstadisticas db={db} darkMode={darkMode} />}

            {/* --- PESTAÑA COMPROBANTES (los comprobantes de pago que manda el cliente al bot) --- */}
            {activeTab === 'comprobantes' && (
              <div className="space-y-5 animate-in fade-in duration-300">

                <div className="flex items-end justify-between flex-wrap gap-3">
                  <div>
                    <h2 className="text-xl font-black tracking-tight">Comprobantes de pago</h2>
                    <p className={`text-xs mt-0.5 ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                      Todos los comprobantes que los clientes le mandaron al bot, mes por mes. Los pedidos en efectivo no tienen comprobante.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <input type="month" value={comprobantesMes} onChange={e => setComprobantesMes(e.target.value)}
                      className={`h-10 px-3 rounded-xl border text-sm font-semibold outline-none ${darkMode ? 'bg-[#141414] border-white/[0.07] text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'}`} />
                    <button onClick={() => traerComprobantesDelMes(comprobantesMes, { refrescar: true })} disabled={comprobantesLoading}
                      title="Volver a pedir los comprobantes de este mes"
                      className={`h-10 px-3 rounded-xl border text-sm font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 ${darkMode ? 'border-white/[0.07] text-zinc-300 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}>
                      <RefreshCw size={14} className={comprobantesLoading ? 'animate-spin' : ''}/> Actualizar
                    </button>
                    <button onClick={() => exportarComprobantesExcel(comprobantesFiltrados).catch(e => showToast('No se pudo generar el Excel: ' + e.message, 'error'))}
                      disabled={comprobantesFiltrados.length === 0}
                      className="h-10 px-3.5 rounded-xl text-sm font-bold text-white flex items-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-40"
                      style={{ background: '#16a34a' }}>
                      <Download size={14}/> Excel
                    </button>
                    <button onClick={handleDescargarComprobantesZip}
                      disabled={comprobantesZipLoading || comprobantesTotales.conFoto === 0}
                      title="Descarga las fotos de los comprobantes que estás viendo"
                      className="h-10 px-3.5 rounded-xl text-sm font-bold text-white flex items-center gap-1.5 transition-opacity hover:opacity-90 disabled:opacity-40"
                      style={{ background: '#6366f1' }}>
                      <Download size={14}/> {comprobantesZipLoading ? 'Armando ZIP...' : 'Fotos (ZIP)'}
                    </button>
                  </div>
                </div>

                {/* Buscador: cliente, teléfono, número de comprobante, a nombre de quién, montos */}
                <div className="relative">
                  <Search size={15} className={`absolute left-3 top-1/2 -translate-y-1/2 ${darkMode ? 'text-zinc-600' : 'text-zinc-400'}`}/>
                  <input value={comprobantesBusqueda} onChange={e => setComprobantesBusqueda(e.target.value)}
                    placeholder="Buscar por cliente, teléfono, número de comprobante o monto..."
                    className={`w-full h-11 pl-9 pr-3 rounded-xl border text-sm outline-none ${darkMode ? 'bg-[#141414] border-white/[0.07] text-zinc-100 placeholder-zinc-600' : 'bg-white border-zinc-200 text-zinc-900'}`} />
                </div>

                {/* Por alias: a qué cuenta pagó el cliente. El número es cuántos hay en el mes (o en el día elegido). */}
                {comprobantesDelMes.length > 0 && (() => {
                  const delDia = comprobantesDelMes.filter(p => comprobantesDia === 'todos' || (p.createdAt && toDateKey(new Date(p.createdAt)) === comprobantesDia));
                  const cuenta = (k) => k === 'todos' ? delDia.length : k === 'sin' ? delDia.filter(p => !CUENTA_COBRO_LABELS[p.cuentaCobro]).length : delDia.filter(p => p.cuentaCobro === k).length;
                  const opciones = [['todos', 'Todos los alias'], ...Object.entries(CUENTA_COBRO_LABELS), ['sin', 'Sin cuenta anotada']].filter(([k]) => k === 'todos' || k === comprobantesAlias || cuenta(k) > 0 || k !== 'sin');
                  return (
                    <div className="flex gap-2 overflow-x-auto scrollbar-none pb-1">
                      {opciones.map(([k, label]) => (
                        <button key={k} onClick={() => setComprobantesAlias(k)}
                          className={`flex-shrink-0 h-9 px-3.5 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${comprobantesAlias === k ? 'bg-indigo-500 text-white' : (darkMode ? 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200')}`}>
                          {label}
                          <span className={`text-[10px] px-1.5 py-0.5 rounded-md ${comprobantesAlias === k ? 'bg-white/20' : (darkMode ? 'bg-white/[0.06] text-zinc-500' : 'bg-white text-zinc-500')}`}>{cuenta(k)}</span>
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {/* Días del mes que tienen comprobantes */}
                {comprobantesDias.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto scrollbar-none pb-1">
                    <button onClick={() => setComprobantesDia('todos')}
                      className={`flex-shrink-0 h-8 px-3.5 rounded-full text-xs font-bold transition-colors ${comprobantesDia === 'todos' ? 'bg-indigo-500 text-white' : (darkMode ? 'bg-white/[0.06] text-zinc-300' : 'bg-zinc-100 text-zinc-600')}`}>
                      Todo el mes
                    </button>
                    {comprobantesDias.map(d => (
                      <button key={d} onClick={() => setComprobantesDia(d)}
                        className={`flex-shrink-0 h-8 px-3.5 rounded-full text-xs font-bold transition-colors ${comprobantesDia === d ? 'bg-indigo-500 text-white' : (darkMode ? 'bg-white/[0.06] text-zinc-300' : 'bg-zinc-100 text-zinc-600')}`}>
                        {d.slice(8)}/{d.slice(5, 7)}
                      </button>
                    ))}
                  </div>
                )}

                {/* Totales de lo que se está viendo */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'Comprobantes', valor: String(comprobantesFiltrados.length), color: 'text-indigo-400' },
                    { label: 'Con foto guardada', valor: String(comprobantesTotales.conFoto), color: 'text-sky-400' },
                    { label: 'Total informado por los clientes', valor: formatMoney(comprobantesTotales.informado), color: 'text-emerald-400' },
                    { label: 'Total de esos pedidos', valor: formatMoney(comprobantesTotales.pedidos), color: darkMode ? 'text-zinc-200' : 'text-zinc-800' },
                  ].map(t => (
                    <div key={t.label} className={`rounded-2xl border p-4 ${darkMode ? 'border-white/[0.07]' : 'bg-white border-zinc-200'}`}
                      style={darkMode ? { background: 'linear-gradient(145deg,#121212,#1A1A1A)' } : {}}>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 leading-tight">{t.label}</p>
                      <p className={`text-xl font-black mt-1.5 tracking-tight ${t.color}`}>{t.valor}</p>
                    </div>
                  ))}
                </div>
                {comprobantesTotales.sinLeer > 0 && (
                  <p className={`text-xs ${darkMode ? 'text-amber-400' : 'text-amber-600'}`}>
                    {comprobantesTotales.sinLeer === 1
                      ? 'En 1 comprobante el monto no se pudo leer como número (el cliente lo escribió a mano), así que no suma en el total informado.'
                      : `En ${comprobantesTotales.sinLeer} comprobantes el monto no se pudo leer como número (los clientes los escribieron a mano), así que no suman en el total informado.`}
                  </p>
                )}

                {/* Listado */}
                {comprobantesLoading ? (
                  <div className={`rounded-3xl border-2 border-dashed p-12 flex flex-col items-center gap-3 ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200 bg-zinc-50'}`}>
                    <RefreshCw size={28} className="animate-spin text-zinc-500"/>
                    <p className="text-sm font-semibold text-zinc-500">Buscando los comprobantes del mes...</p>
                  </div>
                ) : comprobantesFiltrados.length === 0 ? (
                  <div className={`rounded-3xl border-2 border-dashed p-12 flex flex-col items-center gap-3 text-center ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200 bg-zinc-50'}`}>
                    <Receipt size={28} className={darkMode ? 'text-zinc-600' : 'text-zinc-300'}/>
                    <p className="text-sm font-semibold text-zinc-500">
                      {comprobantesDelMes.length === 0 ? 'No hay comprobantes cargados en este mes.' : 'Ningún comprobante coincide con lo que buscaste.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {comprobantesFiltrados.map(p => {
                      const img = p.comprobanteImagen;
                      const informado = montoInformadoDe(p);
                      const esFoto = img && COMPROBANTE_IMAGEN_WEB.includes(img.contentType);
                      return (
                        <div key={p.id} className={`rounded-2xl border p-4 flex gap-4 ${darkMode ? 'border-white/[0.07] bg-[#121212]' : 'bg-white border-zinc-200'}`}>
                          {/* Miniatura: se toca y se ve en grande. Un PDF se abre en otra pestaña. */}
                          {img?.url ? (
                            esFoto ? (
                              <button onClick={() => setComprobanteZoom(p)} title="Ver en grande"
                                className="w-20 h-20 md:w-24 md:h-24 rounded-xl overflow-hidden flex-shrink-0 bg-black/20">
                                <img src={img.url} alt={`Comprobante de ${p.cliente || 'cliente'}`} loading="lazy" className="w-full h-full object-cover"/>
                              </button>
                            ) : (
                              <a href={img.url} target="_blank" rel="noopener noreferrer" title="Abrir el comprobante"
                                className={`w-20 h-20 md:w-24 md:h-24 rounded-xl flex-shrink-0 flex flex-col items-center justify-center gap-1 ${darkMode ? 'bg-white/[0.06] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                                <Receipt size={20}/>
                                <span className="text-[10px] font-bold uppercase">{COMPROBANTE_EXT[img.contentType] || 'archivo'}</span>
                              </a>
                            )
                          ) : (
                            <div className={`w-20 h-20 md:w-24 md:h-24 rounded-xl flex-shrink-0 flex items-center justify-center text-center px-1 ${darkMode ? 'bg-white/[0.03] text-zinc-600' : 'bg-zinc-50 text-zinc-400'}`}>
                              <span className="text-[10px] font-bold leading-tight">Sin foto guardada</span>
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3 flex-wrap">
                              <div className="min-w-0">
                                <p className="font-bold truncate">{p.cliente || 'Sin nombre'}</p>
                                <p className={`text-xs ${darkMode ? 'text-zinc-500' : 'text-zinc-500'}`}>
                                  {p.telefono || 'sin teléfono'} · {p.createdAt ? new Date(p.createdAt).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'sin fecha'}
                                </p>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="text-lg font-black text-emerald-500 leading-tight">
                                  {informado != null ? formatMoney(informado) : (p.comprobante?.monto || '—')}
                                </p>
                                <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">informado</p>
                              </div>
                            </div>

                            <div className={`mt-2.5 grid sm:grid-cols-2 gap-x-4 gap-y-1 text-xs ${darkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                              {p.comprobante?.numero && <p><span className="text-zinc-500">N°: </span><span className="font-semibold">{p.comprobante.numero}</span></p>}
                              {p.vecesEnviado > 1 && <p><span className="font-bold text-amber-500">Duplicado: el cliente lo mandó {p.vecesEnviado} veces</span></p>}
                              {p.comprobante?.nombre && <p><span className="text-zinc-500">A nombre de: </span><span className="font-semibold">{p.comprobante.nombre}</span></p>}
                              {p.total != null && <p><span className="text-zinc-500">Total del pedido: </span><span className="font-semibold">{formatMoney(p.total)}</span></p>}
                              {p.cuentaCobro && <p><span className="text-zinc-500">Cobró: </span><span className="font-semibold">{CUENTA_COBRO_LABELS[p.cuentaCobro] || p.cuentaCobro}</span></p>}
                            </div>

                            {/* Si el cliente informó un monto distinto al total del pedido, se avisa acá
                                mismo: es justamente lo que hay que mirar de un comprobante. */}
                            {informado != null && p.total != null && Math.abs(informado - p.total) >= 1 && (
                              <p className={`mt-2 text-xs font-bold ${darkMode ? 'text-amber-400' : 'text-amber-600'}`}>
                                ⚠ Informó {formatMoney(informado)} y el pedido es de {formatMoney(p.total)} ({informado > p.total ? 'pagó de más' : 'falta'} {formatMoney(Math.abs(informado - p.total))})
                              </p>
                            )}

                            <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                              <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${darkMode ? 'bg-white/[0.06] text-zinc-400' : 'bg-zinc-100 text-zinc-600'}`}>{p.estado || 'sin estado'}</span>
                              {p.tipoEnvio && <span className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full ${darkMode ? 'bg-white/[0.06] text-zinc-400' : 'bg-zinc-100 text-zinc-600'}`}>{p.tipoEnvio}</span>}
                              {img?.url && (
                                <a href={img.url} target="_blank" rel="noopener noreferrer"
                                  className={`text-[11px] font-bold ${darkMode ? 'text-indigo-400 hover:text-indigo-300' : 'text-indigo-600 hover:text-indigo-500'}`}>
                                  Abrir en otra pestaña
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Comprobante en grande */}
                {comprobanteZoom?.comprobanteImagen?.url && (
                  <div onClick={() => setComprobanteZoom(null)}
                    className="fixed inset-0 z-[100] bg-black/90 flex flex-col items-center justify-center p-4 cursor-zoom-out">
                    <img src={comprobanteZoom.comprobanteImagen.url} alt="Comprobante de pago" className="max-w-full max-h-[85vh] object-contain rounded-xl"/>
                    <p className="text-white text-sm font-semibold mt-3 text-center">
                      {comprobanteZoom.cliente || 'Sin nombre'}
                      {comprobanteZoom.comprobante?.numero ? ` · N° ${comprobanteZoom.comprobante.numero}` : ''}
                      {comprobanteZoom.createdAt ? ` · ${new Date(comprobanteZoom.createdAt).toLocaleString('es-AR')}` : ''}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* --- PESTAÑA EQUIPO 028 (pagos a empleados) --- */}
            {activeTab === 'team' && (
              <div className="space-y-5 animate-in fade-in duration-300">

                <div className="flex items-center justify-between flex-wrap gap-3">
                  <p className="text-xs text-zinc-500">Cuánto y cuándo pagarle a cada empleado</p>
                  <button onClick={() => { setTeamAddMemberOpen(v => !v); setTeamNewMemberDraft({ name: '', paymentType: 'mixto' }); }}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all ${teamAddMemberOpen ? (darkMode ? 'bg-white/10 text-zinc-100' : 'bg-zinc-200 text-zinc-800') : (darkMode ? 'bg-white/[0.06] text-zinc-200 hover:bg-white/10' : 'bg-zinc-900 text-white hover:bg-zinc-800')}`}>
                    <Plus size={14}/> Agregar empleado
                  </button>
                </div>

                {teamAddMemberOpen && (
                  <div className={`rounded-2xl p-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
                      <Input darkMode={darkMode} label="Nombre" value={teamNewMemberDraft.name} onChange={e => setTeamNewMemberDraft({ ...teamNewMemberDraft, name: e.target.value })} placeholder="Nombre del empleado" />
                      <Select darkMode={darkMode} label="Tipo de pago" value={teamNewMemberDraft.paymentType}
                        onChange={e => setTeamNewMemberDraft({ ...teamNewMemberDraft, paymentType: e.target.value })}
                        options={[{ value: 'salario', label: 'Sueldo fijo' }, { value: 'comision', label: 'Comisión' }, { value: 'mixto', label: 'Sueldo + Comisión' }]} />
                      <button onClick={async () => { await handleAddTeamMember(teamNewMemberDraft.name, teamNewMemberDraft.paymentType); setTeamAddMemberOpen(false); }}
                        className="h-10 px-4 rounded-xl bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-1.5 whitespace-nowrap">
                        <Check size={14}/> Guardar
                      </button>
                    </div>
                  </div>
                )}

                {teamMembers.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className={`rounded-2xl p-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Total pendiente de sueldos</div>
                      <div className={`text-2xl font-black tracking-tight ${teamSummary.totalPendingSalary > 0 ? 'text-red-400' : 'text-emerald-400'}`}>{formatMoney(teamSummary.totalPendingSalary)}</div>
                    </div>
                    <div className={`rounded-2xl p-5 ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Total pendiente de comisiones</div>
                      <div className={`text-2xl font-black tracking-tight ${teamSummary.totalPendingCommission > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>{formatMoney(teamSummary.totalPendingCommission)}</div>
                    </div>
                  </div>
                )}

                {teamMembers.length === 0 ? (
                  <div className={`rounded-2xl p-10 text-center ${darkMode ? 'bg-[#0E0E0E]' : 'bg-white'}`}>
                    <UserCog size={32} className="mx-auto mb-3 text-zinc-500 opacity-50"/>
                    <p className="text-sm text-zinc-500">Todavía no hay empleados cargados</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {teamMembers.map(member => {
                      // Los motomensajeros no facturan ni cobran comisión — se les debe un monto
                      // puntual por entrega, no por mes ni por venta, así que no encajan en
                      // TeamMemberCard. Mismo panel que en Inicio (MotoPagosPanel), acá con marco
                      // propio de tarjeta para que se vea igual que el resto de Equipo 028. Cuál de
                      // los dos es se saca del id que se guarda al crearlo (o del nombre, para los
                      // que estaban cargados de antes): cada panel muestra la deuda de su reparto.
                      if (member.paymentType === 'motomensajeria') {
                        const suyo = REPARTIDORES.find(r => member.repartidorId === r.id)
                          || REPARTIDORES.find(r => (member.name || '').toLowerCase().includes(r.nombre.toLowerCase()));
                        if (!suyo) return null;
                        return (
                          <MotoPagosPanel key={member.id} darkMode={darkMode} repartidor={suyo.id}
                            deuda={deudasMoto[suyo.id] || { cantidad: 0, total: 0, desde: null, hasta: null, porDia: [] }}
                            ultimoPago={ultimosPagosMoto[suyo.id] || null}
                            onPagar={(rango) => handleMarcarMotoPagado(suyo.id, rango)} variant="card" />
                        );
                      }
                      const memberPayments = teamPayments.filter(p => p.memberId === member.id);
                      const commissionStats = getTeamCommissionStats(member);
                      return (
                        <TeamMemberCard key={member.id} member={member} payments={memberPayments} darkMode={darkMode}
                          commissionEarned={commissionStats?.earned ?? null}
                          commissionRevenue={commissionStats?.revenue ?? 0}
                          editOpen={teamEditOpen === member.id}
                          onToggleEdit={() => setTeamEditOpen(prev => prev === member.id ? null : member.id)}
                          onUpdateMember={(patch) => handleUpdateTeamMember(member.id, patch)}
                          formOpen={teamPaymentFormOpen === member.id}
                          onToggleForm={() => {
                            if (teamPaymentFormOpen === member.id) { setTeamPaymentFormOpen(null); }
                            else {
                              setTeamPaymentFormOpen(member.id);
                              setTeamPaymentDraft({
                                concept: member.paymentType === 'comision' ? 'comision' : 'salario',
                                periodType: 'mes',
                                amount: member.paymentType !== 'comision' ? String(member.monthlySalary || '') : '',
                                date: getTodayDate(), note: '',
                              });
                            }
                          }}
                          draft={teamPaymentFormOpen === member.id ? teamPaymentDraft : null}
                          onDraftChange={setTeamPaymentDraft}
                          onSubmitPayment={async () => { const ok = await handleAddTeamPayment(member, teamPaymentDraft); if (ok) setTeamPaymentFormOpen(null); }}
                          historyOpen={teamHistoryOpen === member.id}
                          onToggleHistory={() => setTeamHistoryOpen(prev => prev === member.id ? null : member.id)}
                          onDeletePayment={handleDeleteTeamPayment}
                          deleteConfirm={teamDeleteConfirm === member.id}
                          onRequestDelete={() => setTeamDeleteConfirm(member.id)}
                          onConfirmDelete={() => { handleDeleteTeamMember(member.id); setTeamDeleteConfirm(null); }}
                          onCancelDelete={() => setTeamDeleteConfirm(null)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}

        </div>
      </main>
      <AIChat darkMode={darkMode} db={db} />
    </div>
  );
} 