'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, Check, Clipboard } from 'lucide-react';
import { goToCheckout, orderStatusPath, paymentFunction, PaymentsError, resumeOrderPath, type OrderStatus } from '../../_pagos/api';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import { actvPhotography } from '../../_pagos/race-photography';
import { RacePhotoSequence } from '../../_pagos/race-photo-sequence';
import { GuestPaymentReceipt } from './guest-receipt';
import styles from '../../_pagos/race-journey.module.css';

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
  if (token) return token;
  try { return sessionStorage.getItem(`actv:payment:${orderId}`); } catch { return null; }
}

function paymentId() {
  const value = new URLSearchParams(window.location.search).get('payment_id');
  return value && /^[1-9]\d{0,18}$/.test(value) ? value : undefined;
}

export default function Status({ orderId, canceled }: { orderId: string; canceled: boolean }) {
  const [order, setOrder] = useState<OrderStatus | null>(null);
  const [error, setError] = useState('');
  const [pollRound, setPollRound] = useState(0);
  const [checking, setChecking] = useState(true);
  const [autoChecking, setAutoChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date>();
  const [hasToken, setHasToken] = useState(false);
  const [resuming, setResuming] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    const token = statusToken(orderId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    async function checkOrder() {
      setHasToken(Boolean(orderId && token));
      if (!orderId || !token) {
        setError('Abre el enlace completo del pedido para consultar tu inscripción.');
        setChecking(false);
        return;
      }
      setChecking(true);
      try {
        const current = await paymentFunction<OrderStatus>('actv-checkout', { action: 'status', orderId, orderToken: token, paymentId: paymentId() }, request.signal);
        if (request.signal.aborted) return;
        setError('');
        setOrder(current);
        setLastChecked(new Date());
        if (current.status === 'pending' && attempts < 8) {
          setAutoChecking(true);
          attempts += 1;
          timer = setTimeout(checkOrder, Math.min(3000 * 2 ** (attempts - 1), 18_000) + Math.random() * 1000);
        } else {
          setAutoChecking(false);
        }
      } catch (cause) {
        if (request.signal.aborted) return;
        const missing = cause instanceof PaymentsError && (cause.status === 403 || cause.status === 404);
        if (!missing && attempts < 8) {
          attempts += 1;
          timer = setTimeout(checkOrder, Math.min(3000 * 2 ** (attempts - 1), 18_000) + Math.random() * 1000);
          return;
        }
        setError(missing ? 'No encontramos el pedido con este enlace.'
          : 'No pudimos consultar el pedido. Intenta actualizar el estado.');
        setAutoChecking(false);
      } finally {
        if (!request.signal.aborted) setChecking(false);
      }
    }

    void checkOrder();
    return () => { request.abort(); clearTimeout(timer); };
  }, [orderId, pollRound]);

  async function resumeCheckout() {
    const token = statusToken(orderId);
    if (!token || resuming) return;
    setResuming(true);
    setError('');
    try {
      if (order?.resumeInApp && order.race?.slug) {
        window.location.assign(resumeOrderPath(order.race.slug, orderId, token));
        return;
      }
      const result = await paymentFunction<OrderStatus & { checkoutUrl?: string }>('actv-checkout', {
        action: 'resume', orderId, orderToken: token, paymentId: paymentId(),
      });
      if (result.checkoutUrl) {
        goToCheckout(result.checkoutUrl, result.provider ?? 'stripe');
        return;
      }
      setOrder((current) => current && current.status !== 'pending' && result.status === 'pending' ? current : result);
      if (result.status === 'pending') setError('El pago sigue pendiente y no se abrió. Actualiza el estado antes de iniciar otro pedido.');
    } catch {
      setError('No pudimos reabrir este pago. Actualiza el estado antes de iniciar otro pedido.');
    }
    setResuming(false);
  }

  const race = order?.race;
  const eventCanceled = race?.phase === 'cancelled' || order?.receipt?.admission === 'cancelled';
  const admissionUnknown = order?.admissionStatusKnown === false && !order.receipt;
  const canResume = !eventCanceled && order?.status === 'pending' && !order.paymentNeedsReview &&
    (order.resumeInApp ? Boolean(race?.slug) : canceled);
  const confirmed = Boolean(order?.status === 'issued' && order.folios.length > 0 && !eventCanceled && !admissionUnknown);
  const title = eventCanceled ? 'Carrera cancelada'
    : order && (order.status !== 'issued' || confirmed) ? labels[order.status] : 'Estado de la inscripción';
  const racePath = race?.slug ? '/carreras/' + encodeURIComponent(race.slug) : '/carreras';
  const statusLink = () => new URL(orderStatusPath(orderId, statusToken(orderId) ?? ''), window.location.origin).href;

  return (
    <PublicSite active="/registro/estado">
      <div className={styles.section}>
        <Link data-actv-nav-item="tabs" className={styles.back} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
        <header className={`${styles.heading} ${styles.statusHeading} ${styles.photoContext}`} data-compact="true">
          <div aria-live="polite"><h1 key={title} data-actv-swap>{title}</h1></div>
          <RacePhoto src={race?.image_url} fallback={actvPhotography.contas}
            className={styles.contextPhoto} sizes="(max-width: 620px) 36vw, 39vw" />
        </header>
        {race && (eventCanceled || race.phase === 'postponed' || race.public_message) && (
          <section className={styles.workflowPanel + ' actv-reveal'} aria-labelledby="event-notice">
            <h2 id="event-notice">{race.phase === 'postponed' ? 'Carrera aplazada' : 'Aviso de la carrera'}</h2>
            <p><strong>{race.name}</strong>{race.date && <> · <time dateTime={race.date}>{raceDate(race.date)}</time></>}</p>
            {race.public_message && <p>{race.public_message}</p>}
          </section>
        )}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {admissionUnknown && <p role="status" className={styles.notice}>El estado de admisión está por verificar. Actualiza el pedido antes de acudir a la carrera.</p>}
        {order?.receipt && <GuestPaymentReceipt receipt={order.receipt} eventName={race?.name} />}
        {order?.receiptUnavailable && <div className={styles.notice}><p role="status">El comprobante todavía no está disponible.</p><button data-actv-command="text" type="button" disabled={checking} onClick={() => { setChecking(true); setError(''); setPollRound(round => round + 1); }}>{checking ? 'Consultando…' : 'Volver a consultar'}</button></div>}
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
                {order.folios.length === 1 ? <>
                  <ul className={styles.folios + ' ' + styles.singleFolio} role="list"><li>{order.folios[0]}</li></ul>
                  <CopyText label="Copiar folio" copied="Folio copiado." value={() => order.folios[0]} />
                </> : <ul className={styles.ticketRows} role="list">
                  {order.folios.map((folio, index) => {
                    const participant = order.participants?.find(row => row.folio === folio);
                    return <li key={folio}>
                      <p><strong>{participant?.name || `Participante ${index + 1}`}</strong>{participant?.packageName && <> · {participant.packageName}</>}</p>
                      <p className={styles.ticketCode}>{folio}</p>
                      <CopyText label="Copiar folio" accessibleLabel={`Copiar folio de ${participant?.name || `participante ${index + 1}`}`} copied="Folio copiado." value={() => folio} />
                    </li>;
                  })}
                </ul>}
              </div>
              <div className={styles.ticketFoot}>
                <p><strong>El día de la carrera</strong></p>
                <p>{race?.pickup_details || 'Conserva tu folio. Consulta la página de la carrera para ver novedades sobre la entrega de kits.'}</p>
                <div className={styles.inlineActions}>
                  <Link data-actv-nav-item="tabs" href={race?.slug ? racePath + '#informacion-carrera' : racePath} className={styles.outline}>{race?.slug ? 'Ver salida y entrega de kit' : 'Ver calendario'} <ArrowUpRight size={16} aria-hidden="true" /></Link>
                  <Link data-actv-nav-item="tabs" href="/mi-actv" className={styles.textButton}>Ver mis folios en Mi ACTV</Link>
                </div>
                <CopyText label="Copiar enlace privado del pedido" copied="Enlace privado copiado." value={statusLink} />
                {order.folios.length > 1 && <small>Comparte solo el folio de cada persona. El enlace privado muestra todo el pedido.</small>}
              </div>
            </section>
          </div>
        ) : (
          <div className={styles.statePanel}>
            {!order && !error && <p role="status">Consultando el estado del pedido…</p>}
            {order && !eventCanceled && (
              <p>
                {order.status === 'pending'
                  ? canceled ? 'Si no completaste el pago, puedes volver. Si ya pagaste, consulta el estado antes de intentarlo de nuevo.'
                    : 'Estamos esperando la confirmación de pago. Si ya pagaste, espera aquí o guarda el enlace para volver a consultar.'
                  : orderMessages[order.status] ?? 'Conserva el enlace para consultar tu pedido.'}
              </p>
            )}
            {eventCanceled && <p>La carrera ya no se realizará. Conserva el enlace y consulta con el organizador si necesitas información sobre el pago.</p>}
            {lastChecked && <p role="status" className={styles.checkTime}>
              Última consulta: {checkTime.format(lastChecked)}.{autoChecking && ' Actualizando automáticamente.'}
            </p>}
            {hasToken && (
              <div className={styles.stateActions}>
                {canResume && <button data-actv-command="primary" type="button" className={styles.action} disabled={resuming} onClick={resumeCheckout}>{resuming ? 'Abriendo pago…' : 'Volver al pago'}</button>}
                <button data-actv-command="text" type="button" className={styles.outline} disabled={checking || resuming} onClick={() => { setChecking(true); setError(''); setPollRound((round) => round + 1); }}>{checking ? 'Consultando…' : 'Actualizar estado'}</button>
                {order && <CopyText label="Copiar enlace privado del pedido" copied="Enlace privado copiado." value={statusLink} />}
              </div>
            )}
            <div className={styles.inlineActions}>
              {race?.slug && <Link data-actv-nav-item="tabs" href={racePath} className={styles.textButton}>Ver carrera</Link>}
              <Link data-actv-command={hasToken ? undefined : 'primary'} data-actv-nav-item={hasToken ? 'tabs' : undefined}
                href="/mi-actv?pedidos=1#pedidos" className={styles.textButton}>
                Consultar mis pedidos en Mi ACTV <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
        )}
        <RacePhotoSequence id="receipt-photo-moments" title="Del kit a la salida"
          order={['preparation', 'start']} />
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
