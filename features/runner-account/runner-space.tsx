'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import Link from '@/shared/ui/RouteLink';
import {
  ArrowRight, ArrowUpRight, Check, CheckCircle2, Clipboard,
  Flag, LogOut, RefreshCw, Share2,
} from 'lucide-react';
import { PublicSite } from '@/shared/ui/public-site';
import { AccountEntry } from '@/shared/auth/account-entry';
import { supabase } from '@/shared/supabase/client';
import { attendanceMilestones, runnerHistory, type Registration } from './runner-history';
import { RacePhoto } from '@/features/race-discovery/race-art';
import { actvPhotography } from '@/features/race-discovery/race-photography';
import styles from './runner-space.module.css';
import ParticipantLinkRedeemer, { ParticipantInvitationInbox } from './participant-link';
import { rememberPendingClaim } from '../registration/pending-order-claim';
import { PendingOrders } from './pending-orders';
import { RunnerIdentity } from './runner-identity';
import type { NetworkCounts, CommunityView } from './runner-network';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { PassRecovery, PurchaseActions } from './pass-recovery';
import { runnerCovers, type CoverTheme } from './profile-cover';
import { DownloadAchievement } from './share-achievement';
import { mainRunnerSections, secondaryRunnerSections, runnerNavigationEvent, runnerSectionFromHash, runnerSections, type RunnerSection } from './runner-sections';

const RunnerCommunity = dynamic(() => import('./runner-network').then(module => module.RunnerCommunity));
const RunnerPersonalBests = dynamic(() => import('./runner-personal-bests').then(module => module.RunnerPersonalBests));
const QRCode = dynamic(() => import('react-qr-code'));

type RunnerDashboard = { registrations: Registration[] };
type PublishedRace = { eventId: string; slug: string };

const raceDate = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const localDay = new Intl.DateTimeFormat('sv-SE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Matamoros',
});
function achievementPath(slug: string) {
  return /^[a-f0-9]{32}$/.test(slug) ? '/logros/' + encodeURIComponent(slug) : null;
}

export default function RunnerSpace({ liveMode, recoverOrders, supportRecovery = false, recoverInvitations = false }: {
  liveMode: boolean; recoverOrders: boolean; supportRecovery?: boolean; recoverInvitations?: boolean;
}) {
  const [session, setSession] = useState<Session | null>();
  const [linkFailed, setLinkFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    rememberPendingClaim(url.hash);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const failed = url.searchParams.has('error_code') || fragment.has('error_code');
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, current) => {
      setSession(current);
      if (event === 'INITIAL_SESSION') setLinkFailed(failed && !current);
      if (current) setLinkFailed(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  async function signOut() {
    setSigningOut(true);
    setMessage('');
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      setSession(null);
    } catch {
      setMessage('No pudimos cerrar tu sesión. Inténtalo de nuevo.');
    } finally {
      setSigningOut(false);
    }
  }

  if (session === null) return <AccountEntry audience="runner" returnPath={supportRecovery ? '/mi-actv?pedidos=1&asistencia=1' : recoverOrders ? '/mi-actv?pedidos=1' : recoverInvitations ? '/mi-actv?invitaciones=1' : '/mi-actv'} linkFailed={linkFailed} />;

  return <PublicSite editorial compact runner task active={recoverOrders ? '/mi-actv?pedidos=1' : '/mi-actv'}
    actions={session ? <button data-actv-command="text" type="button" className={styles.signOut} disabled={signingOut} onClick={() => void signOut()}>
      <LogOut size={17} aria-hidden="true" /><span>{signingOut ? 'Cerrando…' : 'Cerrar sesión'}</span>
    </button> : undefined}>
    <div className={styles.site + ' ' + styles.shell}>
      {message && <p role="alert" className={styles.error}>{message}</p>}
      {session === undefined
        ? <div className={styles.history} aria-busy="true"><header className={styles.runnerBanner}><div className={styles.runnerBannerCopy}><h1 className={styles.runnerTitle}>Mi ACTV</h1></div></header>
    <div className={styles.runnerRecords} id="actividad"><p role="status" className={styles.loading}>Cargando Mi ACTV…</p></div></div>
        : <RunnerHistory key={session.user.id + ':' + (session.user.email ?? '')} userId={session.user.id} email={session.user.email} liveMode={liveMode}
            recoverOrders={recoverOrders} recoverInvitations={recoverInvitations} />}
    </div>
  </PublicSite>;
}

function subscribeToSection(update: () => void) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  window.addEventListener(runnerNavigationEvent, update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
    window.removeEventListener(runnerNavigationEvent, update);
  };
}

function navigateRunnerHash(hash: string) {
  if (window.location.hash !== hash) {
    window.history.pushState(window.history.state, '', hash);
    window.dispatchEvent(new Event(runnerNavigationEvent));
  }
}

function focusRunnerTab(id: RunnerSection) {
  const tab = document.getElementById('runner-tab-' + id);
  const menu = tab?.closest('details');
  if (menu) menu.open = true;
  tab?.focus();
}

function RunnerTabPanel({ section, current, children }: { section: RunnerSection; current: RunnerSection; children: ReactNode }) {
  const [visited, setVisited] = useState(section === current);
  if (!visited && section === current) setVisited(true);
  return <div role="tabpanel" id={'runner-panel-' + section} aria-labelledby={'runner-tab-' + section}
    hidden={current !== section} tabIndex={0} className={styles.tabPanel}>{(visited || section === current) && children}</div>;
}

function RunnerHistory({ userId, email, liveMode, recoverOrders, recoverInvitations }: {
  userId: string; email?: string; liveMode: boolean; recoverOrders: boolean; recoverInvitations: boolean;
}) {
  const [dashboard, setDashboard] = useState<RunnerDashboard>();
  const [publishedRaces, setPublishedRaces] = useState<PublishedRace[]>([]);
  const [error, setError] = useState(false);
  const [dashboardRefreshing, setDashboardRefreshing] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [coverTheme, setCoverTheme] = useState<CoverTheme>('salida');
  const [networkRefresh, setNetworkRefresh] = useState(0);
  const [communityView, setCommunityView] = useState<CommunityView>('feed');
  const [networkCounts, setNetworkCounts] = useState<NetworkCounts>({followers: 0, following: 0});
  const [historyFilter, setHistoryFilter] = useState('');

  const today = localDay.format(new Date());

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error: loadError } = await supabase.rpc('actv_runner_dashboard').abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (loadError || !data || !Array.isArray(data.registrations)) throw loadError ?? new Error('Dashboard unavailable');
        setDashboard(data as RunnerDashboard);
        setError(false);
      } catch {
        if (!request.signal.aborted) setError(true);
      } finally {
        if (!request.signal.aborted) setDashboardRefreshing(false);
      }
    })();
    return () => request.abort();
  }, [refresh]);

  // Published links are optional for the personal dashboard. Load them after
  // authentication in parallel with its records, so a slow public schedule
  // cannot delay navigation, sign-in, folios or private order recovery.
  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(() => { request.abort(); setPublishedRaces([]); }, 3000);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('actv_public_race_schedule', { p_live_mode: liveMode }).abortSignal(request.signal);
        if (request.signal.aborted) return;
        setPublishedRaces(error || !Array.isArray(data) ? [] : data.flatMap(race =>
          typeof race?.event_id === 'string' && typeof race?.slug === 'string' && race.slug
            ? [{ eventId: race.event_id, slug: race.slug }] : []));
      } catch {
        if (!request.signal.aborted) setPublishedRaces([]);
      } finally { clearTimeout(timeout); }
    })();
    return () => { clearTimeout(timeout); request.abort(); };
  }, [liveMode, refresh]);

  const retry = () => {
    setDashboardRefreshing(true);
    setError(false);
    setRefresh((value) => value + 1);
  };
  const section = useSyncExternalStore(subscribeToSection, () => window.location.hash, () => '');
  const currentSection = runnerSectionFromHash(section, recoverOrders, recoverInvitations);
  const secondaryMenu = useRef<HTMLDetailsElement>(null);
  const secondarySection = secondaryRunnerSections.find(item => item.id === currentSection);
  const dashboardLoaded = dashboard !== undefined;
  useEffect(() => {
    if (secondaryMenu.current) secondaryMenu.current.open = Boolean(secondarySection);
  }, [currentSection, secondarySection]);
  useEffect(() => {
    // Only genuine in-panel links target a particular item. Tab URLs select
    // a panel without scrolling past the shared profile header.
    if (section === '#perfil' || section === '#recuperar-pedido') {
      const target = document.getElementById(section.slice(1));
      if (target instanceof HTMLDetailsElement) target.open = true;
      target?.scrollIntoView({ block: 'start' });
    }
  }, [section]);
  useEffect(() => {
    if (section.startsWith('#logro-') && dashboardLoaded) {
      document.getElementById(section.slice(1))?.scrollIntoView({ block: 'start' });
    }
  }, [section, dashboardLoaded]);

  useEffect(() => {
    // The persistent public footer can link to a section on this same route.
    // Handle only that exact hash transition; other links use Next normally.
    const followSamePageTab = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.closest('[data-runner-history]') || anchor.hasAttribute('download') ||
        (anchor.target && anchor.target !== '_self')) return;
      const url = new URL(anchor.href);
      if (url.origin !== window.location.origin || url.pathname !== window.location.pathname || url.search !== window.location.search) return;
      const destination = runnerSections.find(item => '#' + item.id === url.hash);
      if (!destination) return;
      event.preventDefault();
      navigateRunnerHash(url.hash);
      focusRunnerTab(destination.id);
    };
    document.addEventListener('click', followSamePageTab, true);
    return () => document.removeEventListener('click', followSamePageTab, true);
  }, []);

  function followSection(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const hash = anchor.getAttribute('href') ?? '';
    const isTab = runnerSections.some(item => '#' + item.id === hash);
    if (!isTab && !hash.startsWith('#logro-') && hash !== '#recuperar-pedido') return;
    event.preventDefault();
    navigateRunnerHash(hash);
    if (isTab && !anchor.closest('[role="tablist"]')) {
      focusRunnerTab(runnerSectionFromHash(hash, recoverOrders));
    }
  }

  function tabKey(event: KeyboardEvent<HTMLAnchorElement>, index: number, group: readonly (typeof runnerSections)[number][]) {
    const count = group.length;
    const next = event.key === 'ArrowRight' ? (index + 1) % count
      : event.key === 'ArrowLeft' ? (index + count - 1) % count
        : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : event.key === ' ' ? index : null;
    if (next === null) return;
    event.preventDefault();
    const id = group[next].id;
    navigateRunnerHash('#' + id);
    document.getElementById('runner-tab-' + id)?.focus();
  }
  function tabs(group: readonly (typeof runnerSections)[number][], label: string) {
    const groupActive = group.some(item => item.id === currentSection);
    return <nav role="tablist" className={styles.sectionNav} aria-label={label}>
      {group.map(({id, label}, index) => <a key={id} id={'runner-tab-' + id} role="tab" href={'#' + id}
        data-actv-nav-item="tabs" data-active={currentSection === id} aria-selected={currentSection === id}
        aria-controls={'runner-panel-' + id} tabIndex={currentSection === id || (!groupActive && index === 0) ? 0 : -1}
        onKeyDown={event => tabKey(event, index, group)}>{label}</a>)}
    </nav>;
  }
  const registrations = dashboard?.registrations ?? [];

  const history = runnerHistory(registrations, today);
  const { upcoming, otherPast } = history;
  const yearlyAttendance = Array.from({length: 12}, (_, month) => ({
    month,
    count: history.attended.filter(race => race.event_date.startsWith(today.slice(0, 4) + '-' + String(month + 1).padStart(2, '0'))).length,
  }));
  const largestMonth = Math.max(1, ...yearlyAttendance.map(item => item.count));
  const yearTotal = yearlyAttendance.reduce((total, month) => total + month.count, 0);
  const changed = otherPast.filter(race => race.event_date >= today);
  const previous = otherPast.filter(race => !changed.includes(race));
  const nextPersonal = upcoming.find(race => race.personal);
  const remaining = upcoming.filter(race => race !== nextPersonal);

  function rows(items: Registration[]) {
    return <ul className={`${styles.raceList} actv-reveal`}>
      {items.map((item) => <RaceRow key={item.event_id + ':' + item.folio} race={item} today={today} published={publishedRaces.some(race => race.eventId === item.event_id)} fresh={!error && !dashboardRefreshing}
        onShareChange={(slug) => {
          setDashboard((current) => current && ({
            ...current,
            registrations: current.registrations.map((race) => race.event_id === item.event_id && race.folio === item.folio
              ? { ...race, achievement_slug: slug } : race),
          }));
        }} />)}
    </ul>;
  }

  return <div className={styles.history} data-runner-history onClick={followSection}>
    <header className={styles.runnerBanner} id="perfil">
      {currentSection === 'comunidad' ? <><div className={styles.runnerCover} aria-hidden="true"><Image src={runnerCovers[coverTheme].photo.src} alt="" fill sizes="100vw" priority /></div>
      <div className={styles.runnerBannerCopy}>
        <RunnerIdentity userId={userId} email={email} counts={networkCounts} onConnections={() => setCommunityView('connections')} onCover={setCoverTheme} onSaved={() => setNetworkRefresh(n => n + 1)} />
      </div></> : <h1 className={styles.privateHeading}>Mi ACTV</h1>}
    {tabs(mainRunnerSections, 'Secciones de Mi ACTV')}
    <details ref={secondaryMenu} className={styles.secondarySections}>
      <summary>Más{secondarySection && ' · ' + secondarySection.label}</summary>
      {tabs(secondaryRunnerSections, 'Más secciones')}
    </details>
    </header>
    <div className={styles.runnerRecords}>
    {dashboard && ['actividad','inscripciones','pasaporte','folios-anteriores'].includes(currentSection) && (error || dashboardRefreshing) && <div className={styles.stale}>
      {dashboardRefreshing ? <p role="status">Actualizando tus inscripciones y asistencias…</p>
        : <><p role="alert">Mostramos tus datos de la última consulta. No se pudieron actualizar.</p>
          <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button></>}
    </div>}
    <RunnerTabPanel section="comunidad" current={currentSection}>
      <RunnerCommunity refresh={networkRefresh} onCounts={setNetworkCounts} view={communityView} setView={setCommunityView} />
    </RunnerTabPanel>
    <RunnerTabPanel section="actividad" current={currentSection}>
      <div className={styles.socialMain} id="actividad">
        {!dashboard && <section className={styles.activityOverview} aria-labelledby="activity-title">
          <h2 id="activity-title">Mi historial deportivo</h2>
          {error ? <div className={styles.empty}><p role="alert">No pudimos cargar tu actividad.</p>
            <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
          </div> : <p role="status" className={styles.loading}>Cargando tu actividad…</p>}
        </section>}
        {dashboard && <section className={styles.activityOverview} aria-labelledby="activity-title" data-editorial-reveal>
          <div className={styles.activityHeader}>
            <div><h2 id="activity-title">Mi historial deportivo</h2><p>Asistencias confirmadas por ACTV</p></div>
            <a href="#pasaporte">Pasaporte <ArrowRight size={16} aria-hidden="true" /></a>
          </div>
          <div className={styles.activityStats}>
            <div><strong>{history.count}</strong><span>Asistencias</span></div>
            <div><strong>{history.attended.filter(race => race.achievement_slug).length}</strong><span>Logros compartidos</span></div>
            <div><strong>{attendanceMilestones.filter(milestone => history.count >= milestone.count).length}</strong><span>Sellos conseguidos</span></div>
          </div>
          <div className={styles.yearActivity} aria-label={'Asistencias confirmadas en ' + today.slice(0,4)}>
            <div><strong>{yearTotal}</strong><span>asistencias en {today.slice(0,4)}</span></div>
            <ol aria-label="Asistencias por mes">
              {yearlyAttendance.map(({month, count}) => {
                const label = new Intl.DateTimeFormat('es-MX', {month: 'short', timeZone: 'UTC'}).format(new Date(Date.UTC(2020, month, 1)));
                return <li key={month} aria-label={label + ': ' + count}><span className={styles.chartTrack} aria-hidden="true"><i style={{height: count ? Math.max(12, count / largestMonth * 100) + '%' : '3px'}} /></span><small aria-hidden="true">{label.slice(0,1)}</small></li>;
              })}
            </ol>
          </div>
          {history.attended.length > 0 ? <>
            <label className={styles.historySearch}>Buscar en mi historial<input className="actv-control" type="search" value={historyFilter} onChange={event => setHistoryFilter(event.target.value)} placeholder="Nombre o año de la carrera" /></label>
            <ol className={styles.activityTimeline}>
              {history.attended.filter(race => (race.event_name + ' ' + race.event_date).toLocaleLowerCase('es-MX').includes(historyFilter.trim().toLocaleLowerCase('es-MX'))).map(race => <li key={race.event_id}>
                <span className={styles.activityIcon}><Flag size={20} aria-hidden="true" /></span>
                <div><time dateTime={race.event_date}>{raceDate.format(new Date(race.event_date + 'T12:00:00Z'))}</time><strong>{race.event_name}</strong><span className={styles.activityVerified}><CheckCircle2 size={14} aria-hidden="true"/> Asistencia confirmada</span></div>
                {race.achievement_slug ? <Link href={'/logros/' + race.achievement_slug}>Ver logro <ArrowUpRight size={15} aria-hidden="true" /></Link> : <a href={'#logro-' + race.event_id}>Compartir <Share2 size={15} aria-hidden="true" /></a>}
              </li>)}
            </ol>
            {historyFilter.trim() && !history.attended.some(race => (race.event_name + ' ' + race.event_date).toLocaleLowerCase('es-MX').includes(historyFilter.trim().toLocaleLowerCase('es-MX'))) && <p className={styles.activityEmpty}>No se encontraron carreras.</p>}
          </> : <p className={styles.activityEmpty}>Tu historia comienza con tu primera asistencia confirmada.</p>}
          <Link href="/eventos#resultados" className={styles.officialResults}>Consultar resultados oficiales <ArrowUpRight size={16} aria-hidden="true"/></Link>
        </section>}
        {dashboard && <section className={styles.nextRaceCard} aria-labelledby="next-race-title">
          <div><p>Mi siguiente salida</p><h2 id="next-race-title">{upcoming[0]?.event_name ?? 'Encuentra tu próxima meta'}</h2>
            {upcoming[0] && <span>{raceDate.format(new Date(upcoming[0].event_date + 'T12:00:00Z'))}</span>}</div>
          <a href={upcoming.length ? "#inscripciones" : "/carreras"} data-actv-command="secondary">{upcoming.length ? 'Consultar folios' : 'Ver calendario'} <ArrowRight size={17} aria-hidden="true"/></a>
        </section>}
      </div>
    </RunnerTabPanel>
    <RunnerTabPanel section="marcas" current={currentSection}>
      <RunnerPersonalBests today={today} />
    </RunnerTabPanel>
    <RunnerTabPanel section="inscripciones" current={currentSection}>
    <section id="inscripciones" className={`${styles.historyPanel} ${styles.ticketPanel}`} aria-labelledby="runner-history-title" data-editorial-reveal>
      <div className={styles.sectionHeader}>
        <h2 id="runner-history-title">Mis próximos folios</h2>
      </div>
      <PurchaseActions />
      {!dashboard && (error
        ? <div className={styles.empty}>
          <p role="alert">No pudimos cargar tus folios.</p>
          <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
        </div>
        : <p role="status" className={styles.loading}>Cargando tus folios…</p>)}
      {dashboard && (upcoming.length > 0
        ? <>{nextPersonal && <div className={styles.nextPass}><h3>Mi próximo pase</h3>{rows([nextPersonal])}</div>}
          {remaining.length > 0 && <div><h3>{nextPersonal ? 'Otros folios próximos' : 'Folios de mi compra'}</h3>{rows(remaining)}</div>}</>
        : <div className={styles.empty}>
          <p>Sin folios próximos.</p>
          <Link data-actv-nav-item="tabs" href="/carreras" className={styles.textButton}>Encontrar una carrera <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>)}
      {changed.length > 0 && <div className={styles.changedRaces}>
        <h3>Cambios en tus inscripciones</h3>{rows(changed)}
      </div>}
      <PassRecovery inAccount />
      {dashboard && <div className={styles.recoveryHelp}>
        <button data-actv-command="text" type="button" className={styles.textButton} disabled={dashboardRefreshing} onClick={retry}>Actualizar mis folios <RefreshCw size={16} aria-hidden="true" /></button>
      </div>}
    </section>
    </RunnerTabPanel>
    <RunnerTabPanel section="pedidos" current={currentSection}>
    <PendingOrders liveMode={liveMode} refresh={refresh} onLinked={retry} />
    </RunnerTabPanel>
    <RunnerTabPanel section="invitaciones" current={currentSection}>
    <ParticipantLinkRedeemer onLinked={retry}/>
    <ParticipantInvitationInbox onLinked={retry}/>
    </RunnerTabPanel>
    <RunnerTabPanel section="pasaporte" current={currentSection}>
    <section id="pasaporte" className={styles.passportSection} aria-labelledby="passport-title" data-editorial-reveal data-editorial-exit>
      <div className={styles.passportHeading}>
        <h2 id="passport-title">Mi pasaporte de carreras</h2>
        <p>Solo contiene tus asistencias confirmadas. Tus compras y los folios de acompañantes aparecen en las inscripciones y pedidos.</p>
      </div>
      {!dashboard && (error ? <div className={styles.empty}><p role="alert">Tu pasaporte no está disponible.</p>
        <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
      </div> : <p role="status" className={styles.loading}>Abriendo tu pasaporte…</p>)}
      {dashboard && <>
        <div className={styles.passportHero}>
          <div className={`${styles.passportCount} actv-reveal`}>
            <p className={styles.bigCount}>{history.count}</p>
            <p className={styles.passportLabel}>{history.count === 1 ? 'Asistencia confirmada' : 'Asistencias confirmadas'}</p>
          </div>
          <RacePhoto fallback={actvPhotography.podium} editorialMotion className={styles.passportPhoto} sizes="(max-width: 700px) 92vw, (max-width: 1450px) 56vw, 812px" />
        </div>
        <ol className={styles.milestones} aria-label="Hitos de asistencia">
          {attendanceMilestones.map((milestone) => {
            const earned = history.count >= milestone.count;
            return <li key={milestone.count} data-earned={earned}>
              <div className={styles.stamp} aria-hidden="true">{earned ? <Check size={27} /> : String(milestone.count).padStart(2, '0')}</div>
              <strong>{milestone.label}</strong>
              <span>{milestone.count === 1 ? '1 carrera' : milestone.count + ' carreras'}</span>
              <small>{earned ? 'Conseguido' : 'Por vivir'}</small>
            </li>;
          })}
        </ol>
        {history.nextMilestone && <div className={styles.nextMilestone}>
          <p>Próximo sello <strong>{history.count} de {history.nextMilestone.count} asistencias</strong></p>
          <progress value={history.count} max={history.nextMilestone.count} aria-label={'Progreso a ' + history.nextMilestone.label} />
        </div>}
        {history.count >= 10 && <p className={styles.completedMilestones}>Diez carreras y las que vienen. Tu pasaporte sigue creciendo.</p>}
        <div className={styles.historyPanel}>
          {history.attended.length ? rows(history.attended) : <div className={styles.passportEmpty}>
            <Flag size={32} aria-hidden="true" />
            <h3>Aquí empieza tu colección.</h3>
            <p>Cuando ACTV confirme tu asistencia personal, esa carrera tendrá un lugar en tu pasaporte.</p>
            <Link data-actv-command="primary" href="/carreras" className={styles.primary}>Elegir mi próxima carrera <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>}
        </div>
      </>}
    </section>
    </RunnerTabPanel>
    <RunnerTabPanel section="folios-anteriores" current={currentSection}>
    <section id="folios-anteriores" className={styles.historyPanel} aria-labelledby="runner-past-title" data-editorial-reveal>
      <div className={styles.sectionHeader}>
        <h2 id="runner-past-title">Otras inscripciones</h2>
      </div>
      {!dashboard && (error ? <div className={styles.empty}><p role="alert">No pudimos cargar el historial.</p>
        <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
      </div> : <p role="status" className={styles.loading}>Cargando el historial…</p>)}
      {dashboard && (previous.length
        ? rows(previous)
        : <div className={styles.empty}><p>No tienes otras inscripciones anteriores.</p></div>)}
      {dashboard && <p className={styles.historyNote}>Los folios de acompañantes y las asistencias sin confirmar permanecen aquí. Solo tu asistencia confirmada suma a tu pasaporte.</p>}
    </section>
    </RunnerTabPanel>
    </div>
  </div>;
}

function RaceRow({ race, today, published, fresh, onShareChange }: {
  race: Registration;
  today: string;
  published: boolean;
  fresh: boolean;
  onShareChange: (slug: string | null) => void;
}) {
  const [action, setAction] = useState<'publish' | 'revoke' | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const path = race.achievement_slug ? achievementPath(race.achievement_slug) : null;
  const upcoming = race.event_date >= today;
  const validUpcoming = upcoming && race.entry_allowed !== false && race.event_status !== 'cancelled' && race.event_status !== 'postponed';
  const pass = fresh && validUpcoming && race.personal && !race.attended && race.entry_allowed === true && race.event_status === 'scheduled' ? race.pass : undefined;

  async function copyFolio() {
    try {
      await navigator.clipboard.writeText(race.folio);
      setCopyMessage('Folio copiado.');
    } catch {
      setCopyMessage('Selecciona el número de folio para copiarlo.');
    }
  }

  function choose(next: typeof action) {
    setError('');
    setAction(next);
  }

  async function applyAction() {
    if (!action || working) return;
    setWorking(true);
    setError('');
    const args = { p_event_id: race.event_id, p_folio: race.folio };


    try {
      if (action === 'publish') {
        const { data: slug, error: publishError } = await supabase.rpc('actv_publish_achievement', args);
        if (publishError || typeof slug !== 'string' || !achievementPath(slug)) {
          throw publishError ?? new Error('Invalid share link');
        }
        onShareChange(slug);
      } else {
        const { data, error: revokeError } = await supabase.rpc('actv_unpublish_achievement', args);
        if (revokeError || data !== true) throw revokeError ?? new Error('Link unavailable');
        onShareChange(null);
      }
      setAction(null);
    } catch {
      setError({
        publish: 'No pudimos crear el enlace. Inténtalo de nuevo.',
        revoke: 'No pudimos desactivar el enlace. Inténtalo de nuevo.',
      }[action]);
    } finally {

      setWorking(false);
    }
  }

  return <li className={styles.race} id={race.personal && race.attended ? 'logro-' + race.event_id : undefined}>
    <div className={styles.raceInformation} data-runner-folio>
      <div className={styles.raceText}>
        <h3>{race.event_name}</h3>
        <p><time dateTime={race.event_date}>{raceDate.format(new Date(race.event_date + 'T12:00:00Z'))}</time></p>
        <p className={styles.raceStatus} data-attended={race.attended}>
          {race.attended && <CheckCircle2 size={15} aria-hidden="true" />}
          {race.attended ? 'Asistencia confirmada' : race.event_status === 'cancelled' ? 'Carrera cancelada' : race.event_status === 'postponed' ? 'Carrera aplazada; revisa la fecha vigente' : race.entry_allowed === false ? 'Inscripción no vigente; consulta al organizador' : upcoming ? 'Inscripción vigente' : 'Asistencia sin confirmar'}
          <span className={styles.ownFolio}>{race.personal ? 'Mi folio' : 'Sin vínculo personal'}</span>
        </p>
        {race.event_notice && <p>{race.event_notice}</p>}
        {pass && <dl className={styles.passFacts}>
          {pass.start_time && <div><dt>Salida</dt><dd>{pass.start_time} h</dd></div>}
          {pass.venue && <div><dt>Sede</dt><dd>{pass.venue}</dd></div>}
          {pass.package && <div><dt>Paquete</dt><dd>{pass.package}</dd></div>}
          {pass.shirt_size && <div><dt>Talla</dt><dd>{pass.shirt_size}</dd></div>}
          {pass.kit_delivered != null && <div><dt>Kit</dt><dd>{pass.kit_delivered ? 'Entregado' : 'Sin entrega registrada'}</dd></div>}
          {pass.pickup_details && <div><dt>Entrega de kit</dt><dd>{pass.pickup_details}</dd></div>}
        </dl>}
        {copyMessage && <p role="status">{copyMessage}</p>}
      </div>
      <p className={styles.raceFolio}>Folio <strong className={styles.folio}>{race.folio}</strong></p>
      {validUpcoming && <div className={styles.folioActions}>
        <button data-actv-command={pass?.qr ? "secondary" : "primary"} type="button" className={styles.secondary} onClick={() => void copyFolio()}>
          <Clipboard size={16} aria-hidden="true" /> Copiar folio
        </button>
        {pass?.qr && <details className={styles.passQr}>
          <summary data-actv-command="primary"><span>Mostrar QR de mi pase</span></summary>
          <div role="img" aria-label={'QR de mi pase para el folio ' + race.folio}><QRCode value={pass.qr} size={220} /></div>
        </details>}
        {published && <Link className={styles.textButton} href={'/carreras/edicion/evento-' + encodeURIComponent(race.event_id)}>
          Salida y entrega de kit <ArrowUpRight size={15} aria-hidden="true" />
        </Link>}
      </div>}

      {race.personal && race.attended && !path && !action && <button data-actv-command="secondary" type="button" className={styles.secondary} onClick={() => choose('publish')}>
        <Share2 size={16} aria-hidden="true" /> Compartir asistencia
      </button>}
    </div>
    {action && <div className={styles.sharePanel}>
      <p>{{
        publish: 'Cualquiera con el enlace podrá ver la carrera, la fecha y que asististe. Puedes desactivarlo después.',
        revoke: 'El enlace dejará de mostrar tu asistencia. Las imágenes descargadas o publicadas fuera de ACTV seguirán allí.',
      }[action]}</p>
      <div className={styles.shareActions}>
        <button data-actv-command="primary" type="button" disabled={working} className={styles.primary} onClick={() => void applyAction()}>
          {working ? 'Guardando…' : { publish: 'Crear enlace público', revoke: 'Desactivar enlace' }[action]}
        </button>
        <button data-actv-command="text" type="button" disabled={working} className={styles.textButton} onClick={() => choose(null)}>Cancelar</button>
      </div>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>}
    {race.personal && race.attended && path && !action && <ShareLinks path={path} eventName={race.event_name} onRevoke={() => choose('revoke')} />}
  </li>;
}

function ShareLinks({ path, eventName, onRevoke }: { path: string; eventName: string; onRevoke: () => void }) {
  const [message, setMessage] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const field = useRef<HTMLInputElement>(null);

  function showCopyField(url: string) {
    setManualUrl(url);
    setMessage('Selecciona y copia el enlace.');
  }

  useEffect(() => {
    if (!manualUrl) return;
    field.current?.focus();
    field.current?.select();
  }, [manualUrl]);

  async function copy() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setManualUrl('');
      setMessage('Enlace copiado.');
    } catch {
      showCopyField(url);
    }
  }

  async function share() {
    if (typeof navigator.share !== 'function') {
      await copy();
      return;
    }
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.share({ title: eventName, text: 'Mi asistencia en ACTV', url });
      setMessage('');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      showCopyField(url);
    }
  }

  return <div className={styles.sharePanel}>
    <p>Tu asistencia tiene un enlace público.</p>
    <div className={styles.shareActions}>
      <button data-actv-command="secondary" type="button" className={styles.secondary} onClick={() => void share()}>
        <Share2 size={16} aria-hidden="true" /> Compartir
      </button>
      <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => void copy()}>
        <Clipboard size={16} aria-hidden="true" /> Copiar enlace
      </button>
      <Link data-actv-nav-item="tabs" href={path} target="_blank" rel="noopener noreferrer" className={styles.textButton}>
        Vista previa <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
      <button data-actv-command="danger" type="button" className={styles.textButton} onClick={onRevoke}>Desactivar enlace</button>
    </div>
    <details className={styles.shareComposer}><summary>Crear imagen para redes</summary><DownloadAchievement slug={path.split('/').pop()!} /></details>
    {message && <p role="status" className={styles.shareNotice}><Check size={15} aria-hidden="true" />{message}</p>}
    {manualUrl && <input readOnly value={manualUrl} ref={field} aria-label="Enlace público del logro" />}
  </div>;
}
