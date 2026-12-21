'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from '@/shared/ui/RouteLink';
import { supabase } from '@/shared/supabase/client';
import styles from '../runner-account/runner-space.module.css';

type Request = { id: string; race_name: string; created_at: string; resolved_at: string | null };
export function GuestRecoveryRequest() {
  const [open, setOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('asistencia') === '1');
  const [requests, setRequests] = useState<Request[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void supabase.rpc('actv_my_guest_recovery_requests').abortSignal(abort.signal).then(({ data, error }) => {
      if (abort.signal.aborted) return;
      setRequests(!error && Array.isArray(data) ? data as Request[] : []);
      setLoaded(!error);
    });
    return () => abort.abort();
  }, [revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const amount = Math.round(Number(form.get('amount')) * 100);
    if (!Number.isSafeInteger(amount)) return;
    setBusy(true);
    setFeedback('');
    try {
      const { error } = await supabase.rpc('actv_request_guest_recovery', {
        p_race: String(form.get('race')), p_purchase_date: String(form.get('date')),
        p_amount_minor: amount, p_provider: String(form.get('provider')),
      });
      if (error) throw error;
      setFeedback('Solicitud registrada. Consulta su estado aquí. ACTV verificará tu compra antes de vincular un pedido.');
      setRevision(n => n + 1);
    } catch {
      setFeedback('No pudimos registrar la solicitud. Revisa tus solicitudes anteriores y vuelve a intentar si es necesario.');
    } finally { setBusy(false); }
  }

  return <details id="recuperar-pedido" className={styles.inboxDetails} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Compré sin cuenta y perdí mi enlace</summary>
    <p className={styles.sectionIntro}>Solicita una revisión desde esta cuenta confirmada. El equipo de ACTV comprobará el pedido original antes de vincularlo. No envíes números de tarjeta ni códigos de seguridad.</p>
    <form onSubmit={submit}>
      <label>Carrera<input name="race" className="actv-control" required minLength={2} maxLength={120} /></label>
      <label>Fecha de compra<input name="date" type="date" className="actv-control" required /></label>
      <label>Importe del comprobante (MXN)<input name="amount" type="number" className="actv-control" required min={0} max={1000000} step=".01" /></label>
      <label>Proveedor<select name="provider" className="actv-control"><option value="unknown">No lo recuerdo</option><option value="stripe">Stripe</option><option value="mercadopago">Mercado Pago</option></select></label>
      <p className={styles.sectionIntro}>Conserva tu comprobante original de pago. <Link href="/privacidad" className="underline">Aviso de privacidad</Link>.</p>
      <button className={styles.secondary} type="submit" disabled={busy}>{busy ? 'Registrando…' : 'Solicitar revisión'}</button>
    </form>
    {feedback && <p role="status">{feedback}</p>}
    <button type="button" className={styles.textButton} onClick={() => setRevision(n => n + 1)}>Actualizar solicitudes</button>
    {loaded && requests.length > 0 && <ul>{requests.map(request => <li key={request.id}>
      {request.race_name} · {request.resolved_at ? 'Revisión concluida. Consulta tus pedidos.' : 'En revisión'}
    </li>)}</ul>}
  </details>;
}
