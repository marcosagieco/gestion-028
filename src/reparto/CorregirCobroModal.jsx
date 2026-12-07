import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { METODOS_COBRO, METODO_POR_ID, formatARS, formatUSD, labelPago } from './cobro';

// Corregir cómo pagó el cliente una entrega, desde el cierre de caja del depósito (solo ahí: la
// pantalla de la moto no lo muestra). Caso típico: la moto anotó «A mi cuenta» y el cliente en
// realidad transfirió al Alias 3, o al revés; eso cambia lo que la moto tiene que rendir.
// Se reemplazan los pagos de `cobroEntrega` y queda el registro en `cobroEntrega.correcciones`
// ({ antes, despues, por, en }), con lo que había anotado la moto.

const uid = () => Math.random().toString(36).slice(2);
const montoNum = (s) => parseFloat(String(s).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) || 0;
const sumas = (pagos) => {
  const t = { ARS: 0, USD: 0 };
  pagos.forEach(p => { t[METODO_POR_ID[p.medioPago]?.moneda || 'ARS'] += Number(p.monto) || 0; });
  return t;
};
const textoSumas = (t) => [t.ARS ? formatARS(t.ARS) : null, t.USD ? formatUSD(t.USD) : null].filter(Boolean).join(' + ') || formatARS(0);

export default function CorregirCobroModal({ dm, pedido, lugar, onGuardar, onCancelar }) {
  const originales = pedido.cobroEntrega?.pagos || [];
  const yaPagadoAntes = !!pedido.cobroEntrega?.yaPagado;
  const [yaPagado, setYaPagado] = useState(yaPagadoAntes);
  const [lineas, setLineas] = useState(() => originales.length
    ? originales.map(p => ({ uid: uid(), medioPago: p.medioPago, monto: String(p.monto ?? ''), detalle: p.detalle || '' }))
    : [{ uid: uid(), medioPago: '', monto: typeof pedido.total === 'number' ? String(pedido.total) : '', detalle: '' }]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const actualizar = (id, cambios) => setLineas(ls => ls.map(l => l.uid === id ? { ...l, ...cambios } : l));
  const nuevos = yaPagado ? [] : lineas.map(l => ({ medioPago: l.medioPago, monto: montoNum(l.monto), ...(METODO_POR_ID[l.medioPago]?.conDetalle ? { detalle: l.detalle.trim() } : {}) }));
  const valido = yaPagado || lineas.length > 0 && lineas.every(l => l.medioPago && montoNum(l.monto) > 0 && (!METODO_POR_ID[l.medioPago]?.conDetalle || l.detalle.trim()));
  const igual = yaPagado === yaPagadoAntes && JSON.stringify(nuevos) === JSON.stringify(originales.map(p => ({ medioPago: p.medioPago, monto: Number(p.monto) || 0, ...(METODO_POR_ID[p.medioPago]?.conDetalle ? { detalle: (p.detalle || '').trim() } : {}) })));
  const antes = sumas(originales);
  const despues = sumas(nuevos);

  const guardar = async () => {
    if (!valido || igual || guardando) return;
    setGuardando(true);
    setError('');
    try { await onGuardar({ pagos: nuevos, yaPagado }); }
    catch (e) { setError('No se pudo guardar: ' + e.message); setGuardando(false); }
  };

  const tx = dm ? 'text-zinc-100' : 'text-zinc-900';
  const suave = dm ? 'text-zinc-400' : 'text-zinc-500';
  const campo = `h-11 px-3 rounded-xl border outline-none font-bold ${dm ? 'bg-[#101010] border-white/[0.08] text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'}`;

  return createPortal(
    <div className="fixed inset-0 z-[350] flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: 'rgba(0,0,0,0.6)' }} onClick={onCancelar}>
      <div onClick={e => e.stopPropagation()} style={{ maxHeight: 'min(92dvh, 92vh)' }}
        className={`w-full sm:max-w-md sm:rounded-3xl rounded-t-3xl border-t sm:border p-5 flex flex-col min-h-0 ${dm ? 'bg-[#161616] border-white/[0.1]' : 'bg-white border-zinc-200'}`}>
        <p className={`text-lg font-black ${tx}`}>Corregir cómo pagó</p>
        <p className={`text-[13px] ${suave}`}>{lugar}{typeof pedido.total === 'number' ? ` · pedido de ${formatARS(pedido.total)}` : ''}</p>
        <p className={`text-[12.5px] mt-1 ${suave}`}>La moto anotó: <b className={tx}>{yaPagadoAntes ? 'ya estaba pagado (no cobró nada)' : originales.map(p => `${labelPago(p)} ${METODO_POR_ID[p.medioPago]?.moneda === 'USD' ? formatUSD(p.monto) : formatARS(p.monto)}`).join(' + ') || 'nada'}</b></p>
        <p className={`text-[12px] mt-1.5 rounded-xl px-3 py-2 ${dm ? 'bg-white/[0.04] text-zinc-400' : 'bg-zinc-50 text-zinc-500'}`}>
          <b className={tx}>Alias 3</b>: entró a tu cuenta, la moto no lo rinde. <b className={tx}>A su cuenta</b>, efectivo y dólares: lo tiene la moto y te lo tiene que dar.
        </p>
        <button type="button" onClick={() => setYaPagado(v => !v)}
          className={`mt-2 w-full min-h-10 px-3 py-1.5 rounded-xl border text-left text-[12.5px] font-bold flex items-center gap-2 ${yaPagado ? 'bg-indigo-500 border-transparent text-white' : (dm ? 'border-white/[0.08] text-zinc-300' : 'border-zinc-200 text-zinc-700')}`}>
          <span className={`w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center ${yaPagado ? 'bg-white border-white text-indigo-500' : (dm ? 'border-zinc-500' : 'border-zinc-400')}`}>{yaPagado ? '✓' : ''}</span>
          Ya estaba pagado antes del envío (la moto no cobró nada)
        </button>

        <div className="flex-1 min-h-0 overflow-y-auto mt-3 space-y-3">
          {!yaPagado && lineas.map(l => (
            <div key={l.uid} className={`rounded-2xl border p-3 space-y-2 ${dm ? 'border-white/[0.08]' : 'border-zinc-200'}`}>
              <div className="grid grid-cols-3 gap-1.5">
                {METODOS_COBRO.map(m => (
                  <button key={m.id} type="button" onClick={() => actualizar(l.uid, { medioPago: m.id })}
                    className={`min-h-10 px-1.5 py-1 rounded-xl border text-[12.5px] font-bold leading-tight ${l.medioPago === m.id ? 'bg-indigo-500 border-transparent text-white' : (dm ? 'border-white/[0.08] text-zinc-300' : 'border-zinc-200 text-zinc-700')}`}>
                    {m.label}
                  </button>
                ))}
              </div>
              {l.medioPago && !METODOS_COBRO.some(m => m.id === l.medioPago) && (
                <p className={`text-[12px] ${suave}`}>Anotado como {labelPago(l)} (ya no se ofrece). Elegí uno de arriba o dejalo así.</p>
              )}
              <div className="flex gap-2">
                <input value={l.monto} onChange={e => actualizar(l.uid, { monto: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal"
                  placeholder={METODO_POR_ID[l.medioPago]?.moneda === 'USD' ? 'US$ 0' : '$ 0'} className={`${campo} flex-1 min-w-0 tabular-nums`} />
                {lineas.length > 1 && (
                  <button type="button" onClick={() => setLineas(ls => ls.filter(x => x.uid !== l.uid))} title="Quitar este pago"
                    className={`w-11 h-11 rounded-xl flex items-center justify-center ${dm ? 'text-rose-400 bg-rose-500/[0.08]' : 'text-rose-600 bg-rose-50'}`}><Trash2 size={16}/></button>
                )}
              </div>
              {METODO_POR_ID[l.medioPago]?.conDetalle && (
                <input value={l.detalle} onChange={e => actualizar(l.uid, { detalle: e.target.value })} placeholder="¿Cómo pagó? (ej. Mercado Pago)" className={`${campo} w-full font-normal`} />
              )}
            </div>
          ))}
          {!yaPagado && <button type="button" onClick={() => setLineas(ls => [...ls, { uid: uid(), medioPago: '', monto: '', detalle: '' }])}
            className={`w-full h-10 rounded-xl border border-dashed text-[13px] font-bold flex items-center justify-center gap-1.5 ${dm ? 'border-white/[0.15] text-zinc-300' : 'border-zinc-300 text-zinc-600'}`}>
            <Plus size={15}/> Agregar otro pago (pagó con dos métodos)
          </button>}
        </div>

        <p className={`text-[12.5px] font-bold mt-3 ${suave}`}>
          Cobrado al entregar: {yaPagadoAntes ? 'nada' : textoSumas(antes)} → <span className={tx}>{yaPagado ? 'nada' : textoSumas(despues)}</span>
        </p>
        <p className={`text-[11.5px] ${suave}`}>Queda anotado que lo corregiste vos, con lo que había puesto la moto.</p>
        {error && <p className="text-[13px] font-bold text-rose-500 mt-1">{error}</p>}
        <div className="flex gap-2 mt-3">
          <button onClick={onCancelar} disabled={guardando} className={`flex-1 h-12 rounded-xl font-bold ${dm ? 'bg-white/[0.06] text-zinc-200' : 'bg-zinc-100 text-zinc-700'}`}>Cancelar</button>
          <button onClick={guardar} disabled={!valido || igual || guardando} className="flex-1 h-12 rounded-xl font-black text-white bg-indigo-500 disabled:opacity-50 flex items-center justify-center gap-2">
            {guardando && <Loader2 size={17} className="animate-spin"/>} Guardar corrección
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
