'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../../shared/supabase/client';

type Race = { id: string; name: string; date: string };
type Cohort = { enabled: boolean; revision: number; races: Race[]; reason: string };

export default function PilotEnrollment({ eventId, paused }: { eventId: string; paused: boolean }) {
  const [status, setStatus] = useState<Cohort | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const { data, error } = await supabase.rpc('actv_pilot_online_status').abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error || !data) { setMessage('No se pudo consultar el piloto. Intenta de nuevo.'); return; }
      const value = data as Cohort;
      setStatus(value);
      setEnabled(value.enabled);
      setSelected(value.races.map(race => race.id));
    })();
    return () => controller.abort();
  }, [refresh]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status || !paused || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.rpc('actv_set_pilot_online_gate', {
        p_revision: status.revision, p_enabled: enabled, p_event_ids: selected, p_reason: reason.trim(),
      });
      if (error || !data) {
        setMessage(error?.code === 'PT409' ? 'Otra sesión cambió el piloto. Consulta la configuración actual.' :
          'No se guardó el piloto. Revisa que las carreras estén en modo de pruebas y las ventas sigan pausadas.');
        return;
      }
      setStatus(data as Cohort);
      setReason('');
      setMessage('Configuración del piloto guardada.');
    } catch { setMessage('No se pudo confirmar el cambio. Consulta la configuración antes de reintentar.'); }
    finally { setBusy(false); }
  }

  const races: Race[] = [...(status?.races ?? [])];
  if (eventId && !races.some(race => race.id === eventId)) races.push({ id: eventId, name: 'Carrera actual', date: '' });
  const changed = status && (enabled !== status.enabled || selected.length !== status.races.length ||
    selected.some(id => !status.races.some(race => race.id === id)));

  return <section className="mt-5 border-t border-slate-200 pt-4" aria-label="Inscripciones del piloto">
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <div>
        <h3 className="font-semibold">Inscripciones del piloto</h3>
        <p className="text-sm text-slate-600">
          {status?.enabled ? `${status.races.length} carreras de prueba autorizadas` : 'Sin límite de carreras del piloto'}
        </p>
      </div>
      <button data-actv-command="text" type="button" disabled={busy} onClick={() => setRefresh(n => n + 1)}>Consultar</button>
    </div>
    <p className="text-sm text-slate-600 mt-2">Limita las nuevas inscripciones en línea a un máximo de dos carreras de prueba. Los pagos ya autorizados siguen disponibles.</p>
    {status && <form data-console-disclosure-form onSubmit={save}>
      <fieldset disabled={!paused || busy} className="min-w-0">
        <label className="flex gap-2 items-center font-semibold text-sm">
          <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
          Activar el límite del piloto
        </label>
        {enabled && races.map(race => <label className="flex gap-2 items-center text-sm mt-2" key={race.id}>
          <input type="checkbox" checked={selected.includes(race.id)} disabled={!selected.includes(race.id) && selected.length >= 2}
            onChange={event => setSelected(ids => event.target.checked ? [...ids, race.id] : ids.filter(id => id !== race.id))} />
          {race.name}{race.date && ` · ${race.date}`}
        </label>)}
      </fieldset>
      {!paused && <p className="text-sm text-slate-600">Pausa las ventas para editar el piloto.</p>}
      {paused && changed && <>
        <label className="text-sm font-semibold">Motivo del cambio
          <input className="actv-control" value={reason} onChange={event => setReason(event.target.value)} required minLength={5} maxLength={500} />
        </label>
        <button data-actv-command="primary" disabled={busy} type="submit">Guardar configuración del piloto</button>
      </>}
    </form>}
    {message && <p className="text-sm mt-2" role="status">{message}</p>}
  </section>;
}
