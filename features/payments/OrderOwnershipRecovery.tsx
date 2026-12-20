'use client';

import { useState } from 'react';
import { ShieldCheck, ChevronDown } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';

export default function OrderOwnershipRecovery({ orderId, onRecovered }: {
  orderId: string;
  onRecovered?: () => void;
}) {
  return <RecoveryForm key={orderId} orderId={orderId} onRecovered={onRecovered}/>;
}

function RecoveryForm({ orderId, onRecovered }: {orderId: string; onRecovered?: () => void}) {
  const [email, setEmail] = useState('');
  const [proof, setProof] = useState('provider_receipt');
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function recover() {
    if (!verified || busy) return;
    setBusy(true);
    setFeedback('');
    try {
      const { error } = await supabase.rpc('actv_manager_link_online_order', {
        p_order_id: orderId, p_recipient_email: email.trim(), p_proof: proof, p_reason: reason.trim(),
      });
      if (error) throw error;
      setEmail(''); setReason(''); setVerified(false);
      setFeedback('Pedido vinculado. La persona puede consultarlo en Mi ACTV. El enlace anterior quedó invalidado.');
      onRecovered?.();
    } catch {
      setFeedback('No pudimos confirmar la recuperación. Verifica que la cuenta destinataria tenga el correo confirmado y revisa los datos antes de reintentar.');
    } finally { setBusy(false); }
  }

  return <details data-actv-task>
    <summary data-actv-disclosure><ShieldCheck size={18} aria-hidden="true"/> Recuperar acceso del comprador <ChevronDown size={16} data-actv-chevron aria-hidden="true"/></summary>
    <form className="grid gap-3" onSubmit={event => {event.preventDefault(); void recover();}}>
      <p className="text-sm">Comprueba que la persona realizó este pedido antes de vincularlo. La recuperación reemplaza el enlace privado anterior y registra quién verificó la compra.</p>
      <label className="grid gap-1 text-sm font-semibold">Correo de la cuenta confirmada
        <input type="email" className="actv-control" required maxLength={250} value={email} autoComplete="off" onChange={event => setEmail(event.target.value)} disabled={busy}/>
      </label>
      <label className="grid gap-1 text-sm font-semibold">Comprobante verificado
        <select className="actv-control" value={proof} onChange={event => setProof(event.target.value)} disabled={busy}>
          <option value="provider_receipt">Comprobante cotejado con el procesador de pago</option>
          <option value="original_purchase">Compra original verificada por ACTV</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">Motivo y referencia del comprobante
        <textarea className="actv-control" required minLength={15} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy}/>
        <small className="font-normal">Registra una referencia operativa. No ingreses números de tarjeta ni documentos de identidad.</small>
      </label>
      <label className="actv-choice"><input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} required disabled={busy}/><span>Verifiqué la compra mediante evidencia independiente del correo capturado en el pedido.</span></label>
      <div><button type="submit" data-actv-command="primary" disabled={busy || !verified}>{busy ? 'Vinculando…' : 'Vincular pedido a esta cuenta'}</button></div>
      {feedback && <p className="actv-feedback" role="status">{feedback}</p>}
    </form>
  </details>;
}
