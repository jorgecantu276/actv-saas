'use client';

import { useState } from 'react';
import { Share2 } from 'lucide-react';
import styles from '@/features/race-discovery/race-journey.module.css';

export function SharePublicRace({ title, slug }: { title: string; slug: string }) {
  const [message, setMessage] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  async function share() {
    const url = new URL('/carreras/' + encodeURIComponent(slug), window.location.origin).href;
    setMessage('');
    setManualUrl('');
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title, url }); return; }
      catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); setMessage('Enlace copiado.'); }
    catch { setManualUrl(url); }
  }
  return <div className={styles.raceShare}>
    <button data-actv-command="secondary" type="button" onClick={() => void share()}><Share2 size={17} aria-hidden="true" /> Compartir carrera</button>
    {message && <span role="status">{message}</span>}
    {manualUrl && <label>Enlace de la carrera<input readOnly value={manualUrl} onFocus={event => event.target.select()} /></label>}
  </div>;
}
