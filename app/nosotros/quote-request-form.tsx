'use client';

import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useClientReady } from '@/lib/use-client-ready';
import styles from './about.module.css';

export function QuoteRequestForm() {
  const ready = useClientReady();
  const attempt = useRef<{ id: string; fingerprint: string } | null>(null);
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (key: string) => String(fields.get(key) ?? '').trim();
    const payload = {
      p_name: value('name'), p_company: value('company'), p_email: value('email').toLowerCase(),
      p_phone: value('phone'), p_event_name: value('eventName'), p_event_date: value('eventDate') || null,
      p_attendees: Number(value('attendees')), p_details: value('details'),
    };
    const fingerprint = JSON.stringify(payload);
    if (!attempt.current || attempt.current.fingerprint !== fingerprint) attempt.current = { id: crypto.randomUUID(), fingerprint };
    setError(''); setNotice(''); setPending(true);
    sending.current = true;
    try {
      const { data, error: failure } = await supabase.rpc('actv_submit_quote_request', { p_id: attempt.current.id, ...payload });
      if (failure || data !== true) {
        setError(failure?.code === '54000' ? 'Ya recibimos varias solicitudes con este correo. Intenta mañana.' : 'No pudimos confirmar el envío. Puedes volver a intentarlo con los mismos datos.');
        return;
      }
      form.reset(); attempt.current = null;
      setNotice('Recibimos tu solicitud. El equipo de ACTV podrá contactarte para preparar tu cotización.');
    } catch {
      setError('No pudimos confirmar el envío. Puedes volver a intentarlo con los mismos datos.');
    } finally { sending.current = false; setPending(false); }
  }

  return <form className={styles.quoteForm} onSubmit={submit} method="post" aria-busy={pending || !ready}>
    <fieldset disabled={pending || !ready}>
      <div className={styles.quoteFields}>
        <label>Nombre completo<input name="name" autoComplete="name" required minLength={2} maxLength={120} /></label>
        <label>Empresa o club (opcional)<input name="company" autoComplete="organization" maxLength={160} /></label>
        <label>Correo electrónico<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
        <label>Teléfono<input type="tel" name="phone" autoComplete="tel" required minLength={7} maxLength={30} /></label>
        <label>Nombre del evento<input name="eventName" required minLength={2} maxLength={160} /></label>
        <label>Participantes estimados<input type="number" name="attendees" required min={1} max={100000} /></label>
        <label>Fecha del evento (opcional)<input type="date" name="eventDate" /></label>
        <label className={styles.quoteDetails}>Servicios que necesitas (opcional)<textarea name="details" rows={4} maxLength={1500} /></label>
      </div>
      <div className={styles.quoteSubmit}>
        <p>Usaremos tus datos para responder a esta solicitud.</p>
        <button type="submit" data-actv-command="primary">{pending ? 'Enviando…' : 'Enviar solicitud'} <ArrowRight size={17} aria-hidden="true" /></button>
      </div>
    </fieldset>
    <noscript><p className={styles.quoteFeedback}>Habilita JavaScript para enviar tu solicitud de cotización.</p></noscript>
    {notice && <p role="status" className={styles.quoteFeedback}>{notice}</p>}
    {error && <p role="alert" className={styles.quoteFeedback}>{error}</p>}
  </form>;
}
