'use client';

import { PassRecovery } from '../runner-account/pass-recovery';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from '@/shared/ui/RouteLink';
import { ArrowLeft, ArrowUpRight, Check, Clipboard } from 'lucide-react';
import { goToCheckout, orderStatusPath, paymentFunction, PaymentsError, resumeOrderPath, type OrderStatus } from '../payments/payment-api';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { RaceHeading } from './race-heading';
import { GuestPaymentReceipt } from './guest-receipt';
import { orderClaimPath } from './pending-order-claim';
import { paymentRouteId } from '@/features/payments/actv-payment-paths';
import styles from '../race-discovery/race-journey.module.css';
import layout from '../../shared/ui/public-site.module.css';

const labels: Record<OrderStatus['status'], string> = {
  pending: 'Confirmación pendiente', issued: 'Inscripción confirmada', closed: 'Pedido cerrado',
  review: 'Pedido en revisión', voided: 'Inscripción anulada',
};

const orderMessages: Partial<Record<OrderStatus['status'], string>> = {
  closed: 'El pedido se cerró sin una inscripción vigente.',
  review: 'Estamos revisando el pedido. Conserva el enlace y consulta el estado antes de volver a pagar.',
  voided: 'Los folios de este pedido ya no son válidos para entrar.',
};
const checkTime = new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' });

function statusToken(orderId: string) {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token !== null) return paymentRouteId(token) ?? null;
  try { return paymentRouteId(sessionStorage.getItem(`actv:payment:${orderId}`)) ?? null; } catch { return null; }
}

function subscribeToOrderToken(update: () => void) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
  };
}

function paymentId() {
  const value = new URLSearchParams(window.location.search).get('payment_id');
  return value && /^[1-9]\d{0,18}$/.test(value) ? value : undefined;
}

export default function Status({ orderId, canceled }: { orderId: string; canceled: boolean }) {
  const [loadedOrder, setOrder] = useState<OrderStatus | null>(null);
  const [verifiedToken, setVerifiedToken] = useState<string | null>(null);
  const token = useSyncExternalStore(subscribeToOrderToken, () => statusToken(orderId), () => null);
  const order = token && token === verifiedToken ? loadedOrder : null;
  const [error, setError] = useState('');
  const [pollRound, setPollRound] = useState(0);
  const [checking, setChecking] = useState(true);
  const [autoChecking, setAutoChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date>();
  const hasToken = Boolean(paymentRouteId(orderId) && token);
  const [resuming, setResuming] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let inFlight = false;
    let retryable = true;
    let retryOnReturn = false;

    function resumeCheck() {
      if (document.hidden || !retryable || request.signal.aborted) return;
      if (inFlight) retryOnReturn = true;
      else void checkOrder();
    }

    async function checkOrder() {
      if (inFlight || request.signal.aborted) return;
      clearTimeout(timer);
      if (!paymentRouteId(orderId) || !token) {
        retryable = false;
        setError('Abre el enlace completo del pedido para consultar tu inscripción.');
        setOrder(null);
        setVerifiedToken(null);
        setLastChecked(undefined);
        setAutoChecking(false);
        setChecking(false);
        return;
      }
      inFlight = true;
      setChecking(true);
      try {
        const current = await paymentFunction<OrderStatus>('actv-checkout', { action: 'status', orderId, orderToken: token, paymentId: paymentId() }, request.signal);
        if (request.signal.aborted) return;
        setError('');
        setVerifiedToken(token);
        setOrder(current);
        setLastChecked(new Date());
        retryable = current.status === 'pending';
        if (retryable && attempts < 14) {
          setAutoChecking(true);
          attempts += 1;
          timer = setTimeout(checkOrder, Math.min(1200 * 2 ** (attempts - 1), 10_000) + Math.random() * 300);
        } else {
          setAutoChecking(false);
        }
      } catch (cause) {
        if (request.signal.aborted) return;
        const missing = cause instanceof PaymentsError && (cause.status === 403 || cause.status === 404);
        retryable = !missing;
        if (!missing && attempts < 8) {
          attempts += 1;
          setError('No pudimos consultar el pedido. Estamos intentando de nuevo.');
          setAutoChecking(true);
          timer = setTimeout(checkOrder, Math.min(3000 * 2 ** (attempts - 1), 18_000) + Math.random() * 1000);
          return;
        }
        if (missing) {
          setOrder(null);
          setVerifiedToken(null);
          setLastChecked(undefined);
        }
        setError(missing ? 'No encontramos el pedido con este enlace.'
          : 'No pudimos consultar el pedido. Intenta actualizar el estado.');
        setAutoChecking(false);
      } finally {
        inFlight = false;
        if (!request.signal.aborted) setChecking(false);
        if (retryOnReturn) {
          retryOnReturn = false;
          resumeCheck();
        }
      }
    }

    void checkOrder();
    window.addEventListener('online', resumeCheck);
    document.addEventListener('visibilitychange', resumeCheck);
    return () => {
      request.abort();
      clearTimeout(timer);
      window.removeEventListener('online', resumeCheck);
      document.removeEventListener('visibilitychange', resumeCheck);
    };
  }, [orderId, token, pollRound]);

  async function resumeCheckout() {
    if (!token || token !== verifiedToken || resuming) return;
    setResuming(true);
    setError('');
    try {
      const result = await paymentFunction<OrderStatus & { checkoutUrl?: string }>('actv-checkout', {
        action: 'resume', orderId, orderToken: token, paymentId: paymentId(),
      });
      if (statusToken(orderId) !== token) return;
      if (result.checkoutUrl) {
        goToCheckout(result.checkoutUrl, result.provider ?? 'stripe');
        return;
      }
      setOrder((current) => current && current.status !== 'pending' && result.status === 'pending' ? current : result);
      if (result.status === 'pending') setError('El pago sigue pendiente y no se abrió. Actualiza el estado antes de iniciar otro pedido.');
    } catch {
      if (statusToken(orderId) === token) setError('No pudimos reabrir este pago. Actualiza el estado antes de iniciar otro pedido.');
    } finally {
      setResuming(false);
    }
  }

  const race = order?.race;
  const eventCanceled = race?.phase === 'cancelled' || order?.receipt?.admission === 'cancelled';
  const admissionUnknown = Boolean(order && !order.receipt && (order.receiptUnavailable || order.admissionStatusKnown === false));
  const postponed = race?.phase === 'postponed' || order?.receipt?.admission === 'postponed';
  const eligible = (folio: string) => !postponed && (!order?.receipt || order.receipt.items.some(item => item.folio === folio && item.entryAllowed));
  const activeFolios = order?.folios.filter(eligible) ?? [];
  const canResume = !eventCanceled && order?.status === 'pending' && !order.paymentNeedsReview &&
    (order.resumeInApp ? Boolean(race?.slug) : canceled);
  const confirmed = Boolean(order?.status === 'issued' && order.folios.length > 0 && !eventCanceled && !admissionUnknown);
  const needsRecovery = !order && Boolean(error) && (!hasToken || !checking && !autoChecking);
  const title = needsRecovery ? 'Recupera tu inscripción'
    : eventCanceled ? 'Carrera cancelada'
    : postponed ? 'Carrera aplazada'
    : confirmed && activeFolios.length === 0 ? 'Pedido confirmado'
    : order && (order.status !== 'issued' || confirmed) ? labels[order.status] : 'Estado de la inscripción';
  const racePath = race?.slug ? '/carreras/' + encodeURIComponent(race.slug) : '/carreras';
  const statusLink = () => new URL(orderStatusPath(orderId, token ?? ''), window.location.origin).href;

  return (
    <PublicSite editorial compact task active="/mi-actv?pedidos=1">
      <div aria-live="polite"><RaceHeading title={title} compact>
        <Link className={layout.textLink} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
      </RaceHeading></div>
      <div className={layout.wrap + ' ' + layout.page + ' ' + styles.runnerStatus}>
        {race && (eventCanceled || race.phase === 'postponed' || race.public_message) && (
          <section className={styles.workflowPanel + ' actv-reveal'} aria-labelledby="event-notice">
            <h2 id="event-notice">{race.phase === 'postponed' ? 'Carrera aplazada' : 'Aviso de la carrera'}</h2>
            <p><strong>{race.name}</strong>{race.date && <> · <time dateTime={race.date}>{raceDate(race.date)}</time></>}</p>
            {race.public_message && <p>{race.public_message}</p>}
          </section>
        )}
        {error && order && <p role="alert" className={styles.error}>{error}</p>}
        {admissionUnknown && <p role="status" className={styles.notice}>El estado de admisión está por verificar. Actualiza el pedido antes de acudir a la carrera.</p>}
        {order?.receiptUnavailable && <div className={styles.notice}><p role="status">El comprobante todavía no está disponible.</p><button data-actv-command="text" type="button" disabled={checking} onClick={() => { setChecking(true); setError(''); setPollRound(round => round + 1); }}>{checking ? 'Consultando…' : 'Volver a consultar'}</button></div>}
        <div className={styles.statusContent} data-confirmed={confirmed} data-receipt={Boolean(order?.receipt)}>
        {confirmed && order ? (
          <div className={styles.ticketLayout + ' actv-reveal'}>
            <section className={styles.ticket} aria-label="Folios de la inscripción">
              <div className={styles.ticketHead}>
                <span>{order.folios.length === 1 ? 'Tu folio' : 'Tus folios'}</span>
                <Check size={18} aria-hidden="true" />
              </div>
              <div className={styles.ticketBody}>
                {order.race && (
                  <>
                    <h2>{order.race.name}</h2>
                    {(order.race.date || order.race.distance) && <p className={styles.raceMeta}>
                      {order.race.date && <time dateTime={order.race.date}>{raceDate(order.race.date)}</time>}
                      {order.race.distance && order.race.distance !== 'Por confirmar' && <span>{order.race.distance}</span>}
                    </p>}
                  </>
                )}
                {order.folios.length === 1 && activeFolios.length === 1 ? <div className={styles.singleTicket}>
                  {order.participants?.[0]?.folio === order.folios[0] && <p className={styles.singleTicketParticipant}>
                    <strong>{order.participants[0].name}</strong>{order.participants[0].packageName && <> · {order.participants[0].packageName}</>}
                  </p>}
                  <ul className={styles.folios + ' ' + styles.singleFolio} role="list"><li>{order.folios[0]}</li></ul>
                  <CopyText label="Copiar folio" copied="Folio copiado." value={() => order.folios[0]} />
                </div> : <ul className={styles.ticketRows} role="list">
                  {order.folios.map((folio, index) => {
                    const participant = order.participants?.find(row => row.folio === folio);
                    return <li key={folio}>
                      <div className={styles.ticketIdentity}>
                        <p><strong>{participant?.name || `Participante ${index + 1}`}</strong>{participant?.packageName && <> · {participant.packageName}</>}</p>
                        <p className={styles.ticketCode}>{folio}</p>
                        {!eligible(folio) && <p className={styles.notice}>{postponed ? 'Acceso pendiente de nueva fecha' : 'Folio sin acceso vigente'}</p>}
                      </div>
                      {eligible(folio) && <CopyText label="Copiar folio" accessibleLabel={`Copiar folio de ${participant?.name || `participante ${index + 1}`}`} copied="Folio copiado." value={() => folio} />}
                    </li>;
                  })}
                </ul>}
              </div>
              <div className={styles.ticketFoot}>
                <p><strong>El día de la carrera</strong></p>
                <p>{activeFolios.length > 0 ? race?.pickup_details || 'Conserva tu folio. Consulta la página de la carrera para ver novedades sobre la entrega de kits.' : 'Consulta el estado del pedido antes de acudir a la carrera.'}</p>
                <div className={styles.inlineActions}>
                  <Link data-actv-nav-item="tabs" href={race?.slug ? racePath + '#informacion-carrera' : racePath} className={styles.outline}>{race?.slug ? 'Ver salida y entrega de kit' : 'Ver calendario'} <ArrowUpRight size={16} aria-hidden="true" /></Link>
                  {order.receipt && <a href="#guest-receipt-title" className={styles.textButton}>Ver comprobante</a>}
                  <button data-actv-command="text" className={styles.textButton} type="button" disabled={checking} onClick={() => { setChecking(true); setError(''); setPollRound(round => round + 1); }}>{checking ? 'Consultando…' : 'Actualizar estado'}</button>
                </div>
                <CopyText label="Copiar enlace privado del pedido" copied="Enlace privado copiado." value={statusLink} />
                <Link data-actv-nav-item="tabs" href={orderClaimPath(orderId, token ?? "")} className={styles.textButton}>Vincular este pedido en Mi ACTV</Link>
                <small>{order.folios.length > 1 ? 'Comparte solo el folio de cada persona. El enlace privado muestra todo el pedido.' : 'Guarda este enlace en un lugar privado para consultar el estado y el comprobante.'}</small>
              </div>
            </section>
          </div>
        ) : (
          <div className={styles.statePanel}>
            {!order && error && <p role="alert" className={styles.error}>{error}</p>}
            {!order && !error && <p role="status">Consultando el estado del pedido…</p>}
            {needsRecovery && <PassRecovery />}
            {order && !eventCanceled && (
              <p>
                {order.status === 'pending'
                  ? canceled ? 'Si no completaste el pago, puedes volver. Si ya pagaste, consulta el estado antes de intentarlo de nuevo.'
                    : 'Estamos esperando la confirmación de pago. Si ya pagaste, espera aquí o guarda el enlace para volver a consultar.'
                  : orderMessages[order.status] ?? 'Conserva el enlace para consultar tu pedido.'}
              </p>
            )}
            {eventCanceled && <p>La carrera ya no se realizará. Conserva el enlace y consulta con el organizador si necesitas información sobre el pago.</p>}
            {order && lastChecked && <p role="status" className={styles.checkTime}>
              Última consulta: {checkTime.format(lastChecked)}.{autoChecking && ' Actualizando automáticamente.'}
            </p>}
            {hasToken && (
              <div className={styles.stateActions}>
                {canResume && (order?.resumeInApp && race?.slug && token
                  ? <Link data-actv-command="primary" className={styles.action} prefetch={false} href={resumeOrderPath(race.slug, orderId, token)}>Volver al pago</Link>
                  : <button data-actv-command="primary" type="button" className={styles.action} disabled={resuming} onClick={resumeCheckout}>{resuming ? 'Abriendo pago…' : 'Volver al pago'}</button>)}
                <button data-actv-command="text" type="button" className={styles.outline} disabled={checking || resuming} onClick={() => { setChecking(true); setError(''); setPollRound((round) => round + 1); }}>{checking ? 'Consultando…' : 'Actualizar estado'}</button>
                {order && <CopyText label="Copiar enlace privado del pedido" copied="Enlace privado copiado." value={statusLink} />}
              </div>
            )}
            <div className={styles.inlineActions}>
              {race?.slug && <Link data-actv-nav-item="tabs" href={racePath} className={styles.textButton}>Ver carrera</Link>}
              {!needsRecovery && <Link data-actv-nav-item="tabs" href="/mi-actv?pedidos=1#pedidos" className={styles.textButton}>
                Mis pedidos en Mi ACTV <ArrowUpRight size={16} aria-hidden="true" />
              </Link>}
            </div>
          </div>
        )}
        {order?.receipt && <GuestPaymentReceipt receipt={order.receipt} eventName={race?.name} />}
        </div>
      </div>
    </PublicSite>
  );
}

function CopyText({ label, accessibleLabel = label, copied, value }: {
  label: string;
  accessibleLabel?: string;
  copied: string;
  value: () => string;
}) {
  const [manual, setManual] = useState('');
  const [feedback, setFeedback] = useState('');
  const fallback = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!manual) return;
    fallback.current?.focus();
    fallback.current?.select();
  }, [manual]);

  async function copy() {
    const text = value();
    try {
      await navigator.clipboard.writeText(text);
      setManual('');
      setFeedback(copied);
    } catch {
      setManual(text);
      setFeedback('Selecciona y copia el texto.');
    }
  }

  return <div>
    <button data-actv-command="secondary" type="button" className={styles.outline} aria-label={accessibleLabel} onClick={() => void copy()}>
      <Clipboard size={16} aria-hidden="true" /> {label}
    </button>
    {manual && <label className={styles.copyFallback}>{accessibleLabel}
      <input className={styles.input} ref={fallback} readOnly value={manual} />
    </label>}
    {feedback && <p role="status" className="actv-feedback">{feedback}</p>}
  </div>;
}
