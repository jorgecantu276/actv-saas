'use client';

import { useEffect, useState } from 'react';
import { Camera, RefreshCw, ShieldCheck } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import styles from '../event-operations/EventOperations.module.css';

type CleanupStatus = {
  policy: { approved_days: number | null };
  queue: { evidence_id: string; state: string; attempts: number; last_error: string | null }[];
  unmapped_legacy: number;
};
type Action = { kind: 'policy'; days: number | null } | { kind: 'adopt' };

export default function KitEvidenceMaintenance() {
  const [status, setStatus] = useState<CleanupStatus | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [days, setDays] = useState('');
  const [action, setAction] = useState<Action | null>(null);

  function reload() {
    setLoading(true);
    setError('');
    setRevision(value => value + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc('actv_evidence_cleanup_status').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return;
      if (error || !data) { setStatus(null); setError('No se pudo consultar la conservación de fotos.'); }
      else {
        const next = data as CleanupStatus;
        setStatus(next);
        setDays(next.policy.approved_days == null ? '' : String(next.policy.approved_days));
      }
      setLoading(false);
    }, () => {
      if (controller.signal.aborted) return;
      setStatus(null);
      setError('No se pudo consultar la conservación de fotos.');
      setLoading(false);
    });
    return () => controller.abort();
  }, [revision]);

  async function confirm() {
    if (!action) return;
    if (action.kind === 'policy') {
      const { error } = await supabase.rpc('actv_evidence_policy', { p_days: action.days });
      if (error) throw new Error(error.message);
      setNotice(action.days === null ? 'Eliminación automática pausada.' : `Política de ${action.days} días registrada.`);
    } else {
      const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin;
      const { data, error } = await supabase.rpc('actv_evidence_adopt_legacy', { p_origin: origin });
      if (error) throw new Error(error.message);
      setNotice(`${Number(data)} referencias históricas vinculadas. Las restantes requieren revisión.`);
    }
    reload();
  }

  const openJobs = status?.queue.filter(item => item.state !== 'done') ?? [];
  const validDays = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 3650;
  return <section className={styles.maintenanceDesk} aria-label="Conservación de evidencias de entrega">
    <p className={styles.muted}>Administración de fotos de entrega de todas las carreras. Las fotos son privadas; las referencias históricas y la retención legal se conservan hasta revisión.</p>
    <div className={styles.maintenanceToolbar}>
      <button data-actv-command="text" type="button" onClick={reload} disabled={loading}><RefreshCw size={17} aria-hidden="true" /> {loading ? 'Consultando…' : 'Actualizar estado'}</button>
    </div>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.success} role="status">{notice}</p>}
    {status && <>
      <section className={styles.maintenanceSection} aria-labelledby="kit-retention-heading">
        <div><h2 id="kit-retention-heading"><ShieldCheck size={21} aria-hidden="true" /> Política de conservación</h2>
          <p className={styles.muted}>Estado actual: {status.policy.approved_days === null ? 'Sin eliminación automática aprobada' : `${status.policy.approved_days} días`}. La retención legal sigue protegiendo cada foto marcada.</p></div>
        <form className={styles.maintenanceActions} onSubmit={event => { event.preventDefault(); if (validDays) setAction({kind:'policy',days:Number(days)}); }}>
          <label>Días de conservación<input className="actv-control" type="number" value={days} onChange={event=>setDays(event.target.value)} min={1} max={3650} required disabled={loading}/></label>
          <button data-actv-command="primary" type="submit" disabled={loading || !validDays}>Aprobar política</button>
          {status.policy.approved_days !== null && <button data-actv-command="secondary" type="button" disabled={loading} onClick={()=>setAction({kind:'policy',days:null})}>Pausar eliminación</button>}
        </form>
      </section>
      <section className={styles.maintenanceSection} aria-labelledby="legacy-evidence-heading">
        <h2 id="legacy-evidence-heading"><Camera size={21} aria-hidden="true" /> Archivo histórico de entregas</h2>
        <dl className={styles.maintenanceTotals}><div><dt>Referencias por revisar</dt><dd>{status.unmapped_legacy}</dd></div><div><dt>Trabajos de limpieza pendientes</dt><dd>{openJobs.length}</dd></div></dl>
        <p className={styles.muted}>Vincula las referencias con una coincidencia única en el servidor de ACTV. Las referencias ambiguas o sin coincidencia quedan pendientes.</p>
        <button data-actv-command="secondary" type="button" disabled={loading} onClick={()=>setAction({kind:'adopt'})}>Vincular referencias históricas</button>
        {openJobs.length>0 && <details data-console-disclosure><summary data-actv-disclosure>Consultar trabajos pendientes</summary>
          <ul className={styles.maintenanceJobs}>{openJobs.map(job=><li key={job.evidence_id}><strong>{job.state}</strong><span>{job.attempts} intentos</span>{job.last_error && <p>{job.last_error}</p>}<small>{job.evidence_id}</small></li>)}</ul>
        </details>}
      </section>
    </>}
    {action && <OperationsConfirm label={action.kind==='adopt' ? 'Vincular referencias históricas' : action.days===null ? 'Pausar eliminación' : 'Aprobar conservación'}
      description={action.kind==='adopt' ? 'Se buscarán coincidencias únicas de fotos históricas para todas las carreras. Las referencias dudosas permanecerán pendientes de revisión.' : action.days===null ? 'Se pausará la eliminación automática de fotos en todas las carreras.' : `La política se aplicará a todas las carreras. Las fotos elegibles podrán eliminarse después de ${action.days} días, según la política aprobada por ACTV.`}
      action={action.kind==='adopt' ? 'Vincular referencias' : action.days===null ? 'Pausar eliminación' : 'Aprobar política'} onConfirm={confirm} onDismiss={()=>setAction(null)}/>}
  </section>;
}
