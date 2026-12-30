'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/shared/supabase/client';
import styles from '../event-operations/EventOperations.module.css';

type Invitation = { id: string; recipient_email: string | null; expires_at: string; state: string; can_revoke?: boolean };
type Status = { linked: boolean; personal: boolean; can_invite: boolean; staff_verification: boolean; can_correct_owner?: boolean; payment_known: boolean; invitation: Invitation | null };

type LinkingOptions = { registrationId: string; reviewEmail?: string; onInvited?: () => void };

export default function ParticipantLinking(props: LinkingOptions) {
  return <ParticipantLinkingForm key={props.registrationId} {...props} />;
}

function ParticipantLinkingForm({ registrationId, reviewEmail, onInvited }: LinkingOptions) {
  const [status, setStatus] = useState<Status | null>(null);
  const [email, setEmail] = useState(reviewEmail ?? '');
  const [reason, setReason] = useState('');
  const [correctEmail, setCorrectEmail] = useState('');
  const [correctReason, setCorrectReason] = useState('');
  const [correctVerified, setCorrectVerified] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [method, setMethod] = useState('buyer_contact');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const attempt = useRef<{ id: string; token: string; signature: string } | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const current = ++generation.current;
    void supabase.rpc('actv_participant_link_status', { p_registration_id: registrationId }).then(({ data, error }) => {
      if (generation.current !== current) return;
      if (error) setMessage('No pudimos consultar la vinculación. Verifica tu acceso.');
      else { setStatus(data); setMethod(data.staff_verification ? 'in_person' : 'buyer_contact'); }
    });
    return () => { generation.current = current + 1; };
  }, [registrationId]);

  async function issue() {
    const current = generation.current;
    const signature = JSON.stringify([registrationId, email.trim().toLowerCase(), reason.trim(), method]);
    if (attempt.current?.signature !== signature) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      attempt.current = { id: crypto.randomUUID(), token: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''), signature };
    }
    const request = attempt.current;
    setBusy(true); setMessage(''); setLink('');
    const { data, error } = await supabase.rpc('actv_create_participant_invitation', {
      p_registration_id: registrationId, p_recipient_email: email.trim().toLowerCase(), p_request_id: request.id,
      p_token: request.token, p_reason: reason.trim(), p_verification_method: method,
    });
    if (generation.current !== current) return;
    setBusy(false);
    if (error) { setMessage('No pudimos crear la invitación. Revisa el correo, la verificación y el estado del folio. Puedes reintentar.'); return; }
    setStatus(previous => previous && ({ ...previous, invitation: data }));
    if (data.state === 'pending') {
      onInvited?.();
      setLink(window.location.origin + '/mi-actv#vincular=' + request.token);
      setMessage('Invitación creada. Comparte el enlace en privado con la persona verificada. También aparecerá al iniciar sesión con ese correo.');
    } else setMessage('Esta solicitud ya fue procesada. Consulta su estado antes de crear otra invitación.');
  }

  async function revoke() {
    if (!status?.invitation) return;
    const current = generation.current;
    setBusy(true); setMessage('');
    const { data, error } = await supabase.rpc('actv_revoke_participant_invitation', { p_request_id: status.invitation.id, p_reason: revokeReason.trim() });
    if (generation.current !== current) return;
    setBusy(false);
    if (error) { setMessage('No pudimos revocar la invitación. Escribe un motivo de al menos 10 caracteres y verifica tu acceso.'); return; }
    setStatus(previous => previous && ({ ...previous, invitation: data }));
    setLink(''); setRevokeReason(''); attempt.current = null; setMessage('Invitación revocada. El enlace anterior ya no puede vincular el folio.');
  }

  async function correctOwner() {
    if (!correctVerified || busy) return;
    const current = generation.current;
    setBusy(true); setMessage('');
    try {
      const { error } = await supabase.rpc('actv_manager_correct_participant_owner', {
        p_registration_id: registrationId, p_recipient_email: correctEmail.trim(), p_reason: correctReason.trim(),
      });
      if (generation.current !== current) return;
      if (error) throw error;
      setCorrectEmail(''); setCorrectReason(''); setCorrectVerified(false);
      const response = await supabase.rpc('actv_participant_link_status', { p_registration_id: registrationId });
      if (generation.current !== current) return;
      if (!response.error) setStatus(response.data);
      setMessage('Titular corregido. El folio y la asistencia se conservaron. La invitación anterior queda como parte del historial.');
    } catch {
      if (generation.current === current) setMessage('No pudimos corregir el titular. Revisa la cuenta confirmada y sus folios de esta carrera.');
    } finally { if (generation.current === current) setBusy(false); }
  }

  return <section className={styles.recordSection} aria-label="Vinculación personal del participante">
    <header className={styles.recordSectionHead}><h3>Vinculación personal</h3></header>
    <p>Comprar o registrar un folio no lo agrega automáticamente al historial personal. La persona debe aceptar con su correo confirmado.</p>
     {status?.linked && <p>Este folio ya tiene una persona vinculada. Una corrección de contacto no cambia su titular.</p>}
    {status?.can_correct_owner && <details data-actv-task>
      <summary data-actv-disclosure>Corregir titular del folio</summary>
      <form className={styles.recordEditor} onSubmit={event => { event.preventDefault(); void correctOwner(); }}>
        <label>Correo confirmado del titular correcto <input className="actv-control" type="email" required maxLength={250} value={correctEmail} onChange={event => setCorrectEmail(event.target.value)} disabled={busy} autoComplete="off"/></label>
        <label>Motivo y referencia de verificación <textarea className="actv-control" required minLength={15} maxLength={500} value={correctReason} onChange={event => setCorrectReason(event.target.value)} disabled={busy}/></label>
        <label className="actv-choice"><input type="checkbox" required checked={correctVerified} onChange={event => setCorrectVerified(event.target.checked)} disabled={busy}/><span>Verifiqué la identidad del titular con evidencia independiente del correo registrado.</span></label>
        <div><button type="submit" data-actv-command="primary" disabled={busy || !correctVerified}>Guardar titular correcto</button></div>
      </form>
    </details>}
    {status && !status.payment_known && <p>Registro histórico: esta verificación identifica al participante; no confirma un pago.</p>}
    {status?.invitation && <p>Invitación: {status.invitation.recipient_email ?? 'Contacto reservado'} · {status.invitation.state} · vence {new Date(status.invitation.expires_at).toLocaleString('es-MX')}</p>}
    {status?.invitation?.state === 'pending' && status.invitation.can_revoke === false && <p>Esta invitación proviene de una verificación independiente. El participante puede aceptarla con su correo confirmado; el personal responsable gestiona cualquier cambio.</p>}
    {status?.can_invite && status.invitation?.state !== 'pending' && <form className={styles.recordEditor} onSubmit={event => { event.preventDefault(); void issue(); }}>
      <label>Correo confirmado del participante <input className="actv-control" type="email" required maxLength={250} value={email} onChange={event => setEmail(event.target.value)} disabled={busy} autoComplete="off" /></label>
      <label>Verificación <select className="actv-control" aria-label="Verificación" value={method} onChange={event => setMethod(event.target.value)} disabled={busy}>
        <option value="buyer_contact">Comprador: confirmación directa del participante</option>
        {status.staff_verification && <><option value="in_person">Personal: identidad verificada en persona</option><option value="purchase_contact">Personal: contacto de compra verificado</option></>}
      </select></label>
      <label>Motivo y referencia de verificación (sin documentos de identidad) <textarea className="actv-control" required minLength={10} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /></label>
      <div><button data-actv-command="primary" className={styles.checkInAction} type="submit" disabled={busy}>{busy ? 'Procesando…' : 'Crear invitación privada'}</button></div>
    </form>}
    {status?.invitation?.state === 'pending' && status.invitation.can_revoke === true && <div className={styles.recordEditor}>
      <label>Motivo para revocar <input className="actv-control" minLength={10} maxLength={500} value={revokeReason} onChange={event => setRevokeReason(event.target.value)} disabled={busy} /></label>
      <div><button data-actv-command="danger" className={styles.rosterAction} type="button" disabled={busy || revokeReason.trim().length < 10} onClick={() => void revoke()}>Revocar invitación</button></div>
    </div>}
    {link && <div className={styles.recordEditor}>
      <input className="actv-control" aria-label="Enlace privado de invitación" readOnly value={link} onFocus={event => event.target.select()} />
      <div><button data-actv-command="text" className={styles.rosterAction} type="button" onClick={() => void navigator.clipboard.writeText(link).then(() => setMessage('Enlace privado copiado.'), () => setMessage('No se pudo copiar. Selecciona el enlace privado.'))}>Copiar enlace privado</button></div>
    </div>}
    {message && <p className="actv-feedback" role="status">{message}</p>}
  </section>;
}
