'use client';

import Link from '../../shared/ui/RouteLink';
import { ArrowDown, ArrowUp, CalendarDays, FileImage, Link2, Pencil, Plus, Search } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { raceDate } from '@/shared/ui/race-date';
import { calendarFlyerBucket, calendarStatuses, type CommunityEvent } from '@/features/race-discovery/community-calendar';
import { supabase } from '@/shared/supabase/client';
import styles from '../event-operations/EventOperations.module.css';
import calendar from './CommunityCalendarEditor.module.css';

type RegistrationOption = { event_id: string; position: number };
type CalendarEntry = CommunityEvent & { published: boolean; revision: number; registration_options: RegistrationOption[] };
type CalendarEntryRead = Omit<CalendarEntry, 'registration_options'> & { actv_community_event_registration_options: RegistrationOption[] };
type LinkableRace = { id: string; fecha: string; nombre_carrera: string; distancia?: string | null; live_mode: boolean };
type FlyerFilter = 'all' | 'missing' | 'attached';

const flyerExtensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function raceLabel(race: LinkableRace) {
  return [race.distancia, raceDate(race.fecha), race.live_mode ? 'Real' : 'Pruebas', `ID ${race.id.slice(0, 8)}`].filter(Boolean).join(' · ');
}

function CalendarForm({ entry, onCancel, onSave }: {
  entry: CalendarEntry | null;
  onCancel: () => void;
  onSave: (entry: CalendarEntry) => void;
}) {
  const [raceIds, setRaceIds] = useState(() => entry?.registration_options.map(option => option.event_id) ?? []);
  const [linkedRaces, setLinkedRaces] = useState<Record<string, LinkableRace>>({});
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [racePhases,setRacePhases]=useState<Record<string,string>>({});
  const [eventDate, setEventDate] = useState(entry?.event_date ?? '');
  const [raceQuery, setRaceQuery] = useState('');
  const [matches, setMatches] = useState<LinkableRace[]>([]);
  const searchPageSize = 12;
  const [raceOffset, setRaceOffset] = useState(0);
  const [raceTotal, setRaceTotal] = useState(0);
  const [raceSearchStatus, setRaceSearchStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [problem, setProblem] = useState('');
  const [requiresReload, setRequiresReload] = useState(false);
  const [flyerFile, setFlyerFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState('');
  const [originalPreview, setOriginalPreview] = useState('');
  const [flyerProblem, setFlyerProblem] = useState('');
  const [filePreviewError, setFilePreviewError] = useState(false);
  const [removeFlyer, setRemoveFlyer] = useState(false);

  useEffect(() => {
    if (!entry?.flyer_path) return;
    let active = true;
    void supabase.storage.from(calendarFlyerBucket).createSignedUrl(entry.flyer_path, 900).then(({ data, error }) => {
      if (!active) return;
      if (error || !data?.signedUrl) setFlyerProblem('No se pudo abrir el flyer guardado. Se conservará su referencia.');
      else setOriginalPreview(data.signedUrl);
    }).catch(() => { if (active) setFlyerProblem('No se pudo abrir el flyer guardado. Se conservará su referencia.'); });
    return () => { active = false; };
  }, [entry?.flyer_path]);

  useEffect(() => {
    if (!filePreview) return;
    return () => URL.revokeObjectURL(filePreview);
  }, [filePreview]);

  useEffect(() => {
    if (!entry?.registration_options.length) return;
    const controller = new AbortController();
    void Promise.all(entry.registration_options.map(async option => {
      try {
        const { data, error } = await supabase.rpc('actv_operations_event', { p_event_id: option.event_id }).abortSignal(controller.signal);
        return { id: option.event_id, race: error || !data ? null : data as LinkableRace };
      } catch {
        return { id: option.event_id, race: null };
      }
    })).then(results => {
      if (controller.signal.aborted) return;
      const found = Object.fromEntries(results.flatMap(result => result.race ? [[result.id, result.race]] : []));
      setLinkedRaces(previous => ({ ...found, ...previous }));
      setUnavailable(results.filter(result => !result.race).map(result => result.id));
    });
    return () => controller.abort();
  }, [entry]);

  useEffect(() => {
    if (!raceIds.length) return;
    const controller=new AbortController();
    void Promise.all(raceIds.map(async id=>{
      const {data,error}=await supabase.rpc('actv_event_lifecycle',{p_event_id:id}).abortSignal(controller.signal);
      return [id,!error && typeof data?.phase==='string' ? data.phase : 'unknown'] as const;
    })).then(results=>{if(!controller.signal.aborted)setRacePhases(Object.fromEntries(results));},()=>{if(!controller.signal.aborted)setRacePhases(Object.fromEntries(raceIds.map(id=>[id,'unknown'])));});
    return ()=>controller.abort();
  },[raceIds]);

  useEffect(() => {
    const query = raceQuery.trim();
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void supabase.rpc('actv_operations_events', { p_query: query, p_offset: raceOffset, p_limit: searchPageSize })
        .abortSignal(controller.signal).then(({ data, error }) => {
          if (controller.signal.aborted) return;
          setMatches(error ? [] : data.rows as LinkableRace[]);
          setRaceTotal(error ? 0 : data.total);
          setRaceSearchStatus(error ? 'No se pudo buscar en el PDV.' : data.rows.length ? '' : 'No hay carreras con ese nombre.');
        });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [raceQuery, raceOffset]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || requiresReload) return;
    setProblem('');
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();
    if (!text('name')) { setProblem('Escribe el nombre de la carrera.'); return; }
    const file = fields.get('flyer');
    const hasFile = file instanceof File && file.size > 0;
    if (hasFile && (filePreviewError || !flyerExtensions[file.type] || file.size > 5 * 1024 * 1024)) {
      setProblem('Sube una imagen JPG, PNG o WebP de hasta 5 MB.');
      return;
    }
    const bucket = supabase.storage.from(calendarFlyerBucket);
    const previousPath = entry?.flyer_path ?? null;
    let flyerPath = fields.has('removeFlyer') ? null : previousPath;
    saving.current = true;
    setBusy(true);
    try {
      if (hasFile) {
        flyerPath = crypto.randomUUID() + '.' + flyerExtensions[file.type];
        const upload = await bucket.upload(flyerPath, file, { contentType: file.type });
        if (upload.error) { setProblem('No se pudo subir el flyer. Vuelve a intentar.'); return; }
      }

      const { data, error } = await supabase.rpc('actv_save_community_event', {
        p_id: entry?.id ?? null,
        p_expected_revision: entry?.revision ?? null,
        p_name: text('name'),
        p_event_date: text('date'),
        p_organizer: text('organizer') || null,
        p_venue: text('venue') || null,
        p_distance: text('distance') || null,
        p_status: text('status'),
        p_published: text('visibility') === 'published',
        p_flyer_path: flyerPath,
        p_event_ids: raceIds,
      });
      if (error || !data) {
        const rejected = !error || /^(22|23|42501)/.test(error.code ?? '');
        if (!error || !rejected) setRequiresReload(true);
        if (hasFile && flyerPath && rejected) void bucket.remove([flyerPath]);
        setProblem(error?.code === '23505' ? 'Una de las carreras del PDV ya está vinculada a otra ficha. Revisa las opciones seleccionadas.'
          : !error ? 'La ficha cambió desde que la abriste. Conserva los datos que editaste y vuelve a abrirla para aplicar los cambios.'
            : rejected ? 'No se pudo guardar la carrera. Revisa los datos y vuelve a intentar.'
              : 'No pudimos confirmar el guardado. Consulta la lista antes de volver a intentar.');
        return;
      }
      const confirmedOptions = Array.isArray(data.registration_options) ? [...data.registration_options as RegistrationOption[]].sort((a, b) => a.position - b.position).map(option => option.event_id) : null;
      if (!confirmedOptions || confirmedOptions.length !== raceIds.length || !confirmedOptions.every((id, index) => id === raceIds[index])) {
        setRequiresReload(true);
        setProblem('No pudimos confirmar las opciones de inscripción. Consulta la ficha antes de volver a intentar.');
        return;
      }
      if (previousPath && previousPath !== flyerPath) void bucket.remove([previousPath]);
      onSave(data as CalendarEntry);
    } catch {
      setRequiresReload(true);
      setProblem('No pudimos confirmar el guardado. Consulta la lista antes de volver a intentar.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function addRace(race: LinkableRace) {
    setLinkedRaces(previous => ({ ...previous, [race.id]: race }));
    setRaceIds(previous => previous.includes(race.id) ? previous : [...previous, race.id]);
  }

  function moveRace(id: string, movement: -1 | 1) {
    setRaceIds(previous => {
      const from = previous.indexOf(id), to = from + movement;
      if (from < 0 || to < 0 || to >= previous.length) return previous;
      const next = [...previous];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  }

  const availableMatches = matches.filter(race => !raceIds.includes(race.id));

  return (
    <form className={styles.recordEditor + ' ' + calendar.editor} onSubmit={save} aria-label={entry ? 'Editar carrera del calendario' : 'Agregar carrera al calendario'}>
      <fieldset disabled={busy} className={styles.form}>
        <legend className={styles.subheading}>{entry ? 'Editar carrera' : 'Agregar carrera'}</legend>
        <label>Nombre<input className="actv-control" name="name" defaultValue={entry?.name} required maxLength={180} autoFocus /></label>
        <label>Fecha<input className="actv-control" name="date" type="date" value={eventDate} onChange={event => setEventDate(event.target.value)} min="2000-01-01" max="2100-12-31" required /></label>
        <label>Organizador<input className="actv-control" name="organizer" defaultValue={entry?.organizer ?? ''} maxLength={140} /></label>
        <label>Sede<input className="actv-control" name="venue" defaultValue={entry?.venue ?? ''} maxLength={180} /></label>
        <label>Distancia<input className="actv-control" name="distance" defaultValue={entry?.distance ?? ''} maxLength={80} /></label>
        <label>Estado<select className="actv-control" name="status" defaultValue={entry?.status ?? 'scheduled'}>
          {Object.entries(calendarStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Visibilidad<select className="actv-control" name="visibility" defaultValue={entry?.published ? 'published' : 'draft'}>
          <option value="draft">Borrador</option><option value="published">Publicada en el calendario</option>
        </select></label>
        <section className={styles.full + ' ' + calendar.flyerEditor} aria-label="Flyer de la carrera">
          <div>
            <label>{entry?.flyer_path ? 'Reemplazar flyer' : 'Subir flyer'}<input className="actv-control" name="flyer" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="calendar-flyer-types"
              onChange={event => {
                const selected = event.target.files?.[0] ?? null;
                const valid = selected && flyerExtensions[selected.type] && selected.size <= 5 * 1024 * 1024;
                setFlyerFile(selected);
                setFilePreview(valid ? URL.createObjectURL(selected) : '');
                setFilePreviewError(false);
                if (selected) setRemoveFlyer(false);
              }} />
              <small id="calendar-flyer-types">JPG, PNG o WebP de hasta 5 MB.</small>
            </label>
            {flyerFile && (filePreviewError || !flyerExtensions[flyerFile.type] || flyerFile.size > 5 * 1024 * 1024) && <p role="alert" className={styles.error}>El archivo no se pudo abrir o no cumple el formato y tamaño permitidos.</p>}
            {entry?.flyer_path && <label className="actv-choice"><input type="checkbox" name="removeFlyer" checked={removeFlyer} disabled={Boolean(flyerFile)} onChange={event => setRemoveFlyer(event.target.checked)} /> Quitar flyer actual</label>}
            <p className={styles.muted}>{flyerFile ? 'La nueva imagen reemplazará la anterior cuando guardes la ficha.' : removeFlyer ? 'El flyer se retirará cuando guardes la ficha.' : entry?.flyer_path ? 'El flyer actual se conserva hasta guardar un cambio.' : 'Puedes publicar la carrera sin flyer.'}</p>
            {flyerProblem && !filePreview && <p role="status" className={styles.muted}>{flyerProblem}</p>}
          </div>
          {!removeFlyer && (!filePreviewError && filePreview || !flyerFile && originalPreview) && <figure className={calendar.flyerPreview}>
            {/* Signed and local object URLs are used directly and are never stored by the image optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={filePreview || originalPreview} alt={filePreview ? 'Vista previa del nuevo flyer' : 'Flyer actual'} onError={() => { if (filePreview) setFilePreviewError(true); else { setOriginalPreview(''); setFlyerProblem('No se pudo abrir el flyer guardado. Se conservará su referencia.'); } }} />
            <figcaption>{filePreview ? 'Nuevo flyer · pendiente de guardar' : 'Flyer guardado'}</figcaption>
          </figure>}
        </section>
        <details className={styles.full} data-console-disclosure open={entry?.registration_options.length ? true : undefined}>
          <summary data-actv-disclosure><Link2 size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>Inscripción en línea de ACTV (opcional)</strong><span>{raceIds.length ? `${raceIds.length} ${raceIds.length === 1 ? 'opción vinculada' : 'opciones vinculadas'}` : 'Sin vínculo de inscripción'}</span></span></summary>
          <div data-console-disclosure-body className="space-y-3">
            <p className={styles.muted}>Vincula las carreras del PDV contratadas para este evento. Cada opción muestra Comprar folio cuando coincide la fecha y tiene la inscripción abierta.</p>
            {raceIds.length > 0 && <ol className={calendar.selectedOptions} aria-label="Opciones de inscripción vinculadas">
              {raceIds.map((id, index) => {
                const race = linkedRaces[id];
                const name = race?.nombre_carrera ?? `Carrera del PDV ID ${id.slice(0, 8)}`;
                return <li key={id}>
                  <div className={calendar.linkedRace}>
                    <span className={calendar.optionPosition} aria-label={`Posición ${index + 1}`}>{index + 1}</span>
                    <div><strong>{name}</strong><span>{race ? raceLabel(race) : unavailable.includes(id) ? 'No se pudo consultar esta carrera.' : 'Consultando datos del PDV…'}</span></div>
                    <div className={calendar.optionActions}>
                      {raceIds.length > 1 && <>
                        <button type="button" data-actv-command="secondary" aria-label={`Subir ${name}`} disabled={index === 0} onClick={() => moveRace(id, -1)}><ArrowUp size={17} aria-hidden="true" /></button>
                        <button type="button" data-actv-command="secondary" aria-label={`Bajar ${name}`} disabled={index === raceIds.length - 1} onClick={() => moveRace(id, 1)}><ArrowDown size={17} aria-hidden="true" /></button>
                      </>}
                      <button type="button" data-actv-command="text" aria-label={`Quitar vínculo de ${name}`} onClick={() => setRaceIds(previous => previous.filter(value => value !== id))}>Quitar vínculo</button>
                    </div>
                  </div>
                  {['cancelled','postponed'].includes(racePhases[id]) && <p className={calendar.dateWarning} role="status">{name} {racePhases[id]==='cancelled'?'está cancelada':'está aplazada'}. Actualiza el calendario y el flyer antes de anunciar una nueva fecha.</p>}
                  {race && eventDate && eventDate !== race.fecha && <p className={calendar.dateWarning} role="status">Las fechas de {name} no coinciden. Esta opción no mostrará Comprar folio mientras sean diferentes.</p>}
                </li>;
              })}
            </ol>}
            <div className={styles.full}>
              <label>Buscar carrera en el PDV<input className="actv-control" type="search" maxLength={120} value={raceQuery}
                onChange={event => { setRaceQuery(event.target.value); setRaceOffset(0); setRaceTotal(0); setMatches([]); setRaceSearchStatus(''); }} /></label>
              {raceSearchStatus && <p role="status" className={styles.muted}>{raceSearchStatus}</p>}
              {matches.length > 0 && !availableMatches.length && <p className={styles.muted} role="status">Todas las coincidencias de esta página ya están vinculadas.</p>}
              {availableMatches.length > 0 && <ul className={calendar.linkResults}>{[...availableMatches].sort((a,b) => {
                return Number(b.fecha === eventDate) - Number(a.fecha === eventDate) || a.fecha.localeCompare(b.fecha);
              }).map(race => <li key={race.id}>
                <div><strong>{race.nombre_carrera}</strong><span>{raceLabel(race)}</span></div>
                <button type="button" data-actv-command="secondary" aria-label={`Vincular ${race.nombre_carrera}`} onClick={() => addRace(race)}>Vincular</button>
              </li>)}</ul>}
              {raceTotal > searchPageSize && <div className={styles.pager}>
                <button type="button" data-actv-command="text" disabled={raceOffset === 0} onClick={() => { setMatches([]); setRaceOffset(previous => Math.max(0, previous - searchPageSize)); }}>Anterior</button>
                <span>{raceOffset + 1}–{Math.min(raceOffset + searchPageSize, raceTotal)} de {raceTotal} carreras</span>
                <button type="button" data-actv-command="text" disabled={raceOffset + searchPageSize >= raceTotal} onClick={() => { setMatches([]); setRaceOffset(previous => previous + searchPageSize); }}>Siguiente</button>
              </div>}
            </div>
          </div>
        </details>
        <div className={styles.actions + ' ' + styles.full}>
          <button type="submit" data-actv-command="primary" disabled={requiresReload}>{busy ? 'Guardando…' : 'Guardar carrera'}</button>
          <button type="button" data-actv-command="secondary" onClick={onCancel}>{requiresReload ? 'Volver al calendario' : 'Cancelar'}</button>
        </div>
      </fieldset>
      {problem && <p className={styles.error} role="alert">{problem}</p>}
    </form>
  );
}

export default function CommunityCalendarEditor() {
  const [rows, setRows] = useState<CalendarEntry[] | null>(null);
  const [editing, setEditing] = useState<CalendarEntry | null | undefined>(undefined);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [flyerFilter, setFlyerFilter] = useState<FlyerFilter>('all');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const entries: CalendarEntry[] = [];
      for (let start = 0; ; start += 200) {
        let request = supabase.from('actv_community_events').select('*, actv_community_event_registration_options(event_id,position)');
        if (flyerFilter === 'missing') request = request.is('flyer_path', null);
        if (flyerFilter === 'attached') request = request.not('flyer_path', 'is', null);
        const result = await request
          .order('event_date').order('id').range(start, start + 199).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) { setError(true); return; }
        const page = result.data as CalendarEntryRead[];
        if (page.some(row => !Array.isArray(row.actv_community_event_registration_options))) { setError(true); return; }
        entries.push(...page.map(({ actv_community_event_registration_options: options, ...row }) => ({
          ...row, registration_options: [...options].sort((a, b) => a.position - b.position),
        })));
        if (result.data.length < 200) break;
      }
      setRows(entries);
    }
    void load().catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [reload, flyerFilter]);

  function refresh() {
    setRows(null);
    setError(false);
    setReload(count => count + 1);
  }

  const search = query.trim().toLocaleLowerCase('es-MX');
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Matamoros',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const filtered = rows?.filter(row => [row.name, row.organizer ?? '', row.event_date].join(' ').toLocaleLowerCase('es-MX').includes(search)).sort((a,b) => {
    const upcomingA = a.event_date >= today;
    const upcomingB = b.event_date >= today;
    return upcomingA === upcomingB ? (upcomingA ? a.event_date.localeCompare(b.event_date) : b.event_date.localeCompare(a.event_date)) : upcomingA ? -1 : 1;
  });
  const total = filtered?.length ?? 0;
  const pageOffset = Math.min(offset, Math.max(0, Math.floor((total - 1) / 20) * 20));

  const groups = new Map<string, CalendarEntry[]>();
  for (const row of filtered?.slice(pageOffset, pageOffset + 20) ?? []) {
    const sameDate = groups.get(row.event_date) ?? [];
    sameDate.push(row);
    groups.set(row.event_date, sameDate);
  }
  const periods = [
    { label: 'Próximas fechas', groups: [...groups].filter(([date]) => date >= today) },
    { label: 'Fechas anteriores', groups: [...groups].filter(([date]) => date < today) },
  ];

  return <section className={styles.roster + ' ' + calendar.workspace} aria-label="Editor del calendario comunitario">
    {feedback && <p className={styles.recordMessage} role="status">{feedback}</p>}
    {editing !== undefined ? (
      <CalendarForm key={editing?.id ?? 'new'} entry={editing} onCancel={() => { setEditing(undefined); refresh(); }}
        onSave={saved => {
          setEditing(undefined);
          const message = saved.published ? 'Carrera publicada en el calendario.' : 'Borrador guardado.';
          setFeedback((editing?.flyer_path ?? null) !== saved.flyer_path ? `${message} ${saved.flyer_path ? 'Flyer guardado.' : 'Flyer retirado.'}` : message);
          if (!editing) setOffset(0);
          refresh();
        }} />
    ) : <>
      <div className={calendar.toolbar}>
        <div className={calendar.filters}>
          <label className={calendar.search}><Search size={18} aria-hidden="true" /><span className={calendar.searchLabel}>Buscar por carrera, organizador o fecha</span>
            <input className="actv-control" type="search" placeholder="Carrera, organizador o fecha" maxLength={180} value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }} />
          </label>
          <label className={calendar.flyerFilter}>Flyers
            <select className="actv-control" value={flyerFilter} onChange={event => {
              setRows(null); setError(false); setOffset(0); setFlyerFilter(event.target.value as FlyerFilter);
            }}>
              <option value="all">Todos</option>
              <option value="missing">Sin flyer</option>
              <option value="attached">Con flyer</option>
            </select>
          </label>
        </div>
        <div className={calendar.toolbarActions}>
          <button type="button" data-actv-command="primary" onClick={() => { setFeedback(''); setEditing(null); }}><Plus size={17} aria-hidden="true" /> Agregar carrera</button>
          <Link data-actv-command="text" href="/carreras#calendario-comunitario">Ver calendario público</Link>
        </div>
      </div>
      {!error && filtered && total > 0 && <p className={calendar.count} role="status">{total > 20 ? `${pageOffset + 1}–${Math.min(pageOffset + 20, total)} de ` : ''}{total} {total === 1 ? 'carrera' : 'carreras'}</p>}
      {error ? <p className={styles.error} role="alert">No pudimos cargar el calendario. <button type="button" data-actv-command="text" onClick={refresh}>Volver a cargar</button></p>
        : !filtered ? <p role="status">Cargando calendario…</p>
          : filtered.length === 0 ? <p className={styles.muted} role="status">{search ? 'No hay carreras que coincidan con la búsqueda.' : flyerFilter === 'missing' ? 'No hay carreras sin flyer.' : flyerFilter === 'attached' ? 'No hay carreras con flyer.' : 'No hay carreras que mostrar.'}</p> : (
            <div className={calendar.schedule}>
              {periods.filter(period => period.groups.length > 0).map(period => (
                <section aria-label={period.label} className={calendar.period} key={period.label}>
                  <h3>{period.label}</h3>
                  {period.groups.map(([date, entries]) => (
                    <div className={calendar.dateGroup} key={date}>
                      <div className={calendar.dateHeader}>
                        <CalendarDays size={16} aria-hidden="true" />
                        <time dateTime={date}>{raceDate(date)}</time>
                        {entries.length > 1 && <span>{entries.length} registros</span>}
                      </div>
                      <ul className={calendar.scheduleRows} role="list">
                        {entries.map(row => (
                          <li className={calendar.scheduleRow} key={row.id}>
                            <div className={calendar.eventInfo}>
                              <strong>{row.name}</strong>
                              {(row.organizer || row.venue || row.distance) &&
                                <p>{[row.organizer,row.venue,row.distance].filter(Boolean).join(' · ')}</p>}
                              <span className={calendar.raceStatus}>{calendarStatuses[row.status]}</span>
                            </div>
                            <div className={calendar.eventStatus}>
                              <strong data-published={row.published}>{row.published ? 'Publicada' : 'Borrador'}</strong>
                              <span><FileImage size={15} aria-hidden="true" /> {row.flyer_path ? 'Flyer adjunto' : 'Sin flyer'}</span>
                              <span><Link2 size={15} aria-hidden="true" /> {row.registration_options.length ? `${row.registration_options.length} ${row.registration_options.length === 1 ? 'opción PDV' : 'opciones PDV'}` : 'Sin vínculo PDV'}</span>
                            </div>
                            <button type="button" data-actv-command="secondary" aria-label={'Editar ' + row.name}
                              onClick={() => { setFeedback(''); setEditing(row); }}><Pencil size={15} aria-hidden="true" /> Editar</button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
      {!error && filtered && total > 20 && <div className={styles.pager}>
        <button type="button" data-actv-command="text" disabled={pageOffset === 0} onClick={() => { setOffset(pageOffset - 20); window.scrollTo({top:0, behavior:'instant'}); }}>Anterior</button>
        <button type="button" data-actv-command="text" disabled={pageOffset + 20 >= total} onClick={() => { setOffset(pageOffset + 20); window.scrollTo({top:0, behavior:'instant'}); }}>Siguiente</button>
      </div>}
    </>}
  </section>;
}
