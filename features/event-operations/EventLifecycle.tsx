'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from '../../shared/ui/RouteLink';
import { supabase } from '@/shared/supabase/client';
import styles from './EventOperations.module.css';

type State = {
  phase: string;
  sales_paused: boolean;
  revision: number;
  public_message: string;
  operational_date: string;
  can_manage: boolean;
};

const actions = {
  pause: {
    label: 'Pausar ventas de esta carrera',
    review: 'Revisar pausa',
    confirm: 'Pausar ventas',
    effect: 'No se podrán iniciar ventas nuevas. Los pagos ya aceptados y sus folios se conservan.',
    success: 'Ventas pausadas.',
  },
  resume: {
    label: 'Reanudar ventas de esta carrera',
    review: 'Revisar reanudación',
    confirm: 'Reanudar ventas',
    effect: 'Se podrán iniciar ventas donde estén habilitadas y se cumplan los requisitos de cobro.',
    success: 'Ventas reanudadas según la configuración de la carrera.',
  },
  confirm_date: {
    label: 'Confirmar nueva fecha',
    review: 'Revisar confirmación',
    confirm: 'Confirmar fecha y reanudar ventas',
    effect: 'La fecha operativa queda confirmada. Se podrán iniciar ventas donde estén habilitadas y el proveedor permita cobrar. Los pedidos anteriores se conservan.',
    success: 'Nueva fecha confirmada. Ventas según la configuración de la carrera.',
  },
  postpone: {
    label: 'Aplazar y pausar ventas',
    review: 'Revisar aplazamiento',
    confirm: 'Aplazar carrera',
    effect: 'Cambia la fecha operativa y pausa nuevas ventas. Los folios existentes se conservan. Revisa los pagos afectados.',
    success: 'Carrera aplazada y ventas pausadas.',
  },
  cancel: {
    label: 'Cancelar definitivamente',
    review: 'Revisar cancelación',
    confirm: 'Cancelar carrera definitivamente',
    effect: 'La cancelación no se puede revertir. Se conservan los folios, pagos e historial. Tramita los reembolsos por separado.',
    success: 'Carrera cancelada. Revisa los pagos afectados.',
  },
} as const;

type Action = keyof typeof actions;
type Transition = {
  p_event_id: string;
  p_expected_revision: number;
  p_request_id: string;
  p_action: Action;
  p_reason: string;
  p_public_message: string;
  p_new_date: string | null;
};

type Props = { eventId: string; onChanged: () => void; canOpenPayments: boolean; onDraftPending?: (pending: boolean) => void };

export default function EventLifecycle(props: Props) {
  return <LifecycleBody key={props.eventId} {...props}/>;
}

function LifecycleBody({ eventId, onChanged, canOpenPayments, onDraftPending }: Props) {
  const [state, setState] = useState<State>();
  const [action, setAction] = useState<Action | ''>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Transition>();
  const [uncertain, setUncertain] = useState(false);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const actionField = useRef<HTMLFieldSetElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    onDraftPending?.(Boolean(action || review || busy));
    return () => onDraftPending?.(false);
  }, [action, review, busy, onDraftPending]);

  async function reload() {
    const { data, error } = await supabase.rpc('actv_event_lifecycle', { p_event_id: eventId });
    if (error) throw error;
    setState(data);
  }

  useEffect(() => {
    const abort = new AbortController();
    void supabase.rpc('actv_event_lifecycle', { p_event_id: eventId }).abortSignal(abort.signal).then(({ data, error }) => {
      if (abort.signal.aborted) return;
      if (error) setError(error.message);
      else setState(data);
    });
    return () => abort.abort();
  }, [eventId]);

  useEffect(() => { if (review) confirmation.current?.focus(); }, [review]);

  function requestReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || !action) return;
    const fields = new FormData(event.currentTarget);
    setNotice('');
    setError('');
    setReview({
      p_event_id: eventId,
      p_expected_revision: state.revision,
      p_request_id: crypto.randomUUID(),
      p_action: action,
      p_reason: String(fields.get('reason') ?? ''),
      p_public_message: String(fields.get('message') ?? ''),
      p_new_date: action === 'postpone' ? String(fields.get('date') ?? '') : null,
    });
  }

  async function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || !review || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { data, error } = await supabase.rpc('actv_transition_event', review);
      if (error) throw error;
      setState({ ...data, can_manage: state.can_manage });
      setNotice(actions[review.p_action].success);
      setReview(undefined);
      setUncertain(false);
      setAction('');
      onChanged();
    } catch (failure) {
      const rejection = failure as { code?: string; message?: string };
      const rejected = /^(22|23)/.test(rejection.code ?? '') || ['42501', 'P0001', 'P0002'].includes(rejection.code ?? '');
      if (rejected) {
        setReview(undefined);
        setUncertain(false);
        try { await reload(); } catch { setState(undefined); }
        setError(rejection.message ?? 'La acción fue rechazada. Actualiza el estado antes de intentarlo de nuevo.');
      } else {
        setUncertain(true);
        setError('No se pudo confirmar el resultado. Reintenta esta misma solicitud antes de preparar otra.');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const phase = state?.phase === 'cancelled' ? 'Cancelada' : state?.phase === 'postponed' ? 'Aplazada' : 'Programada';
  const affected = state?.phase === 'cancelled' || state?.phase === 'postponed';

  return (
    <section className={styles.panel} aria-labelledby="event-lifecycle-title">
      <div className={styles.row}>
        <h3 id="event-lifecycle-title" className={styles.subheading}>Estado y cancelación de la carrera</h3>
        <button data-actv-command="text" className={styles.button} disabled={busy || !!review} onClick={() => {
          setError('');
          void reload().catch(() => setError('No fue posible actualizar el estado.'));
        }}>Actualizar estado</button>
      </div>
      {state && <div className={styles.rowStates}>
        <span className={affected ? styles.warningBadge : styles.goodBadge}>{phase}</span>
        <span className={state.sales_paused ? styles.warningBadge : styles.neutralBadge}>
          {state.sales_paused || state.phase !== 'scheduled' ? 'Ventas pausadas' : 'Ventas según configuración'}
        </span>
        <span className={styles.neutralBadge}>Fecha operativa {state.operational_date}</span>
      </div>}
      {state?.public_message && <p className={styles.muted}>Aviso para participantes · {state.public_message}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p role="status" className={notice ? styles.success + ' actv-feedback' : styles.visuallyHidden}>{notice}</p>
      {!state && !error && <p role="status">Consultando estado…</p>}
      {affected && <p className={styles.notice}>
        {canOpenPayments ? <Link href={'/pdv/finanzas?evento=' + encodeURIComponent(eventId)}>Revisar pagos y reembolsos de esta carrera</Link> : 'Pide a un administrador que revise los pagos y reembolsos de esta carrera.'}
      </p>}
      {state?.can_manage && state.phase !== 'cancelled' && <form key={state.revision} className={styles.lifecycleForm} onSubmit={requestReview} hidden={!!review}>
        <fieldset ref={actionField}>
          <legend className="mb-2 text-sm font-semibold">Acción para la carrera</legend>
          <div data-console-lifecycle-actions className="grid gap-2 sm:grid-cols-2">
            {Object.entries(actions).filter(([value]) => value === 'confirm_date' ? state.phase === 'postponed' : value !== 'resume' || state.phase === 'scheduled').map(([value, copy]) => (
              <label className="actv-choice" key={value}>
                <input type="radio" name="action" value={value} checked={action === value} required onChange={() => setAction(value as Action)}/>
                <span>{copy.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {action && <>
          <p className={styles.muted}>{actions[action].effect}</p>
          {action === 'confirm_date' && <p>Fecha operativa a confirmar · {state.operational_date}</p>}
          {action === 'postpone' && <label className={styles.field}>Nueva fecha para aplazamiento<input className="actv-control" type="date" name="date" required/></label>}
          <label className={styles.field}>Motivo interno<textarea className="actv-control" name="reason" rows={2} required minLength={10} maxLength={500}/></label>
          <label className={styles.field}>Aviso para participantes<textarea className="actv-control" name="message" rows={2} maxLength={1000} defaultValue={state.public_message} aria-describedby="actv-public-message-hint"/></label>
          <p id="actv-public-message-hint" className={styles.muted}>Se muestra en ACTV. Deja el campo vacío para retirar el aviso actual.</p>
          <button data-actv-command="secondary" className={styles.button}>{actions[action].review}</button>
        </>}
      </form>}
      {review && <form data-console-lifecycle-review className={styles.lifecycleReview + ' actv-reveal'} onSubmit={commit} aria-busy={busy}>
        <h4 ref={confirmation} tabIndex={-1}>{actions[review.p_action].confirm}</h4>
        <p>{actions[review.p_action].effect}</p>
        {review.p_new_date && <p>Nueva fecha · {review.p_new_date}</p>}
        {review.p_action === 'confirm_date' && <p>Fecha operativa a confirmar · {state?.operational_date}</p>}
        <p>Motivo interno · {review.p_reason}</p>
        {review.p_public_message && <p>Aviso para participantes · {review.p_public_message}</p>}
        <label className={styles.check}><input type="checkbox" required disabled={busy || uncertain}/>
          {review.p_action === 'cancel' || review.p_action === 'postpone'
            ? 'Confirmo la acción y revisaré los pagos aceptados y sus reembolsos.'
            : 'Confirmo el cambio en las ventas de esta carrera.'}
        </label>
        <div className={styles.actions}>
          <button data-actv-command={review.p_action === 'cancel' ? 'confirm-danger' : 'primary'} type="submit" disabled={busy} className={styles.button}>
            {busy ? 'Confirmando…' : uncertain ? 'Reintentar la misma solicitud' : actions[review.p_action].confirm}
          </button>
          {!uncertain && <button data-actv-command="text" type="button" disabled={busy} className={styles.button} onClick={() => {
            setReview(undefined);
            requestAnimationFrame(() => actionField.current?.querySelector<HTMLInputElement>('input:checked')?.focus());
          }}>Volver y editar</button>}
        </div>
      </form>}
    </section>
  );
}
