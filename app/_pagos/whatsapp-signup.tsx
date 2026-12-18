'use client';

import { useClientReady } from '@/lib/use-client-ready';
import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import styles from './whatsapp-signup.module.css';

type SignupResponse = {
  success: boolean;
  messageHtml?: string;
  redirectUrl?: string;
};

export function WhatsAppSignup({ originalHref }: { originalHref: string }) {
  const ready = useClientReady();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SignupResponse>();
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);

    sending.current = true;
    setPending(true);
    setResult(undefined);

    try {
      const response = await fetch('/api/whatsapp-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: fields.get('firstName'),
          lastName: fields.get('lastName'),
          email: fields.get('email'),
          consent: fields.get('consent') === 'on',
        }),
      });
      const payload: SignupResponse = await response.json();
      if (!response.ok || payload.success !== true) {
        setResult({ success: false });
        return;
      }

      form.reset();
      setResult(payload);
      if (payload.redirectUrl) window.location.assign(payload.redirectUrl);
    } catch {
      setResult({ success: false });
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <section id="novedades-whatsapp" className={styles.signup} aria-labelledby="whatsapp-signup-title">
      <h2 id="whatsapp-signup-title">Suscríbete a nuestro canal oficial de WhatsApp y recibe las últimas noticias sobre las carreras</h2>
      <form className={styles.form} onSubmit={submit} method="post" action="/api/whatsapp-signup" aria-busy={pending}>
        <fieldset disabled={pending || !ready}>
        <div className={styles.fields}>
          <label>Nombre
            <input name="firstName" autoComplete="given-name" required maxLength={120} />
          </label>
          <label>Apellido
            <input name="lastName" autoComplete="family-name" required maxLength={120} />
          </label>
          <label>Correo electrónico
            <input name="email" type="email" autoComplete="email" required maxLength={254} />
          </label>
        </div>
        <div className={styles.actions}>
          <label className={styles.consent}>
            <input name="consent" type="checkbox" required /> Estoy de acuerdo en recibir información a través de WhatsApp
          </label>
          <button type="submit" data-actv-command="primary" disabled={pending}>
            {pending ? 'Enviando…' : 'Suscribirme'} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
        </fieldset>
        {result?.success && <div className={styles.feedback} role="status">
          {result.messageHtml
            ? <div dangerouslySetInnerHTML={{ __html: result.messageHtml }} />
            : <p>Recibimos tu solicitud de suscripción.</p>}
        </div>}
        {result?.success === false && <div className={styles.feedback} role="alert">
          <p>No pudimos confirmar el envío.</p>
          <a href={originalHref}>Abrir el formulario original <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>}
        <noscript><a className={styles.fallback} href={originalHref}>Abrir el formulario original <ArrowUpRight size={14} aria-hidden="true" /></a></noscript>
      </form>
    </section>
  );
}
