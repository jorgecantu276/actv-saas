'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from '@/shared/ui/RouteLink';
import dynamic from 'next/dynamic';
import { ArrowLeft, ArrowRight, Plus } from 'lucide-react';
import {
  formattedPrice, orderStatusPath, paymentFunction, PaymentsError, providerLabels,
  type MercadoPagoPayment as MercadoPagoState, type OnlineProvider, type OrderStatus,
  type Race, type StartedOrder, type StripeElementsPayment,
} from '../payments/payment-api';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { EditorialClose } from '../../shared/ui/editorial-passage';
import { actvPhotography } from '../race-discovery/race-photography';
import { RaceHeading } from './race-heading';
import { SharePublicRace } from '../../shared/ui/share-public-race';
import layout from '../../shared/ui/public-site.module.css';
import styles from '../race-discovery/race-journey.module.css';
import { consentFor } from './registration-contract';
import {
  clearCheckoutDraft, createParticipant, initialParticipants, editableFields, emailId, normalizedBirthDate, participantInputId,
  restoreCheckoutDraft, saveCheckoutDraft,
  participantName, validateBuyer, validateParticipant, type FieldIssue, type ParticipantForm,
} from './checkout-fields';
import { ParticipantEditor } from './participant-editor';
import { clearStripeReturn, loadReservation, prepareStripeReturn, orderReturnCredentials, type RecoveryState, type RequestIdentity } from './checkout-recovery';
import { pollPendingOrder } from './poll-pending-order';
import { requestTurnstileToken } from '@/shared/auth/turnstile';
const paymentFallback = () => <p role="status">Preparando el formulario de pago…</p>;
const StripePayment = dynamic(() => import('./stripe-payment'), { ssr: false, loading: paymentFallback });
const MercadoPagoPayment = dynamic(() => import('./mercado-pago-payment'), { ssr: false, loading: paymentFallback });
const MercadoPagoChallenge = dynamic(() => import('./mercado-pago-payment').then(module => module.MercadoPagoChallenge),
  { ssr: false, loading: paymentFallback });


const errorSummaryId = 'checkout-error-summary';
const formHeadingId = 'checkout-form-title';
const beginEntryId = 'checkout-begin-entry';
const reviewHeadingId = 'checkout-review-title';
const paymentErrorId = 'checkout-payment-error';

export default function Checkout({ slug, initialRecovery = false, initialName }: {
  slug: string; initialRecovery?: boolean; initialName?: string;
}) {
  const challenge = useRef<HTMLDivElement>(null);
  const [race, setRace] = useState<Race | null>(null);
  const [participants, setParticipants] = useState<ParticipantForm[]>([]);
  const [buyerEmail, setBuyerEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [entryStarted, setEntryStarted] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [priorReceipt, setPriorReceipt] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [activeParticipantId, setActiveParticipantId] = useState<string>();
  const [reviewEdit, setReviewEdit] = useState<'contact' | 'participant'>();
  const [removeRequested, setRemoveRequested] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ target: string }>();
  const [refreshNotice, setRefreshNotice] = useState('');
  const displayedRace = useRef<Race>(null);
  const submittedPayload = useRef<string | null>(null);
  const paymentInProgress = useRef(false);
  const storageKey = `actv:race-payment:${slug}`;
  const draftKey = `actv:race-draft:${slug}`;
  const requestIdentity = useRef<RequestIdentity | null>(null);
  const [requestEventId, setRequestEventId] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<RecoveryState>('loading');
  const recovering = recovery === 'loading';
  const recoveryFailed = recovery !== 'ready' && !recovering;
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
  const orderIsPending = order?.status === 'pending';
  const usesMercadoPago = order?.provider === 'mercadopago';

  useEffect(() => {
    const url = new URL(window.location.href);
    const hasStripeParams = ['payment_intent', 'payment_intent_client_secret', 'redirect_status'].some(key => url.searchParams.has(key));
    const stripeReturned = hasStripeParams || url.searchParams.get('retorno') === 'stripe';
    if (hasStripeParams) {
      url.searchParams.set('retorno', 'stripe');
      for (const key of ['payment_intent', 'payment_intent_client_secret', 'redirect_status']) url.searchParams.delete(key);
      window.history.replaceState(window.history.state, '', url);
    }
    const controller = new AbortController();
    async function recover() {
      try {
        const returning = url.searchParams.get('pago') === 'retomar';
        if (stripeReturned && !returning) throw new Error('Retorno de pago incompleto');
        if (returning && url.searchParams.has('orden')) {
          const credentials = orderReturnCredentials(url, slug, () => window.sessionStorage);
          if (!credentials) throw new Error('Enlace incompleto');
          const { orderId: requestedOrder, orderToken: requestedToken, fromStripeReturn } = credentials;
          const current = await paymentFunction<OrderStatus>('actv-checkout', {
            action: 'status', orderId: requestedOrder, orderToken: requestedToken,
          }, controller.signal);
          if (controller.signal.aborted) return;
          if (current.race?.slug !== slug || (fromStripeReturn && current.provider !== 'stripe') || (current.status === 'pending' && !current.resumeInApp)) {
            throw new Error('Pedido incompatible');
          }
          setOrder({ ...current, orderId: requestedOrder, orderToken: requestedToken });
          setRecovery('ready');
          return;
        }
        let stored: ReturnType<typeof loadReservation>;
        try { stored = loadReservation(window.sessionStorage, storageKey); }
        catch { stored = { state: 'storage-unavailable' }; }
        if (stored.state !== 'ready') { setRecovery(stored.state); return; }
        const identity = stored.identity;
        if (!identity) {
          if (returning || stripeReturned) throw new Error('Pedido original no disponible');
          setRecovery('ready'); return;
        }
        requestIdentity.current = identity;
        setRequestEventId(identity.eventId);
        setProvider(identity.provider ?? 'stripe');
        setProviderLocked(true);
        try {
          const current = await paymentFunction<StartedOrder>('actv-checkout', {
            action: identity.provider === 'mercadopago' ? 'recover_mp' : 'recover_elements', ...identity,
          }, controller.signal);
          if (!controller.signal.aborted) setOrder(current);
        } catch (error) {
          // Keep the same key even if reservation creation has not reached the DB yet.
          if (stripeReturned || !(error instanceof PaymentsError && error.status === 404)) throw error;
        }
        if (!controller.signal.aborted) setRecovery('ready');
      } catch {
        if (!controller.signal.aborted) setRecovery('uncertain');
      }
    }
    void recover();
    return () => controller.abort();
  }, [slug, storageKey, recoveryRound]);

  useEffect(() => {
    if (!orderId || !orderToken || !orderIsPending) return;
    const controller = new AbortController();
    paymentFunction<OrderStatus & { payment?: StripeElementsPayment; mercadoPago?: MercadoPagoState }>('actv-checkout', {
      action: usesMercadoPago ? 'open_mp' : 'open_elements', orderId, orderToken,
    }, controller.signal).then(({ payment, mercadoPago, ...status }) => {
      if (controller.signal.aborted) return;
      setOrder(current => current?.orderId === orderId ? { ...current, ...status } : current);
      setPayment(payment);
      setMercadoPago(mercadoPago);
      setChecking(status.status === 'pending' && !status.paymentNeedsReview && !payment && !mercadoPago?.retryAllowed);
    }).catch(() => {
      if (!controller.signal.aborted) setError('No pudimos abrir el pago. Vuelve a consultar este pedido.');
    });
    return () => controller.abort();
  }, [orderId, orderToken, orderIsPending, openRound, usesMercadoPago]);

  useEffect(() => {
    if (!checking || !orderId || !orderToken) return;
    return pollPendingOrder(async signal => {
      try {
        const { mercadoPago, payment, ...status } = await paymentFunction<OrderStatus & {
          mercadoPago?: MercadoPagoState;
          payment?: StripeElementsPayment;
        }>('actv-checkout', {
          action: usesMercadoPago ? 'open_mp' : 'open_elements', orderId, orderToken,
        }, signal);
        if (signal.aborted) return false;
        setOrder(current => current?.orderId === orderId ? { ...current, ...status } : current);
        const settled = status.status !== 'pending' || status.paymentNeedsReview;
        if (mercadoPago?.challenge || mercadoPago?.retryAllowed || settled) setMercadoPago(mercadoPago);
        if (payment) setPayment(payment);
        if (settled) setError('');
        if (settled || payment || mercadoPago?.retryAllowed) {
          setChecking(false);
          return false;
        }
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        if (error instanceof PaymentsError && [400, 403, 404].includes(error.status)) {
          setError('No pudimos verificar este pedido.');
          setChecking(false);
          return false;
        }
        return true;
      }
    });
  }, [checking, orderId, orderToken, usesMercadoPago]);

  useEffect(() => {
    if (!focusRequest) return;
    const target = document.getElementById(focusRequest.target) ??
      (focusRequest.target === formHeadingId ? document.getElementById(beginEntryId) : null);
    if (!target) return;
    target.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => target.scrollIntoView({ block: 'start', behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  useEffect(() => {
    const request = new AbortController();
    paymentFunction<{ event: Race }>('actv-checkout', { action: 'event', slug }, request.signal)
      .then(({ event }) => {
        if (request.signal.aborted) return;
        const previous = displayedRace.current;
        displayedRace.current = event;
        const editionChanged = previous !== null && previous.id !== event.id;
        const restored = previous ? null : restoreCheckoutDraft(draftKey, event);
        const oldPolicy = previous?.registrationPolicy;
        const policy = event.registrationPolicy;
        const policyUnchanged = oldPolicy?.revision === policy?.revision;
        const noticeUnchanged = policyUnchanged && oldPolicy?.notice_version === policy?.notice_version && oldPolicy?.notice_text === policy?.notice_text;
        const waiverUnchanged = policyUnchanged && oldPolicy?.waiver_version === policy?.waiver_version && oldPolicy?.waiver_text === policy?.waiver_text;
        setRace(event);
        if (editionChanged) {
          clearCheckoutDraft(draftKey);
          setBuyerEmail('');
          setEntryStarted(false);
          setDraftRestored(false);
          setReviewing(false);
          setReviewEdit(undefined);
          setShowErrors(false);
        } else if (restored) {
          setBuyerEmail(restored.buyerEmail);
          setEntryStarted(true);
          setDraftRestored(true);
        }
        setParticipants(rows => restored?.participants ?? (!editionChanged && rows.length && (previous?.onlineRelaySize ?? null) === (event.onlineRelaySize ?? null) ? rows.map(row => {
          const oldOption = previous?.options.find(option => option.id === row.package);
          const option = event.options.find(option => option.id === row.package);
          const unchanged = oldOption && option && oldOption.name === option.name &&
            oldOption.amountMinor === option.amountMinor && oldOption.currency === option.currency;
          return {
            ...Object.fromEntries(editableFields(event).map(([key]) => [key, row[key]])),
            rowId: row.rowId,
            talla_playera: row.talla_playera,
            package: event.options.length === 1 ? event.options[0].id : unchanged ? row.package : '',
            noticeAccepted: noticeUnchanged && row.noticeAccepted,
            waiverAccepted: waiverUnchanged && row.waiverAccepted,
          };
        }) : initialParticipants(event)));
        setError('');
        setNeedsRefresh(false);
        if (reload) {
          setRefreshNotice('Disponibilidad actualizada. Revisa los paquetes y lugares vigentes.');
          setFocusRequest({ target: event.options.length && event.available !== 0 ? formHeadingId : 'checkout-refresh-availability' });
        }
      })
      .catch((cause: unknown) => {
        if (request.signal.aborted) return;
        setNeedsRefresh(true);
        setError(cause instanceof PaymentsError && cause.status === 404
          ? 'Esta carrera no tiene inscripciones en línea disponibles.'
          : 'No pudimos cargar la carrera. Intenta de nuevo.');
      })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [slug, reload, draftKey]);

  useEffect(() => {
    if (order) { clearCheckoutDraft(draftKey); return; }
    if (race && !recovering && !recoveryFailed && entryStarted && participants.length > 0) {
      saveCheckoutDraft(draftKey, race, buyerEmail, participants);
    }
  }, [buyerEmail, draftKey, entryStarted, order, participants, race, recovering, recoveryFailed]);

  function updateParticipant(rowId: string, change: Partial<ParticipantForm>) {
    if (change.package !== undefined) setEntryStarted(true);
    setParticipants((current) => current.map((item) => item.rowId === rowId ? { ...item, ...change } : item));
  }

  const relaySize = race?.onlineRelaySize ?? null;
  const maxParticipants = Math.min(relaySize ?? race?.limits?.maxParticipants ?? 20, race?.available ?? Infinity);
  const providers = (race?.paymentProviders ?? ['stripe'] as OnlineProvider[]).filter(value =>
    value !== 'stripe' || race?.stripeElementsAvailable !== false);
  const selectedProvider = providerLocked || providers.includes(provider) ? provider : providers[0];
  const active = participants.find(participant => participant.rowId === activeParticipantId) ?? participants[0];
  const activePosition = active ? participants.indexOf(active) + 1 : 0;
  const participantIssues = new Map(race ? participants.map(row => [row.rowId, validateParticipant(row, race)]) : []);
  const issues = [...validateBuyer(buyerEmail), ...Array.from(participantIssues.values()).flat()];
  const visibleIssues = showErrors ? issues : [];
  const issueGroups = Array.from(new Set(visibleIssues.map(issue => issue.participantId)))
    .map(participantId => visibleIssues.filter(issue => issue.participantId === participantId));
  const issuesByField = new Map(visibleIssues.map(issue => [issue.target, issue.message]));
  const optionsTotal = participants.reduce((amount, row) =>
    amount + (race?.options.find(option => option.id === row.package)?.amountMinor ?? 0), 0);
  const hasUnselectedPackage = participants.some(row => row.package === '');
  const compactContext = entryStarted || reviewing || Boolean(reviewEdit);
  const recoveryEditionChanged = Boolean(race && !order && providerLocked && requestEventId !== race.id);
  const showRacePage = !compactContext && !order && !recoveryFailed && !recoveryEditionChanged && !(initialRecovery && recovering);

  useEffect(() => {
    if (race && !compactContext && !recovering && window.location.hash === '#registration-options') {
      document.getElementById('registration-options')?.scrollIntoView();
    }
  }, [race, compactContext, recovering]);

  useEffect(() => {
    function openLogistics() {
      if (!race || window.location.hash !== '#informacion-carrera') return;
      const logistics = document.getElementById('informacion-carrera');
      if (logistics instanceof HTMLDetailsElement) logistics.open = true;
      logistics?.scrollIntoView();
    }
    openLogistics();
    window.addEventListener('hashchange', openLogistics);
    return () => window.removeEventListener('hashchange', openLogistics);
  }, [race, showRacePage]);

  const canRegister = race && !needsRefresh && (!race.phase || race.phase === 'scheduled') && !race.sales_paused &&
    race.options.length > 0 && maxParticipants >= (relaySize ?? 1) && providers.length > 0;
  const orderPhase = order?.race?.phase ?? race?.phase;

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
    if (!race || relaySize !== null || submittedPayload.current !== null || needsRefresh || loading || participants.length >= maxParticipants) return;
    const participant = createParticipant(race.options);
    setParticipants(rows => [...rows, participant]);
    setEntryStarted(true);
    setReviewing(false);
    setReviewEdit(undefined);
    setShowErrors(false);
    pickParticipant(participant.rowId, participantInputId(participant.rowId, 'nombre'));
  }

  function removeParticipant() {
    if (!active || relaySize !== null || participants.length <= 1 || submittedPayload.current !== null) return;
    const next = participants.filter(row => row.rowId !== active.rowId);
    setParticipants(next);
    pickParticipant(next[Math.min(activePosition - 1, next.length - 1)].rowId);
  }

  function discardDraft() {
    clearCheckoutDraft(draftKey);
    setBuyerEmail('');
    setParticipants(race ? initialParticipants(race) : []);
    setEntryStarted(false);
    setDraftRestored(false);
    setActiveParticipantId(undefined);
    setReviewing(false);
    setReviewEdit(undefined);
    setShowErrors(false);
    setRemoveRequested(false);
  }

  function startAnotherRegistration() {
    if (!order || (order.status !== 'issued' && order.status !== 'closed')) return;
    if (order.status === 'issued') setPriorReceipt(orderStatusPath(order.orderId, order.orderToken));
    clearCheckoutDraft(storageKey);
    try { clearStripeReturn(window.sessionStorage, slug); } catch { /* Browser storage is unavailable. */ }
    requestIdentity.current = null;
    setRequestEventId(null);
    submittedPayload.current = null;
    setProviderLocked(false);
    const url = new URL(location.href);
    url.searchParams.delete('pago');
    url.searchParams.delete('orden');
    url.searchParams.delete('retorno');
    url.hash = '';
    window.history.replaceState(window.history.state, '', url);
    discardDraft();
    setPayment(undefined);
    setMercadoPago(undefined);
    setChecking(false);
    setOrder(null);
    setError('');
    setRecovery('loading');
    setRecoveryRound(round => round + 1);
    setLoading(true);
    setReload(round => round + 1);
  }

  async function startCheckout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!race || !selectedProvider || recovering || recoveryFailed || recoveryEditionChanged || order || needsRefresh || loading || paymentInProgress.current || participants.length > maxParticipants || (relaySize !== null && participants.length !== relaySize)) return;
    setEntryStarted(true);
    if (issues.length) {
      setReviewing(false);
      setRemoveRequested(false);
      const issueOutsideEditor = issues.some(issue => reviewEdit === 'contact' ? issue.participantId : issue.participantId !== active?.rowId);
      if (reviewEdit && issueOutsideEditor) setReviewEdit(undefined);
      setError('');
      setShowErrors(true);
      focus(errorSummaryId);
      return;
    }
    if (!reviewing) {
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
        ...(relaySize !== null && { relay_size: relaySize }),
        consent: consentFor(race.registrationPolicy ?? null, participant.noticeAccepted, participant.waiverAccepted),
      })),
    };
    const payloadKey = JSON.stringify(payload);
    if (submittedPayload.current !== null && submittedPayload.current !== payloadKey) return;
    paymentInProgress.current = true;
    setSubmitting(true);
    setError('');
    try {
      const identity = requestIdentity.current ?? { eventId: race.id, idempotencyKey: crypto.randomUUID(), provider: selectedProvider };
      if (identity.eventId !== payload.eventId) {
        setRequestEventId(identity.eventId);
        setProviderLocked(true);
        return;
      }
      const challengeToken = await requestTurnstileToken(challenge.current, 'checkout');
      try { sessionStorage.setItem(storageKey, JSON.stringify(identity)); }
      catch {
        if (!requestIdentity.current) {
          setRecovery('storage-unavailable');
          return;
        }
        // A prior request may exist remotely. Keep and recover the same
        // identity instead of offering a new payment.
        setRecovery('uncertain');
        return;
      }
      requestIdentity.current = identity;
      setRequestEventId(identity.eventId);
      submittedPayload.current = payloadKey;
      setProviderLocked(true);
      const url = new URL(location.href);
      url.searchParams.set('pago', 'retomar');
      window.history.replaceState(window.history.state, '', url);
      const current = await paymentFunction<StartedOrder>('actv-checkout', {
        action: identity.provider === 'mercadopago' ? 'reserve_mp' : 'reserve_elements', ...payload, ...identity, challengeToken,
      });
      setOrder(current);
    } catch (cause) {
      const code = cause instanceof PaymentsError ? cause.code : undefined;
      const reservationChanged = code === 'checkout_reservation_changed';
      const providerPaused = code === 'mercadopago_sandbox_cooldown';
      const holdBudget = code === 'checkout_hold_budget';
      const invalidRegistration = code === 'checkout_registration_invalid' || code === 'invalid_participants' || code === 'invalid_email';
      if (reservationChanged || invalidRegistration || holdBudget || providerPaused) {
        clearCheckoutDraft(storageKey);
        requestIdentity.current = null;
        setRequestEventId(null);
        submittedPayload.current = null;
        setProviderLocked(false);
        const url = new URL(location.href);
        url.searchParams.delete('pago');
        window.history.replaceState(window.history.state, '', url);
        setReviewing(false);
        setReviewEdit(code === 'invalid_email' ? 'contact' : undefined);
        setNeedsRefresh(reservationChanged || holdBudget || providerPaused);
      }
      const challengeFailed = code === 'challenge_required' || code === 'challenge_unavailable' || (cause instanceof Error && cause.message === 'Security verification unavailable');
      const message = providerPaused ? 'Mercado Pago está temporalmente pausado para esta carrera. No se creó otro pedido. Revisa tus compras anteriores y vuelve a consultar en 10 minutos.' : challengeFailed ? 'No pudimos completar la verificación de seguridad. Intenta nuevamente.' : holdBudget ? 'Hay lugares temporalmente reservados por compras pendientes. Si ya empezaste un pedido, continúa o cancélalo desde su enlace privado. Si no, actualiza la disponibilidad y vuelve a intentarlo más tarde.'
        : reservationChanged ? 'La carrera cambió antes de reservar. Actualiza la disponibilidad para revisar tus opciones.'
        : invalidRegistration ? 'Revisa el correo, los datos y los documentos de cada participante. Puedes actualizarlos y volver a revisar.'
          : 'No pudimos confirmar que se abriera el pago. Reintenta este mismo pedido para recuperar el intento original.';
      setError(message);
      if (!reservationChanged && !invalidRegistration && !holdBudget && requestIdentity.current) setRecoveryRound(round => round + 1);
      focus(paymentErrorId);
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
      setOrder(current => current?.orderId === orderId ? { ...current, ...status } : current);
      setPayment(undefined);
      if (status.status !== 'pending' || status.paymentNeedsReview) setMercadoPago(undefined);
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
      setOrder(current => current?.orderId === orderId ? { ...current, ...status } : current);
      setMercadoPago(mercadoPago);
      setChecking(status.status === 'pending' && !status.paymentNeedsReview && !mercadoPago?.retryAllowed);
      if (mercadoPago?.cardInputRejected) {
        setError('El intento terminó sin cobro. Revisa los datos de la tarjeta e inténtalo de nuevo.');
      } else if (mercadoPago?.retryAllowed) {
        setError('El intento anterior terminó sin pago. Puedes usar otra tarjeta.');
      }
    } catch (cause) {
      if (cause instanceof PaymentsError && cause.code === 'mercadopago_sandbox_10107') {
        setError('Mercado Pago no confirmó el pago de prueba (10107). Conserva tu pedido y evita pagar de nuevo mientras verificamos el resultado.');
      }
      setMercadoPago(undefined);
      setChecking(true);
    }
  }

  function refreshRace() {
    setNeedsRefresh(true);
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
    <PublicSite editorial compact task={!showRacePage} active="/carreras">
      <RaceHeading title={race?.name ?? order?.race?.name ?? initialName ?? 'Inscripción a la carrera'} compact={!showRacePage}
        photo={showRacePage && race?.image_url ? { src: race.image_url, alt: race.name } : undefined}
        meta={race ? <>
          {race.date && <time dateTime={race.date}>{raceDate(race.date)}</time>}
          {race.start_time && <span>{race.start_time.slice(0, 5)} · Hora local</span>}
          {race.distance && race.distance !== 'Por confirmar' && <span>{race.distance}</span>}
          {race.venue && <span>{race.venue}</span>}
        </> : loading && showRacePage ? <span className={styles.loadingRaceMeta} aria-hidden="true"/> : undefined}
        action={race && showRacePage && !recovering && <div className={styles.raceDecision}>
          <div><strong>{canRegister ? 'Inscripciones abiertas' : race.phase === 'cancelled' ? 'Carrera cancelada' : race.phase === 'postponed' ? 'Carrera aplazada' : race.sales_paused ? 'Inscripciones pausadas' : 'Inscripción no disponible'}</strong>
            {canRegister && race.options.length > 0 && <p>Desde {formattedPrice(Math.min(...race.options.map(option => option.amountMinor)), race.options[0].currency)} {race.options[0].currency.toUpperCase()}</p>}
          </div>
          {canRegister ? <a data-actv-command="secondary" href="#registration-options">Paquetes e inscripción <ArrowRight size={19} aria-hidden="true" /></a>
            : <Link data-actv-command="secondary" href="/mi-actv?pedidos=1#pedidos">Consultar mis folios <ArrowRight size={18} aria-hidden="true" /></Link>}
          <SharePublicRace title={race.name} slug={slug} />
        </div> || (showRacePage && (loading || recovering) ? <div className={styles.loadingDecision} aria-hidden="true"><span/><span/><span/></div> : undefined)}>
        <Link className={layout.textLink} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>

        <Link className={layout.textLink} href="/mi-actv?pedidos=1#pedidos">Mis pedidos</Link>
        {(race || showRacePage) && (race ? <a className={layout.textLink} href="#informacion-carrera" onClick={event => {
          if (!order || !location.hash.includes('token=')) return;
          event.preventDefault();
          const logistics = document.getElementById('informacion-carrera');
          if (logistics instanceof HTMLDetailsElement) logistics.open = true;
          logistics?.scrollIntoView();
        }}>Salida y entrega de kit</a> : loading ? <span className={styles.loadingNavSlot} aria-hidden="true">Salida y entrega de kit</span> : null)}
      </RaceHeading>
      <div className={layout.wrap + ' ' + layout.page + ' ' + (showRacePage ? styles.raceDetailBody : styles.checkoutPage) + (!race && loading ? ' ' + layout.loadingPanel : '')} data-registration-intro={!compactContext}>
      {showRacePage && race?.description && <p className={styles.description}>{race.description}</p>}
      {loading && <p role="status" className={styles.notice}>Cargando la carrera…</p>}
      {!race && error && (
        <>
          <p role="alert" className={styles.error}>{error}</p>
          <button data-actv-command="text" type="button" className={styles.outline} onClick={refreshRace}>Volver a cargar</button>
          <Link className={layout.textLink} href="/registro/estado">Recuperar un folio <ArrowRight size={16} aria-hidden="true" /></Link>
        </>
      )}
      {recovering && <p role="status" className={styles.notice}>Buscando un pedido en curso…</p>}
      {recoveryFailed && <div className={styles.notice}>
        <p role="alert">{recovery === 'storage-unavailable' ? 'No podemos guardar el pedido en este navegador. Habilita el almacenamiento para continuar con seguridad.'
          : recovery === 'invalid-record' ? 'El pedido guardado no se puede leer. Consulta tu pedido original antes de volver a pagar.'
          : 'No pudimos recuperar el pedido en curso.'}</p>
        {recovery !== 'invalid-record' && <button data-actv-command="secondary" type="button" className={styles.outline} onClick={() => {
          setRecovery('loading'); setRecoveryRound(round => round + 1);
        }}>{recovery === 'storage-unavailable' ? 'Comprobar almacenamiento' : 'Volver a consultar'}</button>}
        <Link href="/registro/estado" className={styles.textButton}>Buscar mi pedido o solicitar asistencia</Link>
      </div>}
      {order && <section className={styles.paymentPanel} aria-live="polite">
        {!payment && error && <p role="alert" className={styles.error}>{error}</p>}
        {order.status === 'issued' && <>
          <h2 data-actv-swap>{orderPhase === 'cancelled' ? 'Carrera cancelada' : orderPhase === 'postponed' ? 'Carrera aplazada'
            : !order.folios.length || order.receiptUnavailable || order.admissionStatusKnown === false ? 'Pago registrado' : 'Inscripción confirmada'}</h2>
          {orderPhase === 'cancelled' && <p>El pago quedó registrado. Los folios de esta carrera no permiten el acceso.</p>}
          {orderPhase === 'postponed' && <p>El pago quedó registrado. Consulta la fecha actualizada con el organizador.</p>}
          {(!order.folios.length || order.receiptUnavailable || order.admissionStatusKnown === false) && <p>Consulta el estado del pedido para verificar el acceso a la carrera.</p>}
          <ul>{order.folios.map(folio => <li key={folio}>Folio {folio}{order.receipt && !order.receipt.items.some(item => item.folio === folio && item.entryAllowed) && ' · Sin acceso vigente'}</li>)}</ul>
          {canRegister && orderPhase !== 'cancelled' && orderPhase !== 'postponed' && (
            <button data-actv-command="secondary" type="button" className={styles.outline} onClick={startAnotherRegistration}>Hacer otra inscripción</button>
          )}
        </>}
        {order.status === 'review' && <p>Recibimos el pago y estamos revisando la inscripción. Pedido {order.orderId}.</p>}
        {order.status === 'voided' && <p>La inscripción de este pedido quedó anulada.</p>}
        {order.status === 'closed' && <>
          <p>El pedido quedó cerrado.</p>
          <button data-actv-command="secondary" type="button" className={styles.outline} onClick={startAnotherRegistration}>Volver a la inscripción</button>
        </>}
        {order.status === 'pending' && (payment ? <StripePayment payment={payment}
          prepareReturn={() => {
            if (!orderId || !orderToken) return null;
            try {
              const returnUrl = prepareStripeReturn(window.sessionStorage, location.origin, { slug, orderId, orderToken });
              if (returnUrl) {
                // Keep the current page resumable if the bank returns here.
                window.history.replaceState(window.history.state, '', returnUrl + location.hash);
              }
              return returnUrl;
            } catch { return null; }
          }}
          amount={formattedPrice(order.amount ?? optionsTotal, order.currency ?? 'mxn')}
          verify={message => { setError(message ?? ''); setPayment(undefined); setChecking(true); }} cancel={cancelOrder} />
          : !order.paymentNeedsReview && mercadoPago?.challenge ? <MercadoPagoChallenge {...mercadoPago.challenge} />
          : !order.paymentNeedsReview && mercadoPago?.retryAllowed && order.amount ? <>
            <MercadoPagoPayment publicKey={mercadoPago.publicKey} amount={order.amount}
              total={formattedPrice(order.amount, order.currency ?? 'mxn')} onPay={payMercadoPago} />
            <button data-actv-command="danger" type="button" className={styles.outline} disabled={submitting} onClick={() => void cancelOrder()}>
              Cancelar el pedido
            </button>
          </> : <>
          <p role="status" data-actv-swap>{order.paymentNeedsReview
            ? 'Venció la reserva y el pago sigue sin confirmarse. Conserva este pedido y comunícate con ACTV antes de volver a pagar.'
            : checking ? 'Estamos verificando tu pago.' : 'El pago sigue pendiente.'}</p>
          <button data-actv-command="secondary" type="button" className={styles.outline} disabled={submitting} onClick={() => {
            setChecking(false); setError(''); setOpenRound(round => round + 1);
          }}>{order.paymentNeedsReview ? 'Consultar estado del pago' : 'Revisar o continuar pago'}</button>
          {!usesMercadoPago && <button data-actv-command="danger" type="button" className={styles.outline} disabled={submitting} onClick={() => void cancelOrder()}>
            Cancelar el pedido
          </button>}
        </>)}
        <Link data-actv-command={order.status === 'issued' ? 'primary' : 'secondary'} className={styles.action} href={orderStatusPath(order.orderId, order.orderToken)}>{order.status === 'issued' ? 'Abrir folios y comprobante' : 'Consultar estado del pedido'} <ArrowRight size={18} aria-hidden="true" /></Link>
      </section>}
      {recoveryEditionChanged && !recovering && !recoveryFailed && <div className={styles.notice} role="alert">
        <p>Esta carrera cambió desde tu intento de pago. Consulta el pedido anterior antes de iniciar una inscripción nueva.</p>
        <button data-actv-command="secondary" type="button" className={styles.outline} onClick={() => {
          setRecovery('loading'); setRecoveryRound(round => round + 1);
        }}>Volver a consultar</button>
        <Link className={layout.textLink} href="/mi-actv?pedidos=1#pedidos">Mis pedidos</Link>
        <a data-actv-command="secondary" className={styles.outline} href={`/carreras/${encodeURIComponent(slug)}`} target="_blank" rel="noopener noreferrer">Inscribirme a la nueva edición en otra pestaña</a>
        <p>Conserva esta pestaña para consultar el intento anterior.</p>
      </div>}
      {race && !order && !recovering && !recoveryFailed && !recoveryEditionChanged && (
        <>
          {priorReceipt && <Link className={styles.back} href={priorReceipt}>Consultar el pedido anterior</Link>}
          {draftRestored && <p role="status" className={styles.notice}>Recuperamos el borrador de esta pestaña. Revisa los datos y acepta los avisos vigentes antes de pagar.</p>}
          {(race.phase === 'cancelled' || race.phase === 'postponed' || race.sales_paused || race.public_message) && (
            <section className={styles.workflowPanel} aria-labelledby="race-update">
              <h2 id="race-update">{race.phase === 'cancelled' ? 'Carrera cancelada' : race.phase === 'postponed' ? 'Carrera aplazada' : race.sales_paused ? 'Inscripciones pausadas' : 'Aviso de la carrera'}</h2>
              {race.public_message && <p>{race.public_message}</p>}
              {race.sales_paused && <Link data-actv-nav-item="tabs" className={styles.outline} href="/mi-actv">Consultar mis folios en Mi ACTV</Link>}
            </section>
          )}
          {!canRegister ? (
            <>
              {!race.sales_paused && race.phase !== 'cancelled' && <p className={styles.notice}>{needsRefresh ? 'Consulta la disponibilidad actualizada para continuar tu inscripción.' : race.phase === 'postponed'
                ? 'Las inscripciones están cerradas mientras la carrera está aplazada.'
                : relaySize !== null && maxParticipants < relaySize ? 'No hay lugares suficientes para un equipo completo de relevos.' : race.available === 0 ? 'No hay lugares disponibles para inscripción en línea.' : 'La inscripción en línea no está disponible en este momento.'}</p>}
              {error && <p role="alert" className={styles.error}>{error}</p>}
              {race.phase !== 'cancelled' && <button data-actv-command="text" type="button" id="checkout-refresh-availability" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
              <Link className={layout.textLink} href="/registro/estado">Recuperar un folio <ArrowRight size={16} aria-hidden="true" /></Link>
            </>
          ) : (
            <>
            {!compactContext && <>
            <section className={styles.racePackages} id="registration-options" aria-labelledby="registration-options-title">
              <h2 id="registration-options-title">Paquetes e inscripción</h2>
              <ul className={styles.racePackageRows}>
                {race.options.map(option => <li key={option.id}><span>{option.name}</span><strong>{formattedPrice(option.amountMinor, option.currency)} {option.currency.toUpperCase()}</strong></li>)}
              </ul>
              <div className={styles.packageActions}>
                <p>{relaySize ? `Relevo de ${relaySize} participantes. Cada integrante elige su paquete y recibe el mismo folio base con una letra propia. Inscribe al equipo completo.` : 'Inscríbete sin cuenta. Puedes agregar acompañantes.'}</p>
                <button id={beginEntryId} data-actv-command="primary" type="button" className={styles.action} onClick={beginEntry}>
                  Empezar inscripción <ArrowRight size={19} aria-hidden="true" />
                </button>
              </div>
            </section>
            </>}
            {compactContext && <form method="post" noValidate onSubmit={startCheckout} className={styles.layout + (reviewEdit ? ' ' + styles.focusedEdit : '')}>
              {!reviewEdit && <div className={styles.mobileOrderOverview}>
                <span>{participants.length} {participants.length === 1 ? 'participante' : 'participantes'}</span>
                <strong aria-live="polite">{hasUnselectedPackage ? 'Paquete por elegir' : 'Total ' + formattedPrice(optionsTotal, race.options[0].currency) + ' ' + race.options[0].currency.toUpperCase()}</strong>
              </div>}
              {reviewing ? <section key="review" className={`${styles.fields} actv-reveal`} aria-labelledby={reviewHeadingId}>
                <h2 id={reviewHeadingId} className={styles.workflowTitle} tabIndex={-1}>2. Revisa tu inscripción</h2>
                {relaySize !== null && <p className={styles.notice}>Relevo de {relaySize} integrantes · Folio base compartido</p>}
                <div className={styles.reviewContact}>
                  <p>Correo de contacto <strong>{buyerEmail.trim()}</strong></p>
                  {!providerLocked && <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => editDetails()}>Editar correo de contacto</button>}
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
                        {!providerLocked && <button data-actv-command="text" type="button" aria-label={'Editar participante ' + (index + 1)}
                          className={styles.textButton} onClick={() => editDetails(participant.rowId)}>Editar datos</button>}
                      </div>
                    </li>;
                  })}
                </ul>
                {!providerLocked && relaySize === null && participants.length < maxParticipants && <button data-actv-command="secondary" type="button" className={styles.outline} onClick={addParticipant}>
                  Agregar participante <Plus size={15} aria-hidden="true" />
                </button>}
              </section> : <section key="entry" className={`${styles.fields} actv-reveal`} aria-labelledby={formHeadingId}>
                <h2 id={formHeadingId} className={styles.workflowTitle} tabIndex={-1}>
                  {reviewEdit === 'contact' ? 'Edita el correo de contacto' : '1. Datos de inscripción'}
                </h2>
                {relaySize !== null && <p className={styles.notice}>Equipo de {relaySize} integrantes. Completa los datos de cada integrante. Los precios corresponden a cada participante.</p>}
                <p className={styles.notice}><Link href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline">Aviso de privacidad y derechos ARCO</Link></p>
                {visibleIssues.length > 0 && <div id={errorSummaryId} className={styles.errorSummary} tabIndex={-1}>
                  <div role="alert">
                    <h3>Revisa los campos marcados</h3>
                    <ul role="list">
                      {issueGroups.map(group => { const issue = group[0]; return <li key={issue.target}>
                        <a href={'#' + issue.target} onClick={event => { event.preventDefault(); openIssue(issue); }}>
                          {issue.participantId
                            ? 'Participante ' + (participants.findIndex(row => row.rowId === issue.participantId) + 1) + ' · ' + group.length + (group.length === 1 ? ' dato por revisar' : ' datos por revisar')
                            : issue.message}
                        </a>
                      </li>; })}
                    </ul>
                  </div>
                </div>}
                {refreshNotice && <p role="status" className={styles.notice}>{refreshNotice}</p>}
                {participants.length > maxParticipants && <p role="alert" className={styles.error}>
                  {relaySize !== null ? `Se necesitan ${relaySize} lugares para el equipo. Actualiza la disponibilidad.` : `Quedan ${maxParticipants} lugares. Quita participantes para continuar.`}
                </p>}
                {reviewEdit !== 'participant' && <div className={styles.emailField}>
                  <label htmlFor={emailId}>Correo de contacto para el pedido</label>
                  <p id={emailId + '-hint'} className={styles.inputHint}>Revisa tu correo de contacto. Guarda el enlace privado del pedido después de pagar: lo necesitas para agregarlo a Mi ACTV. El borrador se conserva en esta pestaña hasta 20 minutos.</p>
                  <input id={emailId} name="buyer-email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                    type="email" value={buyerEmail} onChange={event => { setEntryStarted(true); setBuyerEmail(event.target.value); }} className="actv-control"
                    aria-invalid={issuesByField.has(emailId) || undefined}
                    aria-describedby={emailId + '-hint' + (issuesByField.has(emailId) ? ' ' + emailId + '-error' : '')}
                    required maxLength={250} />
                  {issuesByField.has(emailId) && <p className={styles.fieldError} id={emailId + '-error'}>{issuesByField.get(emailId)}</p>}
                  {entryStarted && !providerLocked && !reviewEdit && <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => { discardDraft(); focus(beginEntryId); }}>Borrar borrador</button>}
                </div>}
                {!reviewEdit && participants.length > 1 && <div className={styles.participantPicker}>
                  <label htmlFor="checkout-active-participant">Editar participante</label>
                  <select id="checkout-active-participant" className="actv-control" value={active?.rowId ?? ''}
                    aria-controls="checkout-participant" onChange={event => { setActiveParticipantId(event.target.value); setRemoveRequested(false); }}>
                    {participants.map((participant, index) => <option key={participant.rowId} value={participant.rowId}>
                      {(index + 1) + '. ' + (participantName(participant) || 'Participante')} · {participantIssues.get(participant.rowId)?.length ? 'Faltan datos' : 'Datos completos'}
                    </option>)}
                  </select>
                </div>}
                {reviewEdit !== 'contact' && active && <ParticipantEditor participant={active} position={activePosition}
                  race={race} issues={issuesByField} onChange={values => updateParticipant(active.rowId, values)}
                  onRemove={relaySize === null && participants.length > 1 && !removeRequested ? () => {
                    setRemoveRequested(true);
                    focus('checkout-confirm-remove');
                  } : undefined} />}
                {removeRequested && active && <div className={`${styles.removeConfirm} actv-reveal`}>
                  <p>¿Quitar a {participantName(active) || 'este participante'} de tu inscripción?</p>
                  <button data-actv-command="confirm-danger" id="checkout-confirm-remove" type="button" className={styles.outline} onClick={removeParticipant}>Sí, quitar</button>
                  <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => pickParticipant(active.rowId)}>Conservar</button>
                </div>}
                {!reviewEdit && relaySize === null && participants.length < maxParticipants && <button data-actv-command="secondary" type="button" className={styles.outline + ' ' + styles.add}
                  onClick={addParticipant} disabled={needsRefresh || loading}>Agregar participante <Plus size={15} aria-hidden="true" /></button>}
              </section>}
              <aside className={styles.summary} aria-labelledby={reviewEdit ? undefined : 'order-summary'}>
                <div className={styles.summaryBody}>
                  {!reviewEdit && <>
                  <div className={styles.summaryTitle + ' ' + styles.desktopSummary}>
                    <h2 id="order-summary">Tu inscripción</h2>
                    <span>{participants.length} {participants.length === 1 ? 'participante' : 'participantes'}</span>
                  </div>
                  <p className={styles.total + (reviewing ? '' : ' ' + styles.desktopSummary)} aria-live="polite">
                    {hasUnselectedPackage ? <span>Elige un paquete para cada participante y consulta el total.</span> : <>
                      <span>Total</span> <strong key={optionsTotal} data-actv-swap>{formattedPrice(optionsTotal, race.options[0].currency)} {race.options[0].currency.toUpperCase()}</strong>
                    </>}
                  </p>
                  </>}
                  {reviewing && providers.length > 1 && <fieldset disabled={submitting || providerLocked} className={styles.providers}>
                    <legend>Pagar con</legend>
                    {providers.map((value) => <label key={value} className="actv-choice">
                      <input type="radio" name="provider" value={value} checked={selectedProvider === value} onChange={() => setProvider(value)} />
                      <span>{providerLabels[value]}</span>
                    </label>)}
                  </fieldset>}
                  <div ref={challenge} role="group" aria-label="Verificación de seguridad" />
                  {error && <p id={paymentErrorId} role="alert" tabIndex={-1} className={styles.error}>{error}</p>}
                  {needsRefresh && <button data-actv-command="text" type="button" className={styles.outline} onClick={refreshRace} disabled={loading}>Actualizar disponibilidad</button>}
                  {!needsRefresh && <button data-actv-command="primary" type="submit" className={styles.action} disabled={submitting || loading || participants.length > maxParticipants || (relaySize !== null && participants.length !== relaySize)}>
                    {submitting ? 'Abriendo pago…' : reviewing && providerLocked ? 'Reintentar el mismo pago' : reviewing ? `Continuar a ${providerLabels[selectedProvider ?? provider]}` : reviewEdit ? 'Guardar y volver a la revisión' : 'Revisar inscripción'} <ArrowRight size={19} aria-hidden="true" />
                  </button>}
                </div>
              </aside>
            </form>}
            </>
          )}
        </>
      )}
      </div>
      {race && (showRacePage ? (
        <EditorialClose title="Salida y entrega de kit" headingId="race-guide-title" id="informacion-carrera" photo={actvPhotography.runners}>
          <RaceLogisticsDetails race={race} />
        </EditorialClose>
      ) : <div className={layout.wrap}><details id="informacion-carrera" className={styles.notice} onToggle={event => {
        if (!event.currentTarget.open && active && document.getElementById(participantInputId(active.rowId, 'nombre'))) {
          document.getElementById(participantInputId(active.rowId, 'nombre'))?.focus({preventScroll: true});
        }
      }}><summary>Salida y entrega de kit</summary><RaceLogisticsDetails race={race} /></details></div>)}
    </PublicSite>
  );
}

function RaceLogisticsDetails({ race }: { race: Race }) {
  return <div className={styles.raceLogisticsDetails}>
    {race.phase === 'cancelled' ? <p>La carrera está cancelada. Consulta el estado de tu pedido desde Mi ACTV.</p> : <dl>
      <div><dt>Salida</dt><dd>{[race.venue, race.start_time && race.start_time.slice(0, 5) + ' h · Hora local'].filter(Boolean).join(' · ') || 'Por confirmar'}</dd></div>
      <div><dt>Entrega de kit</dt><dd>{race.pickup_details || 'Por confirmar'}</dd></div>
    </dl>}
  </div>;
}
