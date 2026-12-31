'use client';
import MercadoPagoRefundRecovery from './MercadoPagoRefundRecovery';

import { actvDisplay } from '@/shared/ui/public-type';
import { ActvMasthead } from '@/shared/ui/actv-masthead';

import { GuestRecoveryDesk } from '../registration/guest-recovery-desk';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from '../../shared/ui/RouteLink';
import {
  ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Banknote, ChevronDown, ChevronLeft,
  ChevronRight, CreditCard, List, Search, ShieldAlert, Wallet, X, Filter, ReceiptText, History,
} from 'lucide-react';
import { paymentFunction, PaymentsError, mercadoPagoRefundFailureMessage } from '@/features/payments/payment-api';
import { mercadoPagoCaptureDescription } from './mercado-pago-observation';
import { operationsPath, paymentLoginPath, paymentWorkspaceHash, paymentWorkspaceView, type PaymentWorkspaceView } from '@/features/payments/actv-payment-paths';
import { supabase } from '@/shared/supabase/client';
import styles from './AdminPayments.module.css';
import ParticipantRefunds from './ParticipantRefunds';
import OrderOwnershipRecovery from './OrderOwnershipRecovery';
import ConciliacionCobros from './ConciliacionCobros';

type Payment = {
  id: string;
  event_name: string;
  provider_payment_id: string | null;
  transaction_at: string;
  channel: string;
  provider?: 'stripe' | 'mercadopago' | 'cash';
  state: string;
  amount: number;
  captured: number | null;
  refunded: number;
  refund_status: string | null;
  participant_refund_summary?: Record<string, { count: number; amount: number }>;
  mp_observed_fee?: number | null;
  application_fee_amount: number;
  folios: string[];
};
type Result = {
  liveMode: boolean;
  rows: Payment[];
  hasMore: boolean;
  totals: { captured: number; refunded: number; disputesLost: number };
};
type Movement = {
  id: string; kind: 'refund' | 'dispute' | 'payout' | 'duplicate_charge' | 'duplicate_refund';
  amount: number; currency: string; state: string; date_is_estimated?: boolean;
  recorded_at: string; order_id: string | null; label: string; channel: string | null;
};
type Outflows = { liveMode: boolean; rows: Movement[]; hasMore: boolean };
type Lookup = Pick<Result, 'liveMode' | 'rows' | 'hasMore'> & { eventName?: string | null };
type EventLookup = { eventId: string; state?: string };
type LookupQuery = { reference: string } | { orderId: string } | EventLookup;
type Health = {
  observed_at: string;
  counts: { captured_without_eligible_folios: number; refunded_without_eligible_folios?: number; failed_payouts: number; mp_fee_unobserved_zero?: number; mp_fee_attention?: number };
  providers?: Record<'stripe'|'mercadopago',{running:boolean;last_success:string|null;unresolved:number}>;
  settled_partial_refunds?: number;
  monitor?: { notifications_enabled: boolean | null; last_delivery_state: string | null };
  backlog?: { provider_orders_overdue: number; orders_require_review: number; mercadopago_lookup_unmatched_overdue: number };
  cash_custody?: { pending_tenders: number; prepared_refunds: number };
  backlog_queue?: { total: number; offset?: number; limit?: number; orders: { order_id: string; created_at: string; payment_provider: string;
    event_name?: string; amount?: number; currency?: string;
    assigned_to_me?: boolean; responsible?: string | null; age_minutes?: number;
    organizer_name?: string; event_date?: string; refund_pending?:boolean; fee_pending?:boolean;
    mp_10107?:boolean; mp_conflict?:boolean; refund_needs_reference?:boolean;
    expired: boolean; review: boolean; mp_pending: boolean; mp_unmatched: boolean }[] };
  webhooks: {
    pending: number; overdue: number; failed: number;
    examples: { event_id: string; order_id?: string | null; type: string; received_at: string; attempts: number; failure_code: string | null;
      last_provider_request_id?: string }[];
  };
  refund_recovery: {
    pending: number; failed: number;
    examples: { id: string; order_id: string; requested_at: string; recovery_attempts: number; recovery_failure: string | null; payment_provider?: string }[];
  };
  captured_without_eligible_folios: { order_id: string; captured_at: string; amount: number; currency: string }[];
  mp_fee_attention?: { order_id: string; captured_at: string; currency: string; expected: number; observed: number | null }[];
  failed_payouts: { payout_id: string; recorded_at: string; amount: number; currency: string }[];
};
type Reason = 'requested_by_customer' | 'duplicate' | 'late_payment';
type Details = {
  providerUnavailable?: boolean;
  lateCapture?: boolean;
  mercadoPagoReconciliation?: {
    settlement?: { status: string; platform: number | null; processor: number | null; net: number | null; checked_at: string } | null;
    id: string;
    payment_id: string | null;
    state?: string;
    expired?: boolean;
    historical_only?: boolean;
    fee_attention?: boolean;
    resolution_pending?: boolean;
    last_lookup_error: string | null;
    retry_after: string | null;
    submission_observed_at?: string | null;
    submission_outcome?: string | null;
    submission_http_status?: number | null;
    submission_provider_error?: string | null;
    submission_cause_codes?: string[] | null;
    additional_charge: boolean;
    duplicate_refundable?: boolean;
    duplicate_amount?: number;
    duplicate_refund_status?: string | null;
    duplicate_refund_id?: string | null;
  }[];
  refundRequest: {
    reason: Reason;
    requested_at: string;
    requested_by: string | null;
    refund_application_fee: boolean;
    provider_refund_id: string | null;
    status: string | null;
  } | null;
  adjustments: { id: string; kind: string; amount: number; status: string; date: string }[];
  provider: {
    type: string | null;
    brand: string | null;
    last4: string | null;
    country: string | null;
    funding: string | null;
    wallet: string | null;
    stripeFees: number | null;
    organizerNet: number | null;
    balanceCurrency: string | null;
    commission: number | null;
    canRefund: boolean;
  } | null;
};
type Filters = { from: string; to: string; search: string; channel: string; state: string };
type Selection = { payment: Payment; details: Details };

const channels: Record<string, string> = { online: 'Tarjeta en línea', terminal: 'Tarjeta en terminal', cash: 'Efectivo' };
const states: Record<string, string> = {
  pending: 'Pendiente', issued: 'Pagado', closed: 'Cerrado sin pago', review: 'En revisión', voided: 'Reembolsado',
};
const refundStates: Record<string, string> = {
  requested: 'Solicitud registrada', succeeded: 'Reembolso confirmado', pending: 'Pendiente',
  requires_action: 'Requiere acción en Stripe', failed: 'Reembolso fallido', canceled: 'Reembolso cancelado',
  needs_response: 'Requiere respuesta', under_review: 'En revisión', won: 'Ganado', lost: 'Perdido',
  paid: 'Pagado', in_transit: 'En tránsito',
};
const mercadoPagoLookupMessages: Record<string, string> = {
  mercadopago_seller_authorization_required: 'Mercado Pago denegó el acceso. Verifica la autorización del vendedor.',
  mercadopago_rate_limited: 'Mercado Pago limitó las consultas. El sistema reintentará después de la espera.',
  mercadopago_resource_pending: 'El recurso todavía no está disponible en Mercado Pago.',
  mercadopago_lookup_rejected: 'Mercado Pago rechazó la consulta. Revisa el intento con soporte.',
  mercadopago_provider_unavailable: 'Mercado Pago no respondió a la consulta. El sistema volverá a consultar.',
  mercadopago_multiple_payments: 'La búsqueda encontró más de un pago para el mismo intento.',
  mercadopago_search_invalid: 'La búsqueda devolvió información incompleta o contradictoria.',
  mercadopago_attempt_date_invalid: 'No se pudo establecer la fecha del intento original.',
  mercadopago_search_history_expired: 'El intento excede el periodo de búsqueda del proveedor. Requiere conciliación manual.',
  mercadopago_payment_not_found: 'La búsqueda no encontró coincidencias.',
};
const funding: Record<string, string> = { credit: 'Crédito', debit: 'Débito', prepaid: 'Prepago' };
const countries = new Intl.DisplayNames('es-MX', { type: 'region' });
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit' });
const localCalendar = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const paymentDate = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Matamoros' });
const timestamp = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Matamoros', dateStyle: 'medium', timeStyle: 'short',
});
const time = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Matamoros', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const amountText = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'narrowSymbol' });
const formatMoney = (value: number) => amountText.format(value / 100);
function formatDate(value: string, formatter = timestamp) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? formatter.format(date) : 'Sin fecha';
}

function dateRange({ from, to }: Filters) {
  return `${formatDate(`${from}T12:00:00Z`, localCalendar)} – ${formatDate(`${to}T12:00:00Z`, localCalendar)}`;
}

function Status({ value, label }: { value: string; label: string }) {
  const tone = ['issued', 'succeeded', 'paid', 'won'].includes(value) ? 'positive'
    : ['pending', 'review', 'requires_action', 'needs_response', 'in_transit'].includes(value) ? 'pending'
    : ['failed', 'lost', 'voided', 'canceled'].includes(value) ? 'negative' : 'neutral';
  return <span className={styles.status} data-tone={tone}>{label}</span>;
}

function Method({ channel, provider }: { channel: string; provider?: Payment['provider'] }) {
  const Icon = channel === 'cash' ? Banknote : CreditCard;
  return <span className={styles.method}><Icon size={15} strokeWidth={1.7} />{
    provider === 'mercadopago' ? 'Mercado Pago' : channels[channel] ?? channel
  }</span>;
}

function paymentError(error: unknown) {
  const refundDiagnostic = mercadoPagoRefundFailureMessage(error);
  if (refundDiagnostic) return refundDiagnostic;
  if (error instanceof PaymentsError) {
    if (error.status === 401 || error.status === 403) return 'Tu sesión no tiene permiso para administrar pagos.';
    if (error.status === 400) return 'Revisa las fechas, los filtros o los datos de la solicitud.';
    if (error.status === 404) return 'No se encontró ese pago.';
    if (error.status === 409) return 'El pago cambió de estado. Consulta el detalle antes de intentar otra devolución.';
  }
  return 'No se pudo confirmar la operación. Consulta el detalle antes de volver a intentarla.';
}

const labelRefund = (status: string) => refundStates[status] ?? status;
export function refundSummaryText(payment: Payment) {
  const entries = payment.participant_refund_summary;
  if (!entries || Object.keys(entries).length === 0) return payment.refund_status ? labelRefund(payment.refund_status) : '';
  const confirmed = entries.succeeded?.count ?? 0;
  const pending = (entries.requested?.count ?? 0) + (entries.pending?.count ?? 0) + (entries.requires_action?.count ?? 0);
  const failed = entries.failed?.count ?? 0;
  const canceled = entries.canceled?.count ?? 0;
  return [pending > 0 && `${pending} pendiente(s)`, confirmed > 0 && `${confirmed} confirmado(s)`,
    failed > 0 && `${failed} fallido(s)`, canceled > 0 && `${canceled} cancelado(s)`].filter(Boolean).join(' · ');
}
const money = (value: number | null, currency: string) => value === null ? '—'
  : new Intl.NumberFormat('es-MX', { style: 'currency', currency: currency.toUpperCase() }).format(value / 100);

function currentPaymentView() {
  return typeof window === 'undefined' ? 'list' : paymentWorkspaceView(window.location.hash);
}

export default function AdminPayments({ initialQuery, returnToReports = false }: { initialQuery?: LookupQuery; returnToReports?: boolean }) {
  const [access, setAccess] = useState<'loading' | 'signed-out' | 'denied' | 'unavailable' | 'allowed'>('loading');
  const [account, setAccount] = useState('');
  const retryAccess = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true;
    let userId: string | null = null;
    let inflight: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function recheck(nextId: string | null) {
      if (!active) return;
      const changed = userId !== nextId;
      userId = nextId;
      inflight?.abort();
      clearTimeout(timer);
      if (!nextId) {
        setAccount('');
        setAccess('signed-out');
        return;
      }
      if (changed) setAccount('');
      setAccess(current => !changed && current === 'allowed' ? current : 'loading');
      const request = new AbortController();
      inflight = request;
      // Defer Supabase calls until the auth event has released its session lock.
      timer = setTimeout(() => {
        if (!active || request.signal.aborted) return;
        void (async () => {
          try {
            const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
            const { data, error } = await supabase.rpc('actv_is_payment_manager').abortSignal(signal);
            if (!active || request.signal.aborted) return;
            if (error || signal.aborted) { setAccount(''); setAccess('unavailable'); return; }
            if (!data) { setAccount(''); setAccess('denied'); return; }
            setAccount(nextId);
            setAccess('allowed');
          } catch {
            if (active && !request.signal.aborted) { setAccount(''); setAccess('unavailable'); }
          }
        })();
      }, 0);
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => recheck(session?.user.id ?? null));
    const retry = () => { if (userId) recheck(userId); };
    const foreground = () => { if (document.visibilityState === 'visible') retry(); };
    retryAccess.current = retry;
    document.addEventListener('visibilitychange', foreground);
    return () => {
      active = false;
      clearTimeout(timer);
      inflight?.abort();
      subscription.unsubscribe();
      document.removeEventListener('visibilitychange', foreground);
      retryAccess.current = () => {};
    };
  }, []);

  if (access === 'allowed') return <PaymentsWorkspace key={account} initialQuery={initialQuery} returnToReports={returnToReports} />;
  return <div className={actvDisplay.variable + ' ' + styles.accessPage} data-actv-page-shell data-actv-december data-actv-motion data-actv-console="payments">
    <ActvMasthead suite="Pagos" href="/pdv/finanzas" skipTo="contenido-pagos" />
    <main id="contenido-pagos" tabIndex={-1} className={styles.accessContent} data-actv-entry>
    <section className={styles.accessPanel} data-window-heading aria-label="Acceso a Pagos">
      <span className={styles.accessIcon}><Wallet size={22} /></span>
      <h1>Revisar cobros</h1>
      <p role="status">{{
        loading: 'Verificando tu acceso…',
        'signed-out': 'Inicia sesión con tu cuenta de operaciones para abrir el espacio de pagos.',
        denied: 'Tu cuenta no tiene permisos de gestión de pagos.',
        unavailable: 'No pudimos comprobar tu acceso. Vuelve al punto de venta e inténtalo de nuevo.',
      }[access]}</p>
      {(access === 'unavailable' || access === 'denied') && <button data-actv-command="primary" className={styles.primary} type="button" onClick={() => retryAccess.current()}>Volver a verificar acceso</button>}
      {access !== 'loading' && <Link data-actv-command={access === 'signed-out' ? 'primary' : 'secondary'} className={styles.primary}
        href={access === 'signed-out' ? paymentLoginPath(initialQuery && !('reference' in initialQuery) ? initialQuery : undefined, returnToReports, currentPaymentView()) : '/pdv/carreras'}>
        {access === 'signed-out' ? 'Iniciar sesión en Operaciones' : 'Volver a Operaciones'}<ArrowRight size={16} aria-hidden="true" />
      </Link>}
    </section></main>
  </div>;
}

function PaymentsWorkspace({ initialQuery, returnToReports }: { initialQuery?: LookupQuery; returnToReports: boolean }) {
  const [filters, setFilters] = useState<Filters>(() => ({
    from: day.format(new Date(Date.now() - 6 * 86400_000)), to: day.format(new Date()), search: '', channel: '', state: '',
  }));
  const [applied, setApplied] = useState(filters);
  const [result, setResult] = useState<Result | null>(null);
  const [reference, setReference] = useState(initialQuery && 'orderId' in initialQuery ? initialQuery.orderId : '');
  const [eventState, setEventState] = useState(initialQuery && 'eventId' in initialQuery ? initialQuery.state ?? '' : '');
  const [appliedEventState, setAppliedEventState] = useState(eventState);
  const [lookup, setLookup] = useState<{ query: LookupQuery; result: Lookup } | null>(null);
  const [outflows, setOutflows] = useState<Outflows | null>(null);
  const [view, setView] = useState<PaymentWorkspaceView>(currentPaymentView);
  const [requestedView, setRequestedView] = useState(view);
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [detailStale, setDetailStale] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [initialReadRevision, setInitialReadRevision] = useState(0);
  const busy = useRef(false);
  const referenceField = useRef<HTMLInputElement>(null);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const mainHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    const signal = new AbortController();
    void (async () => {
      setLoading(true);
      setError('');
      try {
        if (initialQuery) {
          const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...initialQuery }, signal.signal);
          if (!active) return;
          setLookup({ query: initialQuery, result: match });
          const payment = view === 'list' && 'orderId' in initialQuery ? match.rows[0] : null;
          if (payment) {
            const details = await paymentFunction<Details>('actv-admin-payments', { action: 'detail', orderId: payment.id }, signal.signal);
            if (active) setSelection({ payment, details });
          }
        } else if (view === 'list') {
          const first = await paymentFunction<Result>('actv-admin-payments', { action: 'list', ...applied, offset: 0 }, signal.signal);
          if (active) setResult(first);
        }
        if (view === 'outflows' && active) {
          const first = await paymentFunction<Outflows>('actv-admin-payments', { action: 'outflows', ...applied, offset: 0 }, signal.signal);
          if (active) setOutflows(first);
        }
      } catch (failure) {
        if (active) setError(paymentError(failure));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; signal.abort(); };
    // Form submissions load their explicit filters. A failed first read can be retried.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialReadRevision]);

  useEffect(() => {
    const readView = () => setRequestedView(currentPaymentView());
    window.addEventListener('hashchange', readView);
    window.addEventListener('popstate', readView);
    return () => {
      window.removeEventListener('hashchange', readView);
      window.removeEventListener('popstate', readView);
    };
  }, []);

  const run = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (failure) {
      setError(paymentError(failure));
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  const load = async (nextFilters: Filters, nextOffset: number, nextView = view) => {
    if (nextView === 'health' || nextView === 'legacy') return;
    const payload = { action: nextView, ...nextFilters, offset: nextOffset };
    if (nextView === 'outflows') setOutflows(await paymentFunction<Outflows>('actv-admin-payments', payload));
    else setResult(await paymentFunction<Result>('actv-admin-payments', payload));
    setApplied(nextFilters);
    setOffset(nextOffset);
  };

  const changeView = (nextView: PaymentWorkspaceView) => {
    if (nextView === requestedView || busy.current || loading) return;
    window.history.pushState(window.history.state, '', paymentWorkspaceHash(nextView));
    setRequestedView(nextView);
  };

  useEffect(() => {
    if (view === requestedView || loading || busy.current) return;
    void run(async () => {
      const nextView = requestedView;
      setSelection(null);
      setOffset(0);
      setView(nextView);
      const scopedLookup = lookup?.query ?? (initialQuery && 'eventId' in initialQuery ? initialQuery : undefined);
      if (nextView === 'list' && scopedLookup) {
        const first = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...scopedLookup });
        setLookup({ query: scopedLookup, result: first });
      } else if (nextView === 'outflows') {
        setOutflows(null);
        await load(applied, 0, nextView);
      } else if (nextView === 'list') await load(applied, 0, nextView);
    });
    // View changes from browser history wait for any ongoing transaction;
    // current filters and lookup are read when the transition actually runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedView, view, loading]);

  const showDetails = async (payment: Payment) => {
    setSelection(null);
    setDetailStale(false);
    const details = await paymentFunction<Details>('actv-admin-payments', { action: 'detail', orderId: payment.id });
    setSelection({ payment, details });
  };

  const inspect = (payment: Payment, trigger: HTMLButtonElement) => run(async () => {
    detailTrigger.current = trigger;
    await showDetails(payment);
  });

  const inspectLinkedOrder = (orderId: string, trigger: HTMLButtonElement) => run(async () => {
    const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', orderId });
    const payment = match.rows[0];
    if (!payment) { setError('No se encontró el pago en este entorno.'); return; }
    detailTrigger.current = trigger;
    await showDetails(payment);
  });

  const closePayment = () => {
    setSelection(null);
    setDetailStale(false);
    requestAnimationFrame(() => {
      const trigger = detailTrigger.current;
      (trigger?.isConnected ? trigger : mainHeading.current)?.focus();
    });
  };

  const showPage = (next: number) => run(async () => {
    if (view === 'list' && lookup && 'eventId' in lookup.query) {
      const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...lookup.query, offset: next });
      setLookup({ query: lookup.query, result: match });
      setOffset(next);
    } else await load(applied, next);
    setSelection(null);
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (filters.from > filters.to || Date.parse(filters.to) - Date.parse(filters.from) > 92 * 86400_000) {
      setError('Elige un periodo de hasta 93 días con una fecha final igual o posterior a la inicial.');
      return;
    }
    void run(async () => {
      setSelection(null);
      await load({ ...filters, search: view === 'list' ? filters.search.trim() : '' }, 0);
      if (view === 'list') setLookup(null);
      setSelection(null);
    });
  };

  const findReference = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = reference.trim();
    if (!value) return;
    const query = { reference: value };
    void run(async () => {
      setSelection(null);
      const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...query });
      setLookup({ query, result: match });
      setSelection(null);
      setOffset(0);
      const payment = match.rows.length === 1 ? match.rows[0] : null;
      if (payment) {
        detailTrigger.current = referenceField.current;
        await showDetails(payment);
      }
    });
  };

  const filterEventPayments = (eventId: string, state = eventState) => {
    const query = { eventId, state: state || undefined };
    void run(async () => {
      setSelection(null);
      const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...query });
      setLookup({ query, result: match });
      setAppliedEventState(state);
      setOffset(0);
      setSelection(null);
    });
  };

  const refreshPayment = async (payment: Payment) => {
    setDetailStale(true);
    async function refreshList() {
      if (view === 'list' && lookup) {
        const result = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', ...lookup.query, offset });
        setLookup({ query: lookup.query, result });
        const row = result.rows.find(item => item.id === payment.id);
        if (row) return row;
      } else if (view !== 'health') {
        await load(applied, offset);
      }
      const match = await paymentFunction<Lookup>('actv-admin-payments', { action: 'find', orderId: payment.id });
      const row = match.rows.find(item => item.id === payment.id);
      if (!row) throw new PaymentsError(404);
      return row;
    }
    const [list, detail] = await Promise.allSettled([
      refreshList(),
      paymentFunction<Details>('actv-admin-payments', { action: 'detail', orderId: payment.id }),
    ]);
    if (list.status === 'rejected') throw list.reason;
    if (detail.status === 'rejected') throw detail.reason;
    const refreshedPayment = list.value;
    const details = detail.value;
    setSelection({ payment: refreshedPayment, details });
    setDetailStale(false);
  };

  const sendRefund = (payment: Payment, reason: Reason, refundCommission: boolean) => run(async () => {
    setDetailStale(true);
    const response = await paymentFunction<{ id: string; status: string }>('actv-admin-payments', {
      action: 'refund', orderId: payment.id, reason, refundCommission, confirmed: true,
    });
    setNotice(labelRefund(response.status) + ' · ' + response.id);
    await refreshPayment(payment);
  });

  const activePage = view === 'list' ? lookup?.result ?? result : outflows;
  const environment = lookup?.result.liveMode ?? result?.liveMode ?? outflows?.liveMode;
  const isList = view === 'list';
  const isHealth = view === 'health';
  const isLegacy = view === 'legacy';
  const eventResults = Boolean(lookup && 'eventId' in lookup.query);
  const scopedEventId = initialQuery && 'eventId' in initialQuery ? initialQuery.eventId : null;
  const periodSummary = [dateRange(applied), isList && applied.channel && channels[applied.channel],
    isList && applied.state && states[applied.state], isList && applied.search].filter(Boolean).join(' · ');
  const detailPanel = selection && <PaymentDetails key={selection.payment.id} selection={selection} loading={loading} stale={detailStale}
    close={closePayment} sendRefund={sendRefund} refresh={() => void run(() => refreshPayment(selection.payment))} />;
  return <div className={actvDisplay.variable + ' ' + styles.workspace} data-actv-page-shell data-actv-december data-actv-motion data-actv-console="payments">
    <ActvMasthead suite="Pagos" href="/pdv/finanzas" skipTo="contenido-pagos"
      actions={<Link data-actv-nav-item="tabs" className={styles.back} href={operationsPath(scopedEventId ?? undefined, returnToReports)}>
        <ArrowLeft size={17} strokeWidth={1.7} aria-hidden="true" /> {returnToReports && scopedEventId ? 'Volver a Reportes' : 'Volver a Operaciones' }
      </Link>} />

    <main id="contenido-pagos" tabIndex={-1} className={styles.main} data-actv-entry aria-labelledby="admin-payment-title">
      <div data-console-layout>
      <aside data-console-sidebar data-mobile-open="true" aria-label="Navegación financiera">
      <nav data-console-nav aria-label="Operaciones de pagos">
        <button type="button" data-actv-nav-item aria-pressed={isList} disabled={loading}
          onClick={() => { if (!isList) void changeView('list'); }}>
          <Wallet size={20} aria-hidden="true" /> Pagos
        </button>
        <button type="button" data-actv-nav-item aria-pressed={view === 'outflows'} disabled={loading}
          onClick={() => { if (view !== 'outflows') void changeView('outflows'); }}>
          <List size={20} aria-hidden="true" /> Movimientos
        </button>
        <button type="button" data-actv-nav-item aria-pressed={isHealth} disabled={loading || environment === undefined}
          onClick={() => { if (!isHealth) void changeView('health'); }}>
          <ShieldAlert size={20} aria-hidden="true" /> Incidencias
        </button>
        <button type="button" data-actv-nav-item aria-pressed={isLegacy} disabled={loading}
          onClick={() => { if (!isLegacy) void changeView('legacy'); }}>
          <History size={20} aria-hidden="true" /> Histórico
        </button>
        <Link href="/operaciones/mantenimiento" data-actv-nav-item>
          <ShieldAlert size={20} aria-hidden="true" /> Mantenimiento
        </Link>
      </nav>
      </aside>
      <div data-console-content>
      <header className={styles.header} data-window-heading data-console-heading>
        <div>
          <h1 id="admin-payment-title" tabIndex={-1} ref={mainHeading}>{isLegacy ? <History data-console-section-icon size={25} aria-hidden="true" /> : isHealth ? <ShieldAlert data-console-section-icon size={25} aria-hidden="true" /> : isList ? <Wallet data-console-section-icon size={25} aria-hidden="true" /> : <List data-console-section-icon size={25} aria-hidden="true" />}<span>{isLegacy ? 'Registro histórico' : isHealth ? 'Incidencias' : isList ? 'Revisar cobros' : 'Movimientos'}</span></h1>
          {(isHealth || view === 'outflows') && <p className={styles.guidance}>Todas las carreras del entorno</p>}
        </div>
        {!isLegacy && environment !== undefined && <span className={styles.environment} data-test={!environment}>
          <span />{environment ? 'Producción' : 'Modo de prueba'}
        </span>}
      </header>

      {error && <p role="alert" className={styles.error}>{error}</p>}
      {environment === undefined && !isLegacy && (isHealth || error) && <div className={styles.guidance}>
        {loading ? <p role="status">Consultando el entorno de pagos…</p>
          : <button data-actv-command="secondary" type="button" onClick={() => setInitialReadRevision(value => value + 1)}>{isHealth ? 'Volver a consultar incidencias' : 'Volver a consultar pagos'}</button>}
      </div>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {isHealth && environment !== undefined && <div className={styles.activity} data-split={Boolean(selection)}>
        <><HealthPanel key={String(environment)} liveMode={environment} disabled={loading} onInspect={inspectLinkedOrder} /><GuestRecoveryDesk /></>
        {detailPanel}
      </div>}
      {isLegacy && <LegacyFinancialHistory initialEventId={scopedEventId} />}
      {!isHealth && !isLegacy && <div className={styles.desk}>
      <aside className={styles.deskSearch} aria-label="Búsqueda y filtros">
      {isList && <form className={styles.exactLookup} method="post" onSubmit={findReference} aria-label="Buscar pago por referencia exacta">
        <label>
          <span>Buscar pagos</span><span className={styles.controlWithIcon}><Search size={20} aria-hidden="true" />
            <input ref={referenceField} className="actv-control" type="search" maxLength={120} required placeholder="Folio, pedido o referencia exacta" value={reference}
              onChange={(event) => setReference(event.target.value)} />
          </span>
        </label>
        <button data-actv-command="primary" type="submit" className={styles.primary} disabled={loading || !reference.trim()}>Buscar en todas las fechas</button>
        {scopedEventId && <p className={styles.filterHint}>La referencia exacta busca en todas las carreras.</p>}
      </form>}

      {isList && scopedEventId && <div className={styles.raceQueue} role="group" aria-label="Pagos de esta carrera">
        {([['', 'Todos'], ['review', 'En revisión'], ['pending', 'Pendientes'], ['issued', 'Pagados'], ['voided', 'Reembolsados']] as const).map(([state, label]) =>
          <button key={state} type="button" aria-pressed={eventResults && appliedEventState === state} disabled={loading}
            onClick={() => {
              setEventState(state);
              filterEventPayments(scopedEventId, state);
            }}>{label}</button>)}
      </div>}
      <details className={styles.filterDisclosure} key={view}>
        <summary data-actv-disclosure>
          <Filter size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>{isList && scopedEventId ? 'Filtros de la carrera' : 'Filtros por periodo'}</strong>{(!isList || !lookup) && <span>{periodSummary}</span>}</span><ChevronDown size={17} data-actv-chevron aria-hidden="true" />
        </summary>
        {isList && scopedEventId ? <form className={styles.filter} method="post" data-view="event" onSubmit={(event) => {
          event.preventDefault(); filterEventPayments(scopedEventId);
        }} aria-label="Filtrar pagos de esta carrera">
          <div className={styles.filterField}><label htmlFor="event-payment-state">Estado del pago</label>
          <select id="event-payment-state" className="actv-control" value={eventState} onChange={(event) => setEventState(event.target.value)}>
            <option value="">Todos los estados</option>{Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></div>
          <button data-actv-command="secondary" className={styles.filterButton} type="submit" disabled={loading}>Filtrar carrera</button>
          <Link data-actv-nav-item="tabs" className={styles.iconButton} href="/pdv/finanzas">Salir de esta carrera</Link>
        </form> : <form className={styles.filter} method="post" data-view={view} onSubmit={submit} aria-label="Filtrar movimientos por periodo">
          <label>Desde<input className="actv-control" type="date" lang="es-MX" required value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
          <label>Hasta<input className="actv-control" type="date" lang="es-MX" required value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
          {isList && <>
            <label>Nombre de carrera<input className="actv-control" type="search" maxLength={120} value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} /></label>
            <div className={styles.filterField}><label htmlFor="period-payment-method">Método</label>
            <select id="period-payment-method" className="actv-control" value={filters.channel} onChange={(e) => setFilters({ ...filters, channel: e.target.value })}>
              <option value="">Todos</option>{Object.entries(channels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></div>
            <div className={styles.filterField}><label htmlFor="period-payment-state">Estado</label>
            <select id="period-payment-state" className="actv-control" value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })}>
              <option value="">Todos</option>{Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></div>
          </>}
          <button data-actv-command="secondary" className={styles.filterButton} type="submit" disabled={loading}>Aplicar filtros</button>
        </form>}
      </details>
      </aside>
      <div className={`${styles.deskResult} actv-reveal`} key={view}>
      {!isList && outflows && <details className={`${styles.register} ${styles.reconciliation}`}>
        <summary data-actv-disclosure>
          <ChevronDown size={16} data-actv-chevron aria-hidden="true" />Conciliar depósitos
        </summary>
        <ConciliacionCobros key={`${applied.from}/${applied.to}/${outflows.liveMode}`}
          from={applied.from} to={applied.to} live={outflows.liveMode} />
      </details>}
      {isList && !lookup && result && <dl className={styles.ledger} aria-label="Totales del periodo para el entorno completo">
        {([
          ['Cobros confirmados', result.totals.captured, ArrowUpRight],
          ['Total reembolsado', result.totals.refunded, ArrowDownLeft],
          ['Contracargos perdidos', result.totals.disputesLost, ShieldAlert],
        ] as const).map(([label, total, Icon]) => <div key={label} className={styles.metric}>
          <dt>{label}<Icon size={17} strokeWidth={1.65} aria-hidden="true" /></dt>
          <dd><span key={total} data-actv-swap className={styles.metricAmount}>{formatMoney(total)}</span><span>MXN</span></dd>
        </div>)}
      </dl>}
      {isList && !lookup && result && <p className={styles.filterHint}>Importes del registro de pagos. La comisión de ACTV, los reembolsos y los depósitos se verifican en cada operación.</p>}
      {!activePage && !error && <p className={styles.empty} role="status">Cargando movimientos…</p>}
      {isList && lookup && <div className={styles.lookupState}><p className="actv-feedback" role="status">
        {'eventId' in lookup.query ? (lookup.result.eventName ? `Pagos de ${lookup.result.eventName} · Todas las fechas` : 'Carrera no disponible')
          : 'orderId' in lookup.query ? 'Pedido vinculado' : `Coincidencias exactas para «${lookup.query.reference}»`}
        {eventResults && appliedEventState && ` · ${states[appliedEventState]}`}
        {lookup.result.rows.length === 0 ? ' · No se encontraron pagos en este entorno.' : eventResults ? '' : ` · ${lookup.result.rows.length} ${lookup.result.rows.length === 1 ? 'pago' : 'pagos'}.`}
        {!eventResults && lookup.result.hasMore && ' Usa el número de pedido para identificar un pago específico.'}
      </p>{!eventResults && <button data-actv-command="text" className={styles.filterButton} type="button" disabled={loading} onClick={() => {
        if (scopedEventId) {
          setReference('');
          setEventState(appliedEventState);
          filterEventPayments(scopedEventId, appliedEventState);
        } else void run(async () => { await load(applied, 0); setReference(''); setLookup(null); setSelection(null); });
      }}>{scopedEventId ? 'Volver a la carrera' : 'Volver al periodo'}</button>}</div>}

      <div className={styles.activity} data-split={Boolean(selection)}>
        <div className={styles.register} aria-busy={loading}>
          {isList && activePage && <PaymentTable rows={(lookup?.result ?? result)?.rows ?? []} selected={selection?.payment.id} disabled={loading}
            onSelect={inspect} />}
          {!isList && outflows && <MovementTable rows={outflows.rows} disabled={loading} onInspect={inspectLinkedOrder} />}
          {activePage && !(isList && lookup && !eventResults) && <footer className={styles.tableFooter}>
            <span>{activePage.rows.length ? `${offset + 1}–${offset + activePage.rows.length}` : '0 resultados'}</span>
            {(offset > 0 || activePage.hasMore) && <nav aria-label="Páginas de movimientos">
              <button data-actv-command="icon" type="button" className={styles.iconButton} disabled={loading || offset === 0}
                onClick={() => void showPage(offset - 25)} aria-label="Página anterior"><ChevronLeft size={18} /></button>
              <button data-actv-command="icon" type="button" className={styles.iconButton} disabled={loading || !activePage.hasMore}
                onClick={() => void showPage(offset + 25)} aria-label="Página siguiente"><ChevronRight size={18} /></button>
            </nav>}
          </footer>}
        </div>
        {detailPanel}
      </div>
      </div>
      </div>}
      </div>
      </div>
    </main>
  </div>;
}

type LegacyTotals = {
  registrations: number;
  nominal_minor: number;
  unknown_amount: number;
  missing_operator: number;
};
type LegacyFinancialRow = LegacyTotals & {
  event_id: string | null;
  event_date: string | null;
  event_name: string;
};
type LegacyFinancialPage = { total: number; summary: LegacyTotals; rows: LegacyFinancialRow[] };

function isLegacyTotals(value: unknown): value is LegacyTotals {
  if (!value || typeof value !== 'object') return false;
  const item = value as LegacyTotals;
  return [item.registrations, item.nominal_minor, item.unknown_amount, item.missing_operator]
    .every(n => Number.isSafeInteger(n) && n >= 0);
}

function isLegacyFinancialPage(value: unknown): value is LegacyFinancialPage {
  if (!value || typeof value !== 'object') return false;
  const data = value as LegacyFinancialPage;
  return Number.isSafeInteger(data.total) && data.total >= 0 && isLegacyTotals(data.summary)
    && Array.isArray(data.rows) && data.rows.every(row =>
      isLegacyTotals(row) && typeof row.event_name === 'string'
      && (row.event_date === null || typeof row.event_date === 'string')
      && (row.event_id === null || typeof row.event_id === 'string'));
}

const legacyMoney = (value: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(value / 100);

function LegacyFinancialHistory({ initialEventId }: { initialEventId: string | null }) {
  const [eventId, setEventId] = useState(initialEventId);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<LegacyFinancialPage | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [failedKey, setFailedKey] = useState('');
  const requestKey = JSON.stringify([eventId, query, offset, refresh]);
  const loading = requestKey !== loadedKey && requestKey !== failedKey;
  const failed = requestKey === failedKey;
  const pageSize = 25;
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('actv_legacy_financial_summary', {
          p_query: query, p_offset: offset, p_limit: pageSize, p_event_id: eventId,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !isLegacyFinancialPage(data)) throw new Error('Historical summary unavailable');
        if (offset && offset >= data.total) {
          setOffset(Math.max(0, Math.floor((data.total - 1) / pageSize) * pageSize));
          return;
        }
        setPage(data); setLoadedKey(requestKey); setFailedKey('');
      } catch {
        if (!controller.signal.aborted) { setPage(null); setFailedKey(requestKey); }
      }
    })();
    return () => controller.abort();
  }, [eventId, query, offset, requestKey]);

  return <section aria-label="Inscripciones del sistema anterior" className={styles.legacyHistory}>
    <p className={styles.legacyIntro}>Importes por folio del sistema anterior, sin una orden vinculada en el registro de pagos. Sirven para revisar el histórico con ACTV. La conciliación de estos importes requiere sus comprobantes.</p>
    <form className={styles.exactLookup} onSubmit={event => { event.preventDefault(); setOffset(0); setQuery(input.trim()); setRefresh(value => value + 1); }}>
      <label>Buscar carrera<input className="actv-control" type="search" maxLength={120} value={input} onChange={event => setInput(event.target.value)} placeholder="Nombre de la carrera" /></label>
      <button data-actv-command="secondary" type="submit">Buscar</button>
    </form>
    {eventId && <button type="button" data-actv-command="text" onClick={() => { setEventId(null); setOffset(0); }}>Ver todas las carreras históricas</button>}
    {loading && <p role="status" className={styles.empty}>Consultando registros históricos…</p>}
    {failed && <div role="alert" className={styles.error}>No pudimos consultar el histórico. <button type="button" data-actv-command="secondary" onClick={() => setRefresh(value => value + 1)}>Volver a consultar</button></div>}
    {!loading && !failed && page && <>
      <dl className={styles.ledger} aria-label="Resumen de las carreras históricas filtradas">
        <div className={styles.metric}><dt>Importe nominal registrado</dt><dd>{legacyMoney(page.summary.nominal_minor)}</dd></div>
        <div className={styles.metric}><dt>Inscripciones registradas</dt><dd>{page.summary.registrations.toLocaleString('es-MX')}</dd></div>
        <div className={styles.metric}><dt>Sin operador registrado</dt><dd>{page.summary.missing_operator.toLocaleString('es-MX')}</dd></div>
      </dl>
      {page.summary.unknown_amount > 0 && <p role="status" className={styles.legacyIntro}>{page.summary.unknown_amount === 1 ? 'Un registro tiene un importe sin validar y se excluye' : `${page.summary.unknown_amount} registros tienen un importe sin validar y se excluyen`} de la suma nominal.</p>}
      <div className={styles.register}>
        <div data-actv-record-region className={styles.tableWrap}>
          <table data-actv-records role="table" aria-label="Registros históricos por carrera" className={styles.table}>
            <thead><tr><th>Carrera</th><th>Inscripciones</th><th>Importe registrado</th><th>Sin operador</th><th>Importe sin validar</th><th>Acciones</th></tr></thead>
            <tbody>{page.rows.map(row => <tr key={row.event_id ?? 'unknown'}>
              <td data-record-cell="title"><strong>{row.event_name}</strong>{row.event_date && <small className={styles.legacyDate}>{new Date(row.event_date + 'T12:00:00').toLocaleDateString('es-MX')}</small>}</td>
              <td><span data-record-label>Inscripciones</span>{row.registrations}</td>
              <td><span data-record-label>Importe registrado</span>{legacyMoney(row.nominal_minor)}</td>
              <td><span data-record-label>Sin operador</span>{row.missing_operator}</td>
              <td><span data-record-label>Importe sin validar</span>{row.unknown_amount}</td>
              <td data-record-cell="actions">{row.event_id && <Link data-actv-command="text" href={operationsPath(row.event_id, true)}>Ver inscripciones <ArrowRight size={16} aria-hidden="true" /></Link>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {page.rows.length === 0 && <p className={styles.empty}>Sin registros históricos para esta búsqueda.</p>}
        {page.rows.length > 0 && <footer className={styles.tableFooter}>
          <span>{offset + 1}–{offset + page.rows.length} de {page.total} carreras</span>
          <nav aria-label="Páginas del histórico">
            <button type="button" data-actv-command="icon" className={styles.iconButton} disabled={offset === 0} onClick={() => setOffset(value => value - pageSize)} aria-label="Página anterior"><ChevronLeft size={18} /></button>
            <button type="button" data-actv-command="icon" className={styles.iconButton} disabled={offset + pageSize >= page.total} onClick={() => setOffset(value => value + pageSize)} aria-label="Página siguiente"><ChevronRight size={18} /></button>
          </nav>
        </footer>}
      </div>
    </>}
  </section>;
}

function HealthPanel({ liveMode, disabled, onInspect }: {
  liveMode: boolean; disabled: boolean; onInspect: (orderId: string, trigger: HTMLButtonElement) => void;
}) {
  const [health, setHealth] = useState<Health | null>(null);
  const [assigning,setAssigning] = useState(false);
  const [assignmentError,setAssignmentError] = useState('');
  async function assignCase(id:string,assign:boolean) {
    if (assigning || disabled || error || pagePending) return;
    setAssigning(true);
    setAssignmentError('');
    try {
      const result = await supabase.rpc('actv_claim_payment_case',{p_order_id:id,p_live_mode:liveMode,p_assign:assign});
      if (result.error || result.data!==true) throw new Error();
    } catch {
      setAssignmentError('No se confirmó la asignación. Comprueba si otro administrador tomó el pedido.');
    } finally {
      setRefresh(v=>v+1);
      setAssigning(false);
    }
  }
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [offset, setOffset] = useState(0);
  const pageSize = 20;
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    const loadHealth = async () => {
      if (busy || controller.signal.aborted || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const { data, error } = await supabase.rpc('actv_payment_incident_page', { p_live_mode: liveMode, p_offset: offset, p_limit: pageSize })
          .abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        setError(Boolean(error || !data));
        if (!error && data) {
          const result = data as Health;
          if (offset > 0 && offset >= (result.backlog_queue?.total ?? 0)) {
            setOffset(Math.max(0, Math.floor(((result.backlog_queue?.total ?? 1) - 1) / pageSize) * pageSize));
          }
          setHealth(result);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        busy = false;
      }
    };
    void loadHealth();
    const interval = window.setInterval(() => void loadHealth(), 60_000);
    const onVisibility = () => void loadHealth();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [liveMode, refresh, offset]);

  const groups = health ? [
    {
      name: 'Cobros sin folio', count: health.counts.captured_without_eligible_folios,
      guidance: 'Comprueba si corresponde devolver el importe restante o recuperar los folios. Las devoluciones completas registradas se contabilizan por separado.',
      rows: health.captured_without_eligible_folios.map((row) => ({
        id: row.order_id, orderId: row.order_id, label: `Pago de ${money(row.amount, row.currency)}`, date: row.captured_at,
      })),
    },
    {
      name: 'Avisos de Stripe atrasados', count: health.webhooks.overdue,
      guidance: 'Si el aviso sigue pendiente, comparte la referencia con soporte.',
      rows: health.webhooks.examples.map((row) => ({
        id: row.event_id, orderId: row.order_id, label: row.failure_code ? 'En reintento' : 'En espera de confirmación',
        detail: [row.type, `${row.attempts} intentos`, row.failure_code,
          row.last_provider_request_id && `Última referencia de Stripe: ${row.last_provider_request_id}`].filter(Boolean).join(' · '),
        date: row.received_at,
      })),
    },
    {
      name: 'Reembolsos en seguimiento', count: health.refund_recovery.pending,
      guidance: 'Consulta el pago original antes de pedir otro reembolso.',
      rows: health.refund_recovery.examples.map((row) => ({
        id: row.id, orderId: row.order_id, label: row.payment_provider === 'mercadopago' ? 'Reembolso de Mercado Pago pendiente' : 'Pendiente de confirmación', detail: `${row.recovery_attempts} intentos · Orden ${row.order_id}${row.recovery_failure ? ` · ${row.recovery_failure}` : ''}`,
        date: row.requested_at,
      })),
    },
    {
      name: 'Comisiones de Mercado Pago por conciliar', count: health.counts.mp_fee_attention ?? 0,
      guidance: 'Compara la comisión observada con la orden y el estado de cuenta del vendedor. Los folios siguen sujetos a las reglas de elegibilidad.',
      rows: (health.mp_fee_attention ?? []).map(row => ({
        id: row.order_id, orderId: row.order_id, label: `Esperada ${money(row.expected, row.currency)} · Observada ${money(row.observed, row.currency)}`,
        date: row.captured_at,
      })),
    },
    {
      name: 'Depósitos fallidos', count: health.counts.failed_payouts,
      guidance: 'Revisa la cuenta bancaria del organizador y el último depósito en Stripe.',
      rows: health.failed_payouts.map((row) => ({
        id: row.payout_id, label: `Depósito de ${money(row.amount, row.currency)}`, date: row.recorded_at,
      })),
    },
  ] : [];
  const backlog = health?.backlog;
  const queue = health?.backlog_queue;
  const pageOffset = queue?.offset ?? 0;
  const pagePending = pageOffset !== offset;

  return <div className={`${styles.healthPanel} actv-reveal`}>
    <div className={styles.healthToolbar}>
      {health && <span>Actualizado {formatDate(health.observed_at)}</span>}
      <button data-actv-command="text" type="button" className={styles.iconButton} onClick={() => setRefresh((value) => value + 1)}>Actualizar</button>
    </div>
    {error && <p className={styles.error} role="alert">No pudimos actualizar las incidencias.{health ? ' Mostramos la última consulta disponible.' : ''}</p>}
    {!health && !error && <p className={styles.empty} role="status">Consultando incidencias…</p>}
    {health && <>
      {assignmentError && <p role="alert" className={styles.error}>{assignmentError}</p>}
      {health.providers && <section className={styles.register} aria-label="Estado por proveedor">
        <h2 className={styles.tableTitle}>Conciliación por proveedor</h2>
        {(['stripe','mercadopago'] as const).map(key=>{
          const provider=health.providers?.[key];
          if (!provider) return null;
          return <p className={styles.guidance} key={key}>
            <strong>{key==='stripe'?'Stripe':'Mercado Pago'}</strong> · {provider.running?'Proceso activo':'Sin ejecución reciente confirmada'}
            {provider.last_success && <> · Último éxito {formatDate(provider.last_success,time)}</>}
            <br/>{provider.unresolved} pedidos por resolver en la cola
          </p>;
        })}
      </section>}
      {!!health.counts.mp_fee_unobserved_zero && <p className={styles.guidance}>{health.counts.mp_fee_unobserved_zero} cobros con comisión prevista de $0 y sin dato del proveedor. Se muestran por separado hasta comprobar el estado de cuenta.</p>}
      {health.monitor?.notifications_enabled !== true && <p className={styles.audit} role="status">Avisos automáticos sin confirmar. Un responsable debe revisar esta bandeja durante la operación.</p>}
      {(health.settled_partial_refunds ?? 0)>0 && <p className={styles.guidance}>{health.settled_partial_refunds} pedidos con devolución parcial conciliada. El comprobante y sus folios permanecen en el historial de pagos.</p>}
      {(health.counts.refunded_without_eligible_folios ?? 0)>0 && <p className={styles.guidance}>{health.counts.refunded_without_eligible_folios} cobros sin folios vigentes con devolución completa registrada.</p>}
      {health.cash_custody && (health.cash_custody.pending_tenders > 0 || health.cash_custody.prepared_refunds > 0) && <section className={styles.register}>
        <h2 className={styles.tableTitle}>Custodia de efectivo</h2>
        <p className={styles.guidance}>{health.cash_custody.pending_tenders} pedidos por verificar · {health.cash_custody.prepared_refunds} devoluciones preparadas por resolver.</p>
        <Link data-actv-command="text" href="/pdv/caja">Abrir Caja y revisar incidencias <ArrowRight size={16} aria-hidden="true"/></Link>
      </section>}
      {backlog && queue ? <section className={styles.register} aria-labelledby="pending-payment-queue">
        <h2 id="pending-payment-queue" className={styles.tableTitle}>Pagos por resolver <span className={styles.queueCount}>{queue.total}</span></h2>
        <p className={styles.guidance}>{backlog.provider_orders_overdue} {backlog.provider_orders_overdue === 1 ? 'pago vencido' : 'pagos vencidos'} · {backlog.orders_require_review} {backlog.orders_require_review === 1 ? 'pedido' : 'pedidos'} en revisión · {backlog.mercadopago_lookup_unmatched_overdue} {backlog.mercadopago_lookup_unmatched_overdue === 1 ? 'intento' : 'intentos'} de Mercado Pago sin localizar.</p>
        {queue.orders.length > 0 ? <>
          <p className={styles.guidance}>Consulta el pago original antes de volver a cobrar, entregar folios o devolver dinero.</p>
          <ul className={styles.incidentLedger}>{queue.orders.map(order => <li key={order.order_id}>
            <div className={styles.incidentIdentity}>
              <strong id={`incident-order-${order.order_id}`}>{order.event_name || 'Pedido ' + order.order_id.slice(-8)}</strong>
              <span>{order.payment_provider === 'mercadopago' ? 'Mercado Pago' : order.payment_provider === 'stripe' ? 'Stripe' : 'Efectivo'} · Pedido <code>{order.order_id.slice(-8)}</code></span>
              <span>{order.organizer_name} · {order.event_date}</span>
              {order.age_minutes!==undefined && <span>Antigüedad del pedido · {order.age_minutes<60 ? order.age_minutes+' min' : order.age_minutes<1440 ? Math.floor(order.age_minutes/60)+' h' : Math.floor(order.age_minutes/1440)+' d'}</span>}
              <time dateTime={order.created_at}>{formatDate(order.created_at, time)}</time>
            </div>
            <div className={styles.incidentStatus}>
              {[order.mp_10107 && '10107 · Verificar el intento sin volver a cobrar',order.mp_conflict && 'Captura contradictoria · Revisar con el vendedor',
                order.refund_needs_reference ? 'Devolución sin referencia · No reenviar' : order.refund_pending && 'Devolución pendiente',
                order.fee_pending && 'Conciliar comisión',order.review && 'Revisión necesaria', order.expired && 'Confirmación vencida',
                order.mp_unmatched ? 'Pago sin localizar' : order.mp_pending && 'Intento en seguimiento'].filter(Boolean).map(label => <span key={String(label)}>{label}</span>)}
            </div>
            <div className={styles.incidentAmount}>
              <strong>{order.amount != null ? money(order.amount, order.currency ?? 'mxn') : '—'}</strong>
              <small>Importe del pedido</small>
              {order.assigned_to_me!==undefined && <>
                <small>{order.assigned_to_me?'A mi cargo':order.responsible?'Responsable · '+order.responsible.slice(-8):'Sin asignar'}</small>
                {(!order.responsible || order.assigned_to_me) && <button type="button" data-actv-command="text"
                  className={styles.rowAction} disabled={disabled || assigning || error || pagePending}
                  aria-describedby={'incident-order-'+order.order_id} onClick={()=>void assignCase(order.order_id,!order.assigned_to_me)}>
                  {order.assigned_to_me?'Dejar caso':'Tomar caso'}</button>}
              </>}
            </div>
            <button data-actv-command="text" type="button" className={styles.rowAction} disabled={disabled || error || pagePending}
              aria-describedby={`incident-order-${order.order_id}`}
              onClick={event => onInspect(order.order_id, event.currentTarget)}>Abrir pago <ChevronRight size={15} aria-hidden="true" /></button>
          </li>)}</ul>
          <footer className={styles.tableFooter}>
            <span>{pageOffset + 1}–{pageOffset + queue.orders.length} de {queue.total} pedidos · Más antiguos primero</span>
            <div>
              <button type="button" data-actv-command="text" disabled={pageOffset===0 || pagePending || error} onClick={() => setOffset(Math.max(0,pageOffset-pageSize))}><ChevronLeft size={16}/> Anteriores</button>
              <button type="button" data-actv-command="text" disabled={pageOffset+queue.orders.length>=queue.total || pagePending || error} onClick={() => setOffset(pageOffset+pageSize)}>Siguientes <ChevronRight size={16}/></button>
            </div>
          </footer>
        </> : <p className={styles.guidance}>No hay pedidos en esta cola de recuperación.</p>}
      </section> : <p role="status" className={styles.guidance}>No se pudo comprobar la cola de pagos por resolver. Actualiza la consulta.</p>}
      <dl className={`${styles.ledger} ${styles.healthLedger}`}>
        {groups.map((group) => <div className={styles.metric} key={group.name}>
          <dt>{group.name}</dt><dd>{group.count}</dd>
        </div>)}
      </dl>
      <div className={styles.healthGroups}>
        {groups.filter((group) => group.rows.length).map((group) => <section className={styles.register} key={group.name}>
          <h2 className={styles.tableTitle}>{group.name}</h2>
          <p className={styles.guidance}>{group.guidance}</p>
          <ul>{group.rows.map((row) => <li key={row.id}>
            <div><strong>{row.label}</strong>
              <details><summary data-actv-disclosure>Ver referencia</summary><code>{row.id}</code>
                {'detail' in row && typeof row.detail === 'string' && <p>{row.detail}</p>}
              </details>
            </div>
            <div className={styles.incidentAction}>
              <time dateTime={row.date}>{formatDate(row.date, time)}</time>
              {'orderId' in row && typeof row.orderId === 'string' && <button data-actv-command="text" type="button" className={styles.iconButton} disabled={disabled || error}
                onClick={(event) => { if (typeof row.orderId === 'string') onInspect(row.orderId, event.currentTarget); }}>Abrir pago</button>}
            </div>
          </li>)}</ul>
        </section>)}
        {queue?.total === 0 && groups.every(group => group.count === 0 && group.rows.length === 0) && <p className={styles.empty}>Sin incidencias.</p>}
      </div>
    </>}
  </div>;
}

function PaymentTable({ rows, selected, disabled, onSelect }: {
  rows: Payment[]; selected?: string; disabled: boolean; onSelect: (payment: Payment, trigger: HTMLButtonElement) => void;
}) {
  const tableId = useId();
  return <>
    <div data-actv-record-region data-console-payment-ledger className={styles.tableWrap}>
      <table data-actv-records role="table" aria-label="Pagos encontrados" className={styles.table}>
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" scope="col">Pedido</th><th role="columnheader" scope="col" className={styles.dateColumn}>Fecha</th>
          <th role="columnheader" scope="col" className={styles.methodColumn}>Método de pago</th><th role="columnheader" scope="col">Estado</th>
          <th role="columnheader" scope="col" className={styles.number}>Importe</th><th role="columnheader" scope="col"><span className="sr-only">Detalle</span></th>
        </tr></thead>
        <tbody role="rowgroup">{rows.map((payment) => {
          const repeated = rows.some((other) => other.id !== payment.id && payment.folios.some((folio) => other.folios.includes(folio)));
          const shortOrder = payment.id.slice(-8);
          const rowContext = `${tableId}-${payment.id}`;
          return <tr role="row" key={payment.id} data-selected={selected === payment.id}>
          <td data-record-cell="title" role="cell">
            <strong className={styles.event}>{payment.event_name}</strong>
            <span id={rowContext} hidden>{payment.event_name} · Pedido {shortOrder} · {formatDate(payment.transaction_at)}</span>
            {payment.folios.length > 0 && <span className={styles.reference}>Folio {payment.folios.join(', ')}</span>}
            {(!payment.folios.length || repeated) && <span className={`${styles.reference} ${styles.orderReference}`}>Pedido {shortOrder}</span>}
            <span className={`${styles.reference} ${styles.compactFacts}`}>
              <time dateTime={payment.transaction_at}>{formatDate(payment.transaction_at, paymentDate)}</time>
              <Method channel={payment.channel} provider={payment.provider} />
            </span>
          </td>
          <td role="cell" className={styles.dateColumn}><span data-record-label aria-hidden="true">Fecha</span>{formatDate(payment.transaction_at, time)}</td>
          <td role="cell" className={styles.methodColumn}><span data-record-label aria-hidden="true">Método</span><Method channel={payment.channel} provider={payment.provider} /></td>
          <td role="cell"><span data-record-label aria-hidden="true">Estado</span>
            <Status value={payment.state} label={states[payment.state] ?? payment.state} />
            {refundSummaryText(payment) && <span className={styles.reference}>{refundSummaryText(payment)}</span>}
          </td>
          <td role="cell" className={styles.number}><span data-record-label aria-hidden="true">Importe</span>
            <strong>{formatMoney(payment.captured ?? payment.amount)}</strong>
            {payment.refunded > 0 && <span className={styles.reference}>−{formatMoney(payment.refunded)}</span>}
          </td>
          <td data-record-cell="actions" role="cell"><button data-actv-command="text" type="button" className={styles.rowAction} aria-label={`Ver pago ${payment.folios[0] && !repeated ? `del folio ${payment.folios[0]}` : `del pedido ${shortOrder}`}`}
            aria-describedby={rowContext} aria-expanded={selected === payment.id} disabled={disabled} onClick={(event) => onSelect(payment, event.currentTarget)}>Ver pago <ChevronRight size={16} aria-hidden="true" /></button></td>
        </tr>;
        })}</tbody>
      </table>
      {!rows.length && <p className={styles.empty}>Sin pagos para estos filtros.</p>}
    </div>
  </>;
}

function MovementTable({ rows, disabled, onInspect }: {
  rows: Movement[]; disabled: boolean; onInspect: (orderId: string, trigger: HTMLButtonElement) => void;
}) {
  const kinds: Record<Movement['kind'], string> = {
    payout: 'Depósito bancario', refund: 'Reembolso', dispute: 'Contracargo',
    duplicate_charge: 'Cobro duplicado de Mercado Pago', duplicate_refund: 'Devolución de cobro duplicado de Mercado Pago',
  };
  return <>
    <div data-actv-record-region className={styles.tableWrap}>
      <table data-actv-records role="table" aria-label="Movimientos del periodo" className={styles.table}>
        <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Movimiento</th><th role="columnheader" scope="col" className={styles.dateColumn}>Fecha de registro</th>
          <th role="columnheader" scope="col">Estado</th><th role="columnheader" scope="col" className={styles.number}>Importe</th></tr></thead>
        <tbody role="rowgroup">{rows.map((row) => <tr role="row" key={`${row.kind}:${row.id}`}>
          <td data-record-cell="title" role="cell"><strong className={styles.event}>{kinds[row.kind]}</strong>
            <span className={styles.reference}>{row.label}</span>
            {row.order_id && <button data-actv-command="text" type="button" className={styles.iconButton} disabled={disabled}
              onClick={(event) => { if (row.order_id) onInspect(row.order_id, event.currentTarget); }}>Abrir pago</button>}
            <details className={styles.reference}><summary data-actv-disclosure>Ver referencia</summary><code>{row.id}</code></details>
          </td>
          <td role="cell"><span data-record-label aria-hidden="true">Fecha</span>{formatDate(row.recorded_at, time)}
            {row.date_is_estimated && <small className={styles.reference}>
              {row.kind === 'duplicate_charge' ? 'Fecha del intento' : 'Fecha de solicitud'}
            </small>}
          </td>
          <td role="cell"><span data-record-label aria-hidden="true">Estado</span><Status value={row.state} label={row.kind === 'duplicate_charge' ? 'Cobrado' : labelRefund(row.state)} /></td>
          <td role="cell" className={styles.number}><span data-record-label aria-hidden="true">Importe</span><strong>{money(row.amount, row.currency)}</strong></td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p className={styles.empty}>Sin movimientos en el periodo.</p>}
    </div>
  </>;
}

function PayerRejectionResolution({ orderId, attemptId, disabled, refresh }: {
  orderId: string; attemptId: string; disabled: boolean; refresh: () => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);
  async function resolve() {
    if (disabled || running.current || !confirmed || reason.trim().length < 3) return;
    running.current = true;
    setBusy(true);
    try {
      await paymentFunction('actv-admin-payments', {
        action: 'resolve-mp-payer-rejection', orderId, attemptId, reason: reason.trim(), confirmed: true,
      });
      setMessage('Pedido cerrado sin cobro. El corredor puede crear una inscripción con el correo correcto.');
      refresh();
    } catch {
      setMessage('El rechazo no se pudo verificar. Conserva el pedido original hasta conciliarlo.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <div className={styles.recoveryForm}>
    <p>Mercado Pago rechazó el correo del comprador. Consulta de nuevo la cuenta del vendedor antes de cerrar este pedido sin cobro.</p>
    <label>Motivo de la resolución<textarea value={reason} maxLength={500} disabled={disabled || busy}
      onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
    <label><input type="checkbox" checked={confirmed} disabled={disabled || busy}
      onChange={event => setConfirmed(event.target.checked)} /> Confirmo solicitar el cierre sin pago.</label>
    <button type="button" data-actv-command="confirm-danger" disabled={disabled || busy || !confirmed || reason.trim().length < 3}
      onClick={() => void resolve()}>{busy ? 'Verificando...' : 'Verificar y cerrar sin pago'}</button>
    {message && <p role="status">{message}</p>}
  </div>;
}

type AttemptObservation = {
  matched: boolean;
  observation: { paymentId: string; status: string | null; statusDetail: string | null;
    captured: boolean | null; refunded: number; fee: number | null; feeEvidence?: 'missing' | 'conflict' | 'explicit' } | null;
  expectedFee: number;
  canResolve: boolean;
  canQueueReference?: boolean;
  captureConflict?: boolean;
  resolutionStatus: string | null;
  checkedAt: string;
};

function MercadoPagoAttemptReview({ orderId, attemptId, disabled, refresh, historical }: {
  historical?: boolean;
  orderId: string; attemptId: string; disabled: boolean; refresh: () => void;
}) {
  const [observation, setObservation] = useState<AttemptObservation | null>(null);
  const [originalReference, setOriginalReference] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);
  async function inspect(paymentId?: string) {
    if (disabled || running.current) return;
    running.current = true;
    setBusy(true); setMessage(''); setObservation(null); setConfirmed(false);
    try {
      setObservation(await paymentFunction<AttemptObservation>('actv-admin-payments', {
        action: 'inspect-mp-attempt', orderId, attemptId, ...(paymentId ? { paymentId } : {}),
      }));
    } catch (error) { setMessage(paymentError(error)); }
    finally { running.current = false; setBusy(false); }
  }
  async function queueReference() {
    const paymentId = observation?.observation?.paymentId;
    if (disabled || running.current || !observation?.canQueueReference || !paymentId || !confirmed || reason.trim().length < 3) return;
    running.current = true;
    setBusy(true); setMessage('');
    try {
      await paymentFunction('actv-admin-payments', {
        action: 'queue-mp-original-reference', orderId, attemptId, paymentId, reason: reason.trim(), confirmed: true,
      });
      setObservation(null); setConfirmed(false); setOriginalReference('');
      setMessage('Referencia original verificada y enviada a conciliación. Consulta el mismo pedido después de que el conciliador confirme el resultado.');
      refresh();
    } catch (error) { setMessage(paymentError(error)); setObservation(null); setConfirmed(false); }
    finally { running.current = false; setBusy(false); }
  }
  async function resolve() {
    if (disabled || running.current || !observation?.canResolve || !confirmed || reason.trim().length < 3) return;
    running.current = true;
    setBusy(true); setMessage('');
    try {
      await paymentFunction('actv-admin-payments', {
        action: 'resolve-expired-mp-attempt', orderId, attemptId, reason: reason.trim(), confirmed: true,
      });
      setObservation(null); setConfirmed(false);
      setMessage('El proveedor confirmó el cierre sin cobro.');
      refresh();
    } catch (error) {
      setObservation(null); setConfirmed(false);
      setMessage(paymentError(error));
    } finally { running.current = false; setBusy(false); }
  }
  return <div className={styles.recoveryForm}>
    <button type="button" data-actv-command="secondary" disabled={disabled || busy} onClick={() => void inspect()}>
      {busy ? 'Consultando…' : 'Consultar intento con el proveedor'}
    </button>
    {!historical && <details>
      <summary data-actv-disclosure>Consultar una referencia original del vendedor</summary>
      <p>Busca en la cuenta de prueba del vendedor la referencia externa <code>{attemptId}</code>. Solicita el identificador del pago original a Mercado Pago si no aparece. Una búsqueda vacía deja el intento en revisión.</p>
      <label>Identificador del pago<input className="actv-control" inputMode="numeric" pattern="[1-9][0-9]{0,18}" maxLength={19}
        value={originalReference} disabled={disabled || busy} onChange={event => { setOriginalReference(event.target.value); setObservation(null); setConfirmed(false); }} /></label>
      <button type="button" data-actv-command="secondary" disabled={disabled || busy || !/^[1-9][0-9]{0,18}$/.test(originalReference.trim())}
        onClick={() => void inspect(originalReference.trim())}>Verificar referencia original</button>
    </details>}
    {observation && <div role="status">
      <small>Consulta del {formatDate(observation.checkedAt)}</small>
      {!observation.matched ? <p>No se encontró un pago. Conserva el intento original hasta verificar su resultado.</p>
        : observation.observation && <>
          <p>Pago <code>{observation.observation.paymentId}</code> · <code>{observation.observation.status ?? 'Sin estado'}</code>
            {observation.observation.statusDetail && <> · <code>{observation.observation.statusDetail}</code></>}</p>
          <p>{mercadoPagoCaptureDescription(observation.observation)}.
            {' '}Devuelto {money(observation.observation.refunded, 'MXN')}.</p>
          {observation.captureConflict && <p role="alert">Los datos de captura y estado se contradicen. Pide al vendedor la confirmación del cargo antes de reintentar o cerrar el pedido.</p>}
          <p>Comisión ACTV esperada {money(observation.expectedFee, 'MXN')} · observada {observation.observation.fee === null ? 'Sin dato' : money(observation.observation.fee, 'MXN')}.</p>
          {observation.observation.feeEvidence === 'conflict' && <p role="alert">Hay datos de comisión incompatibles. Verifica el desglose del vendedor antes de conciliar.</p>}
          {observation.observation.feeEvidence === 'missing' && <p>Falta el desglose de la comisión ACTV. Consulta la liquidación del vendedor incluso cuando el importe esperado sea cero.</p>}
        </>}
    </div>}
    {!historical && observation?.canResolve && !observation.resolutionStatus && <>
      <p>El pedido venció. Se volverá a verificar el mismo pago y, si sigue pendiente de autenticación, se solicitará su cancelación.</p>
      <label>Motivo de la resolución<textarea value={reason} maxLength={500} disabled={disabled || busy}
        onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
      <label><input type="checkbox" checked={confirmed} disabled={disabled || busy}
        onChange={event => setConfirmed(event.target.checked)} /> Confirmo resolver este intento vencido.</label>
      <button type="button" data-actv-command="confirm-danger" disabled={disabled || busy || !confirmed || reason.trim().length < 3}
        onClick={() => void resolve()}>Verificar y cerrar sin cobro</button>
    </>}
    {!historical && observation?.canQueueReference && <>
      <p>La referencia corresponde al intento y vendedor originales. Se verificará de nuevo antes de enviarla al conciliador.</p>
      <label>Motivo de la vinculación<textarea value={reason} maxLength={500} disabled={disabled || busy}
        onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
      <label><input type="checkbox" checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)} /> Confirmo conciliar el pago original.</label>
      <button type="button" data-actv-command="primary" disabled={disabled || busy || !confirmed || reason.trim().length < 3}
        onClick={() => void queueReference()}>Vincular referencia y conciliar</button>
    </>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function DuplicateRefund({ orderId, attempt, refresh, disabled }: {
  orderId: string;
  attempt: NonNullable<Details['mercadoPagoReconciliation']>[number];
  refresh: () => void;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [message, setMessage] = useState('');
  if (attempt.duplicate_refund_status === 'succeeded') {
    return <small>Devolución confirmada <code>{attempt.duplicate_refund_id}</code></small>;
  }
  if (!attempt.duplicate_refundable || !attempt.payment_id) return null;
  return <details>
    <summary data-actv-disclosure>{attempt.duplicate_refund_status ? 'Consultar devolución del cargo adicional' : 'Devolver solo el cargo adicional'}</summary>
    <p>{money(attempt.duplicate_amount ?? null, 'MXN')} · Pago <code>{attempt.payment_id}</code>. Se conservan el cargo original y sus folios.</p>
    <button data-actv-command={attempt.duplicate_refund_status ? 'secondary' : 'confirm-danger'} type="button" className={styles.danger} disabled={busy || disabled} onClick={async () => {
      if (running.current || disabled) return;
      running.current = true;
      setMessage('');
      setBusy(true);
      try {
        const result = await paymentFunction<{ status: string }>('actv-admin-payments', {
          action: 'refund-mp-duplicate', orderId, attemptId: attempt.id, confirmed: true,
        });
        setMessage(result.status === 'succeeded' ? 'Devolución confirmada.' : 'Devolución pendiente de confirmación.');
        refresh();
      } catch (failure) {
        setMessage(mercadoPagoRefundFailureMessage(failure) ?? 'La devolución requiere verificación. Consulta este mismo cargo antes de actuar.');
      } finally { running.current = false; setBusy(false); }
    }}>{busy ? 'Consultando…' : attempt.duplicate_refund_status ? 'Consultar estado' : 'Confirmar devolución'}</button>
    {message && <p role="status">{message}</p>}
    {attempt.duplicate_refund_status && <MercadoPagoRefundRecovery orderId={orderId}
      request={{ attemptId: attempt.id }} disabled={busy || disabled} onRecovered={refresh} />}
  </details>;
}

function PaymentDetails({ selection, loading, close, sendRefund, refresh, stale }: {
  selection: Selection; loading: boolean; stale: boolean; close: () => void;
  sendRefund: (payment: Payment, reason: Reason, refundCommission: boolean) => Promise<void>;
  refresh: () => void;
}) {
  const { payment, details } = selection;
  const panel = useRef<HTMLElement>(null);
  const { provider, refundRequest } = details;
  const mercadoPago = payment.provider === 'mercadopago';
  const late = refundRequest?.reason === 'late_payment' ||
    (payment.state === 'review' && details.lateCapture === true);
  const hasRefundId = Boolean(refundRequest?.provider_refund_id) && !(mercadoPago && refundRequest?.status === 'pending');
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState<Reason>(refundRequest?.reason ?? (late ? 'late_payment' : 'requested_by_customer'));
  const canRefundCommission = !mercadoPago && Boolean(provider?.commission);
  const [commission, setCommission] = useState(refundRequest?.refund_application_fee ?? canRefundCommission);
  const [understood, setUnderstood] = useState(false);
  const readOnly = loading || stale || Boolean(details.providerUnavailable);
  const historyOnly = payment.state === 'closed' && details.mercadoPagoReconciliation?.some(attempt => attempt.historical_only);
  const canRequest = Boolean(!historyOnly && !stale && !details.providerUnavailable && provider && (provider.canRefund || refundRequest) && !hasRefundId);
  const cardCountry = provider?.country && /^[A-Z]{2}$/.test(provider.country) ? countries.of(provider.country) : null;
  const cardDescription = [provider?.brand, provider?.last4 && `•••• ${provider.last4}`,
    provider?.funding && funding[provider.funding], cardCountry, provider?.wallet].filter(Boolean).join(' · ');

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 1100px)').matches) panel.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return <section ref={panel} tabIndex={-1} aria-label="Detalle del pago" className={`${styles.detail} actv-reveal`}>
    <header className={styles.detailHeader}>
      <h2>Detalle del pago</h2>
      <button data-actv-command="secondary" type="button" disabled={loading} onClick={close} aria-label="Cerrar detalle"><X size={18} aria-hidden="true" /> Cerrar</button>
    </header>
    <div className={styles.detailHero}>
      <Status value={payment.state} label={states[payment.state] ?? payment.state} />
      <p className={styles.detailAmount}>{money(payment.captured ?? payment.amount, 'MXN')}</p>
      <strong>{payment.event_name}</strong>
      <small>{formatDate(payment.transaction_at)}</small>
    </div>
    <dl className={styles.detailFacts}>
      <div><dt>Método de pago</dt><dd><Method channel={payment.channel} provider={payment.provider} />
        {cardDescription && <small>{cardDescription}</small>}</dd></div>
      {payment.folios.length > 0 && <div><dt>Folios</dt><dd>{payment.folios.join(', ')}</dd></div>}
      {payment.channel !== 'cash' && <div><dt>{provider?.commission != null && !mercadoPago ? 'Comisión de ACTV confirmada por Stripe' : 'Comisión de ACTV en la orden'}</dt><dd>{money(!mercadoPago && provider?.commission != null ? provider.commission : payment.application_fee_amount, 'MXN')}</dd></div>}
      {mercadoPago && payment.captured !== null && <div><dt>Comisión observada en Mercado Pago</dt>
        <dd>{payment.mp_observed_fee == null ? 'Sin observación registrada' : money(payment.mp_observed_fee, 'MXN')}</dd></div>}
      {provider && !mercadoPago && <div><dt>Comisión de Stripe e impuestos</dt><dd>{money(provider.stripeFees, provider.balanceCurrency ?? 'MXN')}</dd></div>}
      {provider && !mercadoPago && <div><dt>Neto del organizador según Stripe</dt><dd>{money(provider.organizerNet, provider.balanceCurrency ?? 'MXN')}</dd></div>}
    </dl>
    {mercadoPago && payment.captured !== null && !late && <p className={styles.audit}>
      {payment.mp_observed_fee !== payment.application_fee_amount && <>Comisión pendiente de conciliación. </>}
      El organizador recibe el pago en su cuenta. Consulta las comisiones efectivas y los depósitos en Mercado Pago. Las devoluciones de este pedido se gestionan aquí.
    </p>}
    {(stale || details.providerUnavailable) && <p className={styles.audit} role="status">
      Los datos necesitan verificación antes de actuar sobre este cobro.
    </p>}
    <button data-actv-command="text" type="button" className={styles.iconButton} onClick={refresh} disabled={loading}>{loading ? 'Actualizando…' : 'Actualizar detalle'}</button>
    <details className={styles.detailId}><summary data-actv-disclosure><ReceiptText size={18} aria-hidden="true" /> Ver referencia del pago</summary>
      <dl className={styles.referenceFacts}><div><dt>Pedido ACTV</dt><dd><code>{payment.id}</code></dd></div>
        {payment.provider_payment_id && <div><dt>Referencia del proveedor</dt><dd><code>{payment.provider_payment_id}</code></dd></div>}
      </dl>
    </details>
    {payment.channel !== 'cash' && !historyOnly && !readOnly && <OrderOwnershipRecovery orderId={payment.id} onRecovered={refresh}/>}
    {!!details.mercadoPagoReconciliation?.length && <section aria-label="Conciliación de Mercado Pago">
      <h3>Conciliación de Mercado Pago</h3>
      <ul className={styles.adjustments}>
        {details.mercadoPagoReconciliation.map((attempt) => <li key={attempt.id}>
          <strong>{attempt.historical_only ? 'Pedido cerrado · rechazo histórico · solo consulta' : attempt.additional_charge ? 'Movimiento adicional en el pedido'
            : attempt.resolution_pending ? 'Resolución pendiente de confirmar'
            : attempt.fee_attention ? 'Comisión pendiente de verificación'
            : attempt.state === 'action_required' && attempt.expired ? 'Autenticación pendiente de un pedido vencido'
            : attempt.submission_outcome === 'card_input_rejected' && !attempt.last_lookup_error ? 'Datos de tarjeta rechazados'
            : attempt.last_lookup_error === 'mercadopago_payment_not_found' ? 'Pago pendiente de localizar'
            : attempt.settlement ? 'Liquidación de Mercado Pago' : 'Pago pendiente de verificación'}</strong>
          {attempt.settlement && <small>
            {attempt.settlement.status === 'released' ? 'Fondos liberados por el proveedor. Depósito bancario sin verificar.'
              : attempt.settlement.status === 'pending' ? 'Liberación pendiente.'
              : attempt.settlement.status === 'adjusted' ? 'Revisar devolución o disputa antes de liquidar.'
              : 'Revisar importes o evidencia incompleta.'}
            {' '}Comisión ACTV {attempt.settlement.platform == null ? 'sin confirmar' : money(attempt.settlement.platform, 'mxn')},
            {' '}comisión del proveedor {attempt.settlement.processor == null ? 'sin confirmar' : money(attempt.settlement.processor, 'mxn')},
            {' '}neto reportado {attempt.settlement.net == null ? 'sin confirmar' : money(attempt.settlement.net, 'mxn')}.
            {' '}Consultado el {formatDate(attempt.settlement.checked_at)}.
          </small>}
          <small>Intento <code>{attempt.id}</code></small>
          {attempt.payment_id && <small>Pago <code>{attempt.payment_id}</code></small>}
          {attempt.submission_observed_at && <small>
            Envío inicial del {formatDate(attempt.submission_observed_at)}. {
              attempt.submission_outcome === 'card_input_rejected' ? 'Datos de tarjeta rechazados'
                : attempt.submission_outcome === 'payment_received' ? 'Respuesta de pago recibida'
                  : attempt.submission_outcome === 'transport_error' ? 'Respuesta del proveedor no recibida'
                    : attempt.submission_outcome === 'invalid_response' ? 'Respuesta incompleta'
                      : 'Resultado inicial por verificar'
            }{attempt.submission_http_status != null && ' (HTTP ' + attempt.submission_http_status + ')'}.
            {attempt.submission_provider_error && <> Código <code>{attempt.submission_provider_error}</code>.</>}
            {!!attempt.submission_cause_codes?.length && <> Causas <code>{attempt.submission_cause_codes.join(', ')}</code>.</>}
          </small>}
          {attempt.submission_http_status === 400 && attempt.submission_cause_codes?.join(',') === '10107' &&
            <small>Mercado Pago devolvió 10107. Busca la referencia del intento en la cuenta de prueba del vendedor antes de autorizar otro pago.</small>}
          {attempt.last_lookup_error && attempt.submission_outcome !== 'card_input_rejected' && <small>
            {mercadoPagoLookupMessages[attempt.last_lookup_error] ?? 'La consulta posterior presentó un error.'} Conserva la referencia del intento hasta verificar su resultado.
          </small>}
          {attempt.retry_after && <small>Se vuelve a consultar a partir del {formatDate(attempt.retry_after)}</small>}
          {mercadoPago && <MercadoPagoAttemptReview historical={attempt.historical_only} orderId={payment.id} attemptId={attempt.id} disabled={readOnly} refresh={refresh} />}
          {payment.state === 'pending' && !attempt.payment_id && attempt.submission_http_status === 400 &&
            attempt.submission_provider_error === 'bad_request' && attempt.submission_cause_codes?.join(',') === '4050' &&
            <PayerRejectionResolution orderId={payment.id} attemptId={attempt.id} disabled={readOnly} refresh={refresh} />}
          {!attempt.historical_only && attempt.additional_charge && <DuplicateRefund orderId={payment.id} attempt={attempt} refresh={refresh} disabled={readOnly} />}
        </li>)}
      </ul>
    </section>}
    {details.adjustments.length > 0 && <ul className={styles.adjustments}>
      {details.adjustments.map((item) => <li key={item.id}>
        <strong>{item.kind === 'refund' ? 'Reembolso' : 'Contracargo'} {formatMoney(item.amount)}</strong>
        <Status value={item.status} label={labelRefund(item.status)} />
        <small>{formatDate(item.date)}</small><code>{item.id}</code>
      </li>)}
    </ul>}
    {refundRequest && <p className={styles.audit}>
      Solicitud del {formatDate(refundRequest.requested_at)}
      {refundRequest.requested_by && ` por ${refundRequest.requested_by}`}.
      {refundRequest.reason === 'late_payment' && ' Motivo: cobro con reserva vencida.'}
      {refundRequest.provider_refund_id && <> Referencia del reembolso <code>{refundRequest.provider_refund_id}</code>.</>}
      {!mercadoPago && (refundRequest.refund_application_fee ? ' Incluye la devolución de la comisión de ACTV.' : ' Conserva la comisión de ACTV.')}
    </p>}
    {!historyOnly && !late && <details className={styles.refundOptions}>
      <summary data-actv-disclosure><ReceiptText size={19} aria-hidden="true" /> Reembolsar uno o varios participantes</summary>
      <ParticipantRefunds orderId={payment.id} onChanged={refresh} readOnly={readOnly} />
    </details>}
    {canRequest && !confirming && <button data-actv-command="danger" type="button" className={styles.refundAction} disabled={loading} onClick={() => setConfirming(true)}>
      <ArrowDownLeft size={17} aria-hidden="true" />{refundRequest ? 'Recuperar reembolso del pedido completo' : 'Reembolsar el pedido completo'}
    </button>}
    {canRequest && confirming && <form className={styles.refundForm} method="post" onSubmit={(event) => {
      event.preventDefault();
      if (!readOnly && understood) {
        setUnderstood(false);
        void sendRefund(payment, refundRequest?.reason ?? reason, refundRequest?.refund_application_fee ?? commission);
      }
    }}>
      <h3>Reembolsar el pedido completo</h3>
      <p><strong>Importe total {money(payment.captured ?? payment.amount, 'MXN')}</strong></p>
      <p>Se devuelve a la tarjeta original. Al confirmarse, {payment.folios.length === 1 ? `se anulará el folio ${payment.folios[0]}.` :
        payment.folios.length > 1 ? `se anularán los folios ${payment.folios.join(', ')}.` :
          'el pedido quedará reembolsado sin folios.'}</p>
      {late ? <p>Motivo del reembolso · Cobro con reserva vencida</p> : <label>Motivo<select className="actv-control" value={refundRequest?.reason ?? reason} disabled={loading || Boolean(refundRequest)} onChange={(e) => { setReason(e.target.value as Reason); setUnderstood(false); }}>
        <option value="requested_by_customer">Solicitado por el participante</option><option value="duplicate">Cobro duplicado</option>
      </select></label>}
      {canRefundCommission && <label className={styles.check}><input type="checkbox" checked={refundRequest?.refund_application_fee ?? commission} disabled={loading || Boolean(refundRequest)} onChange={(e) => { setCommission(e.target.checked); setUnderstood(false); }} />Devolver al organizador la comisión de ACTV{provider?.commission ? ` (${formatMoney(provider.commission)})` : ''}</label>}
      <label className={styles.check}><input type="checkbox" checked={understood} disabled={loading} onChange={(e) => setUnderstood(e.target.checked)} />{payment.folios.length ? 'Confirmo el importe total y la anulación de todos los folios de este pedido.' : 'Confirmo el reembolso por el importe total.'}</label>
      <div className={styles.confirmActions}>
        <button data-actv-command={refundRequest ? 'secondary' : 'confirm-danger'} className={styles.danger} type="submit" disabled={loading || !understood}>{loading ? 'Procesando…' : refundRequest ? 'Recuperar reembolso completo' : 'Confirmar reembolso completo'}</button>
        <button data-actv-command="text" className={styles.iconButton} type="button" disabled={loading} onClick={() => { setUnderstood(false); setConfirming(false); }}>Volver</button>
      </div>
    </form>}
  </section>;
}
