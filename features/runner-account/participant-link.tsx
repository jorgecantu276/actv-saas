'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/shared/supabase/client';
import ParticipantLinking from '@/features/registration/ParticipantLinking';
import styles from './runner-space.module.css';
import { runnerNavigationEvent } from './runner-sections';

type Inventory = {
  total: number; incoming_total: number;
  registrations: { registration_id: string; event_name: string; folio: string; participant_name?: string; personal: boolean; can_invite: boolean }[];
  incoming: { id: string; event_name: string; folio: string; expires_at: string }[];
};

export default function ParticipantLinkRedeemer({ onLinked }: { onLinked?: () => void }) {
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const submitting = useRef(false);
  const fragmentToken = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    function readInvitation(resume = false) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const fromUrl = fragment.has('vincular');
      const value = fromUrl ? fragment.get('vincular') ?? '' : resume ? fragmentToken.current : null;
      if (value === null) return;
      fragmentToken.current = value;
      if (/^[a-f0-9]{64}$/.test(value)) {
        queueMicrotask(() => {
          if (active && fragmentToken.current === value) {
            setToken(value);
            setAccepted(false);
            setMessage('');
          }
        });
      } else {
        queueMicrotask(() => {
          if (active && fragmentToken.current === value) {
            setToken('');
            setAccepted(false);
            setMessage('El enlace de invitación está incompleto. Solicita uno nuevo a quien compró tu folio.');
          }
        });
      }
      if (fromUrl) {
        history.replaceState(history.state, '', window.location.pathname + window.location.search + '#invitaciones');
        window.dispatchEvent(new Event(runnerNavigationEvent));
      }
    }
    // React may replay this setup after the private hash has already been
    // scrubbed. Preserve the invitation in memory, but never reset its form
    // just because the user navigates to another tab.
    readInvitation(true);
    const onHashChange = () => readInvitation();
    window.addEventListener('hashchange', onHashChange);
    return () => {
      active = false;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);
  if (!token) return message ? <p role={accepted ? 'status' : 'alert'} className={accepted ? styles.loading : styles.error}>{message}</p> : null;
  async function accept() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.rpc('actv_accept_participant_invitation', { p_token: token });
      if (error) throw error;
      if (fragmentToken.current === token) {
        fragmentToken.current = null;
        setToken('');
        setAccepted(true);
        setMessage('Invitación aceptada. El folio ya está en tu historial.');
      }
      window.dispatchEvent(new Event('actv-participant-linked'));
      onLinked?.();
    } catch {
      if (fragmentToken.current === token) setMessage('No pudimos vincular el folio. Usa el correo confirmado de la invitación; también puede haber vencido o sido revocada.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return <section className={styles.invitation + ' actv-reveal'} aria-label="Aceptar invitación privada">
    <h2>Invitación pendiente</h2>
    <p>Usa el correo de la invitación para agregar el folio a tu historial.</p>
    <button data-actv-command="primary" type="button" className={styles.primary} disabled={busy} onClick={() => void accept()}>
      {busy ? 'Vinculando…' : 'Aceptar invitación'}
    </button>
    {message && <p role="alert" className={styles.error}>{message}</p>}
  </section>;
}

function CounterReview() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setMessage('');
    try {
      const { error } = await supabase.rpc('actv_request_counter_review', {
        p_receipt: String(fields.get('receipt')).trim(), p_folio: String(fields.get('folio')).trim(),
      });
      if (error) {
        setMessage(error.code === '23514' ? 'Alcanzaste el límite de hoy. Vuelve a intentar mañana.'
          : 'Revisa el número de recibo y el folio e inténtalo de nuevo.');
        return;
      }
      form.reset();
      setMessage('Datos enviados. Si coinciden, el personal verificará tu identidad antes de invitarte. Vuelve aquí para aceptar la invitación.');
    } catch {
      setMessage('No se pudo confirmar el envío. Puedes reintentar con el mismo comprobante.');
    } finally { setBusy(false); }
  }

  return <details className={styles.inboxDetails}>
    <summary>Solicitar revisión de compra en caja</summary>
    <form onSubmit={submit}>
      <label>Recibo<input required className="actv-control" name="receipt" maxLength={36} autoComplete="off" placeholder="Código al final del ticket" /></label>
      <label>Folio del participante<input required className="actv-control" name="folio" maxLength={64} autoComplete="off" placeholder="Ej. 001" /></label>
      <p>El personal autorizado verá tu correo para verificar la compra. Conserva tu comprobante.</p>
      <button data-actv-command="primary" type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Solicitar revisión de folio'}</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}

export function ParticipantInvitationInbox({ onLinked }: { onLinked?: () => void }) {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const accepting = useRef(false);
  const inboxTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('actv-participant-linked', refresh);
    return () => window.removeEventListener('actv-participant-linked', refresh);
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve(supabase.rpc('actv_my_participant_links', { p_offset: offset, p_limit: 10 })).then(({ data, error }) => {
      if (!active) return;
      if (error || !Array.isArray(data?.incoming) || !Array.isArray(data?.registrations)
        || !Number.isFinite(data.total) || !Number.isFinite(data.incoming_total)) { setInventory(null); setLoadFailed(true); }
      else {
        const lastOffset = Math.floor((Math.max(1, data.total, data.incoming_total) - 1) / 10) * 10;
        if (offset > lastOffset) setOffset(lastOffset);
        else setInventory(data);
        setLoadFailed(false);
      }
    }).catch(() => {
      if (active) { setInventory(null); setLoadFailed(true); }
    });
    return () => { active = false; };
  }, [offset, revision]);
  async function accept(id: string) {
    if (accepting.current) return;
    accepting.current = true;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.rpc('actv_accept_my_participant_invitation', { p_request_id: id });
      if (error) throw error;
      setMessage('Invitación aceptada. El folio ya está en tu historial.');
      inboxTitle.current?.focus();
      setRevision(value => value + 1);
      onLinked?.();
    } catch {
      setMessage('No pudimos confirmar la invitación. Comprueba el correo y vuelve a intentarlo.');
      setRevision(value => value + 1);
      onLinked?.();
    } finally {
      accepting.current = false;
      setBusy(false);
    }
  }
  const incoming = inventory?.incoming ?? [];

  return <section id="invitaciones" className={styles.historyPanel} aria-labelledby="invitaciones-title" data-editorial-reveal>
    <div className={styles.sectionHeader}>
      <h2 id="invitaciones-title" ref={inboxTitle} tabIndex={-1}>Invitaciones y folios de acompañantes</h2>
    </div>
    {loadFailed && <div className={styles.empty}>
      <p role="alert">No pudimos consultar tus invitaciones. Vuelve a intentarlo.</p>
      <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => setRevision(value => value + 1)}>Volver a intentar</button>
    </div>}
    {!inventory && !loadFailed && <p role="status" className={styles.loading}>Cargando invitaciones…</p>}
    {incoming.length > 0 && <div className={styles.inbox}>
      <h3>Por aceptar</h3>
      {incoming.map(invitation => <article key={invitation.id} className={styles.inboxRow}>
        <div><strong>{invitation.event_name} · Folio {invitation.folio}</strong>
          <p>Vence el {new Date(invitation.expires_at).toLocaleDateString('es-MX')}</p></div>
        <button data-actv-command="primary" type="button" className={styles.primary} disabled={busy} onClick={() => void accept(invitation.id)}>Vincular a mi historial</button>
      </article>)}
    </div>}
    <CounterReview />
    {inventory?.registrations.length ? <div className={styles.inbox}>
      <h3>Folios de mis compras</h3>
      {inventory.registrations.map(registration => <article key={registration.registration_id} className={styles.inboxRow}>
        <div><strong>{registration.event_name} · Folio {registration.folio}</strong>
          {registration.participant_name && <p>{registration.participant_name}</p>}
          <p>{registration.personal ? 'Vinculado a tu historial personal' : 'Folio de acompañante'}</p></div>
        {registration.can_invite && <details className={styles.inboxDetails}>
          <summary data-actv-disclosure>Invitar al participante</summary>
          <ParticipantLinking registrationId={registration.registration_id} />
        </details>}
      </article>)}
    </div> : null}
    {inventory && !inventory.incoming_total && !inventory.total && <p className={styles.loading}>Aún no hay invitaciones para aceptar.</p>}
    {inventory && (offset > 0 || Math.max(inventory.total, inventory.incoming_total) > 10) && <div className={styles.inbox}>
      <button data-actv-command="text" type="button" className={styles.secondary} disabled={!offset || busy} onClick={() => setOffset(value => Math.max(0, value - 10))}>Anterior</button>
      {' '}<button data-actv-command="text" type="button" className={styles.secondary} disabled={busy || offset + 10 >= Math.max(inventory.total, inventory.incoming_total)} onClick={() => setOffset(value => value + 10)}>Siguiente</button>
    </div>}
    {message && <p role="status" className={styles.loading + ' actv-feedback'}>{message}</p>}
  </section>;
}
