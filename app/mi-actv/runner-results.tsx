'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import styles from './runner-space.module.css';

type TimingResult = {
  event_id: string;
  event_name: string;
  event_date: string;
  bib: string;
  status: 'finished' | 'dns' | 'dnf' | 'dsq' | 'no_time';
  chip_ms: number | null;
  gun_ms: number | null;
  overall_place: number | null;
  category_place: number | null;
};

const statuses = {
  finished: 'Finalizó', dns: 'No inició', dnf: 'No terminó', dsq: 'Descalificado', no_time: 'Sin tiempo oficial',
} as const;
const date = new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' });

function duration(milliseconds: number) {
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor(milliseconds / 60000) % 60;
  const seconds = Math.floor(milliseconds / 1000) % 60;
  return [hours, minutes, seconds].map((number) => String(number).padStart(2, '0')).join(':') +
    '.' + String(milliseconds % 1000).padStart(3, '0');
}

export default function RunnerResults() {
  const [results, setResults] = useState<TimingResult[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [claimCode, setClaimCode] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [claimNotice, setClaimNotice] = useState('');

  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (claiming) return;
    setClaimError('');
    setClaimNotice('');
    const token = claimCode.replace(/\s/g, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(token)) {
      setClaimError('Revisa que hayas copiado el código completo.');
      return;
    }
    setClaiming(true);
    try {
      const { data, error } = await supabase.rpc('actv_redeem_timing_claim', { p_token: token });
      if (error || !data) {
        setClaimError(error?.code === 'P0002'
          ? 'El código no está disponible. Pide uno nuevo al organizador.'
          : 'No pudimos vincular el resultado. Revisa tu sesión e inténtalo de nuevo.');
        return;
      }
      setClaimCode('');
      setClaimNotice('Tu folio quedó vinculado a tu cuenta.');
      setRetry((value) => value + 1);
    } catch {
      setClaimError('No pudimos comprobar el código. Inténtalo de nuevo.');
    } finally {
      setClaiming(false);
    }
  }

  useEffect(() => {
    const pending = new AbortController();
    async function load() {
      try {
        const { data, error: failure } = await supabase.rpc('actv_my_timing_results').abortSignal(pending.signal);
        if (pending.signal.aborted) return;
        if (failure || !Array.isArray(data)) throw new Error('Results unavailable');
        setResults(data);
        setError(false);
      } catch {
        if (!pending.signal.aborted) setError(true);
      }
    }
    void load();
    return () => pending.abort();
  }, [retry]);

  return (
    <section id="resultados" className={styles.historyPanel} aria-labelledby="runner-results-title">
      <div className={styles.sectionHeader}><h2 id="runner-results-title">Resultados oficiales</h2></div>
      {error && <div className={styles.empty}>
        <p role="alert">No pudimos cargar tus resultados.</p>
        <button type="button" className={styles.textButton} onClick={() => {
          setError(false);
          setRetry((value) => value + 1);
        }}>Volver a intentar</button>
      </div>}
      {!results && !error && <p role="status" className={styles.loading}>Consultando tus resultados…</p>}
      {results?.length === 0 && !error && <div className={styles.empty}>
        <p>Aún no hay resultados oficiales vinculados a tu cuenta.</p>
      </div>}
      {!!results?.length && <ul className={styles.raceList}>
        {results.map((result) => (
          <li key={result.event_id + ':' + result.bib} className={styles.result}>
            <div className={styles.raceText}>
              <h3>{result.event_name}</h3>
              <p><time dateTime={result.event_date}>{date.format(new Date(result.event_date + 'T12:00:00Z'))}</time>
                <span aria-hidden="true"> · </span>Dorsal <strong className={styles.folio}>{result.bib}</strong></p>
              <p className={styles.raceStatus}>{statuses[result.status]}</p>
            </div>
            <dl className={styles.resultMetrics}>
              {result.chip_ms !== null && <div><dt>Tiempo neto (chip)</dt><dd>{duration(result.chip_ms)}</dd></div>}
              {result.gun_ms !== null && <div><dt>Tiempo desde la salida</dt><dd>{duration(result.gun_ms)}</dd></div>}
              {result.overall_place !== null && <div><dt>Lugar general</dt><dd>{result.overall_place}</dd></div>}
              {result.category_place !== null && <div><dt>Lugar en categoría</dt><dd>{result.category_place}</dd></div>}
            </dl>
          </li>
        ))}
      </ul>}
      <details className={styles.help}>
        <summary>Vincular un resultado con código</summary>
        <form className="mt-3 grid max-w-lg gap-3" onSubmit={claim}>
          <p>Usa el código que te dio el organizador para tu folio.</p>
          <label className="grid gap-1.5 text-sm font-semibold">Código de resultados
            <input className="min-h-11 min-w-0 border border-[#8b8377] bg-white px-3 text-base"
              autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={96}
              value={claimCode} onChange={(event) => setClaimCode(event.target.value)} disabled={claiming} />
          </label>
          <button type="submit" disabled={claiming} className={styles.primary + ' w-fit'}>{claiming ? 'Vinculando…' : 'Vincular mi folio'}</button>
          {claimError && <p role="alert">{claimError}</p>}
          {claimNotice && <p role="status">{claimNotice}</p>}
        </form>
      </details>
    </section>
  );
}
