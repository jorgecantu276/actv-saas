'use client';

import { Phone, Mail, Calendar, Users } from 'lucide-react';
import type { Quote } from '../event-operations/staff-types';
import { describeQuoteDiscount } from './quote-display';

export default function QuotePrintView({ quote, format }: { quote: Quote; format: 'carta' | 'ticket' | null }) {
  return (
    <div className="print-only">
          {format === 'carta' && (
            <div id="print-carta" className="bg-white text-slate-900 p-10 font-sans z-[9999]">
              <div className="flex justify-between items-start border-b-4 border-slate-900 pb-6 mb-10">
                <div>
                  <img src="https://actv.mx/wp-content/uploads/2026/02/Logo-ACTV-2026-min.png" alt="ACTV Logo" className="h-16 mb-4" />
                  <p className="text-xs font-bold uppercase text-slate-500">Tu Carrera Comienza Aquí</p>
                </div>
                <div className="text-right">
                  <h1 className="text-4xl font-black text-slate-900 uppercase">Cotización</h1>
                  <p className="text-indigo-600 font-black text-xl">COT-{String(quote.folio).padStart(4, '0')}</p>
                  <p className="text-sm font-bold text-slate-500 mt-1">Fecha: {new Date(quote.created_at).toLocaleDateString('es-MX')}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-10 mb-10">
                <div>
                  <h4 className="text-[10px] font-black uppercase text-indigo-600 mb-2 border-b border-indigo-100 pb-1">Datos del Cliente</h4>
                  <p className="text-xl font-black uppercase">{quote.clientes?.nombre_completo}</p>
                  <p className="font-bold text-slate-600 uppercase text-sm">{quote.clientes?.empresa_o_club}</p>
                  <div className="mt-2 text-sm text-slate-500 space-y-1">
                    <p className="flex items-center"><Phone size={12} className="mr-2"/> {quote.clientes?.telefono}</p>
                    <p className="flex items-center"><Mail size={12} className="mr-2"/> {quote.clientes?.email}</p>
                  </div>
                </div>
                <div className="bg-slate-50 p-6 rounded-2xl border border-slate-100">
                  <h4 className="text-[10px] font-black uppercase text-indigo-600 mb-2">Detalles del Evento</h4>
                  <p className="text-lg font-black uppercase text-slate-800">{quote.nombre_evento}</p>
                  <p className="flex items-center text-sm font-bold text-slate-600 mt-2"><Calendar size={14} className="mr-2"/> {quote.fecha_evento || 'Por definir'}</p>
                  <p className="flex items-center text-sm font-bold text-slate-600 mt-1"><Users size={14} className="mr-2"/> {quote.asistentes_esperados} Atletas Proyectados</p>
                </div>
              </div>
              <table className="w-full text-left mb-10">
                <thead>
                  <tr className="bg-slate-900 text-white text-[10px] uppercase font-black tracking-widest">
                    <th className="p-4 rounded-l-xl">Servicio / Concepto</th>
                    <th className="p-4">Tipo</th>
                    <th className="p-4 text-center">P. Unitario</th>
                    <th className="p-4 text-right rounded-r-xl">Total Línea</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {quote.desglose_servicios?.map((srv, idx: number) => {
                    const pUnitario = parseFloat(String(srv.precio_unitario || srv.precio_aplicado || 0));
                    const tLinea = parseFloat(String(srv.total_linea || (srv.tipo === 'Por Atleta' ? pUnitario * (quote.asistentes_esperados || 0) : pUnitario)));
                    return (
                      <tr key={idx} className="text-sm">
                        <td className="p-4 font-bold text-slate-800">{srv.nombre}</td>
                        <td className="p-4 text-xs text-slate-500 uppercase font-medium">{srv.tipo}</td>
                        <td className="p-4 text-center font-bold">${pUnitario.toLocaleString('es-MX')}</td>
                        <td className="p-4 text-right font-black">${tLinea.toLocaleString('es-MX')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="flex justify-end mt-10">
                <div className="w-72 space-y-3">
                  <div className="flex justify-between text-slate-500 font-bold text-sm"><span>Subtotal:</span><span className="text-slate-900">${parseFloat(String(quote.subtotal || 0)).toLocaleString('es-MX')}</span></div>
                  {parseFloat(String(quote.descuento || 0)) > 0 && (
                    <div className="flex justify-between text-red-500 font-bold text-sm">
                      <span>Descuento</span>
                      <span>{describeQuoteDiscount(quote)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500 font-bold text-sm border-b pb-3"><span>I.V.A. (16%):</span><span className="text-slate-900">${parseFloat(String(quote.iva || 0)).toLocaleString('es-MX')}</span></div>
                  <div className="flex justify-between items-end pt-3 text-slate-900"><span className="text-xs font-black uppercase">Total Neto</span><span className="text-3xl font-black text-indigo-600">${parseFloat(String(quote.total || 0)).toLocaleString('es-MX')} MXN</span></div>
                </div>
              </div>
              <div className="mt-20 pt-10 border-t border-slate-100 grid grid-cols-2 gap-10">
                <div className="text-[10px] text-slate-400 space-y-2">
                  <p className="font-black text-slate-600 uppercase">Términos y Condiciones</p>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>Vigencia de cotización: 15 días naturales.</li>
                    <li>Para confirmar fecha se requiere el 50% de anticipo.</li>
                    <li>Precios sujetos a cambios según número final de asistentes.</li>
                  </ul>
                </div>
                <div className="text-right text-[10px] font-black uppercase text-slate-500 flex flex-col justify-end">
                  <p>ACTV - Tu carrera comienza aquí</p>
                  <p>actv.mx</p>
                </div>
              </div>
            </div>
          )}
          {/* FORMATO 2: TICKET TERMICO (58MM) - Solo se dibuja si format es 'ticket' */}
          {format === 'ticket' && (
            <div id="print-ticket">
              <div style={{ textAlign: 'center', marginBottom: '5px' }}>
                <img src="https://actv.mx/wp-content/uploads/2026/02/Logo-ACTV-2026-min.png" alt="logo actv" style={{ width: '30mm', height: 'auto', margin: '0 auto 5px auto', display: 'block', filter: 'grayscale(100%) contrast(1.5)' }} />
                <h2 style={{ fontSize: '13pt', margin: 0, fontWeight: '900' }}>COTIZACION</h2>
                <p style={{ fontSize: '10pt', margin: 0 }}>COT-{String(quote.folio).padStart(4, '0')}</p>
                <p style={{ fontSize: '8pt', margin: 0 }}>{new Date(quote.created_at).toLocaleDateString('es-MX')}</p>
                <p style={{ marginTop: '5px' }}>==========================</p>
              </div>
              <p style={{ fontSize: '9pt' }}><strong>Cliente:</strong> {quote.clientes?.nombre_completo}</p>
              <p style={{ fontSize: '9pt' }}><strong>Evento:</strong> {quote.nombre_evento}</p>
              <p style={{ fontSize: '9pt' }}><strong>Atletas Proy:</strong> {quote.asistentes_esperados}</p>
              <p>==========================</p>
              {quote.desglose_servicios?.map((srv, idx: number) => {
                const pUnitario = parseFloat(String(srv.precio_unitario || srv.precio_aplicado || 0));
                const tLinea = parseFloat(String(srv.total_linea || (srv.tipo === 'Por Atleta' ? pUnitario * (quote.asistentes_esperados || 0) : pUnitario)));
                return (
                  <div key={idx} style={{ marginBottom: '5px', fontSize: '8pt' }}>
                    <p style={{ fontWeight: '900', margin: 0 }}>{srv.nombre}</p>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>{srv.tipo === 'Por Atleta' ? `$${pUnitario} x Atl` : 'Fijo'}</span>
                      <span style={{ fontWeight: '900' }}>${tLinea.toLocaleString('es-MX')}</span>
                    </div>
                  </div>
                );
              })}
              <p style={{ marginTop: '5px' }}>==========================</p>
              <div style={{ fontSize: '9pt', textAlign: 'right' }}>
                <p>Sub: ${parseFloat(String(quote.subtotal || 0)).toLocaleString('es-MX')}</p>
                {parseFloat(String(quote.descuento || 0)) > 0 && (
                  <p>Desc: -${parseFloat(String(quote.descuento)).toLocaleString('es-MX')}</p>
                )}
                <p>IVA: ${parseFloat(String(quote.iva || 0)).toLocaleString('es-MX')}</p>
              </div>
              <p style={{ fontSize: '12pt', fontWeight: '900', textAlign: 'right', marginTop: '5px' }}>NETO: ${parseFloat(String(quote.total || 0)).toLocaleString('es-MX')}</p>
              <p style={{ marginTop: '10px' }}>==========================</p>
              <div style={{ fontSize: '7.5pt', textAlign: 'center', marginTop: '5px' }}>
                <p>Vigencia 15 dias.</p>
                <p>Sujeto a cambios.</p>
                <p style={{ marginTop: '5px', fontWeight: '900' }}>actv.mx</p>
              </div>
            </div>
          )}
        </div>
  );
}
