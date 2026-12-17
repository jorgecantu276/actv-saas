'use client';

import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import Link from 'next/link';
import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, CheckCircle2, Clipboard,
  Flag, LogOut, RefreshCw, Share2, Ticket,
} from 'lucide-react';
import { AccountEntry } from '@/app/_pagos/account-entry';
import { supabase } from '@/lib/supabase';
import { attendanceMilestones, runnerHistory, type Registration } from './runner-history';
import { actvDisplay } from '@/app/_pagos/public-type';
import { CustomerTabs } from '@/app/_pagos/customer-tabs';
import { ActvMasthead } from '@/app/_pagos/actv-masthead';
import { RacePhoto } from '@/app/_pagos/race-art';
import { actvPhotography } from '@/app/_pagos/race-photography';
import { RacePhotoSequence } from '@/app/_pagos/race-photo-sequence';
import journey from '../_pagos/race-journey.module.css';
import styles from './runner-space.module.css';
import ParticipantLinkRedeemer, { ParticipantInvitationInbox } from './participant-link';
import { PendingOrders } from './pending-orders';

type RunnerDashboard = { registrations: Registration[] };
type PublishedRace = { eventId: string; slug: string; imageUrl?: string | null };

const raceDate = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const localDay = new Intl.DateTimeFormat('sv-SE', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Matamoros',
});
function achievementPath(slug: string) {
  return /^[A-Za-z0-9_-]{1,200}$/.test(slug) ? '/logros/' + encodeURIComponent(slug) : null;
}

export default function RunnerSpace({ liveMode, recoverOrders, publishedRaces }: {
  liveMode: boolean; recoverOrders: boolean; publishedRaces: PublishedRace[];
}) {
  const [session, setSession] = useState<Session | null>();
  const [linkFailed, setLinkFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const url = new URL(window.location.href);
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

  if (session === null) return <AccountEntry audience="runner" returnPath={recoverOrders ? '/mi-actv?pedidos=1' : '/mi-actv'} linkFailed={linkFailed} />;

  return <div data-actv-motion data-actv-december data-actv-customer className={actvDisplay.variable + ' ' + styles.site}>
    <ActvMasthead suite="Mi ACTV" skipTo="contenido-corredor"
        actions={<nav aria-label="Mi ACTV">
          <Link data-actv-nav-item="tabs" href="/carreras" className={styles.racesLink}>Ver carreras <ArrowUpRight size={15} aria-hidden="true" /></Link>
          {session && <button data-actv-command="text" type="button" className={styles.signOut} disabled={signingOut} onClick={() => void signOut()}>
            <LogOut size={17} aria-hidden="true" /><span>{signingOut ? 'Cerrando…' : 'Cerrar sesión'}</span>
          </button>}
        </nav>} />
    <main id="contenido-corredor" tabIndex={-1} className={styles.shell} data-actv-entry>
      {message && <p role="alert" className={styles.error}>{message}</p>}
      {session === undefined
        ? <p role="status" className={styles.loading}>Cargando Mi ACTV…</p>
        : <RunnerHistory key={session.user.id + ':' + (session.user.email ?? '')} email={session.user.email} liveMode={liveMode}
            recoverOrders={recoverOrders} publishedRaces={publishedRaces} />}
    </main>
    <CustomerTabs active={recoverOrders ? '/mi-actv?pedidos=1' : '/mi-actv'} placement="dock" />
  </div>;
}

function RunnerHistory({ email, liveMode, recoverOrders, publishedRaces }: {
  email?: string; liveMode: boolean; recoverOrders: boolean; publishedRaces: PublishedRace[];
}) {
  const [dashboard, setDashboard] = useState<RunnerDashboard>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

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
      }
    })();
    return () => request.abort();
  }, [refresh]);

  const retry = () => {
    setError(false);
    setRefresh((value) => value + 1);
  };
  const registrations = dashboard?.registrations ?? [];

  const history = runnerHistory(registrations, today);
  const { upcoming, otherPast } = history;
  const changed = otherPast.filter(race => race.event_date >= today && (race.event_status === 'cancelled' || race.entry_allowed === false));
  const previous = otherPast.filter(race => !changed.includes(race));
  const nextRace = upcoming.find(race => race.personal) ?? upcoming[0];
  const nextPublishedRace = publishedRaces.find(race => race.eventId === nextRace?.event_id);

  function rows(items: Registration[]) {
    return <ul className={`${styles.raceList} actv-reveal`}>
      {items.map((item) => <RaceRow key={item.event_id + ':' + item.folio} race={item} today={today}
        onShareChange={(slug) => {
          setDashboard((current) => current && ({
            ...current,
            registrations: current.registrations.map((race) => race.event_id === item.event_id && race.folio === item.folio
              ? { ...race, achievement_slug: slug } : race),
          }));
        }} />)}
    </ul>;
  }

  return <div className={styles.history}>
    <header data-window-heading data-compact="true" className={journey.photoContext + ' ' + styles.runnerBanner}>
      <div>
        <h1 className={styles.runnerTitle}>Mis inscripciones</h1>
        {email && <p className={styles.runnerEmail}>{email}</p>}
      </div>
      <RacePhoto fallback={actvPhotography.roadRunners} className={journey.contextPhoto} sizes="(max-width: 620px) 36vw, 39vw" />
    </header>
    <ParticipantLinkRedeemer onLinked={retry}/>
    <nav className={styles.sectionNav} aria-label="Secciones de Mi ACTV">
      <a data-actv-nav-item="tabs" href="#inscripciones">Mis folios</a>
      <Link data-actv-nav-item="tabs" href={recoverOrders ? '#pedidos' : '/mi-actv?pedidos=1#pedidos'}>Pedidos</Link>
      <a data-actv-nav-item="tabs" href="#invitaciones">Invitaciones</a>
      <a data-actv-nav-item="tabs" href="#pasaporte">Mi pasaporte</a>
      <a data-actv-nav-item="tabs" href="#folios-anteriores">Historial</a>
    </nav>
    <div className={styles.runnerDashboard}>
    {dashboard && <aside className={styles.raceOverview} aria-labelledby="next-runner-event">
      <RacePhoto src={nextPublishedRace?.imageUrl} fallback={actvPhotography.contas} decorative
        className={styles.overviewPhoto} sizes="(max-width: 780px) 90vw, 320px" />
      <div className={styles.overviewBody}>
        <h2 id="next-runner-event"><CalendarDays aria-hidden="true" size={18} /> Próxima carrera</h2>
        {nextRace ? <>
          <h3>{nextRace.event_name}</h3>
          <time dateTime={nextRace.event_date}>{raceDate.format(new Date(nextRace.event_date + 'T12:00:00Z'))}</time>
          <div className={styles.overviewFolio}><Ticket size={18} aria-hidden="true" /> Folio <strong>{nextRace.folio}</strong></div>
          <a data-actv-command="primary" href="#inscripciones" className={styles.primary}>
            Ver mis folios <ArrowRight size={17} aria-hidden="true" />
          </a>
          {nextPublishedRace && <Link data-actv-nav-item="tabs"
            href={'/carreras/' + encodeURIComponent(nextPublishedRace.slug) + '#informacion-carrera'}>
            Ver salida y entrega de kit <ArrowUpRight size={16} aria-hidden="true" />
          </Link>}
        </> : <>
          <p>Aún no tienes una carrera próxima.</p>
          <Link data-actv-command="primary" href="/carreras" className={styles.primary}>
            Explorar carreras <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </>}
      </div>
    </aside>}
    <div className={styles.runnerRecords}>
    <section id="inscripciones" className={`${styles.historyPanel} ${styles.ticketPanel}`} aria-labelledby="runner-history-title">
      <div className={styles.sectionHeader} data-photo-header>
        <h2 id="runner-history-title">Mis próximos folios</h2>
        <RacePhoto fallback={actvPhotography.startingLine} decorative className={styles.sectionPhoto} sizes="112px" />
      </div>
      {changed.length > 0 && <div className={styles.changedRaces}>
        <h3>Cambios en tus inscripciones</h3>
        {rows(changed)}
      </div>}
      {!dashboard && (error
        ? <div className={styles.empty}>
          <p role="alert">No pudimos cargar tus folios.</p>
          <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
        </div>
        : <p role="status" className={styles.loading}>Cargando tus folios…</p>)}
      {dashboard && error && <div className={styles.stale}>
        <p role="alert">No pudimos actualizar tus folios.</p>
        <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Volver a intentar <RefreshCw size={16} aria-hidden="true" /></button>
      </div>}
      {dashboard && upcoming.length > 0 && <p className={styles.ticketLabel}>Pase de corredor</p>}
      {dashboard && (upcoming.length > 0
        ? rows(upcoming)
        : <div className={styles.empty}>
          <p>No tienes inscripciones próximas con este correo.</p>
          <Link data-actv-nav-item="tabs" href="/carreras" className={styles.textButton}>Encontrar una carrera <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>)}
      {dashboard && <details className={styles.help}>
        <summary data-actv-disclosure>¿Falta un folio que compraste?</summary>
        <p>Consulta tus pedidos pendientes. Si compraste con otro correo, inicia sesión con el correo del pedido.</p>
        <p>Si alguien compró tu inscripción, revisa si te envió una <a data-actv-nav-item="tabs" href="#invitaciones" className={styles.textButton}>invitación</a>.</p>
        <button data-actv-command="text" type="button" className={styles.textButton} onClick={retry}>Actualizar mis folios</button>
      </details>}
    </section>
    <PendingOrders liveMode={liveMode} requested={recoverOrders} refresh={refresh} />
    <ParticipantInvitationInbox onLinked={retry}/>
    <section id="pasaporte" className={styles.passportSection} aria-labelledby="passport-title">
      <div className={styles.passportHeading}>
        <h2 id="passport-title">Mi pasaporte de carreras</h2>
      </div>
      {!dashboard && <p role="status" className={styles.loading}>{error ? 'Tu pasaporte no está disponible. Vuelve a intentar arriba.' : 'Abriendo tu pasaporte…'}</p>}
      {dashboard && <>
        <div className={styles.passportHero}>
          <div className={`${styles.passportCount} actv-reveal`}>
            <svg className={styles.track} viewBox="0 0 360 280" fill="none" aria-hidden="true">
              <path d="M-40 235H215a91 91 0 0 0 0-182H140a55 55 0 0 0 0 110h260M-40 252H215a108 108 0 0 0 0-216H140a72 72 0 0 0 0 144h260" />
            </svg>
            <p className={styles.passportLabel}><Flag size={15} aria-hidden="true" /> Asistencias confirmadas</p>
            <p className={styles.bigCount}>{String(history.count).padStart(2, '0')}</p>
          </div>
          <RacePhoto fallback={actvPhotography.podium} className={styles.passportPhoto} sizes="(max-width: 620px) 90vw, 520px" />
        </div>
        <p className={styles.passportIntro}>Consulta tus asistencias y comparte las carreras que corriste.</p>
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
          <p>{history.count === 0 ? 'Tu primer sello te espera.' : 'Tu siguiente historia ya está más cerca.'} <strong>{history.count} de {history.nextMilestone.count} asistencias</strong></p>
          <progress value={history.count} max={history.nextMilestone.count} aria-label={'Progreso a ' + history.nextMilestone.label} />
        </div>}
        {history.count >= 10 && <p className={styles.completedMilestones}>Diez carreras y las que vienen. Tu pasaporte sigue creciendo.</p>}
        <div className={styles.historyPanel}>
          {history.attended.length ? rows(history.attended) : <div className={styles.passportEmpty}>
            <Flag size={32} aria-hidden="true" />
            <h3>Aquí empieza tu colección.</h3>
            <p>Cuando marques tu folio y el organizador confirme tu asistencia, esa carrera tendrá un lugar en tu pasaporte.</p>
            <Link data-actv-command="primary" href="/carreras" className={styles.primary}>Elegir mi próxima carrera <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>}
        </div>
      </>}
    </section>
    <section id="folios-anteriores" className={styles.historyPanel} aria-labelledby="runner-past-title">
      <div className={styles.sectionHeader} data-photo-header>
        <h2 id="runner-past-title">Otras inscripciones</h2>
        <RacePhoto fallback={actvPhotography.norteno} decorative className={styles.sectionPhoto} sizes="112px" />
      </div>
      {!dashboard && <p className={styles.loading}>{error ? 'No pudimos cargar el historial.' : 'Cargando el historial…'}</p>}
      {dashboard && (previous.length
        ? rows(previous)
        : <div className={styles.empty}><p>No tienes otras inscripciones anteriores.</p></div>)}
      {dashboard && <p className={styles.historyNote}>Los folios de acompañantes y las asistencias sin confirmar permanecen aquí. Solo tu asistencia confirmada suma a tu pasaporte.</p>}
    </section>
    </div>
    </div>
    <RacePhotoSequence id="runner-photo-moments" title="Momentos de la comunidad ACTV"
      order={['course', 'podium']} />
  </div>;
}

function RaceRow({ race, today, onShareChange }: {
  race: Registration;
  today: string;
  onShareChange: (slug: string | null) => void;
}) {
  const [action, setAction] = useState<'publish' | 'revoke' | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const path = race.achievement_slug ? achievementPath(race.achievement_slug) : null;
  const upcoming = race.event_date >= today;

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

  return <li className={styles.race}>
    <div className={styles.raceInformation}>
      <div className={styles.raceText}>
        <h3>{race.event_name}</h3>
        <p><time dateTime={race.event_date}>{raceDate.format(new Date(race.event_date + 'T12:00:00Z'))}</time>
          <span aria-hidden="true"> · </span><span>Folio <strong className={styles.folio}>{race.folio}</strong></span></p>
        <p className={styles.raceStatus} data-attended={race.attended}>
          {race.attended && <CheckCircle2 size={15} aria-hidden="true" />}
          {race.attended ? 'Asistencia confirmada' : race.event_status === 'cancelled' ? 'Carrera cancelada' : race.entry_allowed === false ? 'Inscripción no vigente; consulta al organizador' : race.event_status === 'postponed' ? 'Carrera aplazada; revisa la fecha vigente' : upcoming ? 'Inscripción vigente' : 'Asistencia sin confirmar'}
          {race.personal && <span className={styles.ownFolio}>Mi folio</span>}
        </p>
        {race.event_notice && <p>{race.event_notice}</p>}
        {copyMessage && <p role="status">{copyMessage}</p>}
      </div>
      {upcoming && race.entry_allowed !== false && race.event_status !== 'cancelled' && <button data-actv-command="secondary" type="button" className={styles.secondary} onClick={() => void copyFolio()}>
        <Clipboard size={16} aria-hidden="true" /> Copiar folio
      </button>}

      {race.personal && race.attended && !path && !action && <button data-actv-command="secondary" type="button" className={styles.secondary} onClick={() => choose('publish')}>
        <Share2 size={16} aria-hidden="true" /> Compartir asistencia
      </button>}
    </div>
    {action && <div className={styles.sharePanel}>
      <p>{{
        publish: 'Cualquiera con el enlace podrá ver la carrera, la fecha y que asististe. Puedes desactivarlo después.',
        revoke: 'El enlace dejará de mostrar tu asistencia aunque alguien ya lo haya guardado.',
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
        Ver página pública <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
      <button data-actv-command="danger" type="button" className={styles.textButton} onClick={onRevoke}>Desactivar enlace</button>
    </div>
    {message && <p role="status" className={styles.shareNotice}><Check size={15} aria-hidden="true" />{message}</p>}
    {manualUrl && <input readOnly value={manualUrl} ref={field} aria-label="Enlace público del logro" />}
  </div>;
}
