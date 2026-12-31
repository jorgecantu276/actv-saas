'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import {
  maxTimingFileBytes, maxTimingRevision, parseTimingCsv, timingTemplate, TimingCsvError, type TimingInputRow,
} from './timing-csv';
import styles from './results-import.module.css';

const reviewStatuses = {
  ready: 'Listo para publicar',
  pending_identity: 'Pendiente de vincular',
  unchanged: 'Sin cambios',
  duplicate: 'Folio o dorsal repetido',
  folio_not_found: 'Folio no disponible en este evento',
  assignment_conflict: 'El folio o dorsal ya tiene otra asignación',
  revision_conflict: 'La corrección requiere una revisión mayor',
  older_revision: 'Ya existe una revisión posterior',
} as const;

const resultStatuses = {
  finished: 'Finalizó',
  dns: 'No inició',
  dnf: 'No terminó',
  dsq: 'Descalificado',
  no_time: 'Sin tiempo oficial',
} as const;

type ReviewStatus = keyof typeof reviewStatuses;
type ReviewRow = { index: number; folio: string; bib: string; status: ReviewStatus };
type Review = {
  total: number;
  ready: number;
  pending_identity: number;
  unchanged: number;
  blocked: number;
  written: number;
  rows: ReviewRow[];
};
type Batch = { source: ReturnType<typeof parseTimingCsv>; review: Review };

const pageSize = 25;
const formatCount = new Intl.NumberFormat('es-MX');
const templateUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + timingTemplate);

function blocked(status: ReviewStatus) {
  return status !== 'ready' && status !== 'pending_identity' && status !== 'unchanged';
}

function responseReview(value: unknown, input: TimingInputRow[]) {
  const reply = value as Review | null;
  if (!reply || !Array.isArray(reply.rows) || reply.total !== input.length || reply.rows.length !== reply.total ||
      ![reply.ready, reply.pending_identity, reply.unchanged, reply.blocked, reply.written]
        .every((count) => Number.isInteger(count) && count >= 0) ||
      reply.ready + reply.pending_identity + reply.unchanged + reply.blocked !== reply.total ||
      reply.written > reply.ready + reply.pending_identity) {
    throw new Error('Respuesta de revisión inválida');
  }
  const positions = new Set<number>();
  let blockedCount = 0;
  for (const row of reply.rows) {
    const source = row && input[row.index - 1];
    if (!source || !Number.isInteger(row.index) || positions.has(row.index) ||
        source.folio !== row.folio || source.bib !== row.bib || !Object.hasOwn(reviewStatuses, row.status)) {
      throw new Error('Fila de revisión inválida');
    }
    positions.add(row.index);
    if (blocked(row.status)) blockedCount++;
  }
  if (blockedCount !== reply.blocked) throw new Error('Conteo de revisión inválido');
  return { ...reply, rows: [...reply.rows].sort((first, second) => first.index - second.index) };
}

function duration(ms: number | null) {
  if (ms === null) return '—';
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor(ms / 60_000) % 60;
  const seconds = Math.floor(ms / 1000) % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':') +
    '.' + String(ms % 1000).padStart(3, '0');
}

export default function ResultsImport({ eventId }: { eventId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [revision, setRevision] = useState('1');
  const [batch, setBatch] = useState<Batch | null>(null);
  const [localIssues, setLocalIssues] = useState<ReturnType<typeof parseTimingCsv>['issues']>([]);
  const [operation, setOperation] = useState<'review' | 'publish' | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function clearReview() {
    setBatch(null);
    setLocalIssues([]);
    setConfirmed(false);
    setCompleted(false);
    setError('');
  }

  async function reviewFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || request.current) return;
    clearReview();
    const controller = new AbortController();
    request.current = controller;
    setOperation('review');
    try {
      if (!file.name.toLowerCase().endsWith('.csv') || file.size < 1 || file.size > maxTimingFileBytes) {
        throw new TimingCsvError('Selecciona un CSV de hasta 512 KB.');
      }
      let content;
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        throw new TimingCsvError('Guarda el archivo como CSV UTF-8 y vuelve a seleccionarlo.');
      }
      if (controller.signal.aborted) return;
      const source = parseTimingCsv(content, revision ? Number(revision) : NaN);
      if (source.issues.length) {
        setLocalIssues(source.issues);
        return;
      }
      const { data, error: failure } = await supabase.rpc('actv_preview_organizer_timing', {
        p_event_id: eventId, p_rows: source.rows,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (failure) {
        setError(failure.code === '42501' ? 'Tu cuenta no puede revisar resultados de este evento.'
          : 'No pudimos revisar el archivo. Comprueba que los datos correspondan a este evento e inténtalo de nuevo.');
        return;
      }
      setBatch({ source, review: responseReview(data, source.rows) });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof TimingCsvError ? cause.message : 'No pudimos revisar el archivo. Inténtalo de nuevo.');
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setOperation(null);
      }
    }
  }

  async function publishResults(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!batch || !confirmed || completed || batch.review.blocked > 0 || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOperation('publish');
    setError('');
    try {
      const { data, error: failure } = await supabase.rpc('actv_publish_organizer_timing', {
        p_event_id: eventId, p_rows: batch.source.rows,
      }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (failure?.code === '42501') {
        setError('Tu cuenta no puede publicar resultados de este evento.');
        return;
      }
      if (failure) throw failure;
      const review = responseReview(data, batch.source.rows);
      setBatch({ ...batch, review });
      if (review.blocked > 0) {
        setConfirmed(false);
        setError('La revisión cambió antes de publicar. Corrige las incidencias y revisa el archivo otra vez.');
      } else {
        setCompleted(true);
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('No pudimos confirmar la publicación. Puedes volver a enviar el mismo archivo y la misma revisión.');
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setOperation(null);
      }
    }
  }

  return (
    <section className={styles.section} aria-labelledby="timing-import-title">
      <header className={styles.heading}>
        <h2 id="timing-import-title">Resultados de cronometraje</h2>
        <p>Revisa el archivo oficial de esta carrera antes de publicar las marcas en Mi ACTV.</p>
      </header>
      <div className={styles.body}>
        <a href={templateUrl} download="actv-resultados-plantilla.csv" className={styles.link}>Descargar plantilla CSV</a>
        <details className={styles.help}>
          <summary>Cómo llenar la plantilla</summary>
          <ul>
            <li>Usa el folio ACTV y el dorsal del cronometraje. Conserva los ceros iniciales, por ejemplo <code>001</code>.</li>
            <li>Escribe los tiempos como <code>00:25:18.320</code> o <code>00:25:18</code>. Si alguien finalizó, captura al menos un tiempo.</li>
            <li>En <code>estado</code> usa <code>finalizo</code>, <code>no_inicio</code>, <code>no_termino</code>, <code>descalificado</code> o <code>sin_tiempo</code>.</li>
            <li>Deja vacíos los tiempos y lugares que falten. El archivo admite hasta 2,000 filas y se guarda como CSV UTF-8.</li>
          </ul>
        </details>
        <form className={styles.upload} onSubmit={reviewFile}>
          <div>
            <label htmlFor="timing-file">Archivo CSV</label>
            <input id="timing-file" type="file" accept=".csv,text/csv" required disabled={operation !== null}
              onChange={(event) => {
                setFile(event.currentTarget.files?.[0] ?? null);
                clearReview();
              }} />
            <p>Usa la plantilla sin nombres, correos ni teléfonos.</p>
          </div>
          <div>
            <label htmlFor="timing-revision">Revisión del archivo</label>
            <input id="timing-revision" type="number" min="0" max={maxTimingRevision} step="1" required disabled={operation !== null}
              aria-describedby="timing-revision-help" value={revision} onChange={(event) => {
                setRevision(event.currentTarget.value);
                clearReview();
              }} />
            <p id="timing-revision-help">Auméntala si el cronometraje corrige los resultados.</p>
          </div>
          <button type="submit" className={styles.button} disabled={!file || operation !== null}>
            {operation === 'review' ? 'Revisando…' : 'Revisar archivo'}
          </button>
        </form>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {localIssues.length > 0 && <div className={styles.issues}>
          <p role="alert">Corrige estas incidencias en el archivo antes de enviarlo a revisión.</p>
          <ul>{localIssues.slice(0, 30).map(({ line, message }, index) => (
            <li key={index}>Fila {line} · {message}</li>
          ))}</ul>
          {localIssues.length > 30 && <p>{formatCount.format(localIssues.length - 30)} incidencias adicionales.</p>}
        </div>}
        {batch && (
          <div className={styles.review}>
            <h3>Revisión del archivo</h3>
            <dl className={styles.totals} aria-live="polite">
              <div><dt>Resultados</dt><dd>{formatCount.format(batch.review.total)}</dd></div>
              <div><dt>Listos</dt><dd>{formatCount.format(batch.review.ready)}</dd></div>
              <div><dt>Pendientes de vincular</dt><dd>{formatCount.format(batch.review.pending_identity)}</dd></div>
              <div><dt>Sin cambios</dt><dd>{formatCount.format(batch.review.unchanged)}</dd></div>
              <div><dt>Con incidencias</dt><dd>{formatCount.format(batch.review.blocked)}</dd></div>
            </dl>
            {batch.review.pending_identity > 0 && <p>Los resultados pendientes quedan privados. En <a className={styles.inlineLink} href="#inscritos">Inscritos</a>, usa <strong>Código de resultados</strong> para que el participante pueda vincular su cuenta.</p>}
            <ResultsTable batch={batch} />
            {completed ? (
              <p role="status" className={styles.outcome}>{batch.review.written > 0
                ? 'Resultados registrados: ' + formatCount.format(batch.review.written) + '.'
                : 'El archivo ya estaba registrado. No había cambios por aplicar.'}</p>
            ) : batch.review.blocked > 0 ? (
              <p className={styles.error}>Corrige las filas con incidencias y vuelve a revisar el CSV antes de publicar.</p>
            ) : batch.review.ready + batch.review.pending_identity > 0 ? (
              <form onSubmit={publishResults} className={styles.confirm}>
                <label>
                  <input type="checkbox" required checked={confirmed} disabled={operation !== null}
                    onChange={(event) => setConfirmed(event.currentTarget.checked)} />
                  Revisé que el archivo oficial corresponde a esta carrera.
                </label>
                <button type="submit" className={styles.button} disabled={!confirmed || operation !== null}>
                  {operation === 'publish' ? 'Publicando…' : 'Publicar resultados'}
                </button>
              </form>
            ) : <p role="status" className={styles.outcome}>El archivo coincide con los resultados ya registrados.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

function ResultsTable({ batch }: { batch: Batch }) {
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [page, setPage] = useState(0);
  const hasIssues = batch.review.blocked > 0;
  const rows = issuesOnly && hasIssues ? batch.review.rows.filter((row) => blocked(row.status)) : batch.review.rows;
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const visiblePage = Math.min(page, lastPage);
  const start = visiblePage * pageSize;
  return (
    <>
      {hasIssues && <label className={styles.filter}>
        <input type="checkbox" checked={issuesOnly} onChange={(event) => {
          setIssuesOnly(event.currentTarget.checked);
          setPage(0);
        }} /> Mostrar solo incidencias
      </label>}
      <div className={styles.scroll} role="region" aria-label="Detalle de la revisión" tabIndex={0}>
        <table className={styles.table}>
          <caption className={styles.srOnly}>Resultados del CSV y estado de cada folio</caption>
          <thead>
            <tr>
              <th scope="col">Fila</th><th scope="col">Folio ACTV</th><th scope="col">Dorsal</th>
              <th scope="col">Estado</th><th scope="col">Chip</th><th scope="col">Tiempo oficial</th>
              <th scope="col">Lugar general</th><th scope="col">Categoría</th><th scope="col">Revisión</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + pageSize).map((row) => {
              const input = batch.source.rows[row.index - 1];
              return (
                <tr key={row.index}>
                  <th scope="row">{batch.source.lineNumbers[row.index - 1]}</th>
                  <td>{row.folio}</td><td>{row.bib}</td><td>{resultStatuses[input.status]}</td>
                  <td>{duration(input.chip_ms)}</td><td>{duration(input.gun_ms)}</td>
                  <td>{input.overall_place ?? '—'}</td><td>{input.category_place ?? '—'}</td>
                  <td className={blocked(row.status) ? styles.blocked : undefined}>{reviewStatuses[row.status]}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && <nav className={styles.pages} aria-label="Páginas de la revisión">
        <button type="button" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Anterior</button>
        <p role="status">Página {visiblePage + 1} de {lastPage + 1}</p>
        <button type="button" disabled={visiblePage >= lastPage} onClick={() => setPage(visiblePage + 1)}>Siguiente</button>
      </nav>}
    </>
  );
}
