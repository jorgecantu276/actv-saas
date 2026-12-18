'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'react-qr-code';
import { MessageCircle, Printer, X } from 'lucide-react';
import { raceDate } from '@/app/_pagos/race-date';
import station from './SaleStation.module.css';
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
    <dialog data-actv-december data-console-dialog="receipt" data-console-receipt ref={dialog} aria-label="Recibo de inscripción" onClose={onClose}
      className={`actv-reveal no-print ${station.receiptDialog}`}>
      <header className={station.receiptHeader} data-console-dialog-heading>
        <div data-console-dialog-title><Printer size={23} aria-hidden="true" /><div><h2>Recibo de inscripción</h2><p>{receipt.event_name} · {receipt.event_date ? raceDate(receipt.event_date) : 'Fecha desconocida'}</p></div></div>
        <button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar" onClick={() => dialog.current?.close()}>
          <X size={18} aria-hidden="true" /> Cerrar
        </button>
      </header>
      <div data-console-dialog-body><div className={station.receiptTotal}>
        <strong>{title}</strong>
        <span>{receiptAmount(receipt)}</span>
      </div>
      <ul className={station.receiptRows}>
        {receipt.participants.map(row => <li key={row.registration_id}>
          <div>
            <strong>{[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}</strong>
            <span>{row.package ?? 'Paquete no registrado'}{row.revision > 0 && ` · Corrección rev. ${row.revision}`}</span>
            {row.entry_allowed === false && <span className="font-semibold text-red-800">Acceso no vigente</span>}
          </div>
          <code>{row.folio}</code>
        </li>)}
      </ul>
      {adjusted && <p className={station.receiptNotice}>{adjustments}<br />Evento: {receipt.event_status}. El cobro original no acredita vigencia de acceso.</p>}
      {historical && <p className={station.receiptNotice}>La inscripción histórica conserva su folio. ACTV no tiene una captura que confirme este pago.</p>}
      <p className={station.receiptReference}>Recibo: {receipt.receipt_id}</p>
      <div className={station.receiptActions}>
        <button data-actv-command="primary" type="button" disabled={busy} onClick={() => void requestPrint()}><Printer size={17} aria-hidden="true" /> Imprimir recibo</button>
        <button data-actv-command="secondary" type="button" onClick={share}><MessageCircle size={17} aria-hidden="true" /> Compartir por WhatsApp</button>
      </div>
      <p role="status" className={station.receiptFeedback}>{message || 'Dos copias de 58 mm: participante y organizador. La impresión no crea otra inscripción.'}</p>
      </div>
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
