'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import styles from './EventOperations.module.css';
type History={present:boolean;revision:number;can_correct:boolean;original_observation:{recorded_at:string}|null;corrections:{request_id:string;recorded_at:string;reason:string;before_present:boolean;after_present:boolean}[]};
export default function AttendanceRecord({registrationId,onChanged}:{registrationId:string;onChanged?:()=>void}){return <Body key={registrationId} registrationId={registrationId} onChanged={onChanged}/>;}
function Body({registrationId,onChanged}:{registrationId:string;onChanged?:()=>void}){
 const [history,setHistory]=useState<History>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[intent,setIntent]=useState<Record<string,unknown>>();
 async function reload(){const {data,error}=await supabase.rpc('actv_attendance_history',{p_registration_id:registrationId});if(error)throw error;setHistory(data);}
 useEffect(()=>{const abort=new AbortController();void supabase.rpc('actv_attendance_history',{p_registration_id:registrationId}).abortSignal(abort.signal).then(({data,error})=>{if(!abort.signal.aborted){if(error)setError(error.message);else setHistory(data);}});return()=>abort.abort();},[registrationId]);
 async function save(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!history||busy)return;const form=new FormData(e.currentTarget),args=intent??{p_registration_id:registrationId,p_expected_revision:history.revision,p_request_id:crypto.randomUUID(),p_present:form.get('present')==='true',p_reason:form.get('reason')};setIntent(args);setBusy(true);setError('');try{const {data,error}=await supabase.rpc('actv_correct_attendance',args);if(error)throw error;setHistory(data);setIntent(undefined);onChanged?.();}catch(e){const rejection=e as {code?:string;message?:string};if((/^(22|23)/.test(rejection.code??'')||['42501','P0001','P0002'].includes(rejection.code??''))){setIntent(undefined);try{await reload();}catch{setHistory(undefined);}}setError(rejection.message??'No fue posible confirmar la corrección.');}finally{setBusy(false);}}
 return <section data-console-disclosure className="space-y-4 p-4" aria-labelledby="attendance-record-heading">
   <header className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--actv-rule)]">
     <div>
       <h3 id="attendance-record-heading" className="font-semibold text-lg">Historial de asistencia</h3>
       {history && <p data-console-status={history.present ? "active" : "paused"} className="text-sm font-semibold">{history.present ? 'Asistencia confirmada' : 'Asistencia sin confirmar'} · Revisión {history.revision}</p>}
     </div>
     <button data-actv-command="secondary" disabled={busy || !!intent} onClick={() => void reload().catch(() => setError('No fue posible actualizar la asistencia.'))}>Actualizar asistencia</button>
   </header>
   {error && <p role="alert" className={styles.error}>{error}</p>}
   {history ? <>
     <p className="text-sm text-slate-600">{history.original_observation ? 'Observación original: ' + history.original_observation.recorded_at : 'Sin observación original. Las correcciones registran su fecha real; no crean una observación retroactiva.'}</p>
     {history.corrections.length > 0 && <ol className="divide-y divide-[var(--actv-rule)]">{history.corrections.map(c => <li className="py-3" key={c.request_id}><p className="font-semibold">{c.before_present ? 'Presente' : 'Sin confirmar'} → {c.after_present ? 'Presente' : 'Sin confirmar'}</p><p className="text-sm">{c.reason} · {c.recorded_at}</p></li>)}</ol>}
     {history.can_correct && <form key={history.revision} className={styles.recordEditor} onSubmit={save}>
       <h4 className="font-semibold pt-3 border-t border-[var(--actv-rule)]">Corregir asistencia</h4>
       <fieldset className={styles.recordFields} disabled={busy || !!intent}>
         <label className={styles.field}>Estado corregido<select className="actv-control" name="present" defaultValue={String(history.present)}><option value="true">Asistencia confirmada</option><option value="false">Asistencia sin confirmar</option></select></label>
         <label className={styles.field}>Motivo<textarea className="actv-control" name="reason" required minLength={10} maxLength={500}/></label>
       </fieldset>
       <button data-actv-command="primary" className="justify-self-start" disabled={busy}>{busy ? 'Guardando…' : intent ? 'Reintentar misma corrección' : 'Registrar corrección auditada'}</button>
     </form>}
   </> : <p role="status">Consultando asistencia…</p>}
 </section>;
}
