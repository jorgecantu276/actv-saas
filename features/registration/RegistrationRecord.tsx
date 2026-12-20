'use client';

import { History, FileText } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../shared/supabase/client';
import { participantFields, type ParticipantData, type RegistrationRecordData } from './registration-contract';
import styles from '../event-operations/EventOperations.module.css';

type Props = { registrationId: string; onChanged?: () => void };
export default function RegistrationRecord(props: Props) {
  return <RegistrationRecordBody key={props.registrationId} {...props} />;
}
function RegistrationRecordBody({ registrationId, onChanged }: {
  registrationId: string; onChanged?: () => void;
}) {
  const [record, setRecord] = useState<RegistrationRecordData | null>(null);
  const [form, setForm] = useState<ParticipantData>({});
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const editor = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnToEditButton = useRef(false);
  const pending = useRef<{ p_registration_id: string; p_expected_revision: number;
    p_request_id: string; p_patch: ParticipantData; p_reason: string } | null>(null);
  const [pendingVisible, setPendingVisible] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const current = ++generation.current;
    const { data, error } = await supabase.rpc('actv_registration_record', { p_registration_id: registrationId });
    if (current !== generation.current) return;
    if (error) { setRecord(null); throw new Error(error.message); }
    setRecord(data as RegistrationRecordData);
    setForm((data as RegistrationRecordData).effective.participant);
  }, [registrationId]);
  useEffect(() => {
    if (editing) editor.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus();
    else if (returnToEditButton.current) {
      editButton.current?.focus();
      returnToEditButton.current = false;
    }
  }, [editing]);
  useEffect(() => {
    const current = ++generation.current;
    void supabase.rpc('actv_registration_record', { p_registration_id: registrationId }).then(({ data, error }) => {
      if (generation.current !== current) return;
      if (error) { setRecord(null); setMessage(error.message); }
      else { setRecord(data as RegistrationRecordData); setForm((data as RegistrationRecordData).effective.participant); }
    });
    return () => { generation.current = current + 1; };
  }, [registrationId]);

  const save = async () => {
    if (!record || busy || stale) return;
    setBusy(true); setMessage('');
    try {
      if (!pending.current) {
        const patch = Object.fromEntries(participantFields.filter(([key]) =>
          (form[key] ?? '') !== (record.effective.participant[key] ?? '')).map(([key]) => [key, form[key]?.trim() || null]));
        if (!Object.keys(patch).length) throw new Error('No hay cambios que registrar.');
        pending.current = { p_registration_id: registrationId, p_expected_revision: record.revision,
          p_request_id: crypto.randomUUID(), p_patch: patch, p_reason: reason.trim() };
        setPendingVisible(true);
      }
      const { error } = await supabase.rpc('actv_correct_registration', pending.current);
      if (error) {
        // A database rejection rolls back this request. Unknown transport outcomes
        // retain the same identity/payload until the operator can recover them.
        if (error.code && /^(22|23|42501|P000)/.test(error.code)) { pending.current = null; setPendingVisible(false); }
        if (error.code === '23514' && error.message.includes('La inscripción cambió')) {
          setStale(true);
          setMessage('Otra persona cambió esta inscripción. Consulta la última revisión para conservar y verificar tus cambios.');
          return;
        }
        throw new Error(error.message);
      }
      pending.current = null; setPendingVisible(false); setEditing(false); setReason('');
      await load(); onChanged?.(); setMessage('Corrección registrada. Se conservan la inscripción, el pago y el folio originales.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'No se confirmó la corrección; reintenta la misma solicitud.'); }
    finally { setBusy(false); }
  };

  const rebaseDraft = async () => {
    if (!record || busy) return;
    const changed = participantFields.filter(([key]) => (form[key] ?? '') !== (record.effective.participant[key] ?? ''));
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('actv_registration_record', { p_registration_id: registrationId });
      if (error) throw error;
      const fresh = data as RegistrationRecordData;
      if (!fresh?.can_correct) {
        setRecord(fresh);
        setForm({});
        setReason('');
        setEditing(false);
        setStale(false);
        setMessage('Tu cuenta ya no puede corregir esta inscripción.');
        return;
      }
      setRecord(fresh);
      setForm({ ...fresh.effective.participant, ...Object.fromEntries(changed.map(([key]) => [key, form[key]])) });
      setStale(false);
      setMessage('Se cargó la revisión actual y se conservaron tus cambios. Revisa el formulario antes de guardar.');
    } catch {
      setMessage('No pudimos consultar la última revisión. Tu borrador sigue disponible.');
    } finally { setBusy(false); }
  };

  return <section aria-label="Datos e historial de inscripción" className={styles.recordSection}>
    <div className={styles.recordSectionHead}>
      <h3>Datos de esta inscripción</h3>
      {!editing && <button data-actv-command="text" type="button" disabled={busy || pendingVisible} className={styles.rosterAction} onClick={() => void load().catch(error => setMessage(error.message))}>Actualizar</button>}
    </div>
    {message && <p role="status" className={styles.recordMessage}>{message}</p>}
    {!record && !message && <p role="status">Consultando inscripción…</p>}
    {record && <>
      <p className="text-sm">Revisión {record.revision} · {record.provenance === 'accepted_order' ? 'Datos conservados al aceptar la orden' : 'Datos retenidos; aceptación histórica incompleta o desconocida'}</p>
      {!editing && <dl className={styles.recordValues}>{participantFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{record.effective.participant[key] || 'No registrado'}</dd></div>)}</dl>}
      <p className="text-sm">Paquete: {record.effective.package?.name ?? 'No registrado'} · Evento: {record.effective.event?.name ?? record.event_id}</p>
      <p className="text-sm">Documentos de inscripción: {record.original?.consent?.status === 'accepted'
        ? record.original?.channel === 'online'
          ? 'Declaración de compra en línea registrada con su versión. Autoría personal pendiente de verificar.'
          : record.original?.consent?.actor
            ? 'Declaración comunicada al personal y registrada con su versión.'
            : 'Declaración registrada con su versión. Responsable sin identificar.'
        : 'Sin evidencia de aceptación registrada'}</p>
      {record.can_correct && !editing && <button data-actv-command="secondary" ref={editButton} type="button" className={styles.checkInAction} onClick={() => { returnToEditButton.current = true; setEditing(true); }}>Corregir datos con motivo</button>}
      {record.can_correct && editing && <form ref={editor} onSubmit={event => { event.preventDefault(); void save(); }} className={styles.recordEditor}>
        <p className="text-sm">Una corrección ajusta datos de esta inscripción. El historial conserva sus valores originales.</p>
        <fieldset disabled={busy || pendingVisible} className={styles.recordFields}>{participantFields.map(([key, label, type, max]) => <label key={key}>{label}<input className="actv-control" type={type} maxLength={max} value={form[key] ?? ''} onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>)}</fieldset>
        <label>Motivo de la corrección<textarea className="actv-control" required minLength={5} maxLength={500} disabled={busy || pendingVisible} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className={styles.actions}>
          {stale ? <button data-actv-command="secondary" type="button" disabled={busy} className={styles.checkInAction} onClick={() => void rebaseDraft()}>Actualizar y conservar borrador</button>
            : <button data-actv-command="primary" type="submit" disabled={busy} className={styles.checkInAction}>{pendingVisible ? 'Consultar y reintentar la misma corrección' : 'Guardar corrección'}</button>}
          <button data-actv-command="text" type="button" disabled={busy || pendingVisible} className={styles.rosterAction} onClick={() => { setEditing(false); setStale(false); setForm(record.effective.participant); setReason(''); setMessage(''); }}>Cancelar</button>
        </div>
      </form>}
      <details data-console-disclosure><summary data-actv-disclosure><FileText size={19} aria-hidden="true" /> Valores aceptados originalmente</summary>{record.original ? <div data-console-disclosure-body className="space-y-3">
        <dl className="grid gap-2 sm:grid-cols-2">{participantFields.map(([key, label]) => <div key={key}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-sm">{record.original?.participant?.[key] || 'Desconocido'}</dd></div>)}</dl>
        <p className="text-sm">Paquete: {record.original.package?.name ?? 'Desconocido'} · Fecha del evento: {record.original.event?.date ?? 'Desconocida'}</p>
        <p className="text-sm">Fecha del registro de la orden: {record.original.accepted_at ? new Date(record.original.accepted_at).toLocaleString('es-MX') : 'Sin fecha conocida'}</p>
        {record.original.consent?.actor && <p className="text-sm break-all">Identidad de personal que registró la declaración: {record.original.consent.actor}</p>}
        <p className="text-sm">Aviso: {record.original.consent?.notice_version ?? 'Sin versión aceptada conocida'} · Condiciones: {record.original.consent?.waiver_version ?? 'Sin versión aceptada conocida'}</p>
      </div> : <p data-console-disclosure-body className="text-sm">Desconocidos. Los datos observados al incorporar el registro no prueban una aceptación anterior.</p>}</details>
      <details data-console-disclosure><summary data-actv-disclosure><History size={19} aria-hidden="true" /> Historial de correcciones ({record.corrections.length})</summary><div data-console-disclosure-body>{record.corrections.length === 0 && <p>Sin correcciones registradas.</p>}{record.corrections.map(change => <article key={change.request_id} className="mt-3 border-t py-3 text-sm"><p>Revisión {change.revision} · {change.reason}</p><p className="break-all text-xs">{new Date(change.happened_at).toLocaleString('es-MX')} · Responsable: {change.actor}</p>
        <dl className="mt-2 space-y-2">{participantFields.filter(([key]) => change.before.participant[key] !== change.after.participant[key]).map(([key, label]) => <div key={key}><dt className="font-semibold">{label}</dt><dd>{change.before.participant[key] || 'No registrado'} → {change.after.participant[key] || 'No registrado'}</dd></div>)}</dl>
      </article>)}</div></details>
    </>}
  </section>;
}
