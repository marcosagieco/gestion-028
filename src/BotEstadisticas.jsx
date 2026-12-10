// Pestaña «Bot» del panel: estadísticas del bot de WhatsApp por día. Las cuenta n8n cada hora («028 v2 -
// estadísticas», con lo que anota el bot) y el backend las guarda en bot_estadisticas/{AAAA-MM-DD}.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { RefreshCw } from 'lucide-react';

// Los motivos de derivar del bot, como los lee el equipo.
const MOTIVOS = {
  reclamo: 'Reclamo de un pedido',
  devolucion_o_cambio: 'Devolución o cambio',
  producto_con_falla: 'Producto con falla',
  cambio_de_pedido_pagado: 'Cambio de un pedido ya pagado',
  cancelar_pedido_armado: 'Cancelar un pedido ya armado',
  cambio_de_pedido_armado: 'Cambio de un pedido ya armado (regla anterior)',
  falla_al_leer_adjunto: 'No se pudo leer un adjunto',
  producto_sin_precio: 'Producto sin precio por unidad',
  retiro_en_persona: 'Quiere retirar en persona',
  precio_mayorista: 'Negociar precio mayorista',
  consulta_medica_o_legal: 'Consulta médica o legal',
  canje_o_colaboracion: 'Canje o colaboración',
  diferencia_precio_web: 'Diferencia con el precio de la web',
  cliente_apurado: 'Cliente apurado (muchas consultas)',
  error_del_agente: 'El bot falló al responder',
};

// Por qué no se le escribió a un carrito abandonado (functions/bot/carritos.js).
const MOTIVOS_CARRITO = {
  hablando_con_el_bot: 'Ya estaba hablando con el bot',
  ya_se_le_escribio_esta_semana: 'Ya le habíamos escrito esa semana',
  tiene_un_pedido_en_curso: 'Tenía un pedido en curso',
  tiene_otro_carrito_mas_nuevo: 'Armó otro carrito después',
  pasaron_24_horas: 'Pasaron más de 24 horas (tope del día o de noche)',
  n8n_no_confirmo: 'No se pudo mandar',
  no_salio: 'No se pudo mandar',
  modo_prueba: 'En prueba (solo se le escribe al número de prueba)',
};

// «Todo»: desde que arrancó el bot (29/10). Se traen hasta un año de días; cada día es un documento chico.
const PERIODOS = [{ dias: 7, label: 'Últimos 7 días' }, { dias: 30, label: 'Últimos 30 días' }, { dias: 366, label: 'Todo' }];
const porcentaje = (parte, total) => (total > 0 ? Math.round((parte / total) * 100) + '%' : '-');
const fechaCorta = (dia) => `${dia.slice(8)}/${dia.slice(5, 7)}`;

export default function BotEstadisticas({ db, darkMode }) {
  const [dias, setDias] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');
  const [periodo, setPeriodo] = useState(7);
  const [carritos, setCarritos] = useState([]);

  const traer = useCallback(async () => {
    if (!db) return;
    setCargando(true);
    setError('');
    try {
      const snap = await getDocs(query(collection(db, 'bot_estadisticas'), orderBy('dia', 'desc'), limit(366)));
      setDias(snap.docs.map((d) => d.data()));
      // Los carritos abandonados de la web: son pocos, se traen todos y se filtran por período.
      const snapCarritos = await getDocs(collection(db, 'carritos_web'));
      setCarritos(snapCarritos.docs.map((d) => d.data()));
    } catch (e) {
      setError('No se pudieron traer las estadísticas: ' + e.message);
    } finally {
      setCargando(false);
    }
  }, [db]);
  useEffect(() => { traer(); }, [traer]);

  const visibles = useMemo(() => dias.slice(0, periodo), [dias, periodo]);
  const totales = useMemo(() => visibles.reduce((t, d) => {
    t.clientes += d.clientes || 0;
    t.mensajes += d.mensajes || 0;
    t.resumenes += d.resumenes || 0;
    t.pedidos += d.pedidos || 0;
    t.clientesConPedido += d.clientesConPedido || 0;
    t.abandonos += d.abandonos || 0;
    t.derivaciones += d.totalDerivaciones || 0;
    for (const [motivo, n] of Object.entries(d.derivaciones || {})) t.porMotivo[motivo] = (t.porMotivo[motivo] || 0) + n;
    t.clientesPublicidad += d.clientesPublicidad || 0;
    t.pedidosPublicidad += d.pedidosPublicidad || 0;
    for (const [titulo, n] of Object.entries(d.porAnuncio || {})) {
      const a = t.porAnuncio[titulo] || (t.porAnuncio[titulo] = { clientes: 0, pedidos: 0 });
      a.clientes += n.clientes || 0;
      a.pedidos += n.pedidos || 0;
    }
    return t;
  }, { clientes: 0, mensajes: 0, resumenes: 0, pedidos: 0, clientesConPedido: 0, abandonos: 0, derivaciones: 0, porMotivo: {}, clientesPublicidad: 0, pedidosPublicidad: 0, porAnuncio: {} }), [visibles]);
  const carritosDelPeriodo = useMemo(() => {
    const desde = Date.now() - periodo * 86400000;
    const lista = carritos.filter((c) => Date.parse(c.creadoEn || '') >= desde);
    const contar = (...estados) => lista.filter((c) => estados.includes(c.estado)).length;
    const sinEscribir = {};
    for (const c of lista) if (['descartado', 'vencido', 'falla'].includes(c.estado)) {
      const m = MOTIVOS_CARRITO[c.motivo] || c.motivo || 'Otro';
      sinEscribir[m] = (sinEscribir[m] || 0) + 1;
    }
    return {
      total: lista.length,
      solos: contar('confirmado'),
      escritos: contar('avisado', 'recuperado'),
      recuperados: contar('recuperado'),
      plata: lista.filter((c) => c.estado === 'recuperado').reduce((t, c) => t + (Number(c.totalPedido) || 0), 0),
      sinEscribir: Object.entries(sinEscribir).sort((a, b) => b[1] - a[1]),
    };
  }, [carritos, periodo]);
  const motivos = Object.entries(totales.porMotivo).sort((a, b) => b[1] - a[1]);
  const anuncios = Object.entries(totales.porAnuncio).sort((a, b) => b[1].clientes - a[1].clientes);

  const tarjeta = `rounded-2xl border p-4 ${darkMode ? 'border-white/[0.07]' : 'bg-white border-zinc-200'}`;
  const fondo = darkMode ? { background: 'linear-gradient(145deg,#121212,#1A1A1A)' } : {};
  const suave = darkMode ? 'text-zinc-500' : 'text-zinc-500';

  return (
    <div className="space-y-5 animate-in fade-in duration-300">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-black tracking-tight">Bot de WhatsApp</h2>
          <p className={`text-xs mt-0.5 ${suave}`}>
            Cuántos clientes le escriben al bot, cuántos compran y cuándo pasa una charla al equipo. Se actualiza cada hora.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {PERIODOS.map((p) => (
            <button key={p.dias} onClick={() => setPeriodo(p.dias)}
              className={`h-10 px-3.5 rounded-xl text-sm font-bold transition-colors ${periodo === p.dias ? 'bg-indigo-500 text-white' : (darkMode ? 'bg-white/[0.06] text-zinc-300' : 'bg-zinc-100 text-zinc-600')}`}>
              {p.label}
            </button>
          ))}
          <button onClick={traer} disabled={cargando} title="Volver a pedir las estadísticas"
            className={`h-10 px-3 rounded-xl border text-sm font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 ${darkMode ? 'border-white/[0.07] text-zinc-300 hover:bg-white/[0.06]' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'}`}>
            <RefreshCw size={14} className={cargando ? 'animate-spin' : ''}/> Actualizar
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {!cargando && !error && dias.length === 0 ? (
        <div className={`rounded-3xl border-2 border-dashed p-12 text-center ${darkMode ? 'border-white/[0.08]' : 'border-zinc-200 bg-zinc-50'}`}>
          <p className="text-sm font-semibold text-zinc-500">Todavía no hay estadísticas. Empiezan a contarse desde el 29/10 y se actualizan cada hora.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { label: 'Clientes que escribieron', valor: String(totales.clientes), color: 'text-indigo-400', ayuda: 'Por día: un cliente que escribe dos días cuenta dos veces' },
              { label: 'Mensajes recibidos', valor: String(totales.mensajes), color: 'text-sky-400' },
              { label: 'Pedidos que cargó el bot', valor: String(totales.pedidos), color: 'text-emerald-400' },
              { label: 'Compran de los que escriben', valor: porcentaje(totales.clientesConPedido, totales.clientes), color: darkMode ? 'text-zinc-200' : 'text-zinc-800' },
              { label: 'Recibieron el resumen y no compraron', valor: String(totales.abandonos), color: 'text-amber-400', ayuda: `De ${totales.resumenes} que recibieron un resumen` },
            ].map((t) => (
              <div key={t.label} className={tarjeta} style={fondo} title={t.ayuda || ''}>
                <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 leading-tight">{t.label}</p>
                <p className={`text-xl font-black mt-1.5 tracking-tight ${t.color}`}>{t.valor}</p>
                {t.ayuda && <p className={`text-[11px] mt-1 ${suave}`}>{t.ayuda}</p>}
              </div>
            ))}
          </div>

          <div className={`${tarjeta} overflow-x-auto`} style={fondo}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 text-left">
                  <th className="py-2 pr-3">Día</th>
                  <th className="py-2 pr-3 text-right">Clientes</th>
                  <th className="py-2 pr-3 text-right">Mensajes</th>
                  <th className="py-2 pr-3 text-right">Resúmenes</th>
                  <th className="py-2 pr-3 text-right">Pedidos</th>
                  <th className="py-2 pr-3 text-right">Compran</th>
                  <th className="py-2 pr-3 text-right">Sin comprar</th>
                  <th className="py-2 text-right">Al equipo</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((d) => (
                  <tr key={d.dia} className={`border-t ${darkMode ? 'border-white/[0.05]' : 'border-zinc-100'}`}>
                    <td className="py-2 pr-3 font-semibold">{fechaCorta(d.dia)}</td>
                    <td className="py-2 pr-3 text-right">{d.clientes || 0}</td>
                    <td className="py-2 pr-3 text-right">{d.mensajes || 0}</td>
                    <td className="py-2 pr-3 text-right">{d.resumenes || 0}</td>
                    <td className="py-2 pr-3 text-right font-bold text-emerald-400">{d.pedidos || 0}</td>
                    <td className="py-2 pr-3 text-right">{porcentaje(d.clientesConPedido || 0, d.clientes || 0)}</td>
                    <td className="py-2 pr-3 text-right text-amber-400">{d.abandonos || 0}</td>
                    <td className="py-2 text-right">{d.totalDerivaciones || 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={tarjeta} style={fondo}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Por qué el bot pasó charlas al equipo</p>
            {motivos.length === 0 ? (
              <p className={`text-sm mt-2 ${suave}`}>No pasó ninguna charla al equipo en este período.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {motivos.map(([motivo, n]) => (
                  <li key={motivo} className="flex items-center justify-between text-sm">
                    <span>{MOTIVOS[motivo] || motivo}</span>
                    <span className="font-bold">{n} <span className={`font-normal ${suave}`}>({porcentaje(n, totales.derivaciones)})</span></span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={tarjeta} style={fondo}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Clientes que llegaron por publicidad</p>
            <p className={`text-xs mt-1 ${suave}`}>
              Los que escribieron desde un anuncio de Facebook o Instagram. Un pedido cuenta como de publicidad si el cliente llegó por un anuncio en los 30 días anteriores.
            </p>
            {totales.clientesPublicidad === 0 && totales.pedidosPublicidad === 0 ? (
              <p className={`text-sm mt-2 ${suave}`}>Ningún cliente llegó por un anuncio en este período.</p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3 mt-3">
                  {[
                    { label: 'Llegaron por un anuncio', valor: String(totales.clientesPublicidad), color: 'text-indigo-400' },
                    { label: 'Pedidos de publicidad', valor: String(totales.pedidosPublicidad), color: 'text-emerald-400' },
                    { label: 'Compran de los que llegan', valor: porcentaje(totales.pedidosPublicidad, totales.clientesPublicidad), color: darkMode ? 'text-zinc-200' : 'text-zinc-800' },
                  ].map((t) => (
                    <div key={t.label}>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 leading-tight">{t.label}</p>
                      <p className={`text-xl font-black mt-1 tracking-tight ${t.color}`}>{t.valor}</p>
                    </div>
                  ))}
                </div>
                {anuncios.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {anuncios.map(([titulo, n]) => (
                      <li key={titulo} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate">{titulo}</span>
                        <span className="font-bold shrink-0">{n.clientes} <span className={`font-normal ${suave}`}>clientes ·</span> {n.pedidos} <span className={`font-normal ${suave}`}>pedidos</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div className={tarjeta} style={fondo}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500">Carritos abandonados de la web</p>
            <p className={`text-xs mt-1 ${suave}`}>
              Los que dejaron su WhatsApp en la web y no terminaron la compra. Si en una hora no hicieron el pedido, el bot les escribe una sola vez. Un carrito cuenta como recuperado si compró en los 3 días siguientes.
            </p>
            {carritosDelPeriodo.total === 0 ? (
              <p className={`text-sm mt-2 ${suave}`}>Todavía no hay carritos en este período.</p>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-3">
                  {[
                    { label: 'Dejaron su WhatsApp', valor: String(carritosDelPeriodo.total), color: 'text-indigo-400' },
                    { label: 'Terminaron solos', valor: String(carritosDelPeriodo.solos), color: darkMode ? 'text-zinc-200' : 'text-zinc-800' },
                    { label: 'Les escribió el bot', valor: String(carritosDelPeriodo.escritos), color: 'text-sky-400' },
                    { label: 'Recuperados', valor: `${carritosDelPeriodo.recuperados} (${porcentaje(carritosDelPeriodo.recuperados, carritosDelPeriodo.escritos)})`, color: 'text-emerald-400' },
                    { label: 'Ventas recuperadas', valor: '$' + carritosDelPeriodo.plata.toLocaleString('es-AR'), color: 'text-emerald-400' },
                  ].map((t) => (
                    <div key={t.label}>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 leading-tight">{t.label}</p>
                      <p className={`text-xl font-black mt-1 tracking-tight ${t.color}`}>{t.valor}</p>
                    </div>
                  ))}
                </div>
                {carritosDelPeriodo.sinEscribir.length > 0 && (
                  <>
                    <p className={`text-xs mt-3 ${suave}`}>A los que no se les escribió:</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {carritosDelPeriodo.sinEscribir.map(([motivo, n]) => (
                        <li key={motivo} className="flex items-center justify-between gap-3 text-sm">
                          <span className="min-w-0 truncate">{motivo}</span>
                          <span className="font-bold shrink-0">{n}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
