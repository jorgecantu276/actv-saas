'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'react-qr-code';
import { MessageCircle, Printer, X } from 'lucide-react';
import { raceDate } from '@/app/_pagos/race-date';
import station from './SaleStation.module.css';
import { loadSaleReceipt, receiptAmount, type SaleReceipt as Receipt } from '../lib/sale-receipt';
import { whatsappNumber } from '../lib/actv-whatsapp-number';
import { receiptMessage } from '../lib/receipt-message';

/** The same server-issued identity is reused by every screen and every copy. */
export default function SaleReceipt({ receipt, reprint = true, onClose }: {
  receipt: Receipt; reprint?: boolean; onClose: () => void;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareScope, setShareScope] = useState<'participant' | 'buyer' | ''>('');
  const [recipientId, setRecipientId] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [recipientConfirmed, setRecipientConfirmed] = useState(false);
  const [shareError, setShareError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const shareHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const historical = receipt.payment_status === 'payment_unverified';
  const adjusted = receipt.payment_status === 'adjusted';
  const title = historical ? 'COPIA HISTÓRICA · PAGO SIN VALIDAR' : adjusted ? 'COMPROBANTE ORIGINAL · CON AJUSTES' : reprint ? 'REIMPRESIÓN' : 'PAGO CONFIRMADO';
  const adjustments = adjusted ? `Devuelto: $${((receipt.refunded_minor ?? 0) / 100).toFixed(2)} MXN · Pendiente: $${((receipt.pending_minor ?? 0) / 100).toFixed(2)} MXN · Neto: $${((receipt.net_minor ?? 0) / 100).toFixed(2)} MXN` : '';
  const selectedParticipant = receipt.participants.find(row => row.registration_id === recipientId);
  const parsedPhone = recipientPhone.trim().startsWith('+') && /^\+[\d\s().-]+$/.test(recipientPhone.trim())
    ? whatsappNumber(recipientPhone) : null;
  const phoneDigits = parsedPhone && ((parsedPhone.startsWith('52') && parsedPhone.length !== 12) ||
    (parsedPhone.startsWith('1') && parsedPhone.length !== 11)) ? null : parsedPhone;
  const sharedContact = phoneDigits && receipt.participants.filter(row =>
    row.phone?.replace(/\D/g, '').slice(-10) === phoneDigits.slice(-10)).length > 1;
  const canShare = recipientConfirmed && phoneDigits && (shareScope === 'buyer' && receipt.order_id || shareScope === 'participant' && selectedParticipant);

  async function verifyReceipt() {
    const current = await loadSaleReceipt(receipt.order_id ? { p_order_id: receipt.order_id }
      : { p_registration_id: receipt.receipt_id }, AbortSignal.timeout(15000));
    if (JSON.stringify(current) !== JSON.stringify(receipt)) {
      throw new Error('El recibo cambió. Cierra y vuelve a consultar la orden original.');
    }
    return current;
  }

  const requestPrint = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Recheck scope, payment and unchanged issued identity immediately before print.
      await verifyReceipt();
      if (!dialog.current?.open) return;
      setMessage('Impresión solicitada; salida en papel sin confirmar. Si falló, revisa el papel y la conexión de la impresora y vuelve a imprimir este mismo recibo.');
      try { window.print(); }
      catch { setMessage('No se pudo abrir la impresión. Revisa la conexión de la impresora y vuelve a imprimir este mismo recibo.'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'No fue posible consultar el recibo.'); }
    finally { setBusy(false); }
  };
  function resetRecipient(scope: typeof shareScope) {
    setShareScope(scope);
    setRecipientId('');
    setRecipientPhone('');
    setRecipientConfirmed(false);
    setShareError('');
    setMessage('');
  }
  function chooseParticipant(registrationId: string) {
    setRecipientId(registrationId);
    setRecipientPhone(receipt.participants.find(row => row.registration_id === registrationId)?.phone ?? '');
    setRecipientConfirmed(false);
    setShareError('');
    setMessage('');
  }
  async function share() {
    if (busy || !canShare || !phoneDigits) return;
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      setShareError('El navegador bloqueó WhatsApp. Permite la ventana emergente y vuelve a intentar.');
      return;
    }
    popup.opener = null;
    setBusy(true);
    setShareError('');
    try {
      const current = await verifyReceipt();
      if (!shareScope) throw new Error('Selecciona un destinatario válido.');
      const audience = shareScope === 'participant'
        ? { kind: 'participant' as const, registrationId: recipientId }
        : { kind: 'buyer' as const };
      const text = receiptMessage(current, audience, title, receiptAmount(current), adjustments);
      if (popup.closed) throw new Error('La ventana de WhatsApp se cerró. Vuelve a intentar.');
      popup.location.replace(`https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`);
      setMessage('Mensaje preparado en WhatsApp. Revisa el destinatario y envíalo desde ese servicio.');
      setRecipientConfirmed(false);
    } catch (error) {
      if (!popup.closed) popup.close();
      setShareError(error instanceof Error ? error.message : 'No pudimos verificar el recibo.');
      setRecipientConfirmed(false);
    } finally {
      setBusy(false);
    }
  }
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
    <dialog data-actv-december data-console-dialog="receipt" data-console-receipt ref={dialog} aria-label="Recibo de inscripción" onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}
      className={`actv-reveal no-print ${station.receiptDialog}`}>
      <header className={station.receiptHeader} data-console-dialog-heading>
        <div data-console-dialog-title><Printer size={23} aria-hidden="true" /><div><h2>Recibo de inscripción</h2><p>{receipt.event_name} · {receipt.event_date ? raceDate(receipt.event_date) : 'Fecha desconocida'}</p></div></div>
        <button data-actv-command="secondary" data-console-dialog-close type="button" aria-label="Cerrar" disabled={busy} onClick={() => dialog.current?.close()}>
          <X size={18} aria-hidden="true" /> Cerrar
        </button>
      </header>
      <div data-console-dialog-body><div className={station.receiptTotal} data-payment-state={historical ? 'historical' : adjusted ? 'adjusted' : 'confirmed'}>
        <strong>{title}</strong>
        <span>{receiptAmount(receipt)}</span>
      </div>
      <ul className={station.receiptRows}>
        {receipt.participants.map(row => <li key={row.registration_id}>
          <div>
            <strong>{[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}</strong>
            <span>{row.package ?? 'Paquete no registrado'} · Talla {row.shirt_size ?? 'no registrada'}{row.revision > 0 && ` · Corrección rev. ${row.revision}`}</span>
            {row.entry_allowed === false && <span className="font-semibold text-red-800">Acceso no vigente</span>}
          </div>
          <code>{row.folio}</code>
        </li>)}
      </ul>
      {adjusted && <p className={station.receiptNotice}>{adjustments}<br />Evento: {receipt.event_status}. El cobro original no acredita vigencia de acceso.</p>}
      {historical && <p className={station.receiptNotice}>La inscripción histórica conserva su folio. ACTV no tiene una captura que confirme este pago.</p>}
      <p className={station.receiptReference}>Recibo: {receipt.receipt_id}</p>
      <p className={station.receiptReference}>Comprobante operativo de inscripción. No es CFDI.</p>
      <div className={station.receiptActions}>
        <button data-actv-command="primary" type="button" disabled={busy} onClick={() => void requestPrint()}><Printer size={17} aria-hidden="true" /> Imprimir recibo</button>
        <button data-actv-command="secondary" type="button" disabled={busy} aria-expanded={shareOpen} aria-controls="receipt-share" onClick={() => {
          if (shareOpen) resetRecipient('');
          setShareOpen(!shareOpen);
          if (!shareOpen) requestAnimationFrame(() => shareHeading.current?.focus());
        }}><MessageCircle size={17} aria-hidden="true" /> Compartir por WhatsApp</button>
      </div>
      {shareOpen && <section id="receipt-share" className={station.receiptShare} aria-labelledby="receipt-share-title">
        <h3 id="receipt-share-title" ref={shareHeading} tabIndex={-1}>Destinatario del mensaje</h3>
        <fieldset disabled={busy}>
          <legend>¿Qué deseas compartir?</legend>
          <label className="actv-choice">
            <input type="radio" name="receipt-share-scope" checked={shareScope === 'participant'} onChange={() => resetRecipient('participant')} /><span>Folio de un participante</span>
          </label>
          {receipt.order_id && <label className="actv-choice">
            <input type="radio" name="receipt-share-scope" checked={shareScope === 'buyer'} onChange={() => resetRecipient('buyer')} /><span>Recibo completo al comprador</span>
          </label>}
        </fieldset>
        {shareScope === 'participant' && <label className={station.receiptShareField}>Participante
          <select className="actv-control" disabled={busy} value={recipientId} onChange={event => chooseParticipant(event.target.value)}>
            <option value="">Selecciona a la persona</option>
            {receipt.participants.map(row => <option key={row.registration_id} value={row.registration_id}>
              {[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'} · {row.folio}
            </option>)}
          </select>
        </label>}
        {(shareScope === 'buyer' || selectedParticipant) && <>
          <p className={station.receiptFeedback}>{shareScope === 'buyer'
            ? 'Identifica al comprador. No hay un teléfono de comprador verificado en este recibo. El mensaje incluye todos los folios y el total.'
            : 'El mensaje contiene únicamente el folio y paquete de la persona seleccionada.'}</p>
          <label className={station.receiptShareField}>WhatsApp del destinatario
            <input className="actv-control" type="tel" inputMode="tel" autoComplete="off" placeholder="+52 o +1 y el número" value={recipientPhone} disabled={busy} onChange={event => {
              setRecipientPhone(event.target.value); setRecipientConfirmed(false); setShareError(''); setMessage('');
            }} />
          </label>
          {!phoneDigits && <p className={station.receiptFeedback}>Confirma el código de país y escribe el número con +.</p>}
          {sharedContact && <p className={station.receiptNotice}>Ese contacto aparece en varios folios. Verifica a quién corresponde antes de compartir.</p>}
          <label className={station.receiptShareConfirm}>
            <input type="checkbox" disabled={busy || !phoneDigits} checked={recipientConfirmed} onChange={event => { setRecipientConfirmed(event.target.checked); setShareError(''); }} />
            <span>{shareScope === 'buyer' ? 'Confirmé que este número pertenece al comprador autorizado para recibir el recibo completo.'
              : 'Confirmé con la persona que este número puede recibir su folio.'}</span>
          </label>
          <button data-actv-command="primary" type="button" disabled={busy || !canShare} onClick={() => void share()}>
            {busy ? 'Verificando recibo…' : 'Abrir WhatsApp'}
          </button>
        </>}
        {shareError && <p role="alert" className={station.receiptNotice}>{shareError}</p>}
      </section>}
      <p role="status" className={station.receiptFeedback}>{message || 'Dos copias de 58 mm para el comprador y la operación del evento. Entrega la copia completa solo al comprador o a personal autorizado. La impresión no crea otra inscripción.'}</p>
      </div>
    </dialog>
    <div id="actv-sale-paper">
      {[receipt.order_id ? 'COMPRADOR' : 'COPIA DE REGISTRO', 'ORGANIZADOR'].map(copy => <article key={copy}>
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
          <p>Talla: {row.shirt_size ?? '—'}</p>
          <div style={{ textAlign: 'center' }}><QRCode value={`ACTV1|${receipt.event_id}|${row.registration_id}`} size={132} /></div>
        </div>)}
        <p>{historical ? 'IMPORTE HISTÓRICO:' : 'PAGO TOTAL:'} {receiptAmount(receipt)}</p>
        {adjusted && <p>{adjustments}<br />Evento: {receipt.event_status}<br />El comprobante conserva el cobro original; consulta la vigencia de cada participante.</p>}
        <p>Método: {receipt.channel ?? 'Desconocido'}<br />Cajero: {receipt.cashier_name ?? 'Nombre no registrado'}</p>
        <p style={{ fontSize: '8pt' }}>Comprobante operativo de inscripción. No es CFDI.</p>
        {copy === 'ORGANIZADOR' && <p style={{ marginTop: '10mm' }}>____________________<br />Firma de recepción</p>}
      </article>)}
    </div>
  </>, document.body);
}
