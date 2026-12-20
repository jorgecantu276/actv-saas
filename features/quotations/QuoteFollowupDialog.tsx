'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardList } from 'lucide-react';
import OperationsDialog from '../../shared/ui/OperationsDialog';
import { supabase } from '../../shared/supabase/client';
import type { Quote } from '../event-operations/staff-types';

export const quoteStates = ['Borrador', 'Enviada', 'Aceptada', 'Rechazada', 'Cancelada'] as const;
type QuoteState = typeof quoteStates[number];
export function quoteStateLabel(state: string | null | undefined) {
  return state ? quoteStates.find(value => value.toLowerCase() === state.toLowerCase()) ?? state : 'Sin seguimiento';
}
type Followup = {
  revision: number;
  previous_state: string | null;
  recorded_state: QuoteState;
  note: string;
  recorded_at: string;
  actor_name: string;
};
type RecordPage = { state: string | null; revision: number; total: number; rows: Followup[] };
type Attempt = { id: string; revision: number; state: QuoteState; note: string };

function isPage(value: unknown): value is RecordPage {
  if (!value || typeof value !== 'object') return false;
  const data = value as RecordPage;
  return (data.state === null || typeof data.state === 'string')
    && Number.isSafeInteger(data.revision) && data.revision >= 0
    && Number.isSafeInteger(data.total) && data.total >= 0 && Array.isArray(data.rows);
}
const recordedDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Matamoros' });

export default function QuoteFollowupDialog({ quote, onDismiss, onUpdated }: {
  quote: Quote; onDismiss: () => void; onUpdated: () => void;
}) {
  const [record, setRecord] = useState<RecordPage | null>(null);
  const [state, setState] = useState<QuoteState | ''>('');
  const [note, setNote] = useState('');
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const saving = useRef(false);
  const requestKey = JSON.stringify([quote.id, offset, reload]);
  const loading = loadedKey !== requestKey;
  const pageSize = 20;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('actv_quote_followup', {
          p_quote_id: quote.id, p_offset: offset, p_limit: pageSize,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !isPage(data)) throw new Error('Followup unavailable');
        setRecord(data); setError(''); setLoadedKey(requestKey);
      } catch {
        if (!controller.signal.aborted) {
          setRecord(null); setError('No pudimos consultar el seguimiento. Vuelve a consultar.'); setLoadedKey(requestKey);
        }
      }
    })();
    return () => controller.abort();
  }, [quote.id, offset, requestKey]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || loading || !record || !state || state === quoteStateLabel(record.state) || note.trim().length < 3) return;
    const request = attempt ?? { id: crypto.randomUUID(), revision: record.revision, state, note: note.trim() };
    saving.current = true;
    setAttempt(request);
    setBusy(true); setError(''); setNotice('');
    try {
      const { data, error } = await supabase.rpc('actv_set_quote_followup', {
        p_quote_id: quote.id, p_expected_revision: request.revision, p_state: request.state,
        p_note: request.note, p_request_id: request.id,
      });
      if (error?.code === '40001') {
        setAttempt(null); setOffset(0); setReload(value => value + 1);
        setNotice('Otra persona actualizó la cotización. Revisa el estado vigente antes de guardar.');
        return;
      }
      if (error && ['22023','42501','23505','P0002'].includes(error.code)) {
        setAttempt(null);
        setError('No se pudo guardar el seguimiento. Revisa el estado y tus permisos.');
        return;
      }
      if (error || !isPage(data) || data.revision < request.revision + 1) throw new Error('Followup unconfirmed');
      setRecord(data); setAttempt(null); setState(''); setNote('');
      setNotice('Seguimiento guardado.'); setOffset(0); setReload(value => value + 1); onUpdated();
    } catch {
      setError('No se confirmó el guardado. Reintenta la misma solicitud para recuperar su resultado.');
    } finally {
      saving.current = false; setBusy(false);
    }
  }

  return <OperationsDialog label="Seguimiento de cotización" icon={ClipboardList}
    subtitle={quote.nombre_evento + ' · COT-' + String(quote.folio).padStart(4, '0')}
    busy={busy} error={error} onDismiss={onDismiss}>
    {notice && <p role="status" className="mb-4 text-sm font-medium">{notice}</p>}
    {loading ? <p role="status">Consultando seguimiento…</p> : !record ? (
      <button type="button" data-actv-command="secondary" onClick={() => setReload(value => value + 1)}>Volver a consultar</button>
    ) : <>
      <div className="border-b border-slate-200 pb-4 mb-4">
        <p className="text-sm text-slate-600">Estado registrado</p>
        <strong className="text-xl">{quoteStateLabel(record.state)}</strong>
        <p className="mt-2 text-sm">Registra aquí los acuerdos comunicados por el cliente. La cotización conserva sus importes; el cobro y el contrato se gestionan por separado.</p>
      </div>
      <form className="grid gap-3" onSubmit={save}>
        <label className="text-sm font-semibold">Nuevo estado
          <select className="actv-control mt-1 block w-full" value={state} required disabled={busy || Boolean(attempt)}
            onChange={event => setState(event.target.value as QuoteState | '')}>
            <option value="">Selecciona un estado</option>
            {quoteStates.filter(value => value !== quoteStateLabel(record.state)).map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Motivo o referencia
          <textarea className="actv-control mt-1 block w-full" value={note} required minLength={3} maxLength={500} rows={3}
            disabled={busy || Boolean(attempt)} onChange={event => setNote(event.target.value)}
            placeholder="Acuerdo comunicado o corrección de seguimiento" />
        </label>
        <p className="text-xs text-slate-600">Registra una referencia breve y evita incluir datos personales adicionales.</p>
        <div data-console-dialog-actions>
          <button type="button" data-actv-command="secondary" onClick={onDismiss} disabled={busy}>Cerrar</button>
          <button type="submit" data-actv-command="primary" disabled={busy || !state || state === quoteStateLabel(record.state) || note.trim().length < 3}>{busy ? 'Guardando…' : attempt ? 'Recuperar guardado' : 'Guardar seguimiento'}</button>
        </div>
      </form>
      <section aria-label="Historial del seguimiento" className="mt-6 border-t border-slate-200 pt-4">
        <h3 className="mb-3 font-semibold">Historial</h3>
        {record.rows.length ? <ol className="divide-y divide-slate-200">
          {record.rows.map(row => <li key={row.revision} className="py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2"><strong>{quoteStateLabel(row.previous_state)} → {row.recorded_state}</strong><time dateTime={row.recorded_at} className="text-xs text-slate-600">{recordedDate.format(new Date(row.recorded_at))}</time></div>
            <p className="mt-1 text-sm break-words">{row.note}</p><p className="mt-1 text-xs text-slate-600">{row.actor_name}</p>
          </li>)}
        </ol> : <p className="text-sm text-slate-600">Aún no se ha registrado seguimiento.</p>}
        {record.total > pageSize && <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" data-actv-command="secondary" disabled={offset === 0 || busy || Boolean(attempt)} onClick={() => setOffset(value => value - pageSize)}>Anterior</button>
          <span className="text-sm">{offset + 1}–{offset + record.rows.length} de {record.total}</span>
          <button type="button" data-actv-command="secondary" disabled={offset + pageSize >= record.total || busy || Boolean(attempt)} onClick={() => setOffset(value => value + pageSize)}>Siguiente</button>
        </div>}
      </section>
    </>}
  </OperationsDialog>;
}
