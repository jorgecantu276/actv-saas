'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Award, Clock3, Pencil, Plus, RefreshCw } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import styles from './runner-space.module.css';

const distances = ['1K', '3K', '5K', '8K', '10K', '15K', '21.1K', '42.2K'];
type PersonalBest = { distance: string; elapsed_seconds: number; achieved_on: string };

function elapsedTime(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

function parseTime(value: string) {
  if (!/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(value)) return null;
  const [hours, minutes, seconds] = value.split(':').map(Number);
  const elapsed = hours * 3600 + minutes * 60 + seconds;
  return elapsed >= 1 && elapsed <= 86400 ? elapsed : null;
}

export function RunnerPersonalBests({ today }: { today: string }) {
  const [marks, setMarks] = useState<PersonalBest[]>();
  const [distance, setDistance] = useState('5K');
  const [time, setTime] = useState('');
  const [date, setDate] = useState(today);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const distanceField = useRef<HTMLSelectElement | null>(null);

  useEffect(() => {
    const request = new AbortController();
    void supabase.rpc('actv_my_runner_bests').abortSignal(request.signal).then(({data, error}) => {
      if (request.signal.aborted) return;
      if (error || !Array.isArray(data)) setError('No pudimos cargar tus marcas.');
      else { setMarks(data as PersonalBest[]); setError(''); }
    });
    return () => request.abort();
  }, [retry]);

  useEffect(() => {
    if (editing) distanceField.current?.focus();
    else if (editTrigger.current) {
      (editTrigger.current.isConnected ? editTrigger.current : addButton.current)?.focus();
      editTrigger.current = null;
    }
  }, [editing]);

  function edit(trigger: HTMLButtonElement, mark?: PersonalBest) {
    editTrigger.current = trigger;
    setDistance(mark?.distance ?? distances.find(value => !marks?.some(item => item.distance === value)) ?? '5K');
    setTime(mark ? elapsedTime(mark.elapsed_seconds) : '');
    setDate(mark?.achieved_on ?? today);
    setError('');
    setNotice('');
    setEditing(true);
  }

  async function save(remove: boolean) {
    if (busy) return;
    const seconds = parseTime(time);
    if (!remove && (!seconds || !date || date > today || date < '1900-01-01')) {
      setError('Escribe un tiempo válido (hh:mm:ss) y una fecha que no sea futura.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const {data, error} = await supabase.rpc('actv_save_runner_best', {
        p_distance: distance, p_elapsed_seconds: remove ? null : seconds,
        p_achieved_on: remove ? null : date, p_remove: remove,
      });
      if (error || !Array.isArray(data)) throw Error('Mark unavailable');
      setMarks(data as PersonalBest[]);
      setEditing(false);
      setNotice(remove ? 'Marca eliminada.' : 'Marca guardada.');
    } catch { setError('No pudimos guardar tu cambio. Inténtalo de nuevo.'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(false);
  }

  return <section className={styles.personalBests} id="marcas" aria-labelledby="personal-bests-title">
    <header><div><Award size={23} aria-hidden="true"/><h2 id="personal-bests-title">Mis mejores marcas</h2></div>
      {marks && !editing && <button ref={addButton} type="button" className={styles.textButton} onClick={event => edit(event.currentTarget)}><Plus size={16} aria-hidden="true"/>Añadir marca</button>}</header>
    <p>Tu registro privado de tiempos que introduces tú. Consulta los resultados oficiales en ACTV.</p>
    {!marks && !error && <p role="status">Cargando marcas…</p>}
    {marks && (marks.length ? <ul>{marks.map(mark => <li key={mark.distance}>
      <div><strong>{mark.distance}</strong><time dateTime={mark.achieved_on}>{raceDate(mark.achieved_on)}</time></div>
      <div><Clock3 size={15} aria-hidden="true"/><b>{elapsedTime(mark.elapsed_seconds)}</b></div>
      <button type="button" aria-label={'Editar marca de ' + mark.distance} onClick={event => edit(event.currentTarget,mark)} disabled={busy}><Pencil size={17} aria-hidden="true"/></button>
    </li>)}</ul> : !editing && <p className={styles.bestEmpty}>Añade tu primera marca para seguir tu progreso.</p>)}
    {editing && <form onSubmit={submit} className={styles.bestForm}>
      <div><label htmlFor="best-distance">Distancia</label><select ref={distanceField} id="best-distance" className="actv-control" value={distance} disabled={busy} onChange={event => {
        const mark = marks?.find(item => item.distance === event.target.value);
        setDistance(event.target.value); setTime(mark ? elapsedTime(mark.elapsed_seconds) : ''); setDate(mark?.achieved_on ?? today);
      }}>{distances.map(value => <option key={value}>{value}</option>)}</select></div>
      <label>Tiempo (hh:mm:ss)<input className="actv-control" required value={time} onChange={event => setTime(event.target.value)} placeholder="00:25:42" maxLength={8} disabled={busy}/></label>
      <label>Fecha<input className="actv-control" type="date" required min="1900-01-01" max={today} value={date} onChange={event => setDate(event.target.value)} disabled={busy}/></label>
      <div className={styles.bestActions}><button data-actv-command="primary" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar marca'}</button>
        <button data-actv-command="text" type="button" disabled={busy} onClick={() => {setEditing(false);setError('');}}>Cancelar</button>
        {marks?.some(mark => mark.distance === distance) && <button data-actv-command="danger" type="button" disabled={busy} onClick={() => void save(true)}>Eliminar marca</button>}</div>
    </form>}
    {error && <p role="alert">{error} {!marks && <button type="button" className={styles.textButton} onClick={() => setRetry(value => value + 1)}><RefreshCw size={16} aria-hidden="true"/>Reintentar</button>}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
