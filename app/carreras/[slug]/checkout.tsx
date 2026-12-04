'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import { formattedPrice, goToCheckout, orderStatusPath, paymentFunction, PaymentsError, providerLabels, type OnlineProvider, type Race, type StartedOrder } from '../../_pagos/api';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import styles from '../../_pagos/race-journey.module.css';
import { consentFor } from '../../../lib/registration-contract';
import {
  createParticipant, editableFields, emailId, normalizedBirthDate, participantInputId,
  participantName, validateBuyer, validateParticipant, type FieldIssue, type ParticipantForm,
} from './checkout-fields';
import { ParticipantEditor } from './participant-editor';

const errorSummaryId = 'checkout-error-summary';
const formHeadingId = 'checkout-form-title';
const reviewHeadingId = 'checkout-review-title';
const paymentErrorId = 'checkout-payment-error';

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
  const [entryStarted, setEntryStarted] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [activeParticipantId, setActiveParticipantId] = useState<string>();
  const [reviewEdit, setReviewEdit] = useState<'contact' | 'participant'>();
  const [removeRequested, setRemoveRequested] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: string }>();
  const [refreshNotice, setRefreshNotice] = useState('');
  const displayedRace = useRef<Race>(null);
  const attempt = useRef<{ payload: string; key: string; provider: OnlineProvider } | null>(null);
  const paymentInProgress = useRef(false);

  useEffect(() => {
    if (focusRequest) document.getElementById(focusRequest.target)?.focus();
  }, [focusRequest]);

  useEffect(() => {
    const request = new AbortController();
    paymentFunction<{ event: Race }>('actv-checkout', { action: 'event', slug }, request.signal)
      .then(({ event }) => {
        if (request.signal.aborted) return;
        const previous = displayedRace.current;
        displayedRace.current = event;
        const oldPolicy = previous?.registrationPolicy;
        const policy = event.registrationPolicy;
        const noticeUnchanged = oldPolicy?.notice_version === policy?.notice_version && oldPolicy?.notice_text === policy?.notice_text;
        const waiverUnchanged = oldPolicy?.waiver_version === policy?.waiver_version && oldPolicy?.waiver_text === policy?.waiver_text;
        setRace(event);
        setProvider(current => event.paymentProviders?.includes(current) ? current : event.paymentProviders?.[0] ?? 'stripe');
        setParticipants(rows => rows.length ? rows.map(row => {
          const oldOption = previous?.options.find(option => option.id === row.package);
          const option = event.options.find(option => option.id === row.package);
          const unchanged = oldOption && option && oldOption.name === option.name &&
            oldOption.amountMinor === option.amountMinor && oldOption.currency === option.currency;
          return {
            ...row,
            package: event.options.length === 1 ? event.options[0].id : unchanged ? row.package : '',
            noticeAccepted: noticeUnchanged && row.noticeAccepted,
            waiverAccepted: waiverUnchanged && row.waiverAccepted,
          };
        }) : event.options.length ? [createParticipant(event.options)] : []);
        setError('');
        setNeedsRefresh(false);
        if (reload) {
          setRefreshNotice('Disponibilidad actualizada. Revisa los paquetes y lugares vigentes.');
          setFocusRequest({ target: event.options.length && event.available !== 0 ? formHeadingId : 'checkout-refresh-availability' });
        }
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
    if (change.package !== undefined) setEntryStarted(true);
    setParticipants((current) => current.map((item) => item.rowId === rowId ? { ...item, ...change } : item));
  }

  const maxParticipants = Math.min(race?.limits?.maxParticipants ?? 20, race?.available ?? Infinity);
  const providers = race?.paymentProviders ?? ['stripe' as const];
  const active = participants.find(participant => participant.rowId === activeParticipantId) ?? participants[0];
  const activePosition = active ? participants.indexOf(active) + 1 : 0;
  const participantIssues = new Map(race ? participants.map(row => [row.rowId, validateParticipant(row, race)]) : []);
  const issues = [...validateBuyer(buyerEmail), ...Array.from(participantIssues.values()).flat()];
  const visibleIssues = showErrors ? issues : [];
  const issuesByField = new Map(visibleIssues.map(issue => [issue.target, issue.message]));
  const optionsTotal = participants.reduce((amount, row) =>
    amount + (race?.options.find(option => option.id === row.package)?.amountMinor ?? 0), 0);
  const hasUnselectedPackage = participants.some(row => row.package === '');
  const compactContext = entryStarted || reviewing || Boolean(reviewEdit);
  const canRegister = race && race.phase !== 'cancelled' && !race.sales_paused &&
    race.options.length > 0 && maxParticipants > 0 && providers.length > 0;

  function focus(target: string) {
    setFocusRequest({ target });
  }

  function pickParticipant(rowId: string, target = participantInputId(rowId, 'title')) {
    setActiveParticipantId(rowId);
    setRemoveRequested(false);
    focus(target);
  }

  function openIssue(issue: FieldIssue) {
    if (issue.participantId && active?.rowId !== issue.participantId) {
      setReviewEdit(undefined);
      pickParticipant(issue.participantId, issue.target);
    } else {
      if (issue.target === emailId && reviewEdit === 'participant') setReviewEdit(undefined);
      focus(issue.target);
    }
  }

  function addParticipant() {
    if (!race || lockedProvider || needsRefresh || loading || participants.length >= maxParticipants) return;
    const participant = createParticipant(race.options);
    setParticipants(rows => [...rows, participant]);
    setEntryStarted(true);
    setReviewing(false);
    setReviewEdit(undefined);
    setShowErrors(false);
    pickParticipant(participant.rowId, participantInputId(participant.rowId, 'nombre'));
  }

  function removeParticipant() {
    if (!active || participants.length <= 1 || lockedProvider) return;
    const next = participants.filter(row => row.rowId !== active.rowId);
    setParticipants(next);
    pickParticipant(next[Math.min(activePosition - 1, next.length - 1)].rowId);
  }

  async function startCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!race || needsRefresh || loading || paymentInProgress.current || participants.length > maxParticipants) return;
    setEntryStarted(true);
    if (!lockedProvider && issues.length) {
      setReviewing(false);
      setRemoveRequested(false);
      const issueOutsideEditor = issues.some(issue => reviewEdit === 'contact' ? issue.participantId : issue.participantId !== active?.rowId);
      if (reviewEdit && issueOutsideEditor) setReviewEdit(undefined);
      setError('');
      setShowErrors(true);
      focus(errorSummaryId);
      return;
    }
    if (!reviewing && !lockedProvider) {
      setError('');
      setShowErrors(false);
      setRemoveRequested(false);
      setReviewing(true);
      setReviewEdit(undefined);
      focus(reviewHeadingId);
      return;
    }
    const payload = {
      eventId: race.id,
      buyerEmail: buyerEmail.trim().toLowerCase(),
      participants: participants.map(participant => ({
        ...Object.fromEntries(editableFields(race).map(([key]) => [
          key, key === 'fecha_nacimiento' ? normalizedBirthDate(participant[key]) : participant[key]?.trim(),
        ])),
        talla_playera: participant.talla_playera,
        package: participant.package,
        consent: consentFor(race.registrationPolicy ?? null, participant.noticeAccepted, participant.waiverAccepted),
      })),
    };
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
        setReviewEdit(code === 'invalid_email' ? 'contact' : undefined);
        setNeedsRefresh(reservationChanged);
      }
      const message = reservationChanged ? 'La carrera cambió antes de reservar. Actualiza la disponibilidad para revisar tus opciones.'
        : invalidRegistration ? 'Revisa el correo, los datos y los documentos de cada participante. Puedes actualizarlos y volver a revisar.'
          : 'No pudimos confirmar que se abriera el pago. Reintenta este mismo pedido para recuperar el intento original.';
      setError(message);
      focus(paymentErrorId);
      paymentInProgress.current = false;
      setSubmitting(false);
    }
  }

  function refreshRace() {
    setLoading(true);
    setRefreshNotice('');
    setShowErrors(false);
    setReload(value => value + 1);
  }

  function editDetails(rowId?: string) {
    setReviewing(false);
    setShowErrors(false);
    setRemoveRequested(false);
    setReviewEdit(rowId ? 'participant' : 'contact');
    if (rowId) pickParticipant(rowId);
    else focus(emailId);
  }

  function beginEntry() {
    setEntryStarted(true);
    focus(formHeadingId);
  }

  return (
    <PublicSite active="/carreras">
      <div className={styles.section} data-registration-intro={!compactContext}>
      <Link className={styles.back} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
      <header className={compactContext ? styles.entryContext : styles.heading}>
        {!compactContext && <p className={styles.kicker}>Detalles de la carrera</p>}
        <h1>{race?.name ?? 'Inscripción a la carrera'}</h1>
        {race && <p className={styles.raceMeta}>
          {race.date && <time dateTime={race.date}>{raceDate(race.date)}</time>}
          {race.start_time && <span>{race.start_time.slice(0, 5)} · Hora local</span>}
          {race.distance && race.distance !== 'Por confirmar' && <span>{race.distance}</span>}
          {race.venue && <span>{race.venue}</span>}
        </p>}
        {!compactContext && race?.description && <p className={styles.description}>{race.description}</p>}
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
              {race.phase !== 'cancelled' && <button type="button" id="checkout-refresh-availability" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
              <RacePhoto src={race.image_url} className={styles.eventPhoto} sizes="(max-width: 760px) 90vw, 34rem" />
            </>
          ) : (
            <>
            {!compactContext && <>
            <section className={styles.workflowPanel} aria-labelledby="registration-options">
              <h2 id="registration-options">Paquetes e inscripción</h2>
              <ul className={styles.reviewItems}>
                {race.options.map(option => <li key={option.id}><span>{option.name}</span><strong>{formattedPrice(option.amountMinor, option.currency)} {option.currency.toUpperCase()}</strong></li>)}
              </ul>
              {race.pickup_details && <p><strong>Entrega de kit.</strong> {race.pickup_details}</p>}
              <p>Inscríbete sin cuenta. Puedes agregar acompañantes.</p>
              <button type="button" className={styles.action + ' ' + styles.beginEntry} onClick={beginEntry}>
                Empezar inscripción <ArrowRight size={19} aria-hidden="true" />
              </button>
            </section>
            <RacePhoto src={race.image_url} className={styles.eventPhoto} sizes="(max-width: 760px) 90vw, 34rem" />
            </>}
            <form noValidate onSubmit={startCheckout} className={styles.layout + (reviewEdit ? ' ' + styles.focusedEdit : '')}>
              {reviewing ? <section className={styles.fields} aria-labelledby={reviewHeadingId}>
                <h2 id={reviewHeadingId} className={styles.workflowTitle} tabIndex={-1}>2. Revisa tu inscripción</h2>
                <div className={styles.reviewContact}>
                  <p>Correo de contacto <strong>{buyerEmail.trim()}</strong></p>
                  {!lockedProvider && <button type="button" className={styles.textButton} onClick={() => editDetails()}>Editar correo de contacto</button>}
                </div>
                <ul className={styles.reviewItems} role="list">
                  {participants.map((participant, index) => {
                    const option = race.options.find(item => item.id === participant.package);
                    return <li key={participant.rowId}>
                      <div>
                        <strong>{index + 1}. {participantName(participant)}</strong>
                        <p>{option?.name} · Talla {participant.talla_playera}</p>
                        <p className={styles.inputHint}>Tel. {participant.telefono} · Emergencia {participant.telefono_emergencia}</p>
                      </div>
                      <div className={styles.reviewActions}>
                        {option && <strong>{formattedPrice(option.amountMinor, option.currency)}</strong>}
                        {!lockedProvider && <button type="button" aria-label={'Editar participante ' + (index + 1)}
                          className={styles.textButton} onClick={() => editDetails(participant.rowId)}>Editar datos</button>}
                      </div>
                    </li>;
                  })}
                </ul>
                {!lockedProvider && participants.length < maxParticipants && <button type="button" className={styles.outline} onClick={addParticipant}>
                  Agregar participante <Plus size={15} aria-hidden="true" />
                </button>}
              </section> : <section className={styles.fields} aria-labelledby={formHeadingId}>
                <h2 id={formHeadingId} className={styles.workflowTitle} tabIndex={-1}>
                  {reviewEdit === 'contact' ? 'Edita el correo de contacto' : '1. Datos de inscripción'}
                </h2>
                {visibleIssues.length > 0 && <div id={errorSummaryId} className={styles.errorSummary} tabIndex={-1}>
                  <div role="alert">
                    <h3>Revisa estos datos</h3>
                    <ul role="list">
                      {visibleIssues.map(issue => <li key={issue.target}>
                        <a href={'#' + issue.target} onClick={event => { event.preventDefault(); openIssue(issue); }}>
                          {issue.participantId && participants.length > 1 && 'Participante ' +
                            (participants.findIndex(row => row.rowId === issue.participantId) + 1) + '. '}
                          {issue.message}
                        </a>
                      </li>)}
                    </ul>
                  </div>
                </div>}
                {refreshNotice && <p role="status" className={styles.notice}>{refreshNotice}</p>}
                {participants.length > maxParticipants && <p role="alert" className={styles.error}>
                  Quedan {maxParticipants} lugares. Quita participantes para continuar.
                </p>}
                {reviewEdit !== 'participant' && <div className={styles.emailField}>
                  <label htmlFor={emailId}>Correo de contacto para el pedido</label>
                  <p id={emailId + '-hint'} className={styles.inputHint}>Con este correo puedes consultar el pago y tus folios.</p>
                  <input id={emailId} name="buyer-email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                    type="email" value={buyerEmail} onChange={event => { setEntryStarted(true); setBuyerEmail(event.target.value); }} className="actv-control"
                    aria-invalid={issuesByField.has(emailId) || undefined}
                    aria-describedby={emailId + '-hint' + (issuesByField.has(emailId) ? ' ' + emailId + '-error' : '')}
                    required maxLength={250} />
                  {issuesByField.has(emailId) && <p className={styles.fieldError} id={emailId + '-error'}>{issuesByField.get(emailId)}</p>}
                </div>}
                {!reviewEdit && participants.length > 1 && <ul className={styles.participantPicker} aria-label="Participantes" role="list">
                  {participants.map((participant, index) => <li key={participant.rowId}>
                    <button type="button" aria-pressed={active?.rowId === participant.rowId} aria-controls="checkout-participant"
                      className={styles.participantSwitch} onClick={() => pickParticipant(participant.rowId)}>
                      <strong>{(index + 1) + '. ' + (participantName(participant) || 'Participante')}</strong>
                      <span>{participantIssues.get(participant.rowId)?.length ? 'Faltan datos' : 'Datos completos'}</span>
                    </button>
                  </li>)}
                </ul>}
                {reviewEdit !== 'contact' && active && <ParticipantEditor participant={active} position={activePosition}
                  race={race} issues={issuesByField} onChange={values => updateParticipant(active.rowId, values)}
                  onRemove={participants.length > 1 && !removeRequested ? () => {
                    setRemoveRequested(true);
                    focus('checkout-confirm-remove');
                  } : undefined} />}
                {removeRequested && active && <div className={styles.removeConfirm}>
                  <p>¿Quitar a {participantName(active) || 'este participante'} de tu inscripción?</p>
                  <button id="checkout-confirm-remove" type="button" className={styles.outline} onClick={removeParticipant}>Sí, quitar</button>
                  <button type="button" className={styles.textButton} onClick={() => pickParticipant(active.rowId)}>Conservar</button>
                </div>}
                {!reviewEdit && participants.length < maxParticipants && <button type="button" className={styles.outline + ' ' + styles.add}
                  onClick={addParticipant} disabled={needsRefresh || loading}>Agregar participante <Plus size={15} aria-hidden="true" /></button>}
              </section>}
              <aside className={styles.summary} aria-labelledby={reviewEdit ? undefined : 'order-summary'}>
                <div className={styles.summaryBody}>
                  {!reviewEdit && <>
                  <div className={styles.summaryTitle}>
                    <h2 id="order-summary">Tu inscripción</h2>
                    <span>{participants.length} {participants.length === 1 ? 'participante' : 'participantes'}</span>
                  </div>
                  <p className={styles.total} aria-live="polite">
                    {hasUnselectedPackage ? <span>Elige un paquete para cada participante y consulta el total.</span> : <>
                      <span>Total</span> <strong>{formattedPrice(optionsTotal, race.options[0].currency)} {race.options[0].currency.toUpperCase()}</strong>
                    </>}
                  </p>
                  </>}
                  {reviewing && providers.length > 1 && <fieldset disabled={submitting || lockedProvider !== null} className={styles.providers}>
                    <legend>Pagar con</legend>
                    {providers.map((value) => <label key={value} className="actv-choice">
                      <input type="radio" name="provider" value={value} checked={provider === value} onChange={() => setProvider(value)} />
                      <span>{providerLabels[value]}</span>
                    </label>)}
                  </fieldset>}
                  {error && <p id={paymentErrorId} role="alert" tabIndex={-1} className={styles.error}>{error}</p>}
                  {needsRefresh && <button type="button" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
                  {!needsRefresh && <button type="submit" className={styles.action} disabled={submitting || loading || participants.length > maxParticipants}>
                    {submitting ? 'Abriendo pago…' : lockedProvider ? 'Reintentar el mismo pago' : reviewing ? `Continuar a ${providerLabels[provider]}` : reviewEdit ? 'Guardar y volver a la revisión' : 'Revisar inscripción'} <ArrowRight size={19} aria-hidden="true" />
                  </button>}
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
