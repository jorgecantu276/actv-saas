'use client';

import { useEffect, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';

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

  return <div className="min-w-0">
    <button data-actv-command="secondary" type="button" onClick={() => void share()} className="inline-flex min-h-12 items-center gap-2 rounded-[var(--actv-radius)] border border-[var(--actv-control-edge)] px-3 font-semibold hover:bg-[var(--actv-panel)] focus-visible:outline-2 focus-visible:outline-offset-4">
      <Share2 size={17} aria-hidden="true" /> Compartir logro
    </button>
    {manual && <label className="mt-3 grid gap-2">Copia el enlace
      <input ref={field} readOnly value={manual} className="min-h-11 w-full border border-white/60 bg-transparent px-2" />
    </label>}
    {message && <p role="status" className="actv-feedback mt-3 text-sm">{message}</p>}
  </div>;
}
