'use client';

import { AlarmClock, CheckCircle2, CircleDot, Search, History, ArrowRight, BellRing, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { supabase } from '@/shared/supabase/client';
import { paymentPath } from '@/features/payments/actv-payment-paths';
import Link from '@/shared/ui/RouteLink';
import styles from './MaintenanceDashboard.module.css';

const phases = {
  open: 'Sin titular', assigned: 'Por reconocer', acknowledged: 'En investigación',
  submitted: 'Esperando verificación automática', verified: 'Recuperación verificada',
};
const actions: Record<string,string> = {
  opened:'Detección', assign:'Asignación', ack:'Alerta reconocida', escalated:'Escalamiento',
  submit:'Corrección registrada', reopen:'Revisión retomada', verified:'Verificación automática',
};
type Case = {
  id:string; source:string; phase:keyof typeof phases; revision:number; opened_at:string;
  owner_id:string | null; deadline:string; escalated_at:string | null;
};
type Entry = { revision:number; actor:string|null; action:string; occurred_at:string; memo:string|null;
  snapshot:Case & {verified_sample?:string} };
type Board = { viewer:string; managers:{id:string;email:string}[]; total:number; cases:Case[] };
const stamp = new Intl.DateTimeFormat('es-MX',{ dateStyle:'short', timeStyle:'medium',timeZone:'America/Matamoros' });
const date = (value:string) => stamp.format(new Date(value));
const size=10;

function Timeline({id, live, revision}: {id:string;live:boolean;revision:number}) {
  const [events,setEvents]=useState<Entry[] | null>();
  useEffect(()=>{
    const controller=new AbortController();
    void supabase.rpc('actv_incident_board',{p_live_mode:live,p_command:{action:'history',id}})
      .abortSignal(controller.signal).then(({data,error})=>{
        if(!controller.signal.aborted) setEvents(error || !Array.isArray(data) ? null : data as Entry[]);
      });
    return ()=>controller.abort();
  },[id,live,revision]);
  return <ol className={styles.log}>
    {!events && <li>{events===null?'No se pudo consultar la bitácora.':'Consultando bitácora…'}</li>}
    {events?.map(e=><li key={e.revision}>
      <strong>{actions[e.action]} · {date(e.occurred_at)}</strong>
      <small>{e.actor ?? 'Sistema'} · {phases[e.snapshot.phase]} · Titular {e.snapshot.owner_id ?? 'sin asignar'}</small>
      {e.memo && <p>{e.memo}</p>}
      {e.snapshot.verified_sample && <p>Muestra de recuperación · {date(e.snapshot.verified_sample)}</p>}
      <small>Revisión {e.revision} · Plazo {date(e.snapshot.deadline)}</small>
    </li>)}
  </ol>;
}

function Deadline({item}: {item:Case}) {
  const [now,tick]=useState(()=>Date.now());
  useEffect(()=>{
    const timer=setInterval(()=>tick(Date.now()),10000);
    return ()=>clearInterval(timer);
  },[]);
  const minutes=(Date.parse(item.deadline)-now)/60000;
  const duration=item.phase==='acknowledged'?60:15;
  return <div className={styles.clock} data-late={minutes<=0}>
    <span><AlarmClock size={16} aria-hidden="true"/>{minutes<=0?'Vencida hace ':'Quedan '}{Math.ceil(Math.abs(minutes))} min</span>
    <progress max={duration} value={Math.max(0,Math.min(duration,minutes))} aria-label="Minutos restantes" />
  </div>;
}

function Steps({phase}:{phase:Case['phase']}) {
  const current=['assigned','acknowledged','submitted','verified'].indexOf(phase);
  return <div className={styles.steps}>
    {['Reconocer','Investigar','Verificar'].map((name,i)=><span key={name} data-done={current>i} aria-current={current===i?'step':undefined}>
      {current>i?<CheckCircle2 size={15}/>:<CircleDot size={15}/>}{name}</span>)}
  </div>;
}

export function IncidentBoard({live, observed, labels}:{live:boolean; observed:string; labels:Record<string,string>}) {
  const [closed,setClosed]=useState(false);
  const [offset,setOffset]=useState(0);
  const [result,setResult]=useState<{key:string;board?:Board}>();
  const [expanded,setExpanded]=useState<string[]>([]);
  const [working,setWorking]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [revision,refresh]=useState(0);
  const key=[live,closed,offset,revision].join('/');
  useEffect(()=>{
    const controller=new AbortController();
    void supabase.rpc('actv_incident_board',{p_live_mode:live,p_command:{action:'list',closed,offset}})
      .abortSignal(controller.signal).then(({data,error})=>{
        if(controller.signal.aborted) return;
        const board=data as Board|null;
        if(board && offset && offset>=board.total){setOffset(0);return;}
        setResult({key,board:error || !board || !Array.isArray(board.cases)?undefined:board});
      });
    return ()=>controller.abort();
  },[key,live,closed,offset,observed]);
  const current=result?.key===key?result:undefined;
  const board=current?.board;
  async function change(item:Case,action:string,note='') {
    setWorking(true);
    setFeedback('');
    try {
      const {data,error}=await supabase.rpc('actv_incident_board',{p_live_mode:live,
        p_command:{id:item.id,revision:item.revision,action,note,offset,closed}});
      if(error || !data) throw Error();
      if((data as {conflict?:boolean}).conflict){
        setFeedback('Cambió la incidencia. Revisa la bitácora antes de continuar.');
        refresh(n=>n+1);
      } else {
        setResult({key,board:data as Board});
        setFeedback('Cambio registrado en la bitácora.');
      }
    } catch { setFeedback('No se pudo confirmar el cambio. Actualiza y revisa la bitácora antes de repetirlo.'); }
    finally { setWorking(false); }
  }
  return <section className={styles.desk} aria-label="Gestión de incidencias">
    <header><h2>{closed?'Verificadas':'Por atender'} {board && <span>{board.total}</span>}</h2>
      <button type="button" disabled={working} onClick={()=>{setOffset(0);setClosed(!closed);setFeedback('');}}>
        <History size={17} aria-hidden="true"/>{closed?'Ver abiertas':'Ver verificadas'}</button>
    </header>
    <div role="status">{feedback}</div>
    {!current ? <p>Consultando incidencias…</p> : !board ? <p role="alert">No se pudo comprobar la cola de incidencias.</p> :
      !board.total ? <p>Sin incidencias en esta vista.</p> : board.cases.map(item=>{
        const mine=item.owner_id===board.viewer;
        const owner=board.managers.find(m=>m.id===item.owner_id);
        const order=item.source.startsWith('order:')?item.source.slice(6):null;
        const title=order?'Pedido · '+order.slice(-8):labels[item.source.slice(7)] ?? item.source.slice(7);
        const step=!owner?'Tomar incidencia':item.phase==='submitted'?'Retomar investigación':'Solicitar verificación';
        const hint=!owner?'¿Por qué tomas el caso?':item.phase==='submitted'?'¿Qué sigue fallando?':'¿Qué corregiste?';
        return <article key={item.id} aria-label={title} data-urgent={!!item.escalated_at && !closed}>
          <div>
            <div className={styles.tags}>
              {item.escalated_at && <b><BellRing size={14} aria-hidden="true"/>Escalada · {date(item.escalated_at)}</b>}
              <small>{phases[item.phase]} · {mine?'A mi cargo':owner?.email ?? 'Sin titular activo'}</small>
            </div>
            <h3>{title}</h3>
            <Steps phase={item.phase}/>
            {order && <Link href={paymentPath({orderId:order})}>Consultar pedido <ChevronRight size={16}/></Link>}
            {item.phase==='submitted' && <p>ACTV espera una muestra nueva sin esta alerta para cerrar el caso.</p>}
            <details onToggle={event=>{
              const open=event.currentTarget.open;
              setExpanded(ids=>open?[...new Set([...ids,item.id])]:ids.filter(id=>id!==item.id));
            }}><summary>Bitácora completa</summary><small>Detectada · {date(item.opened_at)}</small>
              {expanded.includes(item.id) && <Timeline id={item.id} revision={item.revision} live={live} />}
            </details>
          </div>
          {!closed && <div className={styles.work}><Deadline item={item}/>
            {mine && item.phase==='assigned' && <button disabled={working} onClick={()=>void change(item,'ack')}><BellRing size={17} aria-hidden="true"/>Reconocer alerta <ArrowRight size={17}/></button>}
            {(!owner || (mine && ['acknowledged','submitted'].includes(item.phase))) &&
              <form onSubmit={event=>{
                event.preventDefault();
                const note=String(new FormData(event.currentTarget).get('note')).trim();
                if(note.length<8) {setFeedback('Escribe al menos 8 caracteres sin contar espacios exteriores.');return;}
                void change(item,!owner?'assign':item.phase==='submitted'?'reopen':'submit',note);
              }}>
                <label>{hint}
                  <textarea name="note" required minLength={8} maxLength={500} placeholder="Mínimo 8 caracteres, sin claves ni datos personales" />
                </label>
                <button disabled={working}>{item.phase==='submitted'?<Search size={16}/>:<CheckCircle2 size={16}/>}{step}</button>
              </form>}
          </div>}
        </article>;
      })}
    {board && board.total>size && <footer>
      <button disabled={working || !offset} onClick={()=>setOffset(offset-size)}>Página anterior</button>
      <button disabled={working || offset+size>=board.total} onClick={()=>setOffset(offset+size)}>Página siguiente</button>
    </footer>}
  </section>;
}
