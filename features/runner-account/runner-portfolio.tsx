'use client';

import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ArrowRight, ArrowUpRight, CheckCircle2, Flag, UserPlus, UsersRound, ShieldOff, X, Award } from 'lucide-react';
import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import { runnerCovers } from '@/features/runner-account/profile-cover';
import { DownloadSocialCard, ShareAchievement } from '@/features/runner-account/share-achievement';
import { KudosButton, type NetworkCounts } from '@/features/runner-account/runner-network';
import type { PublicRunnerProfile } from './profile-data';
import styles from './profile.module.css';

type Connection = { own: boolean; ready: boolean; blocked: boolean; blocked_by_me: boolean; following: boolean; liked: string[]; network?: NetworkCounts };

export function RunnerPortfolio({ profile, slug }: { profile: PublicRunnerProfile; slug: string }) {
  const authUser = useRef<string | undefined>(undefined);
  const [session, setSession] = useState<Session | null>();
  const [connection, setConnection] = useState<Connection>();
  const [counts, setCounts] = useState(profile.network ?? {followers: 0, following: 0});
  const [achievements, setAchievements] = useState(profile.achievements);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmBlock, setConfirmBlock] = useState(false);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      if (authUser.current !== current?.user.id) { authUser.current = current?.user.id; setConnection(undefined); }
    });
    return () => subscription.unsubscribe();
  }, []);

  const sessionId = session?.user.id;
  useEffect(() => {
    if (!sessionId) return;
    const request = new AbortController();
    void supabase.rpc('actv_runner_connection', { p_slug: slug }).abortSignal(request.signal).then(({ data, error }) => {
      if (request.signal.aborted) return;
      if (error || !data) setError('No pudimos consultar tus conexiones.');
      else setConnection(data as Connection);
    });
    return () => request.abort();
  }, [sessionId, slug]);

  const active = Boolean(sessionId && connection?.ready && !connection.own && !connection.blocked);
  const own = Boolean(sessionId && connection?.own);
  const races = achievements.filter(race => (race.event_name + ' ' + race.event_date).toLocaleLowerCase('es-MX').includes(query.trim().toLocaleLowerCase('es-MX')));
  const years = [...new Set(achievements.map(race => race.event_date.slice(0,4)))].sort().reverse();
  const totalKudos = achievements.reduce((total, race) => total + (race.kudos ?? 0), 0);

  async function act(kind: 'follow' | 'block') {
    if (!connection) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { data, error: actionError } = kind === 'follow'
        ? await supabase.rpc('actv_runner_follow', { p_slug: slug, p_follow: !connection.following })
        : await supabase.rpc('actv_runner_block', { p_slug: slug, p_block: !connection.blocked_by_me });
      if (actionError || typeof data?.following !== 'boolean') throw Error('Connection unavailable');
      if (kind === 'block' && data.blocked_by_me) setAchievements(value => value.map(race => connection.liked.includes(race.slug) ? {...race,kudos: Math.max(0,(race.kudos ?? 0)-1)} : race));
      setConnection(data as Connection);
      if (data.network) setCounts(data.network);
      setNotice(kind === 'follow' ? (data.following ? 'Ahora sigues a ' + profile.display_name + '.' : 'Dejaste de seguir este perfil.') : (data.blocked_by_me ? 'Interacciones bloqueadas.' : 'Interacciones permitidas.'));
      setConfirmBlock(false);
    } catch { setError('No pudimos actualizar la conexión. Inténtalo de nuevo.'); }
    finally { setBusy(false); }
  }

  return <article className={styles.profile}>
    <header className={styles.cover}>
      <div className={styles.coverPhoto} aria-hidden="true"><Image src={runnerCovers[profile.cover_theme ?? 'salida'].photo.src} alt="" fill priority sizes="(max-width: 1100px) 100vw, 1100px" /></div>
      <div className={styles.coverBody}>
        <div className={styles.identity}>
          <div className={styles.avatar}>
            {profile.photo_jpeg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={'data:image/jpeg;base64,' + profile.photo_jpeg} alt="" />
            ) : <span>{profile.display_name.slice(0,2).toLocaleUpperCase('es-MX')}</span>}
          </div>
          <div className={styles.identityText}>
            <p className={styles.eyebrow}>Comunidad ACTV</p>
            <h1>{profile.display_name}</h1>
            {profile.club_name && <p className={styles.club}><UsersRound size={17} aria-hidden="true"/> {profile.club_name}</p>}
            {profile.bio && <p className={styles.bio}>{profile.bio}</p>}
          </div>
        </div>
        <div className={styles.coverActions}>
          {active ? <button type="button" data-actv-command={connection?.following ? 'secondary' : 'primary'} className={styles.follow} aria-pressed={connection?.following} disabled={busy} onClick={() => void act('follow')}>
            {connection?.following ? <CheckCircle2 size={19} aria-hidden="true"/> : <UserPlus size={19} aria-hidden="true"/>} {connection?.following ? 'Siguiendo' : 'Seguir'}
          </button> : own ? <Link href="/mi-actv#perfil" data-actv-command="secondary" className={styles.follow}>Editar mi perfil <ArrowUpRight size={17} aria-hidden="true"/></Link> :
          session === null || (session && connection && !connection.ready) ? <Link href="/mi-actv" data-actv-command="primary" className={styles.follow}>{session ? 'Activa tu perfil' : 'Únete a ACTV'} <ArrowRight size={18} aria-hidden="true"/></Link> : null}
          <ShareAchievement eventName="" title={'Perfil de ' + profile.display_name + ' · Mi ACTV'} label="Compartir perfil" />
          {sessionId && connection?.ready && !own && (!connection.blocked || connection.blocked_by_me) && <button type="button" className={styles.block} disabled={busy} onClick={() => connection.blocked_by_me ? void act('block') : setConfirmBlock(true)}><ShieldOff size={17} aria-hidden="true"/> {connection.blocked_by_me ? 'Desbloquear interacciones' : 'Bloquear interacciones'}</button>}
        </div>
        {confirmBlock && <div className={styles.confirm} role="group" aria-label="Confirmar bloqueo"><p>Se eliminarán las conexiones y kudos entre ambos perfiles.</p><button type="button" disabled={busy} onClick={() => void act('block')}>Bloquear</button><button type="button" onClick={() => setConfirmBlock(false)}><X size={17} aria-hidden="true"/> Cancelar</button></div>}
        {notice && <p role="status" className={styles.message}>{notice}</p>}
        {error && <p role="alert" className={styles.message}>{error}</p>}
        {connection?.blocked && <p className={styles.message}>Las interacciones entre estos perfiles están bloqueadas.</p>}
        <div className={styles.stats}>
          <div><strong>{achievements.length}</strong><span>Logros compartidos</span></div>
          <div><strong>{counts.followers}</strong><span>Seguidores</span></div>
          <div><strong>{counts.following}</strong><span>Siguiendo</span></div>
        </div>
      </div>
    </header>
    <nav className={styles.profileNav} aria-label="Perfil del corredor"><a href="#historias">Historial</a><a href="#temporadas">Temporadas</a><a href="#metas">Próxima meta</a><a href="#tarjeta">Compartir</a></nav>
    <div className={styles.portfolio}>
      <section className={styles.activity} id="historias" aria-labelledby="profile-activity">
        <div className={styles.activityIntro}><h2 id="profile-activity">Historial de carreras</h2><span><CheckCircle2 size={17} aria-hidden="true"/> Logros confirmados</span></div>
        {achievements.length > 0 && <label className={styles.searchLabel}>Buscar carreras<input className="actv-control" type="search" placeholder="Nombre o año" value={query} onChange={event => setQuery(event.target.value)}/></label>}
        {races.length ? <ol className={styles.timeline}>
          {races.map(race => <li key={race.slug}>
            <div className={styles.raceMark}><Flag size={25} aria-hidden="true"/><span>{race.event_date.slice(0,4)}</span></div>
            <div className={styles.raceInfo}><time dateTime={race.event_date}>{raceDate(race.event_date)}</time><h3>{race.event_name}</h3><p><CheckCircle2 size={15} aria-hidden="true"/> Asistencia confirmada</p></div>
            <div className={styles.raceActions}>
              <KudosButton slug={slug} achievement={race.slug} count={race.kudos ?? 0} enabled={active} liked={Boolean(connection?.liked.includes(race.slug))} onChange={(count, liked) => {
                setAchievements(items => items.map(item => item.slug === race.slug ? {...item,kudos:count} : item));
                setConnection(value => value && ({...value, liked: liked ? [...new Set([...value.liked,race.slug])] : value.liked.filter(item => item!==race.slug)}));
              }}/>
              <Link href={'/logros/' + race.slug}>Ver logro <ArrowUpRight size={16} aria-hidden="true"/></Link>
            </div>
          </li>)}
        </ol> : <p className={styles.empty}>{achievements.length ? 'No hay carreras que coincidan con tu búsqueda.' : 'Aún no hay logros visibles en este perfil.'}</p>}
        <Link className={styles.officialResults} href="/eventos#resultados">Consultar resultados oficiales <ArrowUpRight size={16} aria-hidden="true"/></Link>
      </section>
      <aside className={styles.sidebar}>
        <section className={styles.seasons} id="temporadas" aria-labelledby="season-title">
          <Award size={25} aria-hidden="true"/><h2 id="season-title">Temporadas</h2>
          {years.length ? <><dl><div><dt>Kudos recibidos</dt><dd>{totalKudos}</dd></div><div><dt>Temporadas compartidas</dt><dd>{years.length}</dd></div></dl><ul>{years.map(year => <li key={year}><button type="button" aria-pressed={query === year} onClick={() => {setQuery(query === year ? '' : year); document.getElementById('historias')?.scrollIntoView();}}><span>{year}</span><strong>{achievements.filter(race => race.event_date.startsWith(year)).length} logros</strong><ArrowRight size={16} aria-hidden="true"/></button></li>)}</ul></> : <p>Las temporadas aparecerán al compartir logros.</p>}
        </section>
        <section className={styles.goal} id="metas" aria-labelledby="goal-title"><Flag size={25} aria-hidden="true"/><h2 id="goal-title">Próxima meta</h2><p>{profile.next_goal || 'Aún no hay una meta compartida.'}</p><Link href="/carreras">Explorar carreras <ArrowRight size={16} aria-hidden="true"/></Link></section>
        <section className={styles.profileShare} id="tarjeta" aria-labelledby="card-title"><Award size={25} aria-hidden="true"/><h2 id="card-title">Mi tarjeta ACTV</h2><details className={styles.socialCard}><summary>Crear imagen para redes</summary><DownloadSocialCard slug={slug} profile /></details></section>
        {!own && <section className={styles.invitation}><h2>Tu propia historia empieza aquí.</h2><p>Reúne tus asistencias y comparte tus próximas metas.</p><Link href="/mi-actv" data-actv-command="secondary">Mi ACTV <ArrowRight size={19} aria-hidden="true"/></Link></section>}
      </aside>
    </div>
  </article>;
}
