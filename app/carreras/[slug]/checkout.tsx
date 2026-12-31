'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { formattedPrice, paymentFunction, PaymentsError, providerLabels, type MercadoPagoPayment as MercadoPagoState, type OnlineProvider, type OrderStatus, type PackageNumber, type Race, type StartedOrder, type StripeElementsPayment } from '../../_pagos/api';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import styles from '../../_pagos/race-journey.module.css';
import RegistrationConsentFields from '../../../components/RegistrationConsentFields';
import { consentFor, participantFields, type ParticipantData } from '../../../lib/registration-contract';
import StripePayment from './stripe-payment';
import MercadoPagoPayment, { MercadoPagoChallenge } from './mercado-pago-payment';

type Participant = ParticipantData & {
  nombre: string;
  apellido: string;
  telefono: string;
  telefono_emergencia: string;
  talla_playera: string;
  package: PackageNumber;
};

type ParticipantForm = Participant & { rowId: string; noticeAccepted: boolean; waiverAccepted: boolean };
type RequestIdentity = { eventId: string; idempotencyKey: string; provider?: OnlineProvider };

const newParticipant = (option: PackageNumber): ParticipantForm => ({
  rowId: crypto.randomUUID(), package: option, nombre: '', apellido: '', telefono: '',
  telefono_emergencia: '', talla_playera: '',
  noticeAccepted: false, waiverAccepted: false,
});

const fields = [
  ['nombre', 'Nombre', 'text'], ['apellido', 'Apellido', 'text'],
  ['telefono', 'Teléfono', 'tel'], ['telefono_emergencia', 'Teléfono de emergencia', 'tel'],
] as const;

export default function Checkout({ slug }: { slug: string }) {
  const [race, setRace] = useState<Race | null>(null);
  const [participants, setParticipants] = useState<ParticipantForm[]>([]);
  const [buyerEmail, setBuyerEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const paymentInProgress = useRef(false);
  const storageKey = `actv:race-payment:${slug}`;
  const requestIdentity = useRef<RequestIdentity | null>(null);
  const [recovering, setRecovering] = useState(true);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [recoveryRound, setRecoveryRound] = useState(0);
  const [order, setOrder] = useState<StartedOrder | null>(null);
  const [provider, setProvider] = useState<OnlineProvider>('stripe');
  const [providerLocked, setProviderLocked] = useState(false);
  const [payment, setPayment] = useState<StripeElementsPayment>();
  const [mercadoPago, setMercadoPago] = useState<MercadoPagoState>();
  const [openRound, setOpenRound] = useState(0);
  const [checking, setChecking] = useState(false);
  const orderId = order?.orderId;
  const orderToken = order?.orderToken;
  const usesMercadoPago = order?.provider === 'mercadopago';

  const updateOrderStatus = useCallback((orderId: string, status: OrderStatus) => {
    setOrder(current => current?.orderId === orderId ? { ...current, ...status } : current);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('payment_intent_client_secret')) {
      for (const key of ['payment_intent', 'payment_intent_client_secret', 'redirect_status']) url.searchParams.delete(key);
      window.history.replaceState(window.history.state, '', url);
    }
    const controller = new AbortController();
    async function recover() {
      try {
        const saved = sessionStorage.getItem(storageKey);
        if (!saved) return;
        const identity = JSON.parse(saved) as RequestIdentity;
        requestIdentity.current = identity;
        setProvider(identity.provider ?? 'stripe');
        setProviderLocked(true);
        try {
          const current = await paymentFunction<StartedOrder>('actv-checkout', {
            action: identity.provider === 'mercadopago' ? 'recover_mp' : 'recover_elements', ...identity,
          }, controller.signal);
          if (!controller.signal.aborted) setOrder(current);
        } catch (error) {
          // Keep the same key even if reservation creation has not reached the DB yet.
          if (!(error instanceof PaymentsError && error.status === 404)) throw error;
        }
      } catch {
        if (!controller.signal.aborted) setRecoveryFailed(true);
      } finally {
        if (!controller.signal.aborted) setRecovering(false);
      }
    }
    void recover();
    return () => controller.abort();
  }, [storageKey, recoveryRound]);

  useEffect(() => {
    if (!orderId || !orderToken) return;
    const controller = new AbortController();
    paymentFunction<OrderStatus & { payment?: StripeElementsPayment; mercadoPago?: MercadoPagoState }>('actv-checkout', {
      action: usesMercadoPago ? 'open_mp' : 'open_elements', orderId, orderToken,
    }, controller.signal).then(({ payment, mercadoPago, ...status }) => {
      if (controller.signal.aborted) return;
      updateOrderStatus(orderId, status);
      setPayment(payment);
      setMercadoPago(mercadoPago);
      setChecking(status.status === 'pending' && !payment && !mercadoPago?.retryAllowed);
    }).catch(() => {
      if (!controller.signal.aborted) setError('No pudimos abrir el pago. Vuelve a consultar este pedido.');
    });
    return () => controller.abort();
  }, [orderId, orderToken, openRound, updateOrderStatus, usesMercadoPago]);

  useEffect(() => {
    if (!checking || !orderId || !orderToken) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let retries = 0;
    const check = async () => {
      try {
        const { mercadoPago, ...status } = await paymentFunction<OrderStatus & { mercadoPago?: MercadoPagoState }>('actv-checkout', {
          action: usesMercadoPago ? 'open_mp' : 'status', orderId, orderToken,
        }, controller.signal);
        if (controller.signal.aborted) return;
        updateOrderStatus(orderId, status);
        if (mercadoPago?.challenge || mercadoPago?.retryAllowed || status.status !== 'pending') setMercadoPago(mercadoPago);
        if (status.stripeRetryAllowed) {
          setChecking(false);
          setError('No se autorizó el pago. Puedes volver a intentar con tu tarjeta.');
          setOpenRound(round => round + 1);
          return;
        }
        setError('');
        if (status.status !== 'pending' || mercadoPago?.retryAllowed) { setChecking(false); return; }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof PaymentsError && [400, 403, 404].includes(error.status)) {
          setError('No pudimos verificar este pedido.');
          setChecking(false);
          return;
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(resumeCheck, Math.min(4000 * 2 ** retries++, 20_000));
    };
    let inFlight = false;
    const resumeCheck = async () => {
      if (controller.signal.aborted || inFlight) return;
      clearTimeout(timer);
      inFlight = true;
      try {
        await check();
      } finally {
        inFlight = false;
      }
    };
    const onOnline = () => {
      retries = 0;
      void resumeCheck();
    };
    window.addEventListener('online', onOnline);
    void resumeCheck();
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [checking, orderId, orderToken, updateOrderStatus, usesMercadoPago]);

  useEffect(() => {
    const request = new AbortController();
    paymentFunction<{ event: Race }>('actv-checkout', { action: 'event', slug }, request.signal)
      .then(({ event }) => {
        if (request.signal.aborted) return;
        setRace(event);
        setParticipants(event.options.length ? [newParticipant(event.options[0].id)] : []);
      })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return;
        setError(cause instanceof PaymentsError && cause.status === 404
          ? 'Esta carrera no tiene inscripciones en línea disponibles.'
          : 'No pudimos cargar la carrera. Intenta de nuevo.');
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [slug, reload]);

  function updateParticipant(rowId: string, change: Partial<ParticipantForm>) {
    setParticipants((current) => current.map((item) => item.rowId === rowId ? { ...item, ...change } : item));
  }

  async function startCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!race || !selectedProvider || recovering || recoveryFailed || order || paymentInProgress.current) return;
    const payload = {
      eventId: race.id,
      buyerEmail: buyerEmail.trim().toLowerCase(),
      participants: participants.map(({ rowId: _rowId, noticeAccepted, waiverAccepted, ...participant }) => ({
        ...Object.fromEntries(Object.entries(participant).map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])),
        consent: consentFor(race.registrationPolicy ?? null, noticeAccepted, waiverAccepted),
      })),
    };
    if (participants.some(({ nombre, apellido, telefono, telefono_emergencia }) =>
      !nombre.trim() || !apellido.trim() || telefono.trim().length < 7 || telefono_emergencia.trim().length < 7)) {
      setError('Completa el nombre, apellido y los teléfonos de cada participante.');
      return;
    }
    paymentInProgress.current = true;
    setSubmitting(true);
    setError('');
    try {
      const identity = requestIdentity.current ?? { eventId: race.id, idempotencyKey: crypto.randomUUID(), provider: selectedProvider };
      sessionStorage.setItem(storageKey, JSON.stringify(identity));
      requestIdentity.current = identity;
      setProviderLocked(true);
      const url = new URL(location.href);
      url.searchParams.set('pago', 'retomar');
      window.history.replaceState(window.history.state, '', url);
      const current = await paymentFunction<StartedOrder>('actv-checkout', {
        action: identity.provider === 'mercadopago' ? 'reserve_mp' : 'reserve_elements', ...payload, ...identity,
      });
      setOrder(current);
    } catch (cause) {
      const status = cause instanceof PaymentsError ? cause.status : 0;
      const message = status === 409 ? 'No pudimos reservar con estos datos. Consulta el mismo pedido o revisa la disponibilidad.'
        : status === 400 ? 'Revisa los datos de contacto y de los participantes.'
          : 'No pudimos preparar este pedido. Puedes volver a intentar.';
      setError(message);
      if (requestIdentity.current && status !== 400) setRecoveryRound(round => round + 1);
    } finally {
      paymentInProgress.current = false;
      setSubmitting(false);
    }
  }

  async function cancelOrder() {
    if (!orderId || !orderToken || paymentInProgress.current) return;
    paymentInProgress.current = true;
    setSubmitting(true);
    setError('');
    try {
      const status = await paymentFunction<OrderStatus>('actv-checkout', {
        action: usesMercadoPago ? 'cancel_mp' : 'cancel_elements', orderId, orderToken,
      });
      updateOrderStatus(orderId, status);
      setPayment(undefined);
      if (status.status !== 'pending') setMercadoPago(undefined);
      setChecking(status.status === 'pending');
    } catch {
      setPayment(undefined);
      setChecking(true);
      setError('Todavía no pudimos confirmar el resultado de la cancelación.');
    } finally {
      paymentInProgress.current = false;
      setSubmitting(false);
    }
  }

  async function payMercadoPago(card: { cardToken: string; method: string; issuer?: string }) {
    if (!orderId || !orderToken) return;
    setError('');
    try {
      const { mercadoPago, ...status } = await paymentFunction<OrderStatus & { mercadoPago?: MercadoPagoState }>('actv-checkout', {
        action: 'submit_mp', orderId, orderToken, ...card,
      });
      updateOrderStatus(orderId, status);
      setMercadoPago(mercadoPago);
      setChecking(status.status === 'pending' && !mercadoPago?.retryAllowed);
      if (mercadoPago?.retryAllowed) setError('El intento anterior terminó sin pago. Puedes usar otra tarjeta.');
    } catch {
      setMercadoPago(undefined);
      setChecking(true);
    }
  }

  const maxParticipants = Math.min(race?.limits?.maxParticipants ?? 20, race?.available ?? Infinity);
  const providers = (race?.paymentProviders ?? ['stripe'] as OnlineProvider[]).filter(value =>
    value !== 'stripe' || race?.stripeElementsAvailable !== false);
  const selectedProvider = providerLocked || providers.includes(provider) ? provider : providers[0];
  const total = participants.reduce((amount, row) =>
    amount + (race?.options.find((option) => option.id === row.package)?.amountMinor ?? 0), 0);

  return (
    <PublicSite active="/carreras">
      <div className={styles.section}>
      <Link className={styles.back} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
      <header className={styles.heading}>
        <p className={styles.kicker}>Inscripción</p>
        <h1>{race?.name ?? 'Inscripción a la carrera'}</h1>
        {race?.date && <p className={styles.raceMeta}><time dateTime={race.date}>{raceDate(race.date)}</time></p>}
        {race?.description && <p className={styles.description}>{race.description}</p>}
      </header>
      {loading && <p role="status" className={styles.notice}>Cargando la carrera…</p>}
      {!race && error && (
        <>
          <p role="alert" className={styles.error}>{error}</p>
          <button type="button" className={styles.outline} onClick={() => { setLoading(true); setReload((n) => n + 1); }}>Volver a cargar</button>
        </>
      )}
      {recovering && <p role="status" className={styles.notice}>Buscando un pedido en curso…</p>}
      {recoveryFailed && <div className={styles.notice}>
        <p>No pudimos recuperar el pedido en curso.</p>
        <button type="button" className={styles.outline} onClick={() => {
          setRecovering(true); setRecoveryFailed(false); setRecoveryRound(round => round + 1);
        }}>Volver a consultar</button>
      </div>}
      {order && <section className={styles.participant} aria-live="polite">
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {order.status === 'issued' && order.folios.length > 0 && <>
          <h2>Inscripción confirmada</h2>
          <ul>{order.folios.map(folio => <li key={folio}>Folio {folio}</li>)}</ul>
        </>}
        {order.status === 'review' && <p>Recibimos el pago y estamos revisando la inscripción. Pedido {order.orderId}.</p>}
        {order.status === 'voided' && <p>La inscripción de este pedido quedó anulada.</p>}
        {order.status === 'closed' && <>
          <p>El pedido quedó cerrado.</p>
          <button type="button" className={styles.outline} onClick={() => {
            sessionStorage.removeItem(storageKey);
            requestIdentity.current = null;
            setProviderLocked(false);
            const url = new URL(location.href);
            url.searchParams.delete('pago');
            window.history.replaceState(window.history.state, '', url);
            setOrder(null); setError(''); setLoading(true); setReload(round => round + 1);
          }}>Volver a la inscripción</button>
        </>}
        {order.status === 'pending' && (payment ? <StripePayment payment={payment}
          amount={formattedPrice(order.amount ?? total, order.currency ?? 'mxn')}
          verify={() => { setError(''); setPayment(undefined); setChecking(true); }} cancel={cancelOrder} />
          : mercadoPago?.challenge ? <MercadoPagoChallenge {...mercadoPago.challenge} />
          : mercadoPago?.retryAllowed && order.amount ? <>
            <MercadoPagoPayment publicKey={mercadoPago.publicKey} amount={order.amount}
              total={formattedPrice(order.amount, order.currency ?? 'mxn')} onPay={payMercadoPago} />
            <button type="button" className={styles.outline} disabled={submitting} onClick={() => void cancelOrder()}>
              Cancelar el pedido
            </button>
          </> : <>
          <p role="status">{checking ? 'Estamos verificando tu pago.' : 'El pago sigue pendiente.'}</p>
          <button type="button" className={styles.outline} disabled={submitting} onClick={() => {
            setChecking(false); setError(''); setOpenRound(round => round + 1);
          }}>Revisar o continuar pago</button>
          {!usesMercadoPago && <button type="button" className={styles.outline} disabled={submitting} onClick={() => void cancelOrder()}>
            Cancelar el pedido
          </button>}
        </>)}
      </section>}
      {race && !order && !recovering && !recoveryFailed && (
        <>
          {race.options.length === 0 || maxParticipants <= 0 ? (
            <p className={styles.notice}>No hay lugares disponibles para inscripción en línea.</p>
          ) : providers.length === 0 ? (
            <p className={styles.notice}>El pago en línea no está disponible en este momento.</p>
          ) : (
            <form onSubmit={startCheckout} className={styles.layout}>
              <fieldset disabled={submitting} className={styles.fields}>
                <label className={styles.emailField}>
                  Correo de contacto para el pedido
                  <input autoComplete="email" type="email" value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} className={styles.input} required maxLength={250} />
                </label>
                {participants.map((participant, index) => (
                  <section key={participant.rowId} className={styles.participant}>
                    <div className={styles.participantHeader}>
                      <h2>Participante {index + 1}</h2>
                      {participants.length > 1 && (
                        <button type="button" aria-label={`Quitar participante ${index + 1}`} className={styles.textButton} onClick={() => setParticipants((rows) => rows.filter((row) => row.rowId !== participant.rowId))}>Quitar</button>
                      )}
                    </div>
                    <div className={styles.fieldGrid}>
                      {fields.map(([field, label, type]) => (
                        <label key={field} className={styles.field}>{label}
                          <input minLength={type === 'tel' ? 7 : 1} maxLength={type === 'tel' ? 30 : 100} className={styles.input} type={type} required value={participant[field]} onChange={(e) => updateParticipant(participant.rowId, { [field]: e.target.value })} />
                        </label>
                      ))}
                      <label className={styles.field}>Paquete
                        <select className={styles.input} value={participant.package} onChange={(e) => updateParticipant(participant.rowId, { package: Number(e.target.value) as PackageNumber })}>
                          {race.options.map(({ id, name, amountMinor, currency }) => <option key={id} value={id}>{name} · {formattedPrice(amountMinor, currency)}</option>)}
                        </select>
                      </label>
                      <label className={styles.field}>Talla de playera
                        <select className={styles.input} required value={participant.talla_playera} onChange={(e) => updateParticipant(participant.rowId, { talla_playera: e.target.value })}>
                          <option value="">Selecciona una talla</option>
                          {['XS', 'S', 'M', 'L', 'XL', 'XXL'].map((size) => <option key={size}>{size}</option>)}
                        </select>
                      </label>
                      {participantFields.filter(([key]) => !['nombre', 'apellido', 'telefono', 'telefono_emergencia', 'talla_playera'].includes(key)
                        && race.registrationPolicy?.required_fields.includes(key)).map(([key, label, type, max]) => <label key={key} className={styles.field}>{label}
                        <input className={styles.input} type={type} maxLength={max} required value={participant[key] ?? ''} onChange={event => updateParticipant(participant.rowId, { [key]: event.target.value })} />
                      </label>)}
                    </div>
                    <RegistrationConsentFields policy={race.registrationPolicy ?? null} notice={participant.noticeAccepted} waiver={participant.waiverAccepted}
                      onNotice={value => updateParticipant(participant.rowId, { noticeAccepted: value })} onWaiver={value => updateParticipant(participant.rowId, { waiverAccepted: value })} />
                  </section>
                ))}
                {participants.length < maxParticipants && (
                  <button type="button" className={`${styles.outline} ${styles.add}`} onClick={() => setParticipants((rows) => [...rows, newParticipant(race.options[0].id)])}>
                    Agregar participante <Plus size={15} aria-hidden="true" />
                  </button>
                )}
              </fieldset>
              <aside className={styles.summary} aria-labelledby="order-summary">
                <RacePhoto className={styles.summaryPhoto} sizes="(max-width: 760px) 90vw, 390px" />
                <div className={styles.summaryBody}>
                  <div className={styles.summaryTitle}>
                    <h2 id="order-summary">Tu inscripción</h2>
                    <span>{participants.length} {participants.length === 1 ? 'participante' : 'participantes'}</span>
                  </div>
                  <p className={styles.total} aria-live="polite">
                    <span>Total</span> <strong>{formattedPrice(total, race.options[0].currency)} {race.options[0].currency.toUpperCase()}</strong>
                  </p>
                  {providers.length > 1 && <fieldset disabled={submitting || providerLocked} className={styles.providers}>
                    <legend>Pagar con</legend>
                    {providers.map(value => <label key={value}>
                      <input type="radio" name="provider" value={value} checked={selectedProvider === value}
                        onChange={() => setProvider(value)} /> {providerLabels[value]}
                    </label>)}
                  </fieldset>}
                  {error && <p role="alert" className={styles.error}>{error}</p>}
                  {error && <button type="button" className={styles.outline} onClick={() => { setLoading(true); setReload(value => value + 1); }}>Actualizar carrera y documentos</button>}
                  <button type="submit" className={styles.action} disabled={submitting}>
                    {submitting ? 'Reservando…' : 'Continuar al pago'} <ArrowRight size={19} aria-hidden="true" />
                  </button>
                </div>
              </aside>
            </form>
          )}
        </>
      )}
      </div>
    </PublicSite>
  );
}
