'use client';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { CalendarDays, ChevronDown, PackageCheck, Repeat2, UsersRound, WalletCards } from 'lucide-react';
import { actvDisplay } from '@/app/_pagos/public-type';
import { ActvMasthead } from '@/app/_pagos/actv-masthead';
import { supabase } from '@/lib/supabase';
import { raceDate } from '@/app/_pagos/race-date';
import { paymentPath } from '@/lib/actv-payment-paths';
import type { Athlete, Club, RaceEvent } from '@/lib/legacy-types';
import EventOperationsRoster from './EventOperationsRoster';
import EventOperationsSettings from './EventOperationsSettings';
import styles from './EventOperations.module.css';

const TabCaja=dynamic(()=>import('./TabCaja'));
const TabEntregaKits=dynamic(()=>import('./TabEntregaKits'));
const TabReportes=dynamic(()=>import('./TabReportes'));
const TabAtletas=dynamic(()=>import('./TabAtletas'));
const TabListaAtletas=dynamic(()=>import('./TabListaAtletas'));
const EventOperationsClubs=dynamic(()=>import('./EventOperationsClubs'));
const TabUsuarios=dynamic(()=>import('./TabUsuarios'));
const TabCotizaciones=dynamic(()=>import('./TabCotizaciones'));
export type OperationsEvent=RaceEvent&{can_sell:boolean;can_manage:boolean;live_mode:boolean;online_enabled:boolean;slug:string|null;reader_id?:string|null;ready:boolean};
type Context={user_id:string;staff:boolean;manager:boolean;organizer:boolean;can_create_event:boolean;staff_label:string|null};
type Page<T>={rows:T[];total:number};

function Login({ loginPath }: { loginPath: string }){const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function login(e:FormEvent){e.preventDefault();setBusy(true);setError('');setNotice('');const result=await supabase.auth.signInWithPassword({email:email.trim(),password});if(result.error)setError('Revisa tu correo y contraseña o pide un enlace de acceso.');setBusy(false);}
  async function link(){setBusy(true);setError('');setNotice('');const result=await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:new URL(loginPath,window.location.origin).href}});if(result.error)setError('No fue posible pedir el enlace. Intenta más tarde.');else setNotice('Si esta cuenta existe, recibirás un enlace de acceso en tu correo.');setBusy(false);}
  return <section className={`${styles.roster} ${styles.login}`} aria-labelledby="operations-login">
    <h1 className={styles.heading} id="operations-login">Inicia sesión</h1>
    <p className={styles.muted}>Acceso para personal y organizadores.</p>
    <form className={styles.recordEditor} onSubmit={login}>
      <label>Correo<input className="actv-control" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label>Contraseña<input className="actv-control" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <button data-actv-command="primary" className={styles.checkInAction} disabled={busy}>{busy ? 'Consultando…' : 'Entrar'}</button>
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.recordMessage} role="status">{notice}</p>}
    <div className={styles.loginLinks}>
      <button data-actv-command="text" className={styles.rosterAction} disabled={busy || !email.includes('@')} onClick={()=>void link()}>Recuperar acceso por correo</button>
      <Link data-actv-nav-item="tabs" className={styles.rosterAction} href="/organizadores">Crear perfil de organizador</Link>
    </div>
  </section>;
}

function AthleteData({directory=true,children}:{directory?:boolean;children:(data:Athlete[],clubs:Club[],reload:()=>void)=>ReactNode}){
  const [query,setQuery]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[result,setResult]=useState<Page<Athlete>|null>(null),[clubs,setClubs]=useState<Club[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  const reload=useCallback(()=>setRevision(v=>v+1),[]);
  useEffect(()=>{const controller=new AbortController();
    async function load(){setLoading(true);setError('');try{
      const {data,error}=directory ? await supabase.rpc('actv_operations_athletes',{p_query:query,p_offset:offset,p_limit:50}).abortSignal(controller.signal)
        : {data:{rows:[],total:0},error:null};
      if(error)throw error;if(controller.signal.aborted)return;setResult(data as Page<Athlete>);
      const clubRows:Club[]=[];for(let start=0;;start+=500){const {data,error}=await supabase.from('clubes').select('*').order('id').range(start,start+499).abortSignal(controller.signal);if(error)throw error;if(controller.signal.aborted)return;clubRows.push(...data as Club[]);if(data.length<500)break;}setClubs(clubRows);
    }catch(e){if(!controller.signal.aborted){setResult(null);setError(String((e as {message?:string}).message??'No fue posible cargar.'));}}finally{if(!controller.signal.aborted)setLoading(false);}}
    const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);controller.abort();};},[directory,query,offset,revision]);
  return <>
    {directory && <div className={styles.panel}>
      <label className={styles.field}>Buscar atleta en el padrón
        <input type="search" maxLength={120} value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}} placeholder="Nombre, teléfono o club"/>
      </label>

    </div>}
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {loading&&<p className={styles.notice} role="status">{directory ? 'Consultando atletas…' : 'Consultando clubes…'}</p>}
    {result&&!loading&&children(result.rows,clubs,reload)}
      {directory && result && result.total > 50 &&<div className={styles.pager}>
        <button data-actv-command="text" className={styles.button} disabled={loading||offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>Anterior</button>
        <span>Atletas {result.total===0?0:offset+1}–{Math.min(offset+50,result.total)} de {result.total}</span>
        <button data-actv-command="text" className={styles.button} disabled={loading||offset+50>=result.total} onClick={()=>setOffset(offset+50)}>Siguiente</button>
      </div>}
  </>;
}

export default function EventOperations({ initialEventId = '', initialReports = false, paymentReturn = null, loginPath = '/operaciones' }: {
  initialEventId?: string;
  initialReports?: boolean;
  paymentReturn?: string | null;
  loginPath?: string;
}){
  const router = useRouter();
  const [session,setSession]=useState<Session|null|undefined>(undefined),[context,setContext]=useState<Context|null>(null),[error,setError]=useState('');
  const [eventId,setEventId]=useState(initialEventId),[event,setEvent]=useState<OperationsEvent|null>(null),[events,setEvents]=useState<Page<OperationsEvent>>({rows:[],total:0});
  const [query,setQuery]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[requestedTab,setTab]=useState(initialReports ? 'reports' : 'roster'),[loading,setLoading]=useState(true),[creating,setCreating]=useState(false);
  const tab = requestedTab === 'reports' && !event?.can_sell ? 'roster' : requestedTab;
  const [kitTarget, setKitTarget] = useState<{ folio: string; delivered: boolean }>();
  const [cashStationOpened, setCashStationOpened] = useState(false);
  const [athleteIntakeOpened, setAthleteIntakeOpened] = useState(false);
  const [quotesOpened, setQuotesOpened] = useState(false);
  const reload=useCallback(()=>setRevision(v=>v+1),[]);
  useEffect(()=>{
    let active=true,authEvents=0;
    let identity:string|null|undefined;
    function publish(current:Session|null){
      if(!active)return;
      const nextIdentity=current?current.user.id+':'+(current.user.email??''):null;
      // Refreshing the same account must preserve an operator's open detail,
      // draft and recovery request. Every session update still reloads authority.
      if(identity!==nextIdentity){setContext(null);setEvent(null);setCashStationOpened(false);setAthleteIntakeOpened(false);}
      identity=nextIdentity;setSession(current?{...current}:null);
    }
    const {data}=supabase.auth.onAuthStateChange((_event,current)=>{authEvents++;publish(current);});
    const initialEvents=authEvents;
    void supabase.auth.getSession().then(({data})=>{if(authEvents===initialEvents)publish(data.session);});
    return()=>{active=false;data.subscription.unsubscribe();};
  },[]);
  useEffect(() => {
    if (session && paymentReturn) router.replace(paymentReturn);
  }, [session, paymentReturn, router]);
  useEffect(()=>{if(!session)return;const controller=new AbortController();void supabase.rpc('actv_operations_context').abortSignal(controller.signal).then(({data,error})=>{if(controller.signal.aborted)return;setContext(error?null:data as Context);setError(error?.message??'');});return()=>controller.abort();},[session,revision,tab]);
  useEffect(()=>{if(!session)return;const controller=new AbortController();const timer=setTimeout(()=>{setLoading(true);void supabase.rpc('actv_operations_events',{p_query:query,p_offset:offset,p_limit:20}).abortSignal(controller.signal).then(({data,error})=>{if(controller.signal.aborted)return;setEvents(error?{rows:[],total:0}:data as Page<OperationsEvent>);setError(error?.message??'');setLoading(false);});},180);return()=>{clearTimeout(timer);controller.abort();};},[session,query,offset,revision]);
  useEffect(()=>{if(!session||!eventId){return;}const controller=new AbortController();void supabase.rpc('actv_operations_event',{p_event_id:eventId}).abortSignal(controller.signal).then(({data,error})=>{if(controller.signal.aborted)return;setEvent(error?null:data as OperationsEvent);setError(error?.message??'');});return()=>controller.abort();},[session,eventId,revision]);
  function selectEvent(id:string){setEvent(null);setEventId(id);setTab('roster');setKitTarget(undefined);setCreating(false);setCashStationOpened(false);const url=new URL('/operaciones',window.location.origin);if(id)url.searchParams.set('evento',id);window.history.replaceState(null,'',url.pathname+url.search);}
  async function signOut(){const {error}=await supabase.auth.signOut({scope:'local'});if(error)setError('No fue posible cerrar la sesión.');else{setContext(null);setEvent(null);setSession(null);}}
  const role=context?.manager?'Administrador':context?.staff_label??null;
  const globalTabs=context?.staff?[['athletes','Atletas'],['intake','Alta de atleta'],['clubs','Clubes'],['quotes','Clientes, servicios y cotizaciones'],...(context.manager?[['users','Usuarios y asignaciones'],['finance','Conciliación financiera']]:[])]:[];
  const coreTabs=event?[['roster','Inscripciones y asistencia'],...(event.can_sell?[['sales','Caja y recuperación'],['kits','Entrega de kits']]:[])]:[];
  const settingsTabs=event?[...(event.can_sell?[['reports','Reportes']]:[]),...(event.can_manage?[['settings','Configuración']]:[])]:[];
  const eventTabs=[...coreTabs,...settingsTabs];
  const managementTabs=[...settingsTabs,...globalTabs];
  const isManagement=managementTabs.some(([key])=>key===tab);
  const title = creating ? 'Nueva carrera' : tab === 'athletes' ? 'Padrón de Atletas' : [...eventTabs, ...managementTabs].find(([key])=>key===tab)?.[1] ?? 'Operación';
  function chooseTab(key:string){
    if (key === 'finance') {
      router.push(paymentPath(event ? { eventId: event.id } : undefined));
      return;
    }
    if (key === 'sales') setCashStationOpened(true);
    if (key === 'intake') setAthleteIntakeOpened(true);
    if (key === 'quotes') setQuotesOpened(true);
    setTab(key);
    const url = new URL(window.location.href);
    if (key === 'reports' && event) url.searchParams.set('vista', 'reportes');
    else url.searchParams.delete('vista');
    const nextPath = url.pathname + url.search;
    if (nextPath !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, '', nextPath);
    }
    setKitTarget(undefined);
    setCreating(false);
  }
  function closeManagement(details: HTMLDetailsElement) {
    details.open = false;
    details.querySelector('summary')?.focus();
  }
  return <main className={actvDisplay.variable + ' ' + styles.surface} data-actv-december data-actv-motion>
    <ActvMasthead suite="Operaciones" href="/operaciones" skipTo="contenido-operaciones" actions={<nav aria-label="Cuenta y portales">
      <details className={styles.portals}>
        <summary data-actv-nav-item="tabs">Portales <ChevronDown size={14} aria-hidden="true" data-actv-chevron /></summary>
        <div><Link data-actv-nav-item="rail" href="/inicio">Inicio</Link><Link data-actv-nav-item="rail" href="/mi-actv">Mi ACTV</Link><Link data-actv-nav-item="rail" href="/organizadores">Organizadores</Link></div>
      </details>
      {session&&<button data-actv-command="text" className={styles.rosterAction} onClick={()=>void signOut()}>Cerrar sesión</button>}
    </nav>} /><div id="contenido-operaciones" tabIndex={-1} className={styles.body} data-actv-entry>
    {session===undefined&&<p role="status">Cargando sesión…</p>}{session===null&&<Login loginPath={loginPath}/>}
    {session && paymentReturn && <p role="status">Abriendo Pagos…</p>}
    {session&&!paymentReturn&&context&&<><div className={styles.eventHeader} data-window-heading>
      <div>
        {event && <p className={styles.eventContext}>{event.nombre_carrera}</p>}
        <h1 key={title} className="actv-reveal">{title}</h1>
        <p className={styles.eventMeta}>{event?<>
          {event.fecha && <time dateTime={event.fecha}>{raceDate(event.fecha)}</time>}
          {event.distancia && <span>{event.distancia}</span>}
          <span className={styles.eventBadge} data-test={!event.live_mode}>{event.live_mode?'Entorno real':'Entorno de pruebas'}</span>
        </>:session.user.email}</p>
      </div>
      <div className={styles.actions}>
        {eventId&&<button data-actv-nav-item="tabs" className={styles.rosterAction} onClick={()=>selectEvent('')}><Repeat2 size={16} aria-hidden="true"/> Cambiar carrera</button>}
        {context.can_create_event&&!eventId&&<button data-actv-command="primary" className={styles.button} onClick={()=>{setCreating(!creating);setTab('roster');}}>Nueva carrera</button>}
        {managementTabs.length > 0 && <details className={styles.management} onKeyDown={event => {
          if (event.key === 'Escape' && event.currentTarget.open) closeManagement(event.currentTarget);
        }}>
          <summary data-actv-nav-item="tabs" className={styles.rosterAction} data-active={isManagement}>Administración<span className={styles.managementSuffix}> y reportes</span><ChevronDown size={15} aria-hidden="true" data-actv-chevron/></summary>
          <nav className={styles.managementLinks} aria-label="Administración y reportes">
            {managementTabs.map(([key,label]) => <button key={key} type="button" data-actv-nav-item="rail" aria-pressed={tab === key} onClick={event => {
              chooseTab(key);
              const details = event.currentTarget.closest('details');
              if (details) closeManagement(details);
            }}>{label}</button>)}
          </nav>
        </details>}
      </div>
    </div>
      <div className={styles.stationWorkspace}>
      <nav className={styles.stationTabs} data-station-dock={Boolean(event)} aria-label={event?'Secciones de esta carrera':'Operaciones'}>
        {(event?coreTabs:[['roster','Carreras']]).map(([key,label]) => {
          const Icon = !event ? CalendarDays : key === 'roster' ? UsersRound : key === 'sales' ? WalletCards : PackageCheck;
          const shortLabel = !event ? label : key === 'roster' ? 'Asistencia' : key === 'sales' ? 'Caja' : 'Kits';
          return <button key={key} type="button" data-actv-nav-item="station" aria-label={label} aria-current={tab===key ? 'page' : undefined} onClick={() => {
              chooseTab(key);
              if (window.matchMedia('(max-width: 740px)').matches) window.scrollTo({ top: 0 });
            }}>
            <Icon size={17} aria-hidden="true" /><span className={styles.stationFull}>{label}</span><span className={styles.stationShort} aria-hidden="true">{shortLabel}</span>
          </button>;
        })}
      </nav>
      <div className={styles.workArea} data-tool={creating ? 'settings' : tab}>
      {error&&<p className={styles.error} role="alert">{error}</p>}
      <div key={tab} className="actv-reveal">
      {tab==='roster' && !eventId && !creating && <section className={styles.roster} aria-label="Carreras asignadas">
        <div className={styles.recordEditor}>
          <label>Buscar carrera<input className="actv-control" type="search" maxLength={120} value={query} onChange={e=>{setLoading(true);setQuery(e.target.value);setOffset(0);}}/></label>
        </div>
        {loading && <p role="status" className={styles.rosterCount}>Consultando carreras…</p>}
        <ul className={styles.list} aria-busy={loading}>{events.rows.map(item => <li key={item.id}>
          <div><strong>{item.nombre_carrera}</strong><p className={styles.eventMeta}>
            {item.fecha && <time dateTime={item.fecha}>{raceDate(item.fecha)}</time>}
            {item.distancia && <span>{item.distancia}</span>}
            <span className={styles.eventBadge} data-test={!item.live_mode}>{item.live_mode ? 'Real' : 'Pruebas'}</span>
          </p></div>
          <button data-actv-command="primary" className={styles.checkInAction} disabled={loading} onClick={()=>selectEvent(item.id)}>Operar carrera</button>
        </li>)}</ul>
        {!loading && events.total === 0 && <p className={styles.muted}>{query ? 'No hay coincidencias. Prueba con otro nombre.' : 'No hay carreras asignadas. Pide acceso a un administrador o crea un perfil de organizador.'}</p>}
        {events.total > 20 && <div className={styles.pager}>
          <button data-actv-command="text" className={styles.rosterAction} disabled={loading || offset === 0} onClick={()=>setOffset(Math.max(0,offset-20))}>Anterior</button>
          <span>{offset+1}–{Math.min(offset+20,events.total)} de {events.total}</span>
          <button data-actv-command="text" className={styles.rosterAction} disabled={loading || offset+20 >= events.total} onClick={()=>setOffset(offset+20)}>Siguiente</button>
        </div>}
      </section>}
      {creating&&context.can_create_event&&<EventOperationsSettings event={null} manager={context.manager} onSaved={id=>{selectEvent(id);reload();}}/>}
      {!!eventId&&!event&&tab==='roster'&&<p className={styles.notice}>Consulta o actualiza los permisos de la carrera. <button data-actv-command="text" className={styles.button} onClick={reload}>Volver a consultar</button></p>}
      {event&&eventTabs.some(([key])=>key===tab)&&<>
        {tab==='roster'&&<EventOperationsRoster key={event.id} eventId={event.id} eventDate={event.fecha ?? undefined}
          onReviewKit={event.can_sell ? (folio, delivered) => {
            setKitTarget({ folio, delivered });
            setTab('kits');
          } : undefined}/>}
        {tab==='kits'&&event.can_sell&&<TabEntregaKits key={event.id} eventos={[event]} eventId={event.id} userRole={role} userId={context.user_id} initialSelection={kitTarget}/>}
        {tab==='reports'&&event.can_sell&&<TabReportes key={event.id} eventos={[event]} userRole={role} userId={context.user_id}/>}
        {tab==='settings'&&event.can_manage&&<EventOperationsSettings key={event.id} event={event} manager={context.manager} onSaved={()=>reload()}/>}
      </>}
      {tab==='athletes'&&context.staff&&<AthleteData>{(athletes,clubs,refresh)=><TabListaAtletas atletas={athletes} clubes={clubs} recargarDatos={refresh}/>}</AthleteData>}
      {tab==='clubs'&&context.staff&&<EventOperationsClubs/>}
      {tab==='users'&&context.manager&&<AllEventsForUsers/>}
      </div>
      {event?.can_sell && (cashStationOpened || tab === 'sales') && <div key="cash-station" className="actv-reveal" hidden={tab !== 'sales'}>
        <TabCaja key={context.user_id + ':' + event.id} event={event} recargarDatos={reload} userRole={role} userId={context.user_id}/>
      </div>}
      {context.staff && (athleteIntakeOpened || tab === 'intake') && <div key="intake-station" className="actv-reveal" hidden={tab !== 'intake'}>
        <AthleteData key={context.user_id} directory={false}>{(_athletes,clubs,refresh)=><TabAtletas clubes={clubs} userId={context.user_id} recargarDatos={refresh}/>}</AthleteData>
      </div>}
      {(tab==='quotes'||quotesOpened)&&context.staff&&<div key="quotes-station" className="actv-reveal" hidden={tab!=='quotes'}>
        <TabCotizaciones key={context.user_id} userRole={role}/>
      </div>}
      </div>
      </div>
    </>}
    {session&&!context&&!error&&<p role="status">Consultando permisos…</p>}
    {session&&!context&&error&&<p className={styles.error} role="alert">{error}</p>}
  </div></main>;
}

function AllEventsForUsers(){const [events,setEvents]=useState<OperationsEvent[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);useEffect(()=>{const controller=new AbortController();void(async()=>{try{let rows:OperationsEvent[]=[];for(let offset=0;;offset+=100){const {data,error}=await supabase.rpc('actv_operations_events',{p_offset:offset,p_limit:100}).abortSignal(controller.signal);if(error)throw error;if(controller.signal.aborted)return;const page=data as Page<OperationsEvent>;rows=rows.concat(page.rows);if(rows.length>=page.total||!page.rows.length)break;}setEvents(rows);}catch(e){if(!controller.signal.aborted)setError(String((e as {message?:string}).message));}finally{if(!controller.signal.aborted)setLoading(false);}})();return()=>controller.abort();},[]);return loading?<p role="status">Cargando carreras para asignación…</p>:error?<p className={styles.error} role="alert">{error}</p>:<TabUsuarios eventos={events}/>;}
