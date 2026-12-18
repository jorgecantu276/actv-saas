'use client';

import { useClientReady } from '@/lib/use-client-ready';
import { usePrivacyCapture } from '@/lib/use-privacy-capture';
import { useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import styles from './whatsapp-signup.module.css';

type SignupResponse = {
  success: boolean;
  messageHtml?: string;
  redirectUrl?: string;
  code?: string;
};

export function WhatsAppSignup({ originalHref }: { originalHref: string }) {
  const ready = useClientReady();
  const privacyAllowed = usePrivacyCapture();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SignupResponse>();
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || privacyAllowed!==true) return;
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
        setResult({ success: false, code:payload.code });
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
        <p><a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline">Aviso de privacidad y derechos ARCO</a></p>
        {privacyAllowed===false && <p role="status" className={styles.feedback}>La suscripción no está disponible temporalmente. Consulta el aviso de privacidad.</p>}
        {privacyAllowed===null && ready && <p role="status">Comprobando disponibilidad…</p>}
        <fieldset disabled={pending || !ready || privacyAllowed!==true}>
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
          <p>{result.code==='privacy_unavailable'?'La suscripción no está disponible temporalmente.':'No pudimos confirmar el envío.'}</p>
          {result.code!=='privacy_unavailable' && privacyAllowed===true && <a href={originalHref}>Abrir el formulario original <ArrowUpRight size={14} aria-hidden="true" /></a>}
        </div>}
        <noscript><p>Habilita JavaScript para comprobar si la suscripción está disponible.</p></noscript>
      </form>
    </section>
  );
}
