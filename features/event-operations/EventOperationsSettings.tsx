'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from '../../shared/ui/RouteLink';
import { CalendarDays, CreditCard, FileText, Globe, Package, ShieldAlert } from 'lucide-react';
import RaceOwnerField from './RaceOwnerField';
import { supabase } from '@/shared/supabase/client';
import type { OperationsEvent } from './staff-types';
import styles from './EventOperations.module.css';
import { raceDate } from '@/shared/ui/race-date';
import { raceConfigurationError, raceDateBounds, racePriceLimits } from '@/features/event-operations/race-configuration';
import EventLifecycle from './EventLifecycle';

type Policy = {
  required_fields: string[];
  notice_version: string | null;
  waiver_version: string | null;
  notice_text: string | null;
  event_notice_version?: string | null;
  event_notice_text?: string | null;
  inherits_global_notice?: boolean;
  waiver_text: string | null;
  revision: number;
};

const fieldLabels: Record<string, string> = {
  nombre: 'Nombre', apellido: 'Apellido', telefono: 'Teléfono', telefono_emergencia: 'Teléfono de emergencia',
  talla_playera: 'Talla', fecha_nacimiento: 'Fecha de nacimiento', genero: 'Género', ciudad: 'Ciudad', club: 'Club', email: 'Correo',
};

const group = 'rounded-xl border border-[var(--actv-rule)] bg-white px-4 py-3';
const sectionTitle = 'cursor-pointer py-1 font-semibold text-[var(--actv-ink)]';
const grid = 'mt-3 grid gap-3 sm:grid-cols-2';
const controlLabel = 'grid content-start gap-1 text-sm font-semibold';

function hasFormChanges(form: HTMLFormElement) {
  return Array.from(form.elements).some(control => {
    if (control instanceof HTMLInputElement) {
      if (control.type === 'checkbox' || control.type === 'radio') return control.checked !== control.defaultChecked;
      return control.value !== control.defaultValue;
    }
    return control instanceof HTMLTextAreaElement && control.value !== control.defaultValue;
  });
}

export function EventRaceLogistics({ event, onSaved, embedded = false, onDraftPending }: { event: OperationsEvent; onSaved: () => void; embedded?: boolean; onDraftPending?: (pending: boolean) => void }) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [baseline,setBaseline] = useState(event.public_details);
  const [conflict,setConflict] = useState(false);
  const [dirty,setDirty] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    onDraftPending?.(dirty || busy);
    return () => onDraftPending?.(false);
  }, [dirty, busy, onDraftPending]);

  async function refreshLogistics() {
    if (saving.current) return;
    saving.current=true;setBusy(true);setError('');setNotice('');
    try {
      const {data,error} = await supabase.rpc('actv_operations_event',{p_event_id:event.id});
      if (error || !data?.public_details) throw new Error('No se pudieron consultar los datos actuales.');
      setBaseline(data.public_details);
      setConflict(false);
      setDirty(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo consultar.');
    } finally { saving.current=false;setBusy(false); }
  }
  async function save(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (saving.current || !baseline || conflict) return;
    const form = new FormData(submission.currentTarget);
    saving.current=true;setBusy(true);setError('');setNotice('');
    try {
      const {data,error} = await supabase.rpc('actv_save_race_logistics_guarded',{
        p_expected:{venue:baseline.venue,start_time:baseline.start_time,pickup_details:baseline.pickup_details},
        p_event_id:event.id,p_venue:String(form.get('venue') ?? ''),
        p_start_time:String(form.get('start_time') ?? ''),p_pickup_details:String(form.get('pickup_details') ?? ''),
      });
      if (error?.code==='PT409') {
        setConflict(true);
        setError('Otra sesión cambió los datos. Recarga los datos antes de guardar nuevamente.');
        return;
      }
      if (error || !data) throw new Error(error?.message || 'No se confirmó el guardado.');
      setBaseline({venue:data.venue,start_time:data.start_time,pickup_details:data.pickup_details});
      setDirty(false);
      setNotice('Datos de salida y entrega de kits guardados.');
      onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No se pudo guardar.'); }
    finally { saving.current=false;setBusy(false); }
  }
  return <section className={embedded ? styles.maintenanceSection : styles.panel} aria-labelledby="race-logistics-title">
    <h2 id="race-logistics-title" data-actv-work-heading>Datos de salida y entrega de kits</h2>
    <p className={styles.muted}>Actualiza el lugar, la hora y las instrucciones de entrega que pueden consultar los participantes.</p>
    {!baseline ? <p role="status" className={styles.notice}>No se pudo consultar los datos actuales. <button data-actv-command="text" type="button" onClick={refreshLogistics}>Volver a consultar</button></p> :
      <form key={JSON.stringify(baseline)} className={grid} onSubmit={save} onChange={change => setDirty(hasFormChanges(change.currentTarget))} aria-busy={busy}>
        <fieldset disabled={busy || conflict} className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
          <label className={controlLabel}>Lugar de salida<input className="actv-control" name="venue" maxLength={180} defaultValue={baseline.venue ?? ''}/></label>
          <label className={controlLabel}>Hora de salida en Matamoros<input className="actv-control" name="start_time" type="time" defaultValue={baseline.start_time ?? ''}/></label>
          <label className={controlLabel+' sm:col-span-2'}>Dónde y cuándo recoger el kit<textarea className="actv-control" name="pickup_details" rows={4} maxLength={500} defaultValue={baseline.pickup_details ?? ''}/></label>
          <div className="sm:col-span-2"><button data-actv-command="primary" type="submit" disabled={busy}>{busy?'Guardando…':'Guardar datos de la carrera'}</button></div>
        </fieldset>
      </form>}
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {conflict&&<button type="button" data-actv-command="secondary" disabled={busy} onClick={refreshLogistics}>Recargar datos actuales</button>}
    {notice&&<p className={styles.success} role="status">{notice}</p>}
  </section>;
}

export default function EventOperationsSettings({ event, manager, onSaved, onDraftPending }: {
  event: OperationsEvent | null;
  manager: boolean;
  onSaved: (id: string) => void;
  onDraftPending?: (pending: boolean) => void;
}) {
  const [busy, setBusy] = useState<'event' | 'policy' | null>(null);
  const [eventError, setEventError] = useState('');
  const [draftEvent, setDraftEvent] = useState(event);
  const [mayPublishDraft, setMayPublishDraft] = useState(false);
  const canPublish = draftEvent ? draftEvent.can_publish === true : mayPublishDraft;
  const [formRevision, setFormRevision] = useState(0);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [eventNotice, setEventNotice] = useState('');
  const [policyError, setPolicyError] = useState('');
  const [policyNotice, setPolicyNotice] = useState('');
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [policyRevision, setPolicyRevision] = useState(0);
  const [eventDirty, setEventDirty] = useState(false);
  const [policyDirty, setPolicyDirty] = useState(false);
  const [logisticsPending, setLogisticsPending] = useState(false);
  const [lifecyclePending, setLifecyclePending] = useState(false);
  const identity = useRef('');
  const saving = useRef(false);
  const eventId = event?.id;
  const bounds = raceDateBounds();

  useEffect(() => {
    onDraftPending?.(eventDirty || policyDirty || logisticsPending || lifecyclePending || Boolean(busy) || reloading);
    return () => onDraftPending?.(false);
  }, [eventDirty, policyDirty, logisticsPending, lifecyclePending, busy, reloading, onDraftPending]);

  useEffect(() => {
    if (!eventId || !manager) return;
    const controller = new AbortController();
    void supabase.rpc('actv_registration_policy', { p_event_id: eventId }).abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data) setPolicyError('No se pudo consultar la política de inscripción.');
      else setPolicy(data as Policy);
    });
    return () => controller.abort();
  }, [eventId, manager, policyRevision]);

  async function reloadRace() {
    if (!eventId || saving.current) return;
    saving.current = true;
    setReloading(true);
    setEventError('');
    setEventNotice('');
    try {
      const { data, error } = await supabase.rpc('actv_operations_event', { p_event_id: eventId });
      if (error || !data?.can_manage || !data.edit_revision) throw error ?? new Error('No se confirmaron los datos.');
      setDraftEvent(data as OperationsEvent);
      setFormRevision(value => value + 1);
      setReloadRequired(false);
      setEventDirty(false);
      setEventNotice('Datos actualizados. Revisa la carrera antes de guardar.');
      onSaved(eventId);
    } catch {
      setEventError('No se pudo recargar la carrera. Intenta de nuevo.');
    } finally {
      saving.current = false;
      setReloading(false);
    }
  }

  async function save(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (saving.current || reloadRequired) return;
    if (eventId && !draftEvent?.edit_revision) {
      setReloadRequired(true);
      setEventError('No se pudo confirmar la versión de esta carrera. Recarga los datos antes de guardar.');
      return;
    }
    saving.current = true;
    setBusy('event');
    setEventError('');
    setEventNotice('');
    const form = new FormData(submission.currentTarget);
    if (!eventId && !identity.current) identity.current = crypto.randomUUID();
    try {
      const values = {
        name: String(form.get('name') ?? '').trim(), date: String(form.get('date') ?? ''),
        distance: String(form.get('distance') ?? '').trim() || 'Por confirmar',
        capacity: Number(form.get('capacity')), price: Number(form.get('price')),
        package_name: String(form.get('package_name') ?? '').trim(),
        price2: form.get('price2') ? Number(form.get('price2')) : null,
        package_name2: String(form.get('package_name2') ?? '').trim(),
        slug: !canPublish && draftEvent ? draftEvent.slug ?? '' : String(form.get('slug') ?? '').trim(), mode: canPublish ? String(form.get('mode') ?? '') : draftEvent?.live_mode ? 'live' : 'test',
        online_enabled: canPublish ? form.get('online') === 'on' : Boolean(draftEvent?.online_enabled), folio_start: Number(form.get('folio_start') || 1),
      };
      const validation = raceConfigurationError(values, !eventId);
      if (validation) { setEventError(validation); return; }
      const image = String(form.get('image') ?? '').trim();
      if (image && image !== (draftEvent?.imagen_evento ?? '').trim()) {
        const url = URL.parse(image);
        const historical = /^\/historico\/[a-z\d-]+\.jpg$/.test(image);
        if (!historical && (url?.protocol !== 'https:' || url.username || url.password)) {
          setEventError('La imagen debe ser una dirección HTTPS pública o una imagen del archivo de ACTV.');
          return;
        }
      }
      const { mode, ...configuration } = values;
      const p_values = {
        ...(!eventId ? { organizer_id: String(form.get('organizer_id')) } : {}),
        ...(manager ? { reader_id: String(form.get('reader_id') ?? '').trim() } : {}),
        ...configuration,
        description: form.get('description'), image,
        live_mode: mode === 'live',
      };
      const { data, error } = eventId
        ? await supabase.rpc('actv_operations_save_event_guarded', {
          p_event_id: eventId, p_expected_revision: draftEvent?.edit_revision, p_values,
        })
        : await supabase.rpc('actv_operations_save_event', { p_event_id: identity.current, p_values });
      if (error) throw error;
      if (eventId) {
        if (!data?.event?.edit_revision) {
          setReloadRequired(true);
          setEventError('No se confirmó la versión guardada. Recarga los datos para verificar el cambio.');
          return;
        }
        setDraftEvent(data.event as OperationsEvent);
        setFormRevision(value => value + 1);
      }
      setEventNotice('Carrera guardada.');
      setEventDirty(false);
      onSaved(data.event_id);
    } catch (failure) {
      const rpcFailure = failure as { code?: string; message?: string };
      if (rpcFailure.code === 'PT409') {
        setReloadRequired(true);
        setEventError('La carrera cambió en otra sesión. Recarga los datos, revisa los cambios y vuelve a editar.');
      } else setEventError(rpcFailure.message ?? 'No fue posible guardar la carrera.');
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  async function reviewCommission(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (!manager || !eventId || !draftEvent?.edit_revision || eventDirty || saving.current || reloadRequired) return;
    const form = new FormData(submission.currentTarget);
    if (!['fee', 'waiver'].includes(String(form.get('decision')))) return;
    saving.current = true;
    setBusy('event');
    setEventError('');
    setEventNotice('');
    try {
      const { data, error } = await supabase.rpc('actv_review_commission', {
        p_event_id: eventId, p_expected_revision: draftEvent.edit_revision,
        p_enabled: form.get('decision') === 'fee', p_reason: String(form.get('reason') ?? '').trim(),
      });
      if (error) throw error;
      if (!data?.commission_reviewed || !data?.edit_revision) throw new Error('Recarga para verificar la decisión.');
      setDraftEvent(data as OperationsEvent);
      setFormRevision(value => value + 1);
      setEventNotice('Comisión confirmada para nuevos pedidos. Las ventas siguen cerradas.');
      onSaved(eventId);
    } catch (failure) {
      setReloadRequired(true);
      setEventError((failure as {message?:string}).message || 'No se pudo confirmar la comisión. Recarga y verifica.');
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  async function savePolicy(submission: FormEvent<HTMLFormElement>) {
    submission.preventDefault();
    if (!eventId || saving.current) return;
    saving.current = true;
    setBusy('policy');
    setPolicyError('');
    setPolicyNotice('');
    const form = new FormData(submission.currentTarget);
    try {
      const { data, error } = await supabase.rpc('actv_set_registration_policy', {
        p_event_id: eventId, p_required_fields: form.getAll('required'),
        p_notice_version: String(form.get('notice_version') ?? '').trim() || null,
        p_notice_text: String(form.get('notice_text') ?? '').trim() || null,
        p_waiver_version: String(form.get('waiver_version') ?? '').trim() || null,
        p_waiver_text: String(form.get('waiver_text') ?? '').trim() || null,
      });
      if (error) throw error;
      setPolicy(data as Policy);
      setPolicyDirty(false);
      setPolicyNotice('Política registrada para nuevas inscripciones. Los consentimientos anteriores conservan su versión.');
    } catch (failure) {
      setPolicyError((failure as { message?: string }).message ?? 'No se pudo registrar la política.');
    } finally {
      saving.current = false;
      setBusy(null);
    }
  }

  return (
    <section className={styles.panel + ' actv-reveal'} aria-labelledby="race-settings-title">
      <h2 data-actv-work-heading id="race-settings-title">{event ? 'Configuración de la carrera' : 'Nueva carrera'}</h2>
      <form key={formRevision} className="mt-4 space-y-3" onSubmit={save} onChange={change => setEventDirty(hasFormChanges(change.currentTarget))} aria-label="Datos y ajustes de la carrera" aria-busy={busy === 'event'}
        onInvalid={validation => {
          const section = (validation.target as HTMLElement).closest('details');
          if (section) section.open = true;
        }}>
        {!eventId && <RaceOwnerField onPublishChange={setMayPublishDraft} />}
        <details className={group} open>
          <summary data-actv-disclosure className={sectionTitle}><CalendarDays size={19} aria-hidden="true" /><span data-console-setting-label><strong>Datos de la carrera</strong>{draftEvent && <small>{raceDate(draftEvent.fecha)} · {draftEvent.distancia} · {draftEvent.cupo_maximo} lugares</small>}</span></summary>
          <div className={grid}>
            <label className={controlLabel}>Nombre<input className="actv-control" name="name" defaultValue={draftEvent?.nombre_carrera ?? ''} required minLength={3} maxLength={100}/></label>
            <label className={controlLabel}>Fecha<input className="actv-control" name="date" type="date" defaultValue={draftEvent?.fecha ?? ''} min={!draftEvent ? bounds.min : undefined} max={!draftEvent ? bounds.max : undefined} required/></label>
          <label className={controlLabel}>Distancia (opcional)<input className="actv-control" name="distance" defaultValue={draftEvent?.distancia ?? ''} placeholder="Ej. 5 km" maxLength={45}/></label>
            <label className={controlLabel}>Cupo<input className="actv-control" name="capacity" type="number" min={1} max={20000} defaultValue={draftEvent?.cupo_maximo ?? 100} required/></label>
            {!draftEvent && <label className={controlLabel}>Primer folio<input className="actv-control" name="folio_start" type="number" min={1} max={99999999} defaultValue={1} required/></label>}
          </div>
        </details>
        <details className={group} open={!draftEvent || undefined}>
          <summary data-actv-disclosure className={sectionTitle}><Package size={19} aria-hidden="true" /><span data-console-setting-label><strong>Paquetes y precios</strong>{draftEvent && <small>{draftEvent.nombre_precio_1} · ${draftEvent.precio_1} MXN{draftEvent.nombre_precio_2 && draftEvent.precio_2 ? ` / ${draftEvent.nombre_precio_2} · $${draftEvent.precio_2} MXN` : ""}</small>}</span></summary>
          <div className={grid}>
            <label className={controlLabel}>Paquete 1<input className="actv-control" name="package_name" defaultValue={draftEvent?.nombre_precio_1 ?? 'Individual'} required maxLength={100}/></label>
            <label className={controlLabel}>Precio 1 (MXN)<input className="actv-control" name="price" readOnly={Boolean(draftEvent && !canPublish)} type="number" min={racePriceLimits.min} max={racePriceLimits.max} step="0.01" defaultValue={draftEvent?.precio_1 ?? ''} required/></label>
            <label className={controlLabel}>Paquete 2 (opcional)<input className="actv-control" name="package_name2" defaultValue={draftEvent?.nombre_precio_2 ?? ''} maxLength={100}/></label>
            <label className={controlLabel}>Precio 2 (MXN)<input className="actv-control" name="price2" readOnly={Boolean(draftEvent && !canPublish)} type="number" min={racePriceLimits.min} max={racePriceLimits.max} step="0.01" defaultValue={draftEvent?.precio_2 ?? ''}/></label>
          </div>
        </details>
        {canPublish ? (
        <details className={group} open={!draftEvent || undefined}>
          <summary data-actv-disclosure className={sectionTitle}><CreditCard size={19} aria-hidden="true" /><span data-console-setting-label><strong>Entorno de cobro y publicación</strong>{draftEvent && <small>{draftEvent.live_mode ? "Producción" : "Pruebas"} · Ver publicación en Organizadores</small>}</span></summary>
          <div className={grid}>
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-semibold">Entorno de cobro</legend>
              <div className="flex flex-wrap gap-2">
                <label className="actv-choice"><input type="radio" name="mode" value="test" required defaultChecked={draftEvent?.live_mode === false}/><span>Pruebas</span></label>
                <label className="actv-choice"><input type="radio" name="mode" value="live" required defaultChecked={draftEvent?.live_mode === true}/><span>Real</span></label>
              </div>
              <p className="mt-2 text-sm text-slate-600">Para cobros reales guarda primero la carrera con Stripe desactivado y sin terminal. Verifica la cuenta y confirma la comisión antes de habilitar el cobro.</p>
            </fieldset>
            {manager && <label className={controlLabel}>Terminal de este entorno (opcional)
              <input className="actv-control" name="reader_id" defaultValue={draftEvent?.reader_id ?? ''} pattern="tmr_[A-Za-z0-9]+"/>
              <span className="text-sm font-normal text-slate-600">Cambiar el entorno retira la terminal anterior. Vuelve a comprobarla antes de asignarla.</span>
            </label>}
            <label className={controlLabel}>Dirección pública<input className="actv-control" name="slug" defaultValue={draftEvent?.slug ?? ''} maxLength={80} placeholder="mi-carrera"/></label>
            <label className="actv-choice"><input name="online" type="checkbox" defaultChecked={draftEvent?.online_enabled ?? false}/><span>Habilitar inscripciones con Stripe</span></label>
            {draftEvent && <Link className="self-center text-sm font-semibold underline" href={`/organizadores?evento=${draftEvent.id}&reanudar=1`}>Conexión y estado de cobros</Link>}
            {draftEvent && <Link className="self-center text-sm font-semibold underline" href={`/organizadores?evento=${draftEvent.id}&inscripcion=1`}>Gestionar inscripción en línea y relevos</Link>}
          </div>
        </details>
        ) : <p className="text-sm text-slate-600">{draftEvent
          ? 'El responsable de cobros puede cambiar los precios y la publicación.'
          : 'La carrera se guardará en pruebas con las inscripciones cerradas.'}</p>}
        <details className={group}>
          <summary data-actv-disclosure className={sectionTitle}><Globe size={19} aria-hidden="true" /><span data-console-setting-label><strong>Contenido de la página pública</strong>{draftEvent && <small>{draftEvent.descripcion ? "Descripción registrada" : "Sin descripción"} · {draftEvent.imagen_evento ? "Foto registrada" : "Sin foto"}</small>}</span></summary>
          <div className="mt-3 grid gap-3">
            <label className={controlLabel}>Descripción<textarea className="actv-control" name="description" defaultValue={draftEvent?.descripcion ?? ''} maxLength={10000} rows={3}/></label>
            <label className={controlLabel}>Imagen pública de la carrera
              <input className="actv-control" name="image" inputMode="url" defaultValue={draftEvent?.imagen_evento ?? ''} maxLength={2000} placeholder="https://…"/>
              <span className="text-sm font-normal text-slate-600">Usa una foto de esta carrera del archivo de ACTV o una dirección HTTPS pública.</span>
            </label>
          </div>
        </details>
        {eventError && <p className={styles.error} role="alert">{eventError}</p>}
        {reloadRequired && <button data-actv-command="secondary" type="button" disabled={reloading || Boolean(busy)} onClick={() => void reloadRace()}>{reloading ? 'Recargando…' : 'Recargar y revisar datos'}</button>}
        <p role="status" className={eventNotice ? styles.success + ' actv-feedback' : 'sr-only'}>{eventNotice}</p>
        <button data-actv-command="primary" className={styles.button} disabled={Boolean(busy) || reloading || reloadRequired}>{busy === 'event' ? 'Guardando…' : 'Guardar carrera'}</button>
      </form>
      {draftEvent?.live_mode && canPublish && <section className={group + ' mt-4'} aria-label="Comisión de ACTV">
        <h3 className="text-base font-bold">Comisión de ACTV · {draftEvent.nombre_carrera}</h3>
        <p className="mt-1 text-sm">{draftEvent.organizador} {draftEvent.destination_tail && <>· Stripe terminado en {draftEvent.destination_tail}</>}</p>
        <p className="mt-1 text-sm">{draftEvent.commission_reviewed
          ? draftEvent.fee_enabled ? '$15 MXN por inscripción digital o de terminal. Dos inscripciones suman $30 MXN.' : 'Exención aprobada · $0 MXN.'
          : 'Administración debe verificar la cuenta y confirmar la comisión antes de abrir cobros digitales.'}</p>
        {manager && (!draftEvent.ready ? <p className="mt-2 text-sm">Primero vincula y verifica la cuenta del organizador.</p>
          : draftEvent.online_enabled || draftEvent.reader_id ? <p className="mt-2 text-sm">Para cambiar la decisión, deshabilita Stripe y retira la terminal primero.</p>
          : <form key={draftEvent.edit_revision} onSubmit={reviewCommission} className="mt-3 space-y-3">
            <fieldset disabled={Boolean(busy) || eventDirty || reloadRequired} className="space-y-2">
              <legend className="text-sm font-semibold">Decisión para futuros cobros de esta carrera</legend>
              <label className="actv-choice"><input type="radio" name="decision" value="fee" required/>Cobrar $15 MXN por inscripción</label>
              <label className="actv-choice"><input type="radio" name="decision" value="waiver" required/>Autorizar $0 MXN sin comisión</label>
              <label className={controlLabel}>Motivo o referencia del acuerdo
                <input className="actv-control" name="reason" minLength={10} maxLength={300} required/>
              </label>
              <button type="submit" data-actv-command="secondary">Confirmar cuenta y comisión</button>
            </fieldset>
            {eventDirty && <p className="text-sm">Guarda los cambios de carrera antes de confirmar.</p>}
          </form>)}
      </section>}
      {event?.can_edit_logistics && <div className="mt-5"><EventRaceLogistics embedded event={event} onSaved={()=>onSaved(event.id)} onDraftPending={setLogisticsPending}/></div>}
      {event && <details data-actv-task>
        <summary data-actv-disclosure><ShieldAlert size={19} aria-hidden="true" /> Estado y cancelación de la carrera</summary>
        <EventLifecycle eventId={event.id} canOpenPayments={manager} onChanged={() => onSaved(event.id)} onDraftPending={setLifecyclePending}/>
      </details>}
      {eventId && manager && <details className={group + ' mt-4'}>
        <summary data-actv-disclosure className={sectionTitle}><FileText size={19} aria-hidden="true" /> Campos y documentos de inscripción</summary>
        <p className="mt-2 text-sm text-slate-600">Registra la política aprobada por ACTV. El aviso de privacidad y la exención deportiva se registran por separado.</p>
        {policyError && <p className={styles.error} role="alert">{policyError}</p>}
        {!policy && (policyError ? <button data-actv-command="text" className={styles.button} type="button" onClick={() => {
          setPolicyError('');
          setPolicyRevision(value => value + 1);
        }}>Volver a consultar</button> : <p role="status" className="mt-2 text-sm text-slate-600">Consultando política…</p>)}
        {policy && <form key={policy.revision} className={grid} onSubmit={savePolicy} onChange={change => setPolicyDirty(hasFormChanges(change.currentTarget))} aria-label="Política de inscripción" aria-busy={busy === 'policy'}>
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-sm font-semibold">Campos obligatorios</legend>
            <div className="flex flex-wrap gap-2">{Object.entries(fieldLabels).map(([value, label]) => (
              <label className="actv-choice" key={value}>
                <input type="checkbox" name="required" value={value} defaultChecked={policy.required_fields.includes(value)}/><span>{label}</span>
              </label>
            ))}</div>
          </fieldset>
          <p className={styles.muted+' sm:col-span-2'}>{policy.inherits_global_notice ? <>Esta carrera usa el <Link href="/privacidad" className="underline" target="_blank" rel="noopener noreferrer">aviso general {policy.notice_version}</Link>. Completa los siguientes campos únicamente si existe un aviso específico aprobado para esta carrera.</> : 'Completa los campos del aviso únicamente si existe un aviso específico aprobado para esta carrera. Si quedan vacíos, las nuevas inscripciones reales usan el aviso general vigente.'}</p>
          <label className={controlLabel}>Versión del aviso específico<input className="actv-control" name="notice_version" defaultValue={(policy.event_notice_version === undefined ? policy.notice_version : policy.event_notice_version) ?? ''} maxLength={80}/></label>
          <label className={controlLabel}>Versión de exención<input className="actv-control" name="waiver_version" defaultValue={policy.waiver_version ?? ''} maxLength={80}/></label>
          <label className={controlLabel}>Texto del aviso específico<textarea className="actv-control" name="notice_text" defaultValue={(policy.event_notice_text === undefined ? policy.notice_text : policy.event_notice_text) ?? ''} rows={6}/></label>
          <label className={controlLabel}>Texto de exención<textarea className="actv-control" name="waiver_text" defaultValue={policy.waiver_text ?? ''} rows={6}/></label>
          <div className="sm:col-span-2">
            <button data-actv-command="primary" className={styles.button} disabled={Boolean(busy)}>{busy === 'policy' ? 'Registrando…' : 'Registrar política aprobada'}</button>
            <p role="status" className={policyNotice ? styles.success + ' actv-feedback' : 'sr-only'}>{policyNotice}</p>
          </div>
        </form>}
      </details>}
    </section>
  );
}
