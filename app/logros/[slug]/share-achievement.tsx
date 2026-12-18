'use client';

import { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import styles from '../achievement.module.css';

export function ShareAchievement({ eventName }: { eventName: string }) {
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState('');
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!manual) return;
    field.current?.focus();
    field.current?.select();
  }, [manual]);

  async function share() {
    const url = window.location.href;
    setMessage('');
    if (navigator.share) {
      try {
        await navigator.share({ title: `Estuve en ${eventName}`, url });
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
      <Share2 size={17} aria-hidden="true" /> Compartir logro
    </button>
    {manual && <label className={styles.copyLink}>Copia el enlace
      <input ref={field} readOnly value={manual} className="actv-control" />
    </label>}
    {message && <p role="status" className="actv-feedback mt-3 text-sm">{message}</p>}
  </div>;
}
