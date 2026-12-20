'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Heart, Search, UsersRound, CheckCircle2, UserRound, RefreshCw, Flag } from 'lucide-react';
import Link from '@/shared/ui/RouteLink';
import Image from 'next/image';
import { supabase } from '@/shared/supabase/client';
import { raceDate } from '@/shared/ui/race-date';
import { ShareAchievement } from './share-achievement';
import { raceArchive, storyHref } from '@/features/race-discovery/wordpress-content';
import styles from './runner-network.module.css';

export type NetworkCounts = { followers: number; following: number };
export type NetworkPerson = { slug: string; display_name: string; club_name: string; photo_jpeg?: string | null; following?: boolean };
type FeedItem = NetworkPerson & { achievement_slug: string; event_name: string; event_date: string; kudos: number; liked: boolean };
type Community = { ready: boolean; network: NetworkCounts; people: NetworkPerson[]; following: NetworkPerson[]; followers: NetworkPerson[]; blocked: NetworkPerson[]; feed: FeedItem[] };

export function RunnerAvatar({ person, size = 'normal' }: { person: Pick<NetworkPerson, 'display_name' | 'photo_jpeg'>; size?: 'normal' | 'small' }) {
  return <span className={styles.avatar} data-size={size} aria-hidden="true">
    {person.photo_jpeg ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={'data:image/jpeg;base64,' + person.photo_jpeg} alt="" loading="lazy" />
    ) : <span>{person.display_name.trim().slice(0, 2).toLocaleUpperCase('es-MX') || <UserRound size={20}/>}</span>}
  </span>;
}

export function KudosButton({ slug, achievement, count, liked, enabled, onChange }: {
  slug: string; achievement: string; count: number; liked: boolean; enabled: boolean;
  onChange?: (count: number, liked: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      const { data, error: actionError } = await supabase.rpc('actv_runner_kudos', { p_slug: slug, p_achievement: achievement, p_liked: !liked });
      if (actionError || typeof data?.count !== 'number') throw Error('No pudimos actualizar tu reconocimiento.');
      onChange?.(data.count, data.liked);
    } catch { setError('Intenta de nuevo.'); }
    finally { setBusy(false); }
  }
  return <div className={styles.kudosControl}>
    {enabled ? <button className={styles.kudosButton} type="button" aria-pressed={liked} aria-label={liked ? 'Retirar kudos' : 'Dar kudos'} disabled={busy} onClick={() => void toggle()}>
      <Heart size={19} aria-hidden="true" fill={liked ? 'currentColor' : 'none'} /> <span>{count} kudos</span>
    </button> : <span className={styles.kudosStatic}><Heart size={17} aria-hidden="true" /> {count} kudos</span>}
    {error && <span role="alert" className={styles.failure}>{error}</span>}
  </div>;
}

export type CommunityView = 'feed' | 'people' | 'connections' | 'clubs';

export function RunnerCommunity({ refresh, onCounts, view, setView }: { refresh: number; onCounts: (counts: NetworkCounts) => void; view: CommunityView; setView: (view: CommunityView) => void }) {
  const [community, setCommunity] = useState<Community>();
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [working, setWorking] = useState<string>();
  const [note, setNote] = useState('');
  const [clubFilter, setClubFilter] = useState('');
  const [clubName, setClubName] = useState('');
  const [clubSearch, setClubSearch] = useState('');
  const [clubItems, setClubItems] = useState<FeedItem[]>();
  const [clubError, setClubError] = useState(false);
  const clubs = [...new Set(community?.feed.map(item => item.club_name).filter(Boolean) ?? [])].sort((a,b) => a.localeCompare(b, 'es-MX'));
  const feed = community?.feed.filter(item => !clubFilter || item.club_name === clubFilter) ?? [];
  const discoverClubs = [...new Set(community?.people.map(person => person.club_name).filter(Boolean) ?? [])].sort((a,b) => a.localeCompare(b, 'es-MX'));

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error: loadError } = await supabase.rpc('actv_runner_community', { p_query: submitted }).abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (loadError || !data || !Array.isArray(data.feed) || !Array.isArray(data.people) || !Array.isArray(data.following) || !Array.isArray(data.followers) || !Array.isArray(data.blocked)) throw Error('Community unavailable');
        const value = data as Community;
        setCommunity(value);
        onCounts(value.network);
        setError('');
      } catch { if (!request.signal.aborted) setError('No pudimos actualizar tu comunidad.'); }
    })();
    return () => request.abort();
  }, [refresh, submitted, retry, onCounts]);

  useEffect(() => {
    if (view !== 'clubs' || !clubName || !community?.ready) return;
    const request = new AbortController();
    void supabase.rpc('actv_runner_club_feed', {p_club: clubName}).abortSignal(request.signal).then(({data, error}) => {
      if (request.signal.aborted) return;
      if (error || !Array.isArray(data)) setClubError(true);
      else {setClubItems(data as FeedItem[]); setClubError(false);}
    });
    return () => request.abort();
  }, [view, clubName, community?.ready, refresh, retry]);

  function chooseClub(name: string) {
    setClubName(name.trim());
    setClubSearch(name);
    setClubItems(undefined);
    setClubError(false);
    setRetry(value => value + 1);
    setView('clubs');
  }

  function feedCard(item: FeedItem, club = false) {
    return <article className={styles.feedCard} key={item.achievement_slug}>
      <header><RunnerAvatar person={item}/><div><Link href={'/corredores/' + item.slug}>{item.display_name}</Link><p>{item.club_name || 'Corredor ACTV'} · {raceDate(item.event_date)}</p></div></header>
      <div className={styles.resultCard}><span><CheckCircle2 size={16} aria-hidden="true"/> Asistencia confirmada</span><div className={styles.resultTitle}><Flag size={36} aria-hidden="true"/><h3>{item.event_name}</h3></div><Link href={'/logros/' + item.achievement_slug}>Ver logro <ArrowUpRight size={16} aria-hidden="true"/></Link></div>
      <div className={styles.feedActions}><KudosButton slug={item.slug} achievement={item.achievement_slug} count={item.kudos} liked={item.liked} enabled onChange={(count, liked) => {
        const update = (items: FeedItem[]) => items.map(r => r.achievement_slug === item.achievement_slug ? {...r, kudos: count, liked} : r);
        setCommunity(value => value && ({ ...value, feed: update(value.feed) }));
        if (club) setClubItems(value => value && update(value));
      }}/><ShareAchievement eventName={item.event_name} title={item.display_name + ' · ' + item.event_name} href={'/logros/' + item.achievement_slug} label="Compartir"/></div>
    </article>;
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(query.trim());
  }

  async function toggleFollow(person: NetworkPerson, following: boolean) {
    setWorking(person.slug);
    setNote('');
    try {
      const { data, error: followError } = await supabase.rpc('actv_runner_follow', { p_slug: person.slug, p_follow: !following });
      if (followError || typeof data?.following !== 'boolean') throw Error('Follow unavailable');
      setNote(data.following ? 'Ahora sigues a ' + person.display_name + '.' : 'Dejaste de seguir a ' + person.display_name + '.');
      setRetry(n => n + 1);
    } catch { setNote('No pudimos actualizar la conexión. Inténtalo de nuevo.'); }
    finally { setWorking(undefined); }
  }

  return <section id="comunidad" className={styles.community} aria-labelledby="community-title">
    <div className={styles.sectionHeading}><div><h2 id="community-title">Comunidad</h2><p>Las últimas carreras y los logros de quienes sigues.</p></div><button type="button" aria-label="Actualizar comunidad" className={styles.textButton} onClick={() => setRetry(n => n + 1)}><RefreshCw size={18} aria-hidden="true"/></button></div>
    {!community && !error && <p role="status" className={styles.empty}>Cargando comunidad…</p>}
    {error && <p role="alert" className={styles.empty}>{error} <button type="button" className={styles.textButton} onClick={() => setRetry(n => n + 1)}><RefreshCw size={15} aria-hidden="true"/> Reintentar</button></p>}
    {community && !community.ready && <div className={styles.empty}><h3>Tu comunidad empieza con tu perfil.</h3><p>Activa tu perfil compartible para seguir corredores y celebrar sus carreras.</p><a href="#perfil" data-actv-command="secondary" className={styles.action}>Ir a mi perfil <ArrowRight size={17} aria-hidden="true"/></a></div>}
    {community?.ready && <>
      <div className={styles.tabs} aria-label="Actividad de comunidad">
        <button type="button" aria-pressed={view === 'feed'} onClick={() => setView('feed')}>Mi comunidad</button>
        <button type="button" aria-pressed={view === 'people'} onClick={() => setView('people')}>Explorar</button>
        <button type="button" aria-pressed={view === 'clubs'} onClick={() => setView('clubs')}>Clubes</button>
        <button type="button" aria-pressed={view === 'connections'} onClick={() => setView('connections')}>Conexiones</button>
      </div>
      {note && <p role="status" className={styles.notice}>{note}</p>}
      {view === 'feed' && <div className={styles.feed}>
        {clubs.length > 0 && <label className={styles.feedFilter}>Filtrar por club<select className="actv-control" value={clubFilter} onChange={event => setClubFilter(event.target.value)}><option value="">Todos los clubes</option>{clubs.map(club => <option key={club}>{club}</option>)}{clubFilter && !clubs.includes(clubFilter) && <option>{clubFilter}</option>}</select></label>}
        {feed.length ? feed.map(item => feedCard(item)) : clubFilter ? <div className={styles.empty}><p>No hay logros recientes de este club.</p><button type="button" className={styles.textButton} onClick={() => setClubFilter('')}>Ver todos los clubes</button></div> : <div className={styles.empty}><UsersRound size={34} aria-hidden="true"/><h3>Encuentra tu equipo.</h3><p>Los logros que compartan las personas que sigues aparecerán aquí.</p><button type="button" data-actv-command="primary" className={styles.action} onClick={() => setView('people')}>Descubrir corredores <ArrowRight size={17} aria-hidden="true"/></button></div>}
        <aside className={styles.recaps} aria-labelledby="community-recaps">
          <div><h3 id="community-recaps">Crónicas ACTV</h3><Link href="/eventos#cronicas">Ver todas <ArrowUpRight size={16} aria-hidden="true"/></Link></div>
          {raceArchive.slice(0,2).map(story => <Link key={story.path} className={styles.recapLink} href={storyHref(story.path)}>
            <Image src={story.image} alt={story.alt} width={120} height={86} sizes="120px"/><span><time dateTime={story.date}>{raceDate(story.date)}</time><strong>{story.title}</strong></span><ArrowUpRight size={18} aria-hidden="true"/>
          </Link>)}
        </aside>
      </div>}
      {view === 'clubs' && <div className={styles.feed}>
        <form className={styles.clubDiscovery} onSubmit={event => {event.preventDefault(); chooseClub(clubSearch);}}>
          <h3>Actividad por club</h3><p className={styles.notice}>Logros compartidos por corredores que indican el mismo club en su perfil público.</p>
          <label className={styles.feedFilter} htmlFor="club-search">Nombre del club</label><div className={styles.search}><input id="club-search" className="actv-control" value={clubSearch} onChange={event => setClubSearch(event.target.value)} maxLength={80} required/><button type="submit" aria-label="Ver actividad del club"><Search size={19} aria-hidden="true"/></button></div>
          <div>{[...new Set([...clubs,...discoverClubs])].map(club => <button type="button" key={club} aria-pressed={clubName === club} onClick={() => chooseClub(club)}>{club}</button>)}</div>
          <Link href="/clubs">Directorio de clubes <ArrowUpRight size={16} aria-hidden="true"/></Link>
        </form>
        {clubName && <h3 className={styles.clubFeedTitle}>{clubName}</h3>}
        {clubName && !clubItems && !clubError && <p role="status">Cargando actividad…</p>}
        {clubError && <p role="alert" className={styles.notice}>No pudimos cargar la actividad. <button type="button" className={styles.textButton} onClick={() => setRetry(value => value+1)}>Reintentar</button></p>}
        {clubItems?.length ? clubItems.map(item => feedCard(item,true)) : clubItems && <p className={styles.empty}>Todavía no hay logros compartidos de este club.</p>}
      </div>}
      {view === 'connections' && <div className={styles.connections}>
        <h3>Siguiendo · {community.network.following}</h3>
        {community.following.map(person => <div className={styles.person} key={person.slug}><Link href={'/corredores/' + person.slug}><RunnerAvatar person={person} size="small"/><span>{person.display_name}</span></Link><button type="button" className={styles.smallButton} disabled={working === person.slug} onClick={() => void toggleFollow(person,true)}>Dejar de seguir</button></div>)}
        {!community.following.length && <p className={styles.notice}>Todavía no sigues a nadie.</p>}
        {community.network.following > community.following.length && <p className={styles.notice}>Se muestran las primeras {community.following.length} conexiones.</p>}
        <h3>Seguidores · {community.network.followers}</h3>
        {community.followers.map(person => <div className={styles.person} key={person.slug}><Link href={'/corredores/' + person.slug}><RunnerAvatar person={person} size="small"/><span>{person.display_name}</span></Link><button type="button" className={styles.smallButton} aria-label={(person.following ? "Dejar de seguir a " : "Seguir a ") + person.display_name} aria-pressed={Boolean(person.following)} disabled={working === person.slug} onClick={() => void toggleFollow(person,Boolean(person.following))}>{person.following ? 'Siguiendo' : 'Seguir'}</button></div>)}
        {!community.followers.length && <p className={styles.notice}>Todavía no tienes seguidores.</p>}
        {community.network.followers > community.followers.length && <p className={styles.notice}>Se muestran los primeros {community.followers.length} seguidores.</p>}
        {community.blocked.length > 0 && <><h3>Interacciones bloqueadas</h3>{community.blocked.map(person => <div className={styles.person} key={person.slug}><span>{person.display_name}</span><Link href={'/corredores/' + person.slug}>Gestionar bloqueo</Link></div>)}</>}
      </div>}
      {view === 'people' && <div className={styles.directory}>
        <form onSubmit={search} className={styles.search}><label className="sr-only" htmlFor="runner-search">Buscar por nombre o club</label><input id="runner-search" className="actv-control" placeholder="Nombre o club" value={query} maxLength={80} onChange={event => setQuery(event.target.value)}/><button type="submit" aria-label="Buscar corredores"><Search size={19} aria-hidden="true"/></button></form>
        {discoverClubs.length > 0 && <div className={styles.clubDiscovery}><h3>Explora por club</h3><div>{discoverClubs.map(club => <button type="button" key={club} aria-pressed={submitted === club} onClick={() => { setQuery(club); setSubmitted(club); }}><UsersRound size={15} aria-hidden="true"/>{club}</button>)}</div><Link href="/clubs">Directorio de clubes <ArrowUpRight size={16} aria-hidden="true"/></Link>{submitted && discoverClubs.includes(submitted) && <button type="button" className={styles.textButton} onClick={() => chooseClub(submitted)}>Ver actividad de {submitted}</button>}</div>}
        {submitted && <button className={styles.textButton} type="button" onClick={() => {setQuery(''); setSubmitted('');}}>Quitar filtro</button>}
        {community.people.length ? community.people.map(person => <div className={styles.person} key={person.slug}><Link href={'/corredores/' + person.slug}><RunnerAvatar person={person}/><span><strong>{person.display_name}</strong><small>{person.club_name || 'Corredor ACTV'}</small></span></Link><button type="button" className={styles.smallButton} aria-label={(person.following ? "Dejar de seguir a " : "Seguir a ") + person.display_name} aria-pressed={Boolean(person.following)} disabled={working === person.slug} onClick={() => void toggleFollow(person,Boolean(person.following))}>{person.following ? 'Siguiendo' : 'Seguir'}</button></div>) : <p className={styles.empty}>No encontramos perfiles disponibles. Prueba otro nombre o club.</p>}
      </div>}
    </>}
  </section>;
}
