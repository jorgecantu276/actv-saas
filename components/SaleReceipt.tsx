'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'react-qr-code';
import { loadSaleReceipt, receiptAmount, type SaleReceipt as Receipt } from '../lib/sale-receipt';

/** The same server-issued identity is reused by every screen and every copy. */
export default function SaleReceipt({ receipt, reprint = true, onClose }: {
  receipt: Receipt; reprint?: boolean; onClose: () => void;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const historical = receipt.payment_status === 'payment_unverified';
  const adjusted = receipt.payment_status === 'adjusted';
  const title = historical ? 'COPIA HISTÓRICA · PAGO SIN VALIDAR' : adjusted ? 'COMPROBANTE ORIGINAL · CON AJUSTES' : reprint ? 'REIMPRESIÓN' : 'PAGO CONFIRMADO';
  const adjustments = adjusted ? `Devuelto: $${((receipt.refunded_minor ?? 0) / 100).toFixed(2)} MXN · Pendiente: $${((receipt.pending_minor ?? 0) / 100).toFixed(2)} MXN · Neto: $${((receipt.net_minor ?? 0) / 100).toFixed(2)} MXN` : '';
  const folios = receipt.participants.map(row => row.folio).join(', ');
  const requestPrint = async () => {
    setBusy(true);
    try {
      // Recheck scope, payment and unchanged issued identity immediately before print.
      const current = await loadSaleReceipt(receipt.order_id ? { p_order_id: receipt.order_id }
        : { p_registration_id: receipt.receipt_id });
      if (JSON.stringify(current) !== JSON.stringify(receipt)) {
        throw new Error('El recibo cambió. Cierra y vuelve a consultar la orden original.');
      }
      setMessage('Impresión solicitada; salida en papel sin confirmar. Puedes repetir este mismo recibo sin crear otra venta.');
      window.print();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'No fue posible consultar el recibo.'); }
    finally { setBusy(false); }
  };
  const share = () => {
    const text = `${title}\n${receipt.event_name}\n${receipt.participants.map(p => `${[p.name, p.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}: ${p.folio}${p.entry_allowed === false ? ' · ACCESO NO VIGENTE' : ''}`).join('\n')}\n${receiptAmount(receipt)}\n${adjustments}\nEvento: ${receipt.event_status ?? 'Consultar ACTV'}\nRecibo: ${receipt.receipt_id}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };
  return createPortal(<>
    <style>{`
      #actv-sale-paper { display:none; }
      @media print {
        @page { margin:0; size:58mm auto; }
        html, body { margin:0!important; padding:0!important; background:white!important; }
        body > :not(#actv-sale-paper) { display:none!important; }
        #actv-sale-paper { display:block!important; width:58mm; padding:2mm; color:black; font:10pt 'Courier New',monospace; overflow-wrap:anywhere; }
        #actv-sale-paper p { margin:2mm 0; }
        #actv-sale-paper article + article { border-top:1px dashed black; margin-top:5mm; padding-top:5mm; }
        #actv-sale-paper article { break-inside:avoid; }
      }
    `}</style>
    <dialog data-actv-december ref={dialog} aria-label="Recibo de inscripción" onClose={onClose}
      className="actv-reveal no-print m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-lg overflow-auto border border-[var(--actv-rule)] bg-white p-6 shadow-xl backdrop:bg-slate-900/60">
        <h2 className="text-xl font-bold">{title}</h2>
        <p>{receipt.event_name} · {receipt.event_date ?? 'Fecha desconocida'}</p>
        <p className="my-4 break-words border-y border-[var(--actv-rule)] py-3 font-mono text-2xl font-black">{folios}</p>
        {receipt.participants.map(row => <p key={row.registration_id}>{[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'} · {row.package}{row.revision > 0 && ` · Corrección rev. ${row.revision}`}</p>)}
        <p className="my-3 font-bold">{receiptAmount(receipt)}</p>
        {adjusted && <p>{adjustments}<br />Evento: {receipt.event_status}. El cobro original no acredita vigencia de acceso.</p>}
        {receipt.participants.filter(row => row.entry_allowed === false).map(row => <p key={row.registration_id}>Folio {row.folio}: acceso no vigente.</p>)}
        <p className="break-all text-xs">Recibo: {receipt.receipt_id}</p>
        {historical && <p className="my-2">La inscripción histórica conserva su folio. ACTV no tiene una captura que confirme este pago.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void requestPrint()} className="bg-[var(--actv-action)] px-4 py-3 font-bold text-[var(--actv-ink)] disabled:opacity-50">Solicitar impresión</button>
          <button type="button" onClick={share} className="rounded border px-4 py-3">WhatsApp</button>
          <button type="button" onClick={() => dialog.current?.close()} className="rounded border px-4 py-3">Cerrar</button>
        </div>
        <p role="status" className="mt-3 text-sm">{message || 'Dos copias de 58 mm: participante y organizador. La impresión no crea otra inscripción.'}</p>
    </dialog>
    <div id="actv-sale-paper">
      {['PARTICIPANTE', 'ORGANIZADOR'].map(copy => <article key={copy}>
        {/* A bundled vector wordmark needs no remote image service. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/actv-wordmark.svg" width="160" height="54" alt="ACTV" style={{ margin: 'auto', display: 'block' }} />
        <p style={{ textAlign: 'center', fontWeight: 900 }}>{copy}<br />{title}</p>
        <p>Recibo: {receipt.receipt_id}</p>
        <p>Fecha: {receipt.issued_at ? new Date(receipt.issued_at).toLocaleString('es-MX') : 'Desconocida'}</p>
        <p>{receipt.event_name}<br />{receipt.event_date ?? 'Fecha del evento desconocida'}</p>
        {receipt.participants.map(row => <div key={row.registration_id} style={{ borderTop: '1px dashed black' }}>
          <p><strong>FOLIO: {row.folio}</strong><br />{[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}<br />{row.package ?? 'Paquete no registrado'}</p>
          {row.revision > 0 && <p>Datos corregidos · revisión {row.revision}</p>}
          {row.entry_allowed === false && <p><strong>ACCESO NO VIGENTE</strong>{row.refunded_minor ? ' · Participante reembolsado' : ' · Consulta operaciones'}</p>}
          {row.provenance !== 'accepted_order' && <p style={{ fontSize: '8pt' }}>Datos históricos observados; aceptación original incompleta.</p>}
          <p>Talla: {row.shirt_size ?? '—'} · Club: {row.club ?? '—'}</p>
          <div style={{ textAlign: 'center' }}><QRCode value={row.folio} size={100} /></div>
        </div>)}
        <p>{historical ? 'IMPORTE HISTÓRICO:' : 'PAGO TOTAL:'} {receiptAmount(receipt)}</p>
        {adjusted && <p>{adjustments}<br />Evento: {receipt.event_status}<br />El comprobante conserva el cobro original; consulta la vigencia de cada participante.</p>}
        <p>Método: {receipt.channel ?? 'Desconocido'}<br />Cajero: {receipt.cashier_name ?? (receipt.cashier_id ? receipt.cashier_id : 'No registrado')}</p>
        <p style={{ fontSize: '8pt' }}>Consulta recibos fiscales y aclaraciones con ACTV. actv.mx</p>
        {copy === 'ORGANIZADOR' && <p style={{ marginTop: '10mm' }}>____________________<br />Firma de recepción</p>}
      </article>)}
    </div>
  </>, document.body);
}
