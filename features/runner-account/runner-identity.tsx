'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, CheckCircle2, LockKeyhole, Pencil, Share2 } from 'lucide-react';
import Link from '@/shared/ui/RouteLink';
import { supabase } from '@/shared/supabase/client';
import { ProfilePhoto } from './profile-photo';
import styles from './runner-space.module.css';
import { runnerCovers, type CoverTheme } from './profile-cover';
import Image from 'next/image';

type Identity = {
  display_name: string;
  bio: string;
  slug: string | null;
  share_achievements: boolean;
  share_photo: boolean;
  club_name: string;
  next_goal: string;
  discoverable: boolean;
  cover_theme: CoverTheme;
};

const empty: Identity = { display_name: '', bio: '', slug: null, share_achievements: false, share_photo: false, club_name: '', next_goal: '', discoverable: false, cover_theme: 'salida' };
const validSlug = (slug: string | null) => typeof slug === 'string' && /^[a-f0-9]{32}$/.test(slug);

async function encodePhoto(userId: string) {
  const { data, error } = await supabase.storage.from('actv-runner-photos').download(userId + '/profile.jpg');
  if (error || !data) throw new Error('Agrega una foto a tu perfil antes de incluirla en el enlace público.');
  const encoded = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(data);
  });
  if (!encoded || encoded.length > 400000) throw new Error('Actualiza tu foto de perfil e inténtalo de nuevo.');
  return encoded;
}

export function RunnerIdentity({ userId, email, counts, onSaved, onCover, onConnections }: { userId: string; email?: string; counts: { followers: number; following: number }; onSaved: () => void; onCover: (theme: CoverTheme) => void; onConnections: () => void }) {
  const [identity, setIdentity] = useState<Identity>(empty);
  const [draft, setDraft] = useState<Identity>(empty);
  const [publish, setPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void supabase.rpc('actv_my_runner_profile').then(({ data, error }) => {
      if (!active) return;
      if (error) setLoadFailed(true);
      else {
        const value = data as Identity | null;
        if (value?.display_name) { setIdentity({ ...empty, ...value }); onCover(value.cover_theme || 'salida'); }
      }
      setLoading(false);
    }, () => { if (active) { setLoading(false); setLoadFailed(true); } });
    return () => { active = false; };
  }, [reload, onCover]);

  function edit() {
    setDraft(identity);
    setPublish(validSlug(identity.slug));
    setError('');
    setNotice('');
    setEditing(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const photo = publish && draft.share_photo ? await encodePhoto(userId) : null;
      const { data, error: saveError } = await supabase.rpc('actv_save_runner_network_profile', {
        p_display_name: draft.display_name.trim(), p_bio: draft.bio.trim(), p_publish: publish,
        p_share_achievements: publish && draft.share_achievements, p_photo_jpeg: photo,
        p_club_name: draft.club_name.trim(), p_next_goal: draft.next_goal.trim(), p_discoverable: publish && draft.discoverable, p_cover_theme: draft.cover_theme,
      });
      if (saveError || !data?.display_name) throw new Error('No pudimos guardar tu perfil. Inténtalo de nuevo.');
      setIdentity({ ...empty, ...data as Identity });
      onCover(data.cover_theme || 'salida');
      onSaved();
      setEditing(false);
      setManual('');
      setNotice(publish ? 'Tu perfil se puede compartir.' : 'Tu perfil es privado.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar tu perfil.');
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!validSlug(identity.slug)) return;
    const url = new URL('/corredores/' + identity.slug, window.location.origin).href;
    setNotice('');
    if (navigator.share) {
      try { await navigator.share({ title: identity.display_name + ' · Mi ACTV', url }); return; }
      catch (cause) { if (cause instanceof DOMException && cause.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); setNotice('Enlace copiado.'); }
    catch { setManual(url); }
  }

  return <>
    <div className={styles.profileIdentity}>
      <ProfilePhoto userId={userId} />
      <div className={styles.profileName}>
        {identity.display_name && <p className={styles.identityLabel}>Mi ACTV</p>}
        <h1 className={styles.runnerTitle}>{identity.display_name || 'Mi ACTV'}</h1>
        {identity.bio ? <p className={styles.identityBio}>{identity.bio}</p> : email && <p className={styles.runnerEmail}>{email}</p>}
        {identity.club_name && <p className={styles.identityClub}>{identity.club_name}</p>}
        <p className={styles.identityVisibility}>{validSlug(identity.slug) ? <><CheckCircle2 size={15} aria-hidden="true" /> Perfil compartible</> : <><LockKeyhole size={15} aria-hidden="true" /> Perfil privado</>}</p>
      </div>
    </div>
    <div className={styles.identityNetwork}>
      <a href="#comunidad" onClick={onConnections}><strong>{counts.followers}</strong> Seguidores</a>
      <a href="#comunidad" onClick={onConnections}><strong>{counts.following}</strong> Siguiendo</a>
      {identity.next_goal && <p><span>Próxima meta</span><strong>{identity.next_goal}</strong></p>}
    </div>
    <div className={styles.identityActions}>
      {loadFailed ? <button type="button" onClick={() => { setLoadFailed(false); setLoading(true); setReload(n => n + 1); }}>Reintentar perfil</button> :
      <button type="button" disabled={loading || busy} aria-expanded={editing} aria-controls={editing ? 'runner-profile-editor' : undefined} onClick={() => editing ? setEditing(false) : edit()}><Pencil size={16} aria-hidden="true" /> {editing ? 'Cerrar edición' : 'Editar perfil'}</button>}
      {validSlug(identity.slug) && <>
        <Link href={'/corredores/' + identity.slug}>Ver perfil <ArrowUpRight size={16} aria-hidden="true" /></Link>
        <button type="button" onClick={() => void share()}><Share2 size={16} aria-hidden="true" /> Compartir perfil</button>
      </>}
    </div>
    {notice && <p className={styles.identityNotice} role="status">{notice}</p>}
    {manual && <label className={styles.identityNotice}>Copia tu enlace<input className="actv-control" readOnly value={manual} onFocus={event => event.target.select()} /></label>}
    {editing && <form id="runner-profile-editor" className={styles.identityEditor} onSubmit={event => void save(event)}>
      <label>Nombre de corredor<input className="actv-control" required minLength={2} maxLength={60} value={draft.display_name} onChange={e => setDraft({ ...draft, display_name: e.target.value })} placeholder="Tu nombre o apodo" /></label>
      <label>Sobre mí<textarea className="actv-control" rows={3} maxLength={180} value={draft.bio} onChange={e => setDraft({ ...draft, bio: e.target.value })} placeholder="¿Qué te mueve a correr?" /></label>
      <label>Club o equipo (opcional)<input className="actv-control" maxLength={80} value={draft.club_name} onChange={event => setDraft({...draft, club_name: event.target.value})} placeholder="Mi club de running"/></label>
      <label>Portada de mi perfil<select className="actv-control" value={draft.cover_theme} onChange={event => setDraft({...draft,cover_theme:event.target.value as CoverTheme})}>
        {Object.entries(runnerCovers).map(([key, cover]) => <option key={key} value={key}>{cover.label}</option>)}
      </select></label>
      <div className={styles.coverPreview}><Image src={runnerCovers[draft.cover_theme].photo.src} alt={runnerCovers[draft.cover_theme].photo.alt} fill sizes="600px"/></div>
      <label>Mi próxima meta (opcional)<input className="actv-control" maxLength={100} value={draft.next_goal} onChange={event => setDraft({...draft, next_goal: event.target.value})} placeholder="Mi primer 10K"/></label>
      <label className={styles.identityCheck}><input type="checkbox" checked={publish} onChange={e => setPublish(e.target.checked)} /> Crear un enlace público a mi perfil</label>
      <p>Quien tenga el enlace podrá ver tu nombre, descripción, club y meta. Puedes desactivarlo cuando quieras.</p>
      {publish && <fieldset className={styles.identityOptions}>
        <legend>Qué quiero mostrar</legend>
        <label className={styles.identityCheck}><input type="checkbox" checked={draft.discoverable} onChange={e => setDraft({ ...draft, discoverable: e.target.checked })} /> Aparecer en el directorio de corredores ACTV</label>
        <label className={styles.identityCheck}><input type="checkbox" checked={draft.share_photo} onChange={e => setDraft({ ...draft, share_photo: e.target.checked })} /> Incluir una copia de mi foto actual</label>
        <label className={styles.identityCheck}><input type="checkbox" checked={draft.share_achievements} onChange={e => setDraft({ ...draft, share_achievements: e.target.checked })} /> Incluir los logros que comparta desde mi pasaporte</label>
      </fieldset>}
      <button className={styles.identitySave} data-actv-command="primary" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar perfil'}</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </>;
}
