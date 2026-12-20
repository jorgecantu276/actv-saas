'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import styles from './achievement.module.css';

export function DownloadAchievement({ slug }: { slug: string }) {
  return <DownloadSocialCard slug={slug} />;
}

export function DownloadSocialCard({ slug, profile = false }: { slug: string; profile?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [format, setFormat] = useState<'feed' | 'story'>('feed');
  const imagePath = (profile ? '/corredores/' : '/logros/') + encodeURIComponent(slug) + '/imagen/' + format;
  async function download() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(imagePath, { cache: 'no-store' });
      if (response.status === 404) {
        setError(profile ? 'El perfil ya no está disponible.' : 'El logro ya no está disponible. Consulta tu pasaporte.');
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw Error('PNG unavailable');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = (profile ? 'actv-perfil-' : 'actv-logro-') + format + '.png';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('No pudimos guardar la imagen. Vuelve a intentarlo.');
    } finally {
      setBusy(false);
    }
  }

  return <div className={styles.shareControl}>
    <label className={styles.formatLabel}>Formato de imagen
      <select value={format} onChange={event => setFormat(event.target.value === 'story' ? 'story' : 'feed')} disabled={busy}>
        <option value="feed">Publicación · 4:5</option><option value="story">Historia · 9:16</option>
      </select>
    </label>
    <details className={styles.previewDetails}>
      <summary>Previsualizar imagen</summary>
      {/* The image is generated from the explicitly published achievement. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imagePath} alt={(profile ? 'Vista previa de perfil · ' : 'Vista previa de tu tarjeta de asistencia · ') + (format === 'story' ? 'historia' : 'publicación')} loading="lazy" />
    </details>
    <button data-actv-command={profile ? "secondary" : "primary"} type="button" className={styles.shareButton} disabled={busy} onClick={() => void download()}>
      <Download size={17} aria-hidden="true" /> {busy ? 'Preparando imagen…' : 'Guardar imagen (PNG)'}
    </button>
    {error && <p role="alert" className={styles.downloadError}>{error}</p>}
  </div>;
}

export function ShareAchievement({ eventName, title, label = "Compartir logro", href }: { eventName: string; title?: string; label?: string; href?: string }) {
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState('');
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!manual) return;
    field.current?.focus();
    field.current?.select();
  }, [manual]);

  async function share() {
    const url = href ? new URL(href, window.location.origin).href : window.location.href;
    setMessage('');
    if (navigator.share) {
      try {
        await navigator.share({ title: title ?? `Estuve en ${eventName}`, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setManual('');
      setMessage('Enlace copiado.');
    } catch {
      setManual(url);
    }
  }

  return <div className={styles.shareControl}>
    <button data-actv-command="secondary" type="button" onClick={() => void share()} className={styles.shareButton}>
      <Share2 size={17} aria-hidden="true" /> {label}
    </button>
    {manual && <label className={styles.copyLink}>Copia el enlace
      <input ref={field} readOnly value={manual} className="actv-control" />
    </label>}
    {message && <p role="status" className="actv-feedback mt-3 text-sm">{message}</p>}
  </div>;
}
