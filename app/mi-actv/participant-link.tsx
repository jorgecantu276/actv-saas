'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import ParticipantLinking from '@/components/ParticipantLinking';
import styles from './runner-space.module.css';

type Inventory = {
  total: number; incoming_total: number;
  registrations: { registration_id: string; event_name: string; folio: string; participant_name?: string; personal: boolean; can_invite: boolean }[];
  incoming: { id: string; event_name: string; folio: string; expires_at: string }[];
};

export default function ParticipantLinkRedeemer({ onLinked }: { onLinked?: () => void }) {
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const fragmentToken = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    function readInvitation() {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const value = fragment.get('vincular') ?? fragmentToken.current;
      if (value && /^[a-f0-9]{64}$/.test(value)) {
        fragmentToken.current = value;
        queueMicrotask(() => { if (active && fragmentToken.current === value) setToken(value); });
      } else if (fragment.has('vincular')) {
        queueMicrotask(() => { if (active) setMessage('El enlace de invitación está incompleto. Solicita uno nuevo a quien compró tu folio.'); });
      }
      if (fragment.has('vincular')) {
        fragment.delete('vincular');
        history.replaceState(history.state, '', window.location.pathname + window.location.search + (fragment.size ? '#' + fragment.toString() : ''));
      }
    }
    readInvitation();
    window.addEventListener('hashchange', readInvitation);
    return () => {
      active = false;
      window.removeEventListener('hashchange', readInvitation);
    };
  }, []);
  if (!token) return message ? <p role="alert" className={styles.error}>{message}</p> : null;
  async function accept() {
    setBusy(true); setMessage('');
    const { error } = await supabase.rpc('actv_accept_participant_invitation', { p_token: token });
    setBusy(false);
    if (error) {
      if (fragmentToken.current === token) setMessage('No pudimos vincular el folio. Usa el correo confirmado de la invitación; también puede haber vencido o sido revocada.');
      return;
    }
    if (fragmentToken.current === token) {
      fragmentToken.current = null;
      setToken('');
    }
    window.dispatchEvent(new Event('actv-participant-linked'));
    onLinked?.();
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

export function ParticipantInvitationInbox({ onLinked }: { onLinked?: () => void }) {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inboxTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('actv-participant-linked', refresh);
    return () => window.removeEventListener('actv-participant-linked', refresh);
  }, []);
  useEffect(() => {
    let active = true;
    void supabase.rpc('actv_my_participant_links', { p_offset: offset, p_limit: 10 }).then(({ data, error }) => {
      if (!active) return;
      if (error || !Array.isArray(data?.incoming) || !Array.isArray(data?.registrations)
        || !Number.isFinite(data.total) || !Number.isFinite(data.incoming_total)) { setInventory(null); setLoadFailed(true); }
      else {
        const lastOffset = Math.floor((Math.max(1, data.total, data.incoming_total) - 1) / 10) * 10;
        if (offset > lastOffset) setOffset(lastOffset);
        else setInventory(data);
        setLoadFailed(false);
      }
    });
    return () => { active = false; };
  }, [offset, revision]);
  async function accept(id: string) {
    setBusy(true); setMessage('');
    const { error } = await supabase.rpc('actv_accept_my_participant_invitation', { p_request_id: id });
    setBusy(false);
    if (error) setMessage('No pudimos aceptar la invitación. Revisa que hayas entrado con el correo al que fue enviada o solicita una nueva.');
    else {
      setMessage('Invitación aceptada. El folio ya está en tu historial.');
      inboxTitle.current?.focus();
      setRevision(value => value + 1);
      onLinked?.();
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
    {inventory && !inventory.incoming_total && !inventory.total && <p className={styles.loading}>Todavía no tienes invitaciones ni folios para compartir.</p>}
    {inventory && (offset > 0 || Math.max(inventory.total, inventory.incoming_total) > 10) && <div className={styles.inbox}>
      <button data-actv-command="text" type="button" className={styles.secondary} disabled={!offset || busy} onClick={() => setOffset(value => Math.max(0, value - 10))}>Anterior</button>
      {' '}<button data-actv-command="text" type="button" className={styles.secondary} disabled={busy || offset + 10 >= Math.max(inventory.total, inventory.incoming_total)} onClick={() => setOffset(value => value + 10)}>Siguiente</button>
    </div>}
    {message && <p role="status" className={styles.loading + ' actv-feedback'}>{message}</p>}
  </section>;
}
