'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { supabase } from '../../shared/supabase/client';
import type { Registration } from '../event-operations/staff-types';
import OperationsDialog from '../../shared/ui/OperationsDialog';

type CustodyAction = 'reset' | 'confirm_without_photo' | 'approve_legacy_pickup' | 'revoke_legacy_pickup';
const actionText: Record<CustodyAction, {heading: string; explanation: string; confirmation: string; submit: string; history: string}> = {
  reset: {heading: 'Corregir entrega de kit', explanation: 'Restablece la entrega únicamente si comprobaste que el kit permanece con ACTV o fue devuelto. Se conserva la evidencia original.', confirmation: 'Comprobé que ACTV aún tiene el kit o lo recibió de vuelta.', submit: 'Restablecer entrega', history: 'Entrega restablecida'},
  confirm_without_photo: {heading: 'Entrega excepcional sin foto', explanation: 'Registra una entrega comprobada físicamente por administración cuando no fue posible tomar una fotografía.', confirmation: 'Comprobé la entrega física al participante correcto.', submit: 'Confirmar entrega excepcional', history: 'Entrega excepcional confirmada'},
  approve_legacy_pickup: {heading: 'Autorizar folio histórico', explanation: 'Verifica por separado el comprobante de pago y la identidad del titular. Registra la evidencia revisada en el motivo. Esta autorización permite la entrega con foto sin alterar el estado histórico del pago.', confirmation: 'Verifiqué el comprobante y el titular de este folio.', submit: 'Autorizar entrega', history: 'Folio histórico autorizado'},
  revoke_legacy_pickup: {heading: 'Revocar autorización histórica', explanation: 'La entrega pendiente quedará bloqueada y se invalidarán las fotos todavía sin confirmar.', confirmation: 'Confirmo que la autorización debe revocarse y el kit permanece en ACTV.', submit: 'Revocar autorización', history: 'Autorización histórica revocada'},
};
type Audit = { action: CustodyAction; reason: string; recorded_at: string; actor_name: string | null; prior_photo: boolean };

export default function KitCustodyCorrection({ row, eventId, revoke, onDismiss, onSaved }: {
  row: Registration; eventId: string; revoke?: boolean; onDismiss: () => void; onSaved: () => void;
}) {
  const action: CustodyAction = row.kit_entregado ? 'reset'
    : revoke ? 'revoke_legacy_pickup' : row.kit_legacy_review_allowed && !row.kit_legacy_approved ? 'approve_legacy_pickup'
    : 'confirm_without_photo';
  const copy = actionText[action];
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attemptStarted, setAttemptStarted] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<Audit[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const attempt = useRef<{ id: string; reason: string } | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('actv_kit_delivery_history', { p_event_id: eventId, p_registration_id: row.id }).abortSignal(controller.signal).then(({data,error}) => {
      if (controller.signal.aborted) return;
      if (error || !Array.isArray(data)) setHistoryError(true);
      else setHistory(data as Audit[]);
    }, () => { if (!controller.signal.aborted) setHistoryError(true); });
    return () => controller.abort();
  }, [eventId, row.id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving.current || !verified || reason.trim().length < 8) return;
    attempt.current ??= { id: crypto.randomUUID(), reason: reason.trim() };
    saving.current = true;
    setAttemptStarted(true);
    setBusy(true); setError('');
    try {
      const { data, error } = await supabase.rpc('actv_correct_kit_delivery', {
        p_event_id: eventId, p_registration_id: row.id, p_request_id: attempt.current.id,
        p_action: action, p_reason: attempt.current.reason,
        p_expected_delivered: row.kit_entregado, p_expected_reference: row.foto_evidencia ?? null,
        p_expected_revision: row.kit_revision ?? null,
      });
      if (error || data?.recorded !== true) throw new Error(error?.message || 'No se confirmó el cambio. Reintenta la misma corrección o actualiza el historial.');
      onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No se confirmó la corrección.'); }
    finally { saving.current = false; setBusy(false); }
  }

  return <OperationsDialog label={copy.heading} icon={ShieldCheck}
    subtitle={`${row.folio_asignado} · ${[row.atletas?.nombre,row.atletas?.apellido].filter(Boolean).join(' ')}`} busy={busy} error={error} onDismiss={onDismiss}>
    <form className="space-y-4" onSubmit={save}>
      <p>{copy.explanation}</p>
      <label className="grid gap-1 text-sm font-semibold">Motivo de la corrección<textarea className="actv-control" rows={3} value={reason} minLength={8} maxLength={500} required disabled={busy || attemptStarted} onChange={event => setReason(event.target.value)} /></label>
      <label className="actv-choice"><input type="checkbox" checked={verified} disabled={busy || attemptStarted} onChange={event => setVerified(event.target.checked)} required /> {copy.confirmation}</label>
      <div data-console-dialog-actions><button data-actv-command="secondary" type="button" disabled={busy} onClick={onDismiss}>Cerrar</button><button data-actv-command="confirm-danger" type="submit" disabled={busy || !verified || reason.trim().length<8}>{busy ? 'Registrando…' : attemptStarted ? 'Reintentar misma corrección' : copy.submit}</button></div>
    </form>
    <section className="border-t border-slate-200 mt-4 pt-3" aria-label="Historial de correcciones de kit">
      <h3 className="font-semibold text-sm">Historial de correcciones</h3>
      {historyError ? <p className="text-sm">No fue posible consultar el historial.</p> : history === null ? <p role="status" className="text-sm">Consultando…</p> : !history.length ? <p className="text-sm text-slate-600">Sin correcciones registradas.</p> : <ul className="divide-y divide-slate-200">{history.map((item,index) => <li className="py-2 text-sm" key={item.recorded_at+index}>
        <strong>{actionText[item.action].history}</strong>
        <p>{item.reason}</p><p className="text-slate-600">{item.actor_name || 'Administración ACTV'} · {new Date(item.recorded_at).toLocaleString('es-MX')}{item.prior_photo && ' · Evidencia anterior registrada'}</p>
      </li>)}</ul>}
    </section>
  </OperationsDialog>;
}
