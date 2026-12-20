'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import styles from './EventOperations.module.css';

type History = {
  present: boolean;
  revision?: number;
  can_correct: boolean;
  original_observation?: { recorded_at: string } | null;
  corrections?: { request_id: string; recorded_at: string; reason: string; before_present: boolean; after_present: boolean }[];
};

type Correction = {
  p_registration_id: string;
  p_expected_revision: number;
  p_request_id: string;
  p_present: boolean;
  p_reason: string;
};

const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Matamoros' });
const attendanceLabel = (present: boolean) => present ? 'Asistencia confirmada' : 'Asistencia sin confirmar';

export default function AttendanceRecord(props: { registrationId: string; onChanged?: () => void }) {
  return <AttendanceRecordBody key={props.registrationId} {...props} />;
}

function AttendanceRecordBody({ registrationId, onChanged }: { registrationId: string; onChanged?: () => void }) {
  const reasonId = useId();
  const stateId = useId();
  const [history, setHistory] = useState<History | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [present, setPresent] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const [intent, setIntent] = useState<Correction | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error } = await supabase.rpc('actv_attendance_history', { p_registration_id: registrationId }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !data) throw error ?? new Error('No se recibió el historial.');
        const record = data as History;
        setHistory(record);
        if (!record.can_correct) {
          setReason('');
          setPresent(null);
        }
        setStale(false);
      } catch {
        if (controller.signal.aborted) return;
        setHistory(null);
        setNotice('');
        setError('No fue posible consultar la asistencia. Intenta actualizarla.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [registrationId, refresh]);

  function reload() {
    setLoading(true);
    setError('');
    setNotice(stale ? 'Revisa el estado actual y tu corrección antes de guardar.' : '');
    setRefresh(value => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!history?.can_correct || history.revision === undefined || busy || loading || stale) return;
    const args = intent ?? {
      p_registration_id: registrationId,
      p_expected_revision: history.revision,
      p_request_id: crypto.randomUUID(),
      p_present: present ?? history.present,
      p_reason: reason.trim(),
    };
    if (args.p_reason.length < 10) {
      setError('Escribe un motivo de al menos 10 caracteres.');
      return;
    }
    setIntent(args);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('actv_correct_attendance', args);
      if (error || !data) throw error ?? new Error('No se recibió la confirmación.');
      setHistory(data as History);
      setIntent(null);
      setPresent(null);
      setReason('');
      setNotice('Corrección registrada. La observación original se conserva en el historial.');
      onChanged?.();
    } catch (failure) {
      const rejection = failure as { code?: string; message?: string };
      const rejected = /^(22|23)/.test(rejection.code ?? '') || ['42501', 'P0001', 'P0002'].includes(rejection.code ?? '');
      if (!rejected) {
        setError('No se confirmó la corrección. Reintenta la misma solicitud para comprobar el resultado.');
        return;
      }
      setIntent(null);
      if (rejection.code === '23514' && rejection.message === 'Actualiza la asistencia') {
        setStale(true);
        setPresent(args.p_present);
        setError('Otra persona cambió la asistencia. Actualízala y revisa tu propuesta antes de guardar.');
      } else if (rejection.code === '42501' || rejection.code === 'P0002') {
        setHistory(null);
        setPresent(null);
        setReason('');
        setError('Ya no puedes corregir esta inscripción. Actualiza el historial.');
        onChanged?.();
      } else {
        setError(rejection.message || 'La corrección fue rechazada. Revisa los datos.');
      }
    } finally {
      setBusy(false);
    }
  }

  return <section data-console-disclosure className="space-y-4 p-4" aria-labelledby="attendance-record-heading">
    <header className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--actv-rule)]">
      <div>
        <h3 id="attendance-record-heading" className="font-semibold text-lg">Historial de asistencia</h3>
        {history && <p data-console-status={history.present ? 'active' : 'paused'} className="text-sm font-semibold">
          {attendanceLabel(history.present)}{history.revision !== undefined && ' · Revisión ' + history.revision}
        </p>}
      </div>
      <button data-actv-command="secondary" type="button" disabled={loading || busy || !!intent} onClick={reload}>
        <RefreshCw size={16} aria-hidden="true" /> Actualizar asistencia
      </button>
    </header>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {loading && <p role="status">Consultando asistencia…</p>}
    {!loading && history && <>
      {notice && <p role="status" className={styles.recordMessage}>{notice}</p>}
      {history.original_observation !== undefined && <p className="text-sm text-slate-600">{history.original_observation
        ? 'Observación original: ' + dateFormat.format(new Date(history.original_observation.recorded_at))
        : 'Sin observación original. Las correcciones conservan su fecha real.'}</p>}
      {!!history.corrections?.length && <ol className="divide-y divide-[var(--actv-rule)]">
        {history.corrections.map(correction => <li className="py-3" key={correction.request_id}>
          <p className="font-semibold">{attendanceLabel(correction.before_present)} → {attendanceLabel(correction.after_present)}</p>
          <p className="text-sm">{correction.reason} · {dateFormat.format(new Date(correction.recorded_at))}</p>
        </li>)}
      </ol>}
      {history.can_correct && history.revision !== undefined && <form className={styles.recordEditor} onSubmit={save} aria-busy={busy}>
        <h4 className="font-semibold pt-3 border-t border-[var(--actv-rule)]">Corregir asistencia</h4>
        <fieldset className={styles.recordFields} disabled={busy || !!intent}>
          <div className={styles.field}><label htmlFor={stateId}>Estado corregido</label><select id={stateId} className="actv-control" name="present" value={String(present ?? history.present)} onChange={event => setPresent(event.target.value === 'true')}>
            <option value="true">Asistencia confirmada</option><option value="false">Asistencia sin confirmar</option>
          </select></div>
          <div className={styles.field}><label htmlFor={reasonId}>Motivo</label><textarea id={reasonId} className="actv-control" name="reason" required minLength={10} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></div>
        </fieldset>
        <button data-actv-command="primary" type="submit" className="justify-self-start" disabled={busy || stale}>
          {busy ? 'Guardando…' : intent ? 'Reintentar misma corrección' : 'Registrar corrección auditada'}
        </button>
      </form>}
    </>}
  </section>;
}
