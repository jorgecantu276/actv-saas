'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from '@/shared/ui/RouteLink';
import { ArrowLeft, ArrowRight, Check, Mail, MoveUpRight } from 'lucide-react';
import { supabase } from '@/shared/supabase/client';
import { PublicSite } from '../ui/public-site';
import { ActvMasthead } from '../ui/actv-masthead';
import { actvDisplay } from '../ui/public-type';
import { RacePhoto } from '../../features/race-discovery/race-art';
import { actvPhotography } from '../../features/race-discovery/race-photography';
import { useClientReady } from '@/shared/ui/use-client-ready';
import { passwordRecoveryPath } from '@/shared/auth/auth-recovery-path';
import { publicCaptureAllowed, usePrivacyCapture } from '@/shared/auth/use-privacy-capture';
import styles from './account-entry.module.css';

const copy = {
  runner: {
    signupTitle: 'Crea tu cuenta de corredor',
    loginTitle: 'Entra a Mi ACTV',
    otherPath: '/organizadores',
    otherLabel: 'Soy organizador',
  },
  organizer: {
    signupTitle: 'Crea tu cuenta de organizador',
    loginTitle: 'Panel de organizadores',
    otherPath: '/mi-actv',
    otherLabel: 'Soy corredor',
  },
} as const;

type Mode = 'signup' | 'login' | 'password' | 'recovery';

function localMailbox() {
  const address = process.env.NEXT_PUBLIC_ACTV_LOCAL_MAIL_URL;
  if (!address || !['localhost', '127.0.0.1'].includes(window.location.hostname)) return '';
  const url = URL.parse(address);
  return url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) ? url.href : '';
}

type AccountEntryProps = {
  audience: keyof typeof copy;
  returnPath: string;
  linkFailed?: boolean;
};
export function AccountEntry(props: AccountEntryProps) {
  const ready = useClientReady();
  return ready ? <AccountEntryBody key={[props.audience, props.returnPath, props.linkFailed].join(':')} {...props} /> : null;
}
function AccountEntryBody({ audience, returnPath, linkFailed = false }: AccountEntryProps) {
  const privacyAllowed=usePrivacyCapture();
  const labels = copy[audience];
  const expiredMessage = 'Este enlace ya no está disponible. Pide uno nuevo.';
  const [hasClaim] = useState(() => audience === 'runner' && new URLSearchParams(window.location.hash.slice(1)).has('pedido'));
  const [hasInvitation] = useState(() => audience === 'runner' && new URLSearchParams(window.location.hash.slice(1)).has('vincular'));
  const [failedFragment] = useState(() => new URLSearchParams(window.location.hash.slice(1)).has('error_code'));
  const failed = linkFailed || failedFragment;
  const [mode, setMode] = useState<Mode>(() => audience === 'organizer' && new URLSearchParams(window.location.search).get('alta') === '1' ? 'signup' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState(failed ? expiredMessage : '');

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (fragment.has('error_code')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  function select(next: Mode) {
    setMode(next);
    setPassword('');
    setError('');
    setSentTo('');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (mode==='signup' && privacyAllowed!==true)) return;
    const address = email.trim();
    setError('');
    setPending(true);
    try {
      if (mode === 'password') {
        const result = await supabase.auth.signInWithPassword({ email: address, password });
        if (result.error) setError('Revisa tu correo y contraseña, o pide un enlace de acceso.');
        return;
      }
      if (mode === 'recovery') {
        const result = await supabase.auth.resetPasswordForEmail(address, {
          redirectTo: new URL(passwordRecoveryPath(returnPath), window.location.origin).href,
        });
        if (result.error?.status === 429) setError('Espera un minuto antes de pedir otro enlace.');
        else if (result.error) setError('No pudimos enviar el enlace. Vuelve a intentarlo.');
        else setSentTo(address);
        return;
      }
      if(mode==='signup' && !await publicCaptureAllowed()){
        setError('Por el momento no podemos crear cuentas nuevas. Puedes iniciar sesión si ya tienes una cuenta.');
        return;
      }

      const redirect = new URL(returnPath, window.location.origin);
      const callback = redirect.origin === window.location.origin ? redirect : new URL(window.location.pathname, window.location.origin);
      const result = await supabase.auth.signInWithOtp({
        email: address,
        options: { shouldCreateUser: mode === 'signup', emailRedirectTo: callback.href },
      });
      if (result.error?.status === 429) {
        setError('Espera un minuto antes de pedir otro enlace.');
      } else if (result.error && (mode === 'signup' || result.error.code !== 'otp_disabled')) {
        setError('No pudimos enviar el enlace. Vuelve a intentarlo.');
      } else {
        setSentTo(address);
      }
    } catch {
      setError('No pudimos conectar con ACTV. Vuelve a intentarlo.');
    } finally {
      setPending(false);
    }
  }

  const mailbox = sentTo ? localMailbox() : '';

  const otherAccess = <nav className={styles.nav} aria-label="Accesos de ACTV">
    <Link href={labels.otherPath} data-actv-nav-item="tabs">{labels.otherLabel} <MoveUpRight size={13} aria-hidden /></Link>
  </nav>;

  const EntryHeading = audience === 'organizer' ? 'h1' : 'h2';
  const content = (
      <div className={styles.layout} data-window-heading>
        {audience === 'runner' && <aside className={styles.runnerBenefits} aria-label="Tu espacio de corredor">
          <RacePhoto fallback={actvPhotography.podium}
            className={styles.imagePanel} sizes="(max-width: 760px) 92vw, (max-width: 1450px) 44vw, 670px" />
          <div><h2>Cada carrera cuenta.</h2><ul>
            <li>Todos tus folios y próximas carreras en un lugar.</li>
            <li>Tu pasaporte personal de asistencias confirmadas.</li>
            <li>Comparte tus momentos con quien tú decidas.</li>
          </ul></div>
        </aside>}
        <section className={styles.formPanel} aria-labelledby="account-entry-title">
          <div className={styles.formInner}>
            {audience === 'runner' && <div className={styles.switcher} data-actv-selection role="group" aria-label="Acceso a tu cuenta">
              <button data-actv-select="segment" type="button" aria-pressed={mode === 'signup'} onClick={() => select('signup')} disabled={pending}><Check aria-hidden="true" data-actv-check /> Crear cuenta</button>
              <button data-actv-select="segment" type="button" aria-pressed={mode !== 'signup'} onClick={() => select('login')} disabled={pending}><Check aria-hidden="true" data-actv-check /> Iniciar sesión</button>
            </div>}
            {sentTo ? (
              <div className={styles.sent}>
                <div className={styles.mailIcon}><Mail size={24} aria-hidden /></div>
                <div role="status">
                  <EntryHeading id="account-entry-title">Revisa tu correo</EntryHeading>
                  {mode === 'signup'
                    ? <p>Enviamos un enlace a <strong>{sentTo}</strong>. Ábrelo para confirmar tu correo y entrar.</p>
                    : mode === 'recovery'
                      ? <p>Si hay una cuenta con el correo <strong>{sentTo}</strong>, recibirás un enlace para cambiar tu contraseña.</p>
                      : <p>Si hay una cuenta con el correo <strong>{sentTo}</strong>, recibirás un enlace para entrar.</p>}
                </div>
                {mailbox && <a data-actv-command="primary" className={styles.submit} href={mailbox} target="_blank" rel="noreferrer">Abrir buzón de prueba <MoveUpRight size={16} aria-hidden /></a>}
                <button data-actv-command="text" className={styles.textButton} type="button" onClick={() => select(mode)}><ArrowLeft size={15} aria-hidden /> Cambiar correo o pedir otro enlace</button>
              </div>
            ) : (
              <>
                <EntryHeading id="account-entry-title">{mode === 'signup' ? labels.signupTitle : mode === 'recovery' ? 'Recupera tu contraseña' : labels.loginTitle}</EntryHeading>
                <p>{mode === 'password' ? 'Usa el correo y la contraseña de tu cuenta de ACTV.'
                  : mode === 'recovery' ? 'Escribe el correo de tu cuenta para solicitar un enlace de recuperación.'
                  : mode === 'signup' ? 'Te enviaremos un enlace para confirmar tu correo y crear tu cuenta.'
                  : 'Te enviaremos un enlace de acceso al correo de tu cuenta.'}</p>
                {audience === 'runner' && <p>{hasInvitation
                  ? 'Entra con el correo de la invitación. Encontrarás el folio en Invitaciones.'
                  : hasClaim ? 'Entra para confirmar la vinculación de este pedido. Conserva el enlace original por si abres el correo en otro navegador.' : returnPath.includes('asistencia=1') ? 'Entra o crea una cuenta confirmada para enviar tu solicitud de revisión.' : '¿Buscas un folio? Entra para consultar tus pedidos e invitaciones.'}</p>}
                <p><Link href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline">Aviso de privacidad y derechos ARCO</Link></p>
                {mode==='signup' && privacyAllowed===false && <p className={styles.error} role="status">Por el momento no podemos crear cuentas nuevas. Si ya tienes una cuenta, puedes iniciar sesión.</p>}
                {mode==='signup' && privacyAllowed===null && <p role="status">Comprobando disponibilidad…</p>}
                <form method="post" onSubmit={submit}>
                  <label htmlFor="account-email">Correo electrónico</label>
                  <input data-actv-field id="account-email" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" required disabled={mode==='signup' && privacyAllowed!==true} maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
                  {mode === 'password' && (
                    <>
                      <label htmlFor="account-password">Contraseña</label>
                      <input data-actv-field id="account-password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
                    </>
                  )}
                  {error && <p className={styles.error} role="alert">{error}</p>}
                  <button data-actv-command="primary" className={styles.submit} type="submit" disabled={pending || (mode==='signup' && privacyAllowed!==true)}>
                    {pending ? 'Un momento…' : mode === 'password' ? 'Entrar' : mode === 'signup' ? 'Enviar enlace de confirmación' : mode === 'recovery' ? 'Enviar enlace de recuperación' : 'Enviar enlace de acceso'} <ArrowRight size={18} aria-hidden />
                  </button>
                </form>
                {(mode === 'login' || mode === 'password') && (
                  <button data-actv-command="text" className={styles.textButton} type="button" onClick={() => select(mode === 'password' ? 'login' : 'password')} disabled={pending}>
                    {mode === 'password' ? 'Entrar con enlace por correo' : 'Entrar con contraseña'}
                  </button>
                )}
                {mode === 'password' && <button data-actv-command="text" className={styles.textButton} type="button"
                  onClick={() => select('recovery')} disabled={pending}>¿Olvidaste tu contraseña?</button>}
                {mode === 'recovery' && <button data-actv-command="text" className={styles.textButton} type="button"
                  onClick={() => select('password')} disabled={pending}>Volver a iniciar sesión</button>}
              </>
            )}
            {audience === 'organizer' && <div className={styles.accountAlternative}>
              <span>{mode === 'signup' ? '¿Ya tienes una cuenta?' : '¿Todavía no tienes cuenta?'}</span>
              <button type="button" disabled={pending} onClick={() => select(mode === 'signup' ? 'login' : 'signup')}>
                {mode === 'signup' ? 'Iniciar sesión' : 'Crear cuenta'} <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>}
          </div>
        </section>
      </div>
  );

  if (audience === 'organizer') return <div data-actv-page-shell data-actv-december data-actv-motion data-actv-console="organizer" className={actvDisplay.variable}>
    <ActvMasthead suite="Organizadores" href="/organizadores" skipTo="contenido-acceso" actions={otherAccess} />
    <main id="contenido-acceso" tabIndex={-1} data-actv-entry data-console-auth className={styles.consoleAuth}>
      <div className={styles.consoleAccess}>{content}</div>
    </main>
  </div>;

  return <PublicSite editorial compact runner task
    active={returnPath} actions={otherAccess}>
    <div data-actv-role={audience} className={styles.surface + ' ' + styles.accountEntry}>
      <header className={styles.accountEntryHeading}><h1>{returnPath.includes('pedidos=1') ? 'Mis pedidos' : 'Mi ACTV'}</h1><p>Tu espacio de corredor</p></header>
      {content}
    </div>
  </PublicSite>;
}
