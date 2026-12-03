'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { formattedPrice, goToCheckout, orderStatusPath, paymentFunction, PaymentsError, providerLabels, type OnlineProvider, type PackageNumber, type Race, type StartedOrder } from '../../_pagos/api';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import styles from '../../_pagos/race-journey.module.css';
import RegistrationConsentFields from '../../../components/RegistrationConsentFields';
import { consentFor, participantFields, type ParticipantData } from '../../../lib/registration-contract';

type Participant = ParticipantData & {
  nombre: string;
  apellido: string;
  telefono: string;
  telefono_emergencia: string;
  talla_playera: string;
  package: PackageNumber;
};

type ParticipantForm = Omit<Participant, 'package'> & {
  rowId: string;
  package: PackageNumber | '';
  noticeAccepted: boolean;
  waiverAccepted: boolean;
};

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
  const [provider, setProvider] = useState<OnlineProvider>('stripe');
  const [lockedProvider, setLockedProvider] = useState<OnlineProvider | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState('');
  const formHeading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef<{ payload: string; key: string; provider: OnlineProvider } | null>(null);
  const paymentInProgress = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    paymentFunction<{ event: Race }>('actv-checkout', { action: 'event', slug }, request.signal)
      .then(({ event }) => {
        if (request.signal.aborted) return;
        setRace(event);
        setProvider(current => event.paymentProviders?.includes(current) ? current : event.paymentProviders?.[0] ?? 'stripe');
        setParticipants(rows => rows.length ? rows.map(row => ({
          ...row,
          package: event.options.some(option => option.id === row.package) ? row.package : '',
          noticeAccepted: false,
          waiverAccepted: false,
        })) : event.options.length ? [newParticipant(event.options[0].id)] : []);
        setError('');
        setNeedsRefresh(false);
        if (reload) setRefreshNotice('Datos de la carrera actualizados. Conservamos los datos de tu grupo. Revisa los paquetes, lugares y documentos vigentes.');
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
    if (!race || needsRefresh || loading || paymentInProgress.current || participants.length > maxParticipants) return;
    const payload = {
      eventId: race.id,
      buyerEmail: buyerEmail.trim().toLowerCase(),
      participants: participants.map(participant => ({
        ...Object.fromEntries(participantFields.map(([key]) => [key, participant[key]?.trim()])),
        package: participant.package,
        consent: consentFor(race.registrationPolicy ?? null, participant.noticeAccepted, participant.waiverAccepted),
      })),
    };
    if (participants.some(({ nombre, apellido, telefono, telefono_emergencia }) =>
      !nombre.trim() || !apellido.trim() || telefono.trim().length < 7 || telefono_emergencia.trim().length < 7)) {
      setError('Completa el nombre, apellido y los teléfonos de cada participante.');
      return;
    }
    if (!reviewing && !lockedProvider) {
      setError('');
      setReviewing(true);
      requestAnimationFrame(() => reviewHeading.current?.focus());
      return;
    }
    const payloadKey = JSON.stringify(payload);
    if (!attempt.current) attempt.current = { payload: payloadKey, key: crypto.randomUUID(), provider };
    if (attempt.current.payload !== payloadKey || attempt.current.provider !== provider) return;
    setLockedProvider(provider);
    paymentInProgress.current = true;
    setSubmitting(true);
    setError('');
    try {
      const order = await paymentFunction<StartedOrder>('actv-checkout', {
        action: 'start', ...payload, provider, idempotencyKey: attempt.current.key,
      });
      try { sessionStorage.setItem(`actv:payment:${order.orderId}`, order.orderToken); } catch { /* The return link also contains its token. */ }
      if (order.checkoutUrl) goToCheckout(order.checkoutUrl, order.provider ?? provider);
      else window.location.assign(orderStatusPath(order.orderId, order.orderToken));
    } catch (cause) {
      const code = cause instanceof PaymentsError ? cause.code : undefined;
      const reservationChanged = code === 'checkout_reservation_changed';
      const invalidRegistration = code === 'checkout_registration_invalid' || code === 'invalid_participants' || code === 'invalid_email';
      if (reservationChanged || invalidRegistration) {
        attempt.current = null;
        setLockedProvider(null);
        setReviewing(false);
        setNeedsRefresh(reservationChanged);
        requestAnimationFrame(() => formHeading.current?.focus());
      }
      const message = reservationChanged ? 'La carrera cambió antes de reservar. Actualiza la disponibilidad para revisar tus opciones.'
        : invalidRegistration ? 'Revisa el correo, los datos y los documentos de cada participante. Puedes actualizarlos y volver a revisar.'
          : 'No pudimos confirmar que se abriera el pago. Reintenta este mismo pedido para recuperar el intento original.';
      setError(message);
      paymentInProgress.current = false;
      setSubmitting(false);
    }
  }

  const maxParticipants = Math.min(race?.limits?.maxParticipants ?? 20, race?.available ?? Infinity);
  const providers = race?.paymentProviders ?? ['stripe' as const];
  const total = participants.reduce((amount, row) =>
    amount + (race?.options.find((option) => option.id === row.package)?.amountMinor ?? 0), 0);
  const canRegister = race && race.phase !== 'cancelled' && !race.sales_paused &&
    race.options.length > 0 && maxParticipants > 0 && providers.length > 0;

  function refreshRace() {
    setLoading(true);
    setRefreshNotice('');
    setReload(value => value + 1);
  }

  function editDetails() {
    setReviewing(false);
    requestAnimationFrame(() => formHeading.current?.focus());
  }

  return (
    <PublicSite active="/carreras">
      <div className={styles.section}>
      <Link className={styles.back} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
      <header className={styles.heading}>
        <p className={styles.kicker}>Detalles de la carrera</p>
        <h1>{race?.name ?? 'Inscripción a la carrera'}</h1>
        {race && <p className={styles.raceMeta}>
          {race.date && <time dateTime={race.date}>{raceDate(race.date)}</time>}
          {race.start_time && <span>{race.start_time.slice(0, 5)} · Hora local</span>}
          {race.distance && race.distance !== 'Por confirmar' && <span>{race.distance}</span>}
          {race.venue && <span>{race.venue}</span>}
        </p>}
        {race?.description && <p className={styles.description}>{race.description}</p>}
      </header>
      {loading && <p role="status" className={styles.notice}>Cargando la carrera…</p>}
      {!race && error && (
        <>
          <p role="alert" className={styles.error}>{error}</p>
          <button type="button" className={styles.outline} onClick={refreshRace}>Volver a cargar</button>
        </>
      )}
      {race && (
        <>
          {(race.phase === 'cancelled' || race.phase === 'postponed' || race.sales_paused || race.public_message) && (
            <section className={styles.workflowPanel} aria-labelledby="race-update">
              <h2 id="race-update">{race.phase === 'cancelled' ? 'Carrera cancelada' : race.phase === 'postponed' ? 'Carrera aplazada' : race.sales_paused ? 'Inscripciones pausadas' : 'Aviso de la carrera'}</h2>
              {race.public_message && <p>{race.public_message}</p>}
              {race.sales_paused && <Link className={styles.outline} href="/mi-actv">Consultar mis folios en Mi ACTV</Link>}
            </section>
          )}
          {!canRegister ? (
            <>
              {!race.sales_paused && race.phase !== 'cancelled' && <p className={styles.notice}>No hay lugares disponibles para inscripción en línea.</p>}
              {error && <p role="alert" className={styles.error}>{error}</p>}
              {race.phase !== 'cancelled' && <button type="button" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
              <RacePhoto src={race.image_url} className={styles.eventPhoto} sizes="(max-width: 760px) 90vw, 34rem" />
            </>
          ) : (
            <>
            <section className={styles.workflowPanel} aria-labelledby="registration-options">
              <h2 id="registration-options">Paquetes e inscripción</h2>
              <ul className={styles.reviewItems}>
                {race.options.map(option => <li key={option.id}><span>{option.name}</span><strong>{formattedPrice(option.amountMinor, option.currency)} {option.currency.toUpperCase()}</strong></li>)}
              </ul>
              {race.pickup_details && <p><strong>Entrega de kit.</strong> {race.pickup_details}</p>}
              <p>Inscríbete sin cuenta. Puedes agregar acompañantes.</p>
            </section>
            {!reviewing && <RacePhoto src={race.image_url} className={styles.eventPhoto} sizes="(max-width: 760px) 90vw, 34rem" />}
            <form onSubmit={startCheckout} className={styles.layout}>
              {reviewing ? <section className={styles.fields} aria-labelledby="review-title">
                <h2 id="review-title" className={styles.workflowTitle} tabIndex={-1} ref={reviewHeading}>2. Revisa tu inscripción</h2>
                <p>Correo de contacto: <strong>{buyerEmail.trim()}</strong></p>
                <ul className={styles.reviewItems}>
                  {participants.map((participant, index) => {
                    const option = race.options.find(item => item.id === participant.package);
                    return <li key={participant.rowId}>
                      <span><strong>{index + 1}. {participant.nombre} {participant.apellido}</strong><br />{option?.name} · Talla {participant.talla_playera}</span>
                      {option && <strong>{formattedPrice(option.amountMinor, option.currency)}</strong>}
                    </li>;
                  })}
                </ul>
                {!lockedProvider && <button type="button" className={styles.outline} onClick={editDetails}>Editar datos</button>}
              </section> : <fieldset disabled={submitting || lockedProvider !== null} className={styles.fields}>
                <h2 className={styles.workflowTitle} tabIndex={-1} ref={formHeading}>1. Datos de inscripción</h2>
                {refreshNotice && <p role="status" className={styles.notice}>{refreshNotice}</p>}
                {participants.length > maxParticipants && <p role="alert" className={styles.error}>Quedan {maxParticipants} lugares. Quita participantes para continuar.</p>}
                <label className={styles.emailField}>
                  Correo de contacto para el pedido
                  <input autoComplete="email" type="email" value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} className={styles.input} required maxLength={250} />
                </label>
                {participants.map((participant, index) => (
                  <section key={participant.rowId} className={styles.participant}>
                    <div className={styles.participantHeader}>
                      <h3>Participante {index + 1}</h3>
                      {participants.length > 1 && (
                        <button type="button" aria-label={`Quitar participante ${index + 1}`} className={styles.textButton} onClick={() => setParticipants((rows) => rows.filter((row) => row.rowId !== participant.rowId))}>Quitar</button>
                      )}
                    </div>
                    <div className={styles.fieldGrid}>
                      {fields.map(([field, label, type]) => (
                        <label key={field} className={styles.field}>{label}
                          <input autoComplete={field === 'nombre' ? `section-participant${index} given-name` : field === 'apellido' ? `section-participant${index} family-name` : field === 'telefono' ? `section-participant${index} tel` : undefined} minLength={type === 'tel' ? 7 : 1} maxLength={type === 'tel' ? 30 : 100} className={styles.input} type={type} required value={participant[field]} onChange={(e) => updateParticipant(participant.rowId, { [field]: e.target.value })} />
                        </label>
                      ))}
                      <label className={styles.field}>Paquete
                        <select className={styles.input} required value={participant.package} onChange={(e) => updateParticipant(participant.rowId, { package: e.target.value ? Number(e.target.value) as PackageNumber : '' })}>
                          <option value="">Elige un paquete</option>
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
              </fieldset>}
              <aside className={styles.summary} aria-labelledby="order-summary">
                <div className={styles.summaryBody}>
                  <div className={styles.summaryTitle}>
                    <h2 id="order-summary">Tu inscripción</h2>
                    <span>{participants.length} {participants.length === 1 ? 'participante' : 'participantes'}</span>
                  </div>
                  <p className={styles.total} aria-live="polite">
                    <span>Total</span> <strong>{formattedPrice(total, race.options[0].currency)} {race.options[0].currency.toUpperCase()}</strong>
                  </p>
                  {reviewing && providers.length > 1 && <fieldset disabled={submitting || lockedProvider !== null} className={styles.providers}>
                    <legend>Pagar con</legend>
                    {providers.map((value) => <label key={value}>
                      <input type="radio" name="provider" value={value} checked={provider === value} onChange={() => setProvider(value)} />
                      {providerLabels[value]}
                    </label>)}
                  </fieldset>}
                  {error && <p role="alert" className={styles.error}>{error}</p>}
                  {needsRefresh && <button type="button" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
                  {!needsRefresh && <button type="submit" className={styles.action} disabled={submitting || loading || participants.length > maxParticipants}>
                    {submitting ? 'Abriendo pago…' : lockedProvider ? 'Reintentar el mismo pago' : reviewing ? `Continuar a ${providerLabels[provider]}` : 'Revisar inscripción'} <ArrowRight size={19} aria-hidden="true" />
                  </button>
                  }
                </div>
              </aside>
            </form>
            </>
          )}
        </>
      )}
      </div>
    </PublicSite>
  );
}
