'use client';
import { Activity, useCallback, useEffect, useLayoutEffect, useState, useRef, useMemo, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import Link, { announceRouteNavigation } from '../../shared/ui/RouteLink';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { BarChart3, CalendarDays, Globe, UserRound, LayoutDashboard, CalendarPlus, Camera, ChevronDown, LogOut, ClipboardCheck, CreditCard, FileText, Menu, PackageCheck, Repeat2, Search, Settings, ShieldCheck, UserPlus, Users, UsersRound, WalletCards } from 'lucide-react';
import { actvDisplay } from '@/shared/ui/public-type';
import { ActvMasthead } from '@/shared/ui/actv-masthead';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import { paymentPath, operationsStationPath, operationsViewFromPath, paymentRouteId, type OperationsWorkspaceView } from '@/features/payments/actv-payment-paths';
import type { Athlete, Club, OperationsEvent } from './staff-types';
import { athleteDirectorySorts, loadAthleteDirectoryPage, type AthleteDirectoryFilters, type AthleteDirectoryPage } from '@/features/event-operations/athlete-directory';
import { OperationsConfirm } from '../../shared/ui/OperationsDialog';
import styles from './EventOperations.module.css';

const EventOperationsRoster = dynamic(() => import('./EventOperationsRoster'));
const EventOperationsSettings = dynamic(() => import('./EventOperationsSettings'));
const EventRaceLogistics = dynamic(() => import('./EventOperationsSettings').then(module => module.EventRaceLogistics));
const TabCaja=dynamic(()=>import('../point-of-sale/TabCaja'));
const TabEntregaKits=dynamic(()=>import('../kit-handover/TabEntregaKits'));
const TabReportes=dynamic(()=>import('./TabReportes'));
const TabAtletas=dynamic(()=>import('./TabAtletas'));
const TabListaAtletas=dynamic(()=>import('./TabListaAtletas'));
const EventOperationsClubs=dynamic(()=>import('./EventOperationsClubs'));
const CommunityCalendarEditor=dynamic(()=>import('../race-discovery/CommunityCalendarEditor'));
const TabUsuarios=dynamic(()=>import('../staff-access/TabUsuarios'));
const TabCotizaciones=dynamic(()=>import('../quotations/TabCotizaciones'));
const KitEvidenceMaintenance=dynamic(()=>import('../kit-handover/KitEvidenceMaintenance'));
const PrivacyPolicyAdmin=dynamic(()=>import('../staff-access/PrivacyPolicyAdmin'));

/** Existing race artwork helps staff distinguish similarly named events. */
function RaceThumbnail({source}: {source?: string | null}) {
  const [failed,setFailed] = useState<string>();
  const local = Boolean(source && /^\/historico\/[a-z\d-]+\.(jpg|png|webp)$/i.test(source));
  const url = source && !local ? URL.parse(source) : null;
  const valid = local || Boolean(url?.protocol === 'https:' && !url.username && !url.password);
  return <span data-console-race-thumb aria-hidden="true">
    <CalendarDays size={21} />
    {source && valid && source !== failed && <Image src={source} alt="" fill sizes="64px" unoptimized={!local}
      referrerPolicy="no-referrer" onError={() => setFailed(source)} />}
  </span>;
}
type Context={access_revision?:string;user_id:string;staff:boolean;manager:boolean;organizer:boolean;can_create_event:boolean;staff_label:string|null;assignment_required?:boolean};
type Page<T>={rows:T[];total:number;upcoming?:number};
type AssignedRace = OperationsEvent & {same_date_count?:number;capacity?:{registered:number;reserved:number}|null};

function temporaryReadFailure(response: { status: number; error: { code: string } | null }) {
  return Boolean(response.error && response.error.code !== '42501' &&
    (response.status === 0 || response.status === 408 || response.status === 429 || response.status >= 500));
}

function accountScope(account: Context) {
  return JSON.stringify([account.user_id, account.staff, account.manager, account.organizer, account.can_create_event,
    account.assignment_required, account.staff_label, account.access_revision]);
}

function raceScope(race: OperationsEvent | null) {
  return JSON.stringify([race?.id, race?.can_sell, race?.can_manage, race?.can_edit_logistics]);
}

function Login({ loginPath }: { loginPath: string }){const [emailLink,setEmailLink]=useState(false);const emailField=useRef<HTMLInputElement>(null);const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function login(e:FormEvent){e.preventDefault();setBusy(true);setError('');setNotice('');const result=await supabase.auth.signInWithPassword({email:email.trim(),password});if(result.error)setError('Revisa tu correo y contraseña o pide un enlace de acceso.');setBusy(false);}
  async function link(){setBusy(true);setError('');setNotice('');const result=await supabase.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:new URL(loginPath,window.location.origin).href}});if(result.error)setError('No fue posible pedir el enlace. Intenta más tarde.');else setNotice('Si esta cuenta existe, recibirás un enlace de acceso en tu correo.');setBusy(false);}
  return <div data-console-login-layout>
  <section className={styles.login} data-console-login-form aria-labelledby="operations-login">
    <h1 className={styles.heading} id="operations-login">Operaciones y caja</h1>
    <p className={styles.muted}>Acceso para personal y organizadores.</p>
    <form className={styles.recordEditor} onSubmit={event=>{if(emailLink){event.preventDefault();void link();}else void login(event);}}>
      <label>Correo<input ref={emailField} className="actv-control" type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
      {!emailLink && <label>Contraseña<input className="actv-control" type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>}
      <button data-actv-command="primary" className={styles.checkInAction} disabled={busy}>{busy ? 'Consultando…' : emailLink ? 'Enviar enlace de acceso' : 'Entrar'}</button>
    </form>
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.recordMessage} role="status">{notice}</p>}
    <div className={styles.loginLinks}>
      <button data-actv-command="text" className={styles.rosterAction} disabled={busy} onClick={()=>{setEmailLink(value=>!value);setError('');setNotice('');emailField.current?.focus();}}>{emailLink ? 'Entrar con contraseña' : 'Entrar con enlace por correo'}</button>
      <Link data-actv-nav-item="tabs" className={styles.rosterAction} href="/organizadores?alta=1">Crear perfil de organizador</Link>
    </div>
  </section></div>;
}

function AthleteData({ directory = true, initialQuery = '', children }: {
  directory?: boolean;
  initialQuery?: string;
  children: (data: Athlete[], clubs: Club[], reload: () => void, filters: AthleteDirectoryFilters) => ReactNode;
}) {
  const pageSize = 12;
  const [filters, setFilters] = useState<AthleteDirectoryFilters>({ query: initialQuery, club: '', sort: 'nombre_asc' });
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; page: AthleteDirectoryPage | null; error: string } | null>(null);
  const [clubsResult, setClubsResult] = useState<{ rows: Club[]; error: string } | null>(null);
  const requestKey = JSON.stringify([filters, offset, revision]);
  const current = result?.key === requestKey ? result : null;
  const loading = !clubsResult || (directory && !current);
  const error = clubsResult?.error || current?.error || '';
  const page = current?.page;
  const reload = useCallback(() => { if (directory) setRevision(value => value + 1); }, [directory]);

  useEffect(() => {
    const controller = new AbortController();
    async function loadClubs() {
      try {
        const rows: Club[] = [];
        for (let offset = 0;; offset += 500) {
          const { data, error } = await supabase.from('clubes').select('*').order('id').range(offset, offset + 499).abortSignal(controller.signal);
          if (error) throw error;
          if (controller.signal.aborted) return;
          rows.push(...data as Club[]);
          if (data.length < 500) break;
        }
        setClubsResult({ rows, error: '' });
      } catch (failure) {
        if (!controller.signal.aborted) setClubsResult({ rows: [], error: (failure as { message?: string }).message ?? 'No fue posible cargar los clubes.' });
      }
    }
    void loadClubs();
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (!directory) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadAthleteDirectoryPage(filters, offset, pageSize, controller.signal).then(page => {
        if (controller.signal.aborted) return;
        const lastOffset = page.total ? Math.floor((page.total - 1) / pageSize) * pageSize : 0;
        if (offset > lastOffset) { setOffset(lastOffset); return; }
        setResult({ key: requestKey, page, error: '' });
      }).catch(failure => {
        if (!controller.signal.aborted) setResult({ key: requestKey, page: null, error: (failure as { message?: string }).message ?? 'No fue posible cargar el padrón.' });
      });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [directory, filters, offset, requestKey]);

  function changeFilters(next: Partial<AthleteDirectoryFilters>) {
    setFilters(previous => ({ ...previous, ...next }));
    setOffset(0);
  }

  const clubs = clubsResult?.rows ?? [];
  const clubNames = [...new Set(['Libre', ...clubs.map(club => club.nombre)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }));

  return <>
    {directory && <div className={styles.panel}>
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <label className={styles.field}>Buscar atleta en el padrón
          <input className="actv-control" type="search" maxLength={120} value={filters.query} onChange={event => changeFilters({ query: event.target.value })} placeholder="Nombre, teléfono o club" />
        </label>
        <label className={styles.field}>Club
          <select className="actv-control" aria-label="Filtrar por club" value={filters.club} onChange={event => changeFilters({ club: event.target.value })}>
            <option value="">Todos los clubes</option>
            {clubNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className={styles.field}>Ordenar
          <select className="actv-control" aria-label="Ordenar atletas" value={filters.sort} onChange={event => changeFilters({ sort: event.target.value as AthleteDirectoryFilters['sort'] })}>
            {athleteDirectorySorts.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>
    </div>}
    {error && <div className="flex flex-wrap items-center gap-2"><p className={styles.error} role="alert">{error}</p><button data-actv-command="secondary" className={styles.button} type="button" onClick={() => setRevision(value => value + 1)}>Volver a consultar</button></div>}
    {loading && !error && <p className={styles.notice} role="status">{directory ? 'Consultando atletas…' : 'Consultando clubes…'}</p>}
    {!loading && !error && (page || !directory) && children(page?.rows ?? [], clubs, reload, filters)}
    {directory && page && !loading && !error && <div className={styles.pager}>
      {page.total > pageSize && <button data-actv-command="text" className={styles.button} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Anterior</button>}
      <span>Atletas {page.total === 0 ? 0 : offset + 1}–{Math.min(offset + pageSize, page.total)} de {page.total}</span>
      {page.total > pageSize && <button data-actv-command="text" className={styles.button} disabled={offset + pageSize >= page.total} onClick={() => setOffset(offset + pageSize)}>Siguiente</button>}
    </div>}
  </>;
}

export default function EventOperations({ initialEventId = '', initialView = 'roster', paymentReturn = null, loginPath = '/pdv/carreras' }: {
  initialEventId?: string;
  initialView?: OperationsWorkspaceView;
  paymentReturn?: string | null;
  loginPath?: string;
}){
  const router = useRouter();
  const [session,setSession]=useState<Session|null|undefined>(undefined),[context,setContext]=useState<Context|null>(null);
  const [contextError,setContextError]=useState(''),[eventError,setEventError]=useState(''),[listError,setListError]=useState(''),[actionError,setActionError]=useState('');
  const [eventId,setEventId]=useState(initialView==='create' ? '' : initialEventId),[event,setEvent]=useState<OperationsEvent|null>(null),[events,setEvents]=useState<Page<AssignedRace>>({rows:[],total:0});
  const [query,setQuery]=useState(''),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[requestedTab,setTab]=useState<OperationsWorkspaceView>(initialView==='create' ? 'roster' : initialView),[loading,setLoading]=useState(true),[creating,setCreating]=useState(initialView==='create');
  const needsSalesAccess = ['sales','kits','reports'].includes(requestedTab);
  const needsStaffAccess = ['athletes','intake','clubs'].includes(requestedTab);
  const needsManagerAccess = ['quotes','calendar','users','evidence','privacy'].includes(requestedTab);
  const deniedWorkspace = Boolean(context && (needsStaffAccess && !context.staff || needsManagerAccess && !context.manager || creating && !context.can_create_event));
  const deniedEventStation = Boolean(event && (needsSalesAccess && !event.can_sell || requestedTab === 'settings' && !event.can_manage && !event.can_edit_logistics));
  const tab = deniedWorkspace || eventError || (needsSalesAccess && !event?.can_sell) || (requestedTab === 'settings' && !event?.can_manage && !event?.can_edit_logistics) ? 'roster' : requestedTab;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stationLocation = `${eventId}:${requestedTab}:${creating}`;
  const previousLocation = useRef(stationLocation);
  const [cashAccessHint, setCashAccessHint] = useState(false);
  const [mobileMenu,setMobileMenu]=useState(false);
  const portalMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      if (portalMenu.current?.open && !portalMenu.current.contains(event.target as Node)) portalMenu.current.open = false;
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, []);
  const [rosterFilter, setRosterFilter] = useState<'all' | 'present' | 'unrecorded' | 'delivered'>('all');
  const [rosterTarget, setRosterTarget] = useState<string>();
  const [kitTarget, setKitTarget] = useState<{ folio: string; delivered: boolean }>();
  const [cashStationOpened, setCashStationOpened] = useState(false);
  const [pendingSelection, setPendingSelection] = useState(false);
  const [settingsPending, setSettingsPending] = useState(false);
  const [raceSwitch, setRaceSwitch] = useState<{ id:string; view:OperationsWorkspaceView; create:boolean }>();
  const [exitRequest, setExitRequest] = useState<{ href: string } | { signOut: true }>();
  const [athleteIntakeOpened, setAthleteIntakeOpened] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [quotesOpened, setQuotesOpened] = useState(false);
  const reload=useCallback(()=>setRevision(v=>v+1),[]);
  const authority = useRef<{ account: string; race: string } | null>(null);
  const paused = useRef(false);
  const [verified, setVerified] = useState<{ session: Session; location: string; revision: number } | null>(null);
  const accessPaused = Boolean(session && (contextError || session !== verified?.session ||
    verified.location !== stationLocation || verified.revision !== revision));
  useEffect(() => {
    if (accessPaused || previousLocation.current === stationLocation) return;
    previousLocation.current = stationLocation;
    window.scrollTo({ top: 0, behavior: 'instant' });
    headingRef.current?.focus();
  }, [accessPaused, stationLocation]);
  const retryButton = useRef<HTMLButtonElement>(null);
  const returningFromRetry = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const reportDraft = useCallback((pending: boolean) => {
    // A hidden Activity cleans up effects; that cleanup is not a discarded draft.
    if (!paused.current) setSettingsPending(pending);
  }, []);
  const clearStations = useCallback(() => {
    setCashAccessHint(false);
    setRosterFilter('all');
    setRosterTarget(undefined); setKitTarget(undefined); setMobileMenu(false);
    setCashStationOpened(false); setPendingSelection(false); setSettingsPending(false);
    setRaceSwitch(undefined); setExitRequest(undefined); setAthleteIntakeOpened(false);
    setDirectoryQuery(''); setQuotesOpened(false); setActionError('');
  }, []);
  useEffect(()=>{
    let active=true,authEvents=0;
    let identity:string|null|undefined;
    function publish(current:Session|null){
      if(!active)return;
      const nextIdentity=current?current.user.id+':'+(current.user.email??''):null;
      // Refreshing the same account must preserve an operator's open detail,
      // draft and recovery request. Every session update still reloads authority.
      if(identity!==nextIdentity){
        authority.current=null; paused.current=false; returningFromRetry.current=false;
        setVerified(null);
        clearStations(); setContext(null); setEvent(null);
        setEvents({rows:[],total:0}); setQuery(''); setOffset(0); setLoading(true);
        setContextError(''); setEventError(''); setListError(''); setRetrying(false);
      } else if (current) paused.current = true;
      identity=nextIdentity;setSession(current?{...current}:null);
    }
    const {data}=supabase.auth.onAuthStateChange((_event,current)=>{authEvents++;publish(current);});
    const initialEvents=authEvents;
    void supabase.auth.getSession().then(({data})=>{if(authEvents===initialEvents)publish(data.session);});
    return()=>{active=false;data.subscription.unsubscribe();};
  },[clearStations]);
  useEffect(() => {
    if (session && paymentReturn) { announceRouteNavigation(paymentReturn); router.replace(paymentReturn); }
  }, [session, paymentReturn, router]);
  useEffect(() => {
    if (!session) return;
    const currentSession = session;
    const userId = currentSession.user.id;
    const controller = new AbortController();
    const { signal } = controller;
    async function verifyAccess() {
      // Publish both reads together. A successful context alone must never
      // unlock a retained race while its assignment is still unverified.
      const [account, race] = await Promise.all([
        supabase.rpc('actv_operations_context').abortSignal(signal),
        eventId ? supabase.rpc('actv_operations_event', { p_event_id: eventId }).abortSignal(signal) : null,
      ]);
      if (signal.aborted) return;
      setRetrying(false);
      const next = account.data as Context | null;
      const selected = (race?.data ?? null) as OperationsEvent | null;
      const accountUnavailable = temporaryReadFailure(account);
      const raceUnavailable = race && temporaryReadFailure(race);
      const invalidAccount = !accountUnavailable && (account.error || next?.user_id !== userId ||
        typeof next.staff !== 'boolean' || typeof next.manager !== 'boolean' || typeof next.organizer !== 'boolean' ||
        typeof next.can_create_event !== 'boolean');
      const invalidRace = race && !raceUnavailable && (race.error || typeof selected?.id !== 'string' || selected.id.toLowerCase() !== eventId.toLowerCase() ||
        typeof selected?.can_sell !== 'boolean' || typeof selected.can_manage !== 'boolean' || typeof selected.can_edit_logistics !== 'boolean');
      if (invalidAccount || invalidRace) {
        authority.current = null;
        paused.current = false;
        clearStations();
        setEvents({rows:[],total:0});

        setVerified({ session: currentSession, location: stationLocation, revision });
        setContext(invalidAccount || accountUnavailable ? null : next);
        setEvent(null);
        setContextError(invalidAccount || accountUnavailable ? 'No fue posible verificar tu acceso. Vuelve a consultar.' : '');
        setEventError(invalidRace ? 'Tu cuenta no tiene acceso a esta carrera.' : '');
        return;
      }
      // Even a partial successful check can prove a permission changed. Never
      // revive the prior station if the second read fails in the same attempt.
      const changed = authority.current && (
        (!accountUnavailable && next && accountScope(next) !== authority.current.account) ||
        (!raceUnavailable && raceScope(selected) !== authority.current.race));
      if (changed) {
        clearStations();
        setEvents({ rows: [], total: 0 });

        setLoading(true);
        setOffset(0);
        setQuery('');
        setContext(null);
        setEvent(null);
        authority.current = null;
      }
      if (accountUnavailable || raceUnavailable) {
        paused.current = true;
        setRaceSwitch(undefined);
        setExitRequest(undefined);
        setContextError(accountUnavailable ? 'No fue posible verificar tu acceso. Vuelve a consultar.' : 'No fue posible consultar esta carrera.');
        return;
      }
      if (!next) return;
      authority.current = { account: accountScope(next), race: raceScope(selected) };
      paused.current = false;
      if (selected && !selected.can_sell && needsSalesAccess) {
        // A shared station may retain the cashier's URL after an account switch.
        // Only fall back within a race the new session has already verified.
        window.history.replaceState(null, '', operationsStationPath(eventId, 'roster'));
        setTab('roster');
        setCashAccessHint(requestedTab === 'sales');
      }
      setVerified({ session: currentSession, location: stationLocation, revision });
      setContext(next);
      setEvent(selected);
      setEventError('');
      setContextError('');
    }
    void verifyAccess();
    return () => controller.abort();
  }, [session, eventId, revision, stationLocation, requestedTab, needsSalesAccess, clearStations]);
  // Revalidate visible shared workstations without remounting an unchanged
  // draft. The server authorizes each request independently of this check.
  useEffect(() => {
    if (!session || !context || accessPaused) return;
    const controller = new AbortController();
    let checking = false;
    async function checkScope() {
      if (checking || document.hidden || controller.signal.aborted) return;
      checking = true;
      try {
        const {data,error} = await supabase.rpc('actv_operations_context').abortSignal(controller.signal);
        if (!controller.signal.aborted && (error || !data || accountScope(data as Context) !== authority.current?.account)) reload();
      } catch {
        if (!controller.signal.aborted) reload();
      } finally {
        checking = false;
      }
    }
    const timer = window.setInterval(checkScope,60000);
    document.addEventListener('visibilitychange',checkScope);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',checkScope);
    };
  },[session,context,accessPaused,reload]);
  useLayoutEffect(() => {
    paused.current = accessPaused;
    // Native top-layer dialogs keep the rest of the document inert even if
    // their React owner is hidden. Receipts, kit photos and staff editors are
    // portalled to body. Use close() so their own close handlers release data.
    if (accessPaused) document.querySelectorAll<HTMLDialogElement>(
      '#contenido-operaciones dialog[open], body > dialog[data-console-dialog][open]'
    ).forEach(dialog => dialog.close());
    if (contextError && !retrying) retryButton.current?.focus();
    if (!accessPaused && returningFromRetry.current) {
      returningFromRetry.current = false;
      headingRef.current?.focus();
    }
  }, [accessPaused, contextError, retrying]);
  useEffect(() => {
    if (!session || accessPaused || eventId || (creating && !deniedWorkspace) || tab !== 'roster') return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const {data,error}=await supabase.rpc('actv_operations_events', {p_query:query,p_offset:offset,p_limit:20}).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        const page = data as Page<AssignedRace>;
        const lastOffset = Math.max(0, Math.floor((page.total-1)/20)*20);
        if (offset>lastOffset) { setOffset(lastOffset); return; }
        setEvents(page);
        setListError('');
      } catch {
        if (!controller.signal.aborted) {
          setEvents({rows:[],total:0});
          setListError('No fue posible consultar las carreras. Revisa tu conexión y vuelve a consultar.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },query ? 180 : 0);
    return () => {clearTimeout(timer);controller.abort();};
  },[session,query,offset,revision,eventId,creating,tab,deniedWorkspace,accessPaused]);
  function selectEvent(id: string, view: OperationsWorkspaceView = 'roster', create = false) {
    if ((pendingSelection && id !== eventId) || (settingsPending && (id !== eventId || create !== creating))) {
      setRaceSwitch({id,view,create});
      return;
    }
    changeEvent(id,view,create);
  }
  const changeEvent = useCallback((id: string, view: OperationsWorkspaceView, create: boolean, writeHistory = true) => {
    setCashAccessHint(false);
    setMobileMenu(false);
    setActionError('');
    setDirectoryQuery('');
    if (id !== eventId) {
      clearStations();
      authority.current = null;
      setPendingSelection(false);
      setEvent(null);
      setEventError('');
      setCashStationOpened(view === 'sales');
    } else if (view === 'sales') setCashStationOpened(true);
    if (id !== eventId || create !== creating) setSettingsPending(false);
    setEventId(id);
    setTab(view);
    if (!id && (id !== eventId || view !== requestedTab || create !== creating)) setLoading(true);
    setKitTarget(undefined);
    setRosterFilter('all');
    setRosterTarget(undefined);
    setCreating(create);
    if (writeHistory) {
      const path = operationsStationPath(id || undefined, create ? 'create' : view);
      if (path !== window.location.pathname + window.location.search) window.history.pushState(null,'',path);
    }
  }, [eventId, requestedTab, creating, clearStations]);
  useEffect(() => {
    function restoreStation() {
      const params = new URLSearchParams(window.location.search);
      const view = operationsViewFromPath(window.location.pathname, params.get('vista'));
      if (!view) return;
      const id = view==='create' ? '' : paymentRouteId(params.get('evento')) ?? '';
      if ((pendingSelection && id !== eventId) || (settingsPending && (id !== eventId || (view === 'create') !== creating))) {
        window.history.pushState(null,'',operationsStationPath(eventId || undefined, creating ? 'create' : requestedTab));
        setRaceSwitch({id,view:view==='create'?'roster':view,create:view==='create'});
        return;
      }
      changeEvent(id,view==='create'?'roster':view,view==='create',false);
    }
    window.addEventListener('popstate', restoreStation);
    return () => window.removeEventListener('popstate', restoreStation);
  }, [changeEvent, creating, eventId, pendingSelection, requestedTab, settingsPending]);
  useEffect(() => {
    if (!pendingSelection && !settingsPending) return;
    const confirmExit = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', confirmExit);
    return () => window.removeEventListener('beforeunload', confirmExit);
  }, [pendingSelection, settingsPending]);
  function requestExit(href: string) {
    if (pendingSelection || settingsPending) setExitRequest({ href });
    else { announceRouteNavigation(href); router.push(href); }
  }
  function guardPortalLink(click: MouseEvent) {
    if ((!pendingSelection && !settingsPending) || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    const anchor = (click.target as Element).closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor || anchor.target === '_blank' || anchor.origin !== window.location.origin || anchor.hash && anchor.pathname===window.location.pathname && anchor.search===window.location.search) return;
    if (anchor.pathname === window.location.pathname && anchor.search === window.location.search) return;
    click.preventDefault();
    click.stopPropagation();
    requestExit(anchor.pathname+anchor.search+anchor.hash);
  }
  async function signOut(){const {error}=await supabase.auth.signOut({scope:'local'});if(error)setActionError('No fue posible cerrar la sesión. Intenta nuevamente.');else{setContext(null);setEvent(null);setSession(null);}}
  const needsAssignment = context?.assignment_required === true;
  const role = context?.staff || needsAssignment ? context?.staff_label ?? 'Personal' : context?.organizer ? 'Organizador' : null;
  const globalTabs=context?.staff?[['athletes','Atletas'],['intake','Alta de atleta'],['clubs','Clubes'],...(context.manager?[['quotes','Clientes y cotizaciones'],['calendar','Calendario comunitario'],['users','Usuarios y asignaciones'],['evidence','Evidencias de kits'],['privacy','Privacidad y ARCO'],['finance','Conciliación financiera']]:[])]:[];
  const coreTabs=event?[...(event.can_sell?[['sales','Caja y recuperación']]:[]),['roster','Folios y asistencia'],...(event.can_sell?[['kits','Entrega de kits'],['reports','Reportes']]:[])]:[];
  const settingsTabs=event?[...(event.can_manage || event.can_edit_logistics?[['settings',event.can_manage?'Configuración':'Datos de salida y kits']]:[])]:[];
  const eventTabs=[...coreTabs,...settingsTabs];
  const managementTabs=[...settingsTabs,...globalTabs];
  const eventWorkspace = Boolean(event && eventTabs.some(([key]) => key === tab));
  const eventStations = { sales: 'Caja', kits: 'Entrega de kits', reports: 'Reportes', settings: 'Configuración' };
  const destination = !eventId && !creating && requestedTab in eventStations ? requestedTab as keyof typeof eventStations : null;
  const title = destination ? `Selecciona una carrera para ${eventStations[destination]}` : creating && !deniedWorkspace ? 'Nueva carrera' : tab === 'sales' ? 'Caja' : tab === 'athletes' ? 'Atletas' : eventId && tab === 'roster' ? 'Folios y asistencia' : [...eventTabs, ...managementTabs].find(([key])=>key===tab)?.[1] ?? 'Carreras asignadas';
  function chooseTab(key:string, athleteQuery = ''){
    setMobileMenu(false);
    setActionError('');
    setCashAccessHint(false);
    setDirectoryQuery(key === 'athletes' ? athleteQuery : '');
    if (key === 'finance') {
      requestExit(paymentPath(event ? { eventId: event.id } : undefined));
      return;
    }
    if (creating && settingsPending) {
      setRaceSwitch({ id: eventId, view: key as OperationsWorkspaceView, create: false });
      return;
    }
    if (key === 'sales' || tab === 'sales') setCashStationOpened(true);
    if (key === 'intake' || tab === 'intake') setAthleteIntakeOpened(true);
    if (key === 'quotes' || tab === 'quotes') setQuotesOpened(true);
    setTab(key as OperationsWorkspaceView);
    const nextPath = operationsStationPath(eventId || undefined,key as OperationsWorkspaceView);
    if (nextPath !== window.location.pathname + window.location.search) {
      window.history.pushState(null, '', nextPath);
    }
    setKitTarget(undefined);
    setRosterFilter('all');
    setRosterTarget(undefined);
    setCreating(false);
  }
  function openFolio(folio: string) {
    chooseTab('roster');
    setRosterTarget(folio);
  }

  function openKit(folio: string, delivered: boolean) {
    if (!event?.can_sell) return;
    chooseTab('kits');
    setKitTarget({ folio, delivered });
  }

  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Matamoros',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const visibleRaces = events.rows;
  const raceGroups = [{label:'Hoy y próximas', rows:visibleRaces.filter(item => item.fecha && item.fecha >= today)}, {label:'Carreras anteriores', rows:visibleRaces.filter(item => !item.fecha || item.fecha < today)}];
  const capacityIds = useMemo(() => visibleRaces.filter(row => row.can_sell && row.fecha >= today).map(row => row.id),[visibleRaces,today]);
  const availability = (item: AssignedRace) => {
    const capacity = item.capacity;
    if (loading || !capacity || !item.can_sell || !capacityIds.includes(item.id) ||
      !Number.isSafeInteger(capacity.registered) || !Number.isSafeInteger(capacity.reserved) ||
      !Number.isFinite(Number(item.cupo_maximo)) || item.cupo_maximo <= 0) return null;
    const used = capacity.registered + capacity.reserved;
    return {...capacity,remaining:Math.max(0,Number(item.cupo_maximo)-used),usage:Math.max(0,Math.min(100,used/Number(item.cupo_maximo)*100))};
  };
  const navigationLabels: Record<string,string> = { sales: 'Caja', quotes: 'Clientes y cotizaciones', calendar: 'Calendario', users: 'Usuarios', finance: 'Pagos' };
  const communityTabs = globalTabs.filter(([key]) => ['athletes', 'intake', 'clubs'].includes(key));
  const businessTabs = globalTabs.filter(([key]) => !communityTabs.some(([communityKey]) => communityKey === key));
  const navigationIcons = { roster: ClipboardCheck, sales: WalletCards, kits: PackageCheck, reports: BarChart3, settings: Settings, athletes: Users, intake: UserPlus, clubs: UsersRound, quotes: FileText, calendar: CalendarDays, users: ShieldCheck, evidence: Camera, privacy: ShieldCheck, finance: CreditCard };
  const HeadingIcon = creating ? CalendarPlus : !eventId && tab === 'roster' ? CalendarDays : navigationIcons[tab as keyof typeof navigationIcons] ?? CalendarDays;
  function renderNavigationItem([key, label]: string[], station = false) {
    const Icon = navigationIcons[key as keyof typeof navigationIcons];
    const displayLabel = navigationLabels[key] ?? label;
    return <button key={key} type="button" data-actv-nav-item="rail" aria-label={label} aria-current={tab===key ? 'page' : undefined} onClick={() => chooseTab(key)}>
      <Icon size={20} aria-hidden="true" />
      {station ? <><span data-console-desktop-label>{displayLabel}</span><span data-console-mobile-label aria-hidden="true">{key==='roster' ? 'Folios' : key==='kits' ? 'Kits' : displayLabel}</span></> : <span>{displayLabel}</span>}
    </button>;
  }

  return <div className={actvDisplay.variable + ' ' + styles.surface} data-actv-page-shell data-actv-december data-actv-motion data-actv-console="staff" onClickCapture={guardPortalLink}>
    <ActvMasthead suite="Operaciones" href="/pdv" pending={accessPaused} skipTo="contenido-operaciones" actions={<nav aria-label="Cuenta y portales">
      {!accessPaused && <details ref={portalMenu} className={styles.portals} data-console-portals onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}>
        <summary data-actv-nav-item="tabs">Portales <ChevronDown size={14} aria-hidden="true" data-actv-chevron /></summary>
        <div><Link data-actv-nav-item="rail" href="/inicio"><Globe size={18} aria-hidden="true" /> Inicio</Link><Link data-actv-nav-item="rail" href="/mi-actv"><UserRound size={18} aria-hidden="true" /> Mi ACTV</Link><Link data-actv-nav-item="rail" href="/organizadores"><LayoutDashboard size={18} aria-hidden="true" /> Organizadores</Link></div>
      </details>}
      {session&&<button data-actv-command="text" className={styles.rosterAction} title="Cerrar sesión para cambiar de operador" onClick={()=>pendingSelection || settingsPending ? setExitRequest({signOut:true}) : void signOut()}><LogOut size={16} aria-hidden="true"/> Cerrar sesión</button>}
    </nav>} /><main id="contenido-operaciones" tabIndex={-1} className={styles.body} data-actv-entry data-assigned-race={Boolean(event)}>
    {session===undefined&&<section className={styles.eventHeader} aria-busy="true"><h1>Operaciones</h1><p role="status">Cargando sesión…</p></section>}{session===null&&<Login loginPath={loginPath}/>}
    {session && paymentReturn && <p role="status">Abriendo Pagos…</p>}
    {session && context && !accessPaused && raceSwitch && <OperationsConfirm label={creating ? 'Salir de nueva carrera' : 'Cambiar carrera'} description={[pendingSelection && 'Hay participantes seleccionados en Caja. Se perderá esa selección sin cobrar.', settingsPending && 'Hay cambios o una revisión pendiente en la configuración de la carrera. Se perderán los datos sin guardar.'].filter(Boolean).join(' ')} action={settingsPending ? 'Descartar cambios y continuar' : 'Descartar selección y cambiar'} onDismiss={() => setRaceSwitch(undefined)} onConfirm={async () => changeEvent(raceSwitch.id,raceSwitch.view,raceSwitch.create)} />}
    {session && context && exitRequest && (!accessPaused || 'signOut' in exitRequest) && <OperationsConfirm label={settingsPending ? 'Salir de Operaciones' : 'Salir de Caja'} description={[pendingSelection && 'Hay participantes seleccionados en una orden que todavía no has preparado. Si sales, tendrás que volver a seleccionarlos.', settingsPending && 'Hay cambios o una revisión pendiente en la configuración de la carrera. Se perderán los datos sin guardar.'].filter(Boolean).join(' ')} action={settingsPending ? 'Descartar cambios y salir' : 'Descartar selección y salir'} onDismiss={() => setExitRequest(undefined)} onConfirm={async () => {
      setPendingSelection(false);
      setSettingsPending(false);
      if ('href' in exitRequest) { announceRouteNavigation(exitRequest.href); router.push(exitRequest.href); }
      else await signOut();
    }} />}
    {session&&!paymentReturn&&context&&<Activity mode={accessPaused ? 'hidden' : 'visible'} key={accountScope(context) + raceScope(event)}>
    <div data-console-layout>
      <aside data-console-sidebar data-mobile-open={mobileMenu} aria-label="Navegación de operaciones" onKeyDown={event=>{if(event.key==='Escape' && mobileMenu){setMobileMenu(false);event.currentTarget.querySelector<HTMLButtonElement>('[data-console-menu]')?.focus();}}}>
        <div data-console-identity><span data-console-avatar><UserRound size={20} aria-hidden="true" /></span><div><strong>{role || 'Cuenta sin acceso'}</strong><span title={session.user.email}>{session.user.email}</span></div></div>
        <button data-console-menu type="button" aria-expanded={mobileMenu} onClick={()=>setMobileMenu(value=>!value)}><span><Menu size={20} aria-hidden="true" /> Menú de operaciones</span><ChevronDown size={18} aria-hidden="true" /></button>
        <nav aria-label="Carreras" data-console-nav>
          <button type="button" data-actv-nav-item="rail" aria-current={!eventId && tab === 'roster' && !creating ? 'page' : undefined} onClick={()=>selectEvent('')}><CalendarDays size={20} aria-hidden="true" />Carreras</button>
          {context.can_create_event && <button type="button" data-actv-nav-item="rail" aria-current={creating ? 'page' : undefined} onClick={()=>selectEvent('','roster',true)}><CalendarPlus size={20} aria-hidden="true" />Nueva carrera</button>}
        </nav>
        {event && <nav aria-label="Secciones de esta carrera" data-console-nav data-console-stations data-selling={event.can_sell || undefined}>
          <h2><button type="button" data-console-race-switch aria-label={'Cambiar carrera · ' + event.nombre_carrera} title={event.nombre_carrera} onClick={() => selectEvent('')}><RaceThumbnail source={event.imagen_evento || event.imagen_url}/><span data-console-race-switch-name><small>Cambiar carrera · </small><strong>{event.nombre_carrera}</strong></span><Repeat2 size={18} aria-hidden="true" /></button></h2>
          {coreTabs.map(item => renderNavigationItem(item, true))}
        </nav>}
        {settingsTabs.length > 0 && <details data-console-secondary open={settingsTabs.some(([key])=>key===tab)}>
          <summary><Settings size={19} aria-hidden="true" /><span>Administrar carrera</span><ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
          <nav aria-label="Administrar carrera" data-console-nav>
            {settingsTabs.map(item => renderNavigationItem(item))}
          </nav>
        </details>}
        {communityTabs.length > 0 && <details data-console-secondary open={communityTabs.some(([key])=>key===tab)}>
          <summary><UsersRound size={19} aria-hidden="true" /><span>Atletas y clubes</span><ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
          <nav aria-label="Atletas y clubes" data-console-nav>
            {communityTabs.map(item => renderNavigationItem(item))}
          </nav>
        </details>}
        {businessTabs.length > 0 && <details data-console-secondary open={businessTabs.some(([key])=>key===tab)}>
          <summary><FileText size={19} aria-hidden="true" /><span>Administración ACTV</span><ChevronDown size={16} data-actv-chevron aria-hidden="true" /></summary>
          <nav aria-label="Administración y reportes" data-console-nav>
            {businessTabs.map(item => renderNavigationItem(item))}
          </nav>
        </details>}
      </aside>
      <div data-console-content>
      <div className={styles.eventHeader} data-window-heading data-console-heading data-station-heading={eventWorkspace || undefined}>
      <div>
        {eventWorkspace && event && <p className={styles.eventContext}>{event.nombre_carrera}</p>}
        <h1 ref={headingRef} tabIndex={-1}><HeadingIcon data-console-section-icon size={25} aria-hidden="true" /><span>{title}</span></h1>
        {eventWorkspace && event && <p className={styles.eventMeta}>
          {event.fecha && <time dateTime={event.fecha}>{raceDate(event.fecha)}</time>}
          {event.distancia && <span>{event.distancia}</span>}
          <span className={styles.eventBadge} data-test={!event.live_mode}>{event.live_mode?'Entorno real':'Entorno de pruebas'}</span>
        </p>}
      </div>
      <div className={styles.actions}>
        {eventId&&!event&&<button data-actv-nav-item="tabs" className={styles.rosterAction} onClick={()=>selectEvent('')}><Repeat2 size={16} aria-hidden="true"/> Cambiar carrera</button>}
      </div>
    </div>
      <div className={styles.workArea} data-tool={creating ? 'settings' : tab}>
      {actionError&&<p className={styles.error} role="alert">{actionError}</p>}
      {needsAssignment&&<p className={styles.notice} role="status">Tu acceso de personal necesita una carrera asignada. Solicita la asignación a un administrador de ACTV.</p>}
      <div key={tab} className="actv-reveal">
      {cashAccessHint && event && !event.can_sell && tab === 'roster' && <p className={styles.accessHint} role="status">
        Para abrir Caja, solicita acceso a un administrador de ACTV.
      </p>}
      {(deniedWorkspace || (deniedEventStation && !needsSalesAccess)) && <p className={styles.notice} role="status">Tu cuenta no tiene acceso a esa sección.</p>}
      {tab==='roster' && !eventId && (!creating || deniedWorkspace) && <section className={styles.roster} aria-label="Carreras asignadas">

        <div className={styles.recordEditor}>
          <label>Buscar carrera<span data-console-race-search><Search size={19} aria-hidden="true" /><input className="actv-control" type="search" maxLength={120} placeholder="Nombre de la carrera" value={query} onChange={e=>{setLoading(true);setQuery(e.target.value);setOffset(0);}}/></span></label>
        </div>
        {loading && <p role="status" className={styles.rosterCount}>Consultando carreras…</p>}
        {!loading && events.total > 0 && <p data-console-race-count>{events.total} {events.total === 1 ? 'carrera' : 'carreras'}</p>}
        {raceGroups.map(({label,rows}) => rows.length > 0 && <section key={label} aria-label={label} data-console-race-group>
          <h2>{label}</h2>
          <ul data-console-race-list aria-busy={loading}>{rows.map((item,index) => {const capacity=availability(item);const sameDateCount=item.same_date_count ?? 0; return <li key={item.id} data-console-race-sold-out={capacity?.remaining===0 || undefined}>
            <div data-console-race-date>{item.fecha ? <><strong>{item.fecha === today ? 'Hoy' : item.fecha.slice(8,10)}</strong><span>{new Intl.DateTimeFormat('es-MX',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(item.fecha+'T12:00:00Z'))}</span>{sameDateCount>1 && (index===0 || rows[index-1].fecha!==item.fecha) && <small title="Fichas asignadas en esta fecha">{sameDateCount} fichas</small>}</> : <span>Sin fecha</span>}</div>
            <RaceThumbnail source={item.imagen_evento || item.imagen_url}/><div data-console-race-info><strong>{item.nombre_carrera}</strong><p className={styles.eventMeta}>
              {item.distancia && <span>{item.distancia}</span>}
              <span className={styles.eventBadge} data-test={!item.live_mode}>{item.live_mode ? 'Real' : 'Pruebas'}</span>
            </p>{capacity && <div data-console-race-capacity data-sold-out={capacity.remaining===0}><progress value={capacity.usage} max={100} aria-label="Cupo utilizado, incluidas reservas" /><span>{capacity.remaining===0 ? (capacity.reserved ? 'Sin lugares por ahora' : 'Cupo agotado') : capacity.remaining===1 ? '1 lugar disponible' : capacity.remaining+' lugares disponibles'}<small className="block">{capacity.registered} inscritos · {capacity.reserved} en reserva</small></span></div>}{!capacity && capacityIds.includes(item.id) && <div data-console-race-capacity><span>Cupo sin confirmar</span><button data-actv-command="text" type="button" onClick={reload}>Consultar cupo</button></div>}</div>
            <div data-console-race-actions>
              {item.can_sell && <button data-actv-command={destination === 'sales' || (!destination && item.fecha >= today && capacity && capacity.remaining>0) ? "primary" : "secondary"} type="button" disabled={loading} onClick={() => selectEvent(item.id,'sales')}><WalletCards size={18} aria-hidden="true" /> Caja</button>}
              <button data-actv-command={destination || (item.can_sell && item.fecha >= today && capacity && capacity.remaining>0) ? "secondary" : "primary"} type="button" disabled={loading} onClick={() => selectEvent(item.id,'roster')}><ClipboardCheck size={18} aria-hidden="true" /> Folios</button>
              {(item.can_sell || item.can_manage || item.can_edit_logistics) && <details className={styles.raceMore} open={Boolean(destination && !['sales','roster'].includes(destination))}>
                <summary aria-label={'Más opciones de ' + item.nombre_carrera}>Más ▾</summary>
                <div>
                  {item.can_sell && <button data-actv-command={destination === 'kits' ? 'primary' : 'secondary'} type="button" disabled={loading} onClick={() => selectEvent(item.id,'kits')}><PackageCheck size={18} aria-hidden="true" /> Kits</button>}
                  {item.can_sell && <button data-actv-command={destination === 'reports' ? 'primary' : 'secondary'} type="button" disabled={loading} onClick={() => selectEvent(item.id,'reports')}><BarChart3 size={18} aria-hidden="true" /> Reportes</button>}
                  {(item.can_manage || item.can_edit_logistics) && <button data-actv-command={destination === 'settings' ? 'primary' : 'secondary'} type="button" disabled={loading} onClick={() => selectEvent(item.id,'settings')}><Settings size={18} aria-hidden="true" /> {item.can_manage?'Configurar':'Editar datos'}</button>}
                </div>
              </details>}
            </div>
          </li>;})}</ul>
        </section>)}
        {!loading && listError && <div className={styles.error} role="alert">{listError} <button data-actv-command="secondary" type="button" onClick={reload}>Volver a consultar</button></div>}
        {!loading && !listError && events.total === 0 && <p className={styles.muted}>{query ? 'No hay coincidencias. Prueba con otro nombre.' : 'No hay carreras asignadas. Pide acceso a un administrador o crea un perfil de organizador.'}</p>}
        {events.total > 20 && <div className={styles.pager}>
          <button data-actv-command="text" className={styles.rosterAction} disabled={loading || offset === 0} onClick={()=>{setLoading(true);setOffset(Math.max(0,offset-20));}}>Anterior</button>
          <span>{offset+1}–{Math.min(offset+20,events.total)} de {events.total}</span>
          <button data-actv-command="text" className={styles.rosterAction} disabled={loading || offset+20 >= events.total} onClick={()=>{setLoading(true);setOffset(offset+20);}}>Siguiente</button>
        </div>}
      </section>}
      {creating&&context.can_create_event&&<EventOperationsSettings event={null} manager={context.manager} onDraftPending={reportDraft} onSaved={id=>{changeEvent(id,'roster',false);reload();}}/>}
      {!!eventId&&!event&&tab==='roster'&&(eventError ? <p className={styles.notice} role="alert">{eventError} <button data-actv-command="secondary" className={styles.button} onClick={reload}>Volver a consultar</button></p> : <p className={styles.notice} role="status">Consultando carrera…</p>)}
      {event&&eventTabs.some(([key])=>key===tab)&&<>
        {tab==='roster'&&<EventOperationsRoster key={event.id} eventId={event.id} eventDate={event.fecha ?? undefined} initialFolio={rosterTarget} manager={context.manager}
          onReviewKit={event.can_sell ? openKit : undefined} initialFilter={rosterFilter}/>}
        {tab==='kits'&&event.can_sell&&<TabEntregaKits key={event.id} eventos={[event]} eventId={event.id} userRole={role} userId={context.user_id} initialSelection={kitTarget} onOpenMaintenance={context.manager ? ()=>chooseTab('evidence') : undefined} onReviewFolio={openFolio}/>}
        {tab==='reports'&&event.can_sell&&<TabReportes key={event.id} onReviewFolio={openFolio} onReviewKit={openKit} onRoster={filter => {
          chooseTab('roster');
          setRosterFilter(filter);
        }} eventos={[event]} userRole={role} userId={context.user_id}/>}
      </>}
      {tab==='athletes'&&context.staff&&<AthleteData initialQuery={directoryQuery}>{(athletes,clubs,refresh,filters)=><TabListaAtletas atletas={athletes} clubes={clubs} recargarDatos={refresh} filters={filters} manager={context.manager} onAddAthlete={() => chooseTab('intake')}/>}</AthleteData>}
      {tab==='clubs'&&context.staff&&<EventOperationsClubs manager={context.manager}/>}
      {tab==='calendar'&&context.manager&&<CommunityCalendarEditor key={context.user_id}/>}
      {tab==='users'&&context.manager&&<AllEventsForUsers/>}
      {tab==='evidence'&&context.manager&&<KitEvidenceMaintenance/>}
      {tab==='privacy'&&context.manager&&<PrivacyPolicyAdmin key={context.user_id}/>}
      </div>
      {event && (event.can_manage || event.can_edit_logistics) && (settingsPending || tab === 'settings') && <div key="settings-station" className="actv-reveal" hidden={tab !== 'settings'}>
        {event.can_manage ? <EventOperationsSettings key={context.user_id + ':' + event.id} event={event} manager={context.manager} onSaved={reload} onDraftPending={reportDraft}/>
          : <EventRaceLogistics key={context.user_id + ':' + event.id} event={event} onSaved={reload} onDraftPending={reportDraft}/>}
      </div>}
      {event?.can_sell && (cashStationOpened || tab === 'sales') && <div key="cash-station" className="actv-reveal" hidden={tab !== 'sales'}>
        <TabCaja onReviewFolio={tab === 'sales' ? openFolio : undefined} key={context.user_id + ':' + event.id} event={event} recargarDatos={reload} userRole={role} userId={context.user_id} onSelectionPending={setPendingSelection}/>
      </div>}
      {context.staff && (athleteIntakeOpened || tab === 'intake') && <div key="intake-station" className="actv-reveal" hidden={tab !== 'intake'}>
        <AthleteData key={context.user_id} directory={false}>{(_athletes,clubs,refresh)=><TabAtletas clubes={clubs} userId={context.user_id} recargarDatos={refresh} onBackToDirectory={query => chooseTab('athletes', query)}/>}</AthleteData>
      </div>}
      {(tab==='quotes'||quotesOpened)&&context.manager&&<div key="quotes-station" className="actv-reveal" hidden={tab!=='quotes'}>
        <TabCotizaciones key={context.user_id} userRole={role}/>
      </div>}
      </div>
      </div>
    </div></Activity>}
    {session&&(!context || accessPaused)&&!contextError&&!paymentReturn&&<section className={styles.eventHeader} aria-busy="true"><h1>Operaciones</h1><p role="status">Consultando permisos…</p></section>}
    {session&&contextError&&!paymentReturn&&<div className={styles.error} role="alert">{contextError} <button ref={retryButton} data-actv-command="secondary" type="button" disabled={retrying} onClick={()=>{returningFromRetry.current=true;setRetrying(true);reload();}}>{retrying ? 'Consultando permisos…' : 'Volver a consultar'}</button></div>}
  </main></div>;
}

function AllEventsForUsers() {
  const [events, setEvents] = useState<OperationsEvent[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        async function pageAt(offset: number) {
          const { data, error } = await supabase.rpc('actv_operations_events', { p_offset: offset, p_limit: 100 }).abortSignal(controller.signal);
          if (error) throw error;
          return data as Page<OperationsEvent>;
        }
        // Assignment controls require a complete list. Bound concurrent reads
        // and refuse a torn page set if assignments changed mid-request.
        const first = await pageAt(0);
        const rows = [...first.rows];
        for (let offset = 100; offset < first.total; offset += 300) {
          const offsets = [offset, offset + 100, offset + 200].filter(value => value < first.total);
          const pages = await Promise.all(offsets.map(pageAt));
          if (controller.signal.aborted) return;
          for (const page of pages) {
            if (page.total !== first.total) throw new Error('Race list changed');
            rows.push(...page.rows);
          }
        }
        if (controller.signal.aborted) return;
        if (new Set(rows.map(row => row.id)).size !== first.total) throw new Error('Incomplete race list');
        setEvents(rows);
      } catch {
        if (!controller.signal.aborted) setError('No se pudieron cargar las carreras para asignación.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  if (loading) return <p role="status">Cargando carreras para asignación…</p>;
  if (error) return <div className={styles.error} role="alert">{error} <button data-actv-command="secondary" type="button" onClick={() => { setError(''); setLoading(true); setRevision(value => value + 1); }}>Volver a consultar</button></div>;
  return <TabUsuarios eventos={events}/>;
}
