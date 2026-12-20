'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { createClient } from '@supabase/supabase-js';
import { ArrowRight } from 'lucide-react';
import { useClientReady } from '@/shared/ui/use-client-ready';
import RouteLink from '@/shared/ui/RouteLink';
import { ActvMasthead } from '../../shared/ui/actv-masthead';
import { PublicSite } from '../../shared/ui/public-site';
import { actvDisplay } from '../../shared/ui/public-type';
import { RacePhoto } from '../../features/race-discovery/race-art';
import { actvPhotography } from '../../features/race-discovery/race-photography';
import styles from '../../shared/auth/account-entry.module.css';

const invalidLink = 'Este enlace de recuperación ya no está disponible. Pide uno nuevo desde la página de acceso.';

export default function RecoveryForm({ returnPath }: { returnPath: string }) {
  const ready = useClientReady();
  return ready ? <RecoveryBody key={returnPath} returnPath={returnPath} /> : null;
}

function RecoveryBody({ returnPath }: { returnPath: string }) {
  const organizer = returnPath.startsWith('/organizadores');
  const Heading = organizer ? 'h1' : 'h2';
  // Recovery is a separate, memory-only session. It cannot silently borrow
  // the session of another account already signed in on a shared device.
  const [client] = useState(() => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { detectSessionInUrl: false, persistSession: false, autoRefreshToken: false, flowType: 'implicit',
      storageKey: 'actv-recovery-session' },
  }));
  const [fragment] = useState(() => new URLSearchParams(window.location.hash.slice(1)));
  const [identity, setIdentity] = useState<string | null>();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    const accessToken = fragment.get('access_token');
    const refreshToken = fragment.get('refresh_token');
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    async function verify() {
      try {
        if (fragment.get('type') !== 'recovery' || fragment.has('error_code') || !accessToken || !refreshToken) {
          if (current) setIdentity(null);
          return;
        }
        const session = await client.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (session.error || !session.data.session) {
          if (current) setIdentity(null);
          return;
        }
        const user = await client.auth.getUser();
        if (current) setIdentity(!user.error && user.data.user.email_confirmed_at ? user.data.user.id : null);
      } catch {
        if (current) setIdentity(null);
      }
    }
    void verify();
    return () => { current = false; };
  }, [client, fragment]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identity || pending || saved) return;
    if (password.length < 8 || password !== confirmation) {
      setError(password.length < 8 ? 'Usa al menos 8 caracteres.' : 'Las contraseñas no coinciden.');
      return;
    }
    setPending(true);
    setError('');
    try {
      const user = await client.auth.getUser();
      if (user.error || user.data.user.id !== identity) {
        setIdentity(null);
        return;
      }
      const change = await client.auth.updateUser({ password });
      if (change.error) {
        setError('No pudimos actualizar tu contraseña. Revisa que sea válida o solicita otro enlace.');
        return;
      }
      setPassword('');
      setConfirmation('');
      setSaved(true);
      // The user signs in normally with the new password on the original page.
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
    } catch {
      setError('No pudimos conectar con ACTV. Vuelve a intentarlo.');
    } finally {
      setPending(false);
    }
  }

  const form = <section className={styles.formPanel} aria-labelledby="recovery-heading">
    <div className={styles.formInner}>
      <Heading id="recovery-heading">{saved ? 'Contraseña actualizada' : 'Recupera tu contraseña'}</Heading>
      {identity === undefined ? <p role="status">Comprobando el enlace…</p> : saved ? <>
        <p role="status">Ya puedes iniciar sesión con tu nueva contraseña.</p>
        <RouteLink data-actv-command="primary" className={styles.submit} href={returnPath} prefetch={false}>Volver a iniciar sesión <ArrowRight size={16} aria-hidden /></RouteLink>
      </> : identity === null ? <>
        <p className={styles.error} role="alert">{invalidLink}</p>
        <RouteLink data-actv-command="primary" className={styles.submit} href={returnPath} prefetch={false}>Volver al acceso <ArrowRight size={16} aria-hidden /></RouteLink>
      </> : <>
        <p>Escribe una nueva contraseña de al menos 8 caracteres.</p>
        <form method="post" onSubmit={submit}>
          <label htmlFor="recovery-password">Nueva contraseña</label>
          <input data-actv-field id="recovery-password" type="password" autoComplete="new-password" required minLength={8}
            disabled={pending} value={password} onChange={event => setPassword(event.target.value)} />
          <label htmlFor="recovery-confirmation">Confirma la contraseña</label>
          <input data-actv-field id="recovery-confirmation" type="password" autoComplete="new-password" required minLength={8}
            disabled={pending} value={confirmation} onChange={event => setConfirmation(event.target.value)} />
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <button data-actv-command="primary" type="submit" className={styles.submit} disabled={pending}>
            {pending ? 'Guardando…' : 'Guardar contraseña'} <ArrowRight size={16} aria-hidden />
          </button>
        </form>
      </>}
    </div>
  </section>;

  return organizer ? <div data-actv-page-shell data-actv-december data-actv-motion data-actv-console="organizer" className={actvDisplay.variable}>
    <ActvMasthead suite="Organizadores" href="/organizadores" skipTo="contenido-recuperar" />
    <main id="contenido-recuperar" tabIndex={-1} data-actv-entry data-console-auth className={styles.consoleAuth}>
      <div className={styles.consoleAccess}>{form}</div>
    </main>
  </div> : <PublicSite editorial compact runner task active="/mi-actv">
    <div data-actv-role="runner" className={styles.surface + ' ' + styles.accountEntry}>
      <header className={styles.accountEntryHeading}><h1>Mi ACTV</h1></header>
      <div className={styles.layout}>
        {form}
        <RacePhoto fallback={actvPhotography.runners} editorialMotion className={styles.imagePanel} sizes="(max-width: 760px) 92vw, 44vw" />
      </div>
    </div>
  </PublicSite>;
}
