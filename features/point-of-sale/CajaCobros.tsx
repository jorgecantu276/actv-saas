'use client';

import station from './SaleStation.module.css';
import { Banknote, ChevronDown, CreditCard, Printer, Wallet, Activity, RefreshCw, Copy, Check } from 'lucide-react';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { supabase } from '../../shared/supabase/client';
import RegistrationConsentFields from '../registration/RegistrationConsentFields';
import CashCustodyDesk from './CashCustodyDesk';
import PilotEnrollment from '../payments/PilotEnrollment';
import { consentFor, type RegistrationConsent, type RegistrationPolicy } from '../registration/registration-contract';
import { useClientReady } from '../../shared/ui/use-client-ready';

export type Cart = {
  eventId: string;
  relay: boolean;
  items: { athlete_id: string; package: 1 | 2; consent?: RegistrationConsent }[];
};

type Channel = 'cash' | 'terminal';
type State = 'pending' | 'issued' | 'closed' | 'review' | 'voided';
type Registration = {
  id: string;
  created_at: string;
  folio_asignado: string;
  monto_pagado: string;
  paquete_comprado: string;
  atleta_id?: string;
};

export type StaffOrder = {
  order_id: string;
  state: State;
  amount: number;
  currency: string;
  expires_at: string;
  registrations?: Registration[];
};

type Draft = {
  cart: Cart;
  channel: Channel;
  requestId: string;
  order?: StaffOrder;
  received?: number;
  shiftId?: string;
  tenderPrepared?: boolean;
  custodyRetained?: boolean;
  terminalTouched?: boolean;
  terminalRetry?: string;
};

type Shift = {
  id: string;
  opened_at?: string;
  opening: number;
  expected: number;
  state?: string;
  counted?: number;
  variance?: number;
};

type SalesStatus = { paused: boolean; reason: string; can_manage: boolean; changed_at: string };
type OrderReview = {
  complete: boolean;
  amount: number;
  items: { id: string; participant_name: string; shirt_size: string | null; package: string; amount: number }[];
};
type RecoverableOrder = StaffOrder & {
  request_id: string; channel: Channel; cart: Cart;
  shift_id: string | null; received: number | null; reader_attempt: string | null;
};

const currencyFormatter = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const formatMoney = (amount: number) => currencyFormatter.format(amount / 100);

export function centavos(value: string): number | null {
  const valid = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!valid) return null;
  return Number(valid[1]) * 100 + Number((valid[2] ?? '').padEnd(2, '0'));
}

const field = 'actv-control mt-1 block';

const orderLabels: Record<State, string> = {
  pending: 'Pendiente de confirmación',
  issued: 'Pago confirmado · folios emitidos',
  closed: 'Orden cerrada',
  review: 'Requiere conciliación',
  voided: 'Folios anulados',
};

const readerLabels: Record<string, string> = {
  failed: 'Cobro rechazado o cancelado',
  in_progress: 'Esperando al cliente',
  succeeded: 'Cobro aceptado · esperando confirmación',
  processing: 'Procesando',
  requires_payment_method: 'Esperando tarjeta',
  requires_capture: 'Esperando captura',
  canceled: 'Cancelado',
};

function terminalProblem(code: string | undefined) {
  const guidance = {
    terminal_not_configured: 'Esta carrera todavía no tiene una terminal asignada. Pide al responsable que revise la configuración.',
    terminal_reader_unavailable: 'La terminal no está disponible. Comprueba que esté encendida y conectada.',
    terminal_reader_offline: 'La terminal está sin conexión. Revisa su red.',
    terminal_reader_busy: 'La terminal está ocupada. Revisa qué operación muestra antes de continuar.',
    reservation_expired: 'Venció la reserva de esta orden.',
    card_declined: 'El cobro fue rechazado.',
  };
  const explanation = code && Object.hasOwn(guidance, code)
    ? guidance[code as keyof typeof guidance]
    : 'No se pudo confirmar la respuesta de la terminal.';
  return `${explanation} Consulta el estado de esta orden antes de intentar otro cobro.`;
}

function readOrder(data: StaffOrder): StaffOrder {
  const { order_id, state, amount, currency, expires_at, registrations } = data;
  return { order_id, state, amount, currency, expires_at, registrations };
}

type CajaProps = {
  children: ReactNode;
  receiptLookup: ReactNode;
  eventId: string;
  saleBlock?: string;
  userId: string;
  cart: Cart | null;
  participantNames: Record<string, string>;
  estimate: number;
  remainingCapacity?: number | null;
  onLock: (locked: boolean, durable?: boolean) => void;
  onReceipt: (order: StaffOrder, cart: Cart, method: Channel) => void | Promise<void>;
  onDuplicate: (eventId: string, athleteIds: string[]) => Promise<void>;
};
export default function CajaCobros(props: CajaProps) {
  const ready = useClientReady();
  return ready ? <CajaBody key={props.userId} {...props} /> : null;
}
function CajaBody({ eventId, userId, cart, participantNames, estimate, remainingCapacity, onLock, onReceipt, onDuplicate, children, saleBlock, receiptLookup }: CajaProps) {
  const key = `actv-caja-cobro:${userId}`;
  const [restored] = useState(() => {
    try { const saved = sessionStorage.getItem(key); return { draft: saved ? JSON.parse(saved) as Draft : null, failed: false }; }
    catch { return { draft: null, failed: true }; }
  });
  const ready = !restored.failed;
  const [draft, setDraft] = useState<Draft | null>(restored.draft);
  const [channel, setChannel] = useState<Channel>('cash');
  const [review, setReview] = useState<{ id: string; data: OrderReview | null } | null>(null);
  const [reviewedOrder, setReviewedOrder] = useState<string | null>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  const reviewOrderId = draft?.order?.state === 'pending' ? draft.order.order_id : null;
  const currentReview = review?.id === reviewOrderId ? review : null;
  const reviewAccepted = Boolean(currentReview?.data?.complete && reviewedOrder === reviewOrderId);
  useEffect(() => {
    if (!reviewOrderId) return;
    let active = true;
    void supabase.rpc('actv_staff_order_review', { p_order_id: reviewOrderId }).then(({ data, error }) => {
      if (active) setReview({ id: reviewOrderId, data: error ? null : data as OrderReview });
    }, () => { if (active) setReview({ id: reviewOrderId, data: null }); });
    return () => { active = false; };
  }, [reviewOrderId, reviewRevision]);

  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftKnown, setShiftKnown] = useState(false);
  const [closedShift, setClosedShift] = useState<Shift | null>(null);
  const [shiftAmount, setShiftAmount] = useState('');
  const [copiedOrder, setCopiedOrder] = useState<string | null>(null);
  const [tender, setTender] = useState(restored.draft?.received === undefined ? '' : (restored.draft.received / 100).toFixed(2));
  const [message, setMessage] = useState(restored.failed ? 'La sesión local de Caja no está disponible. Recupera cualquier cobro con conciliación antes de continuar.' : '');
  const [reader, setReader] = useState<{ status: string | null; provider: string | null }>({ status: null, provider: null });
  const [loading, setLoading] = useState(false);
  const [sales, setSales] = useState<SalesStatus | null>(null);
  const [pauseReason, setPauseReason] = useState('');
  const [recent, setRecent] = useState<RecoverableOrder[]>([]);
  const [recoveryId, setRecoveryId] = useState('');
  const [tool, setTool] = useState<'shift' | 'recovery' | 'receipt' | null>(null);
  const shiftPanel = useRef<HTMLElement>(null);
  const receiptPanel = useRef<HTMLElement>(null);
  const recoveryPanel = useRef<HTMLElement>(null);
  const orderPanel = useRef<HTMLElement>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [policyValue, setPolicy] = useState<RegistrationPolicy | null>(null);
  const [policyEvent, setPolicyEvent] = useState<string>();
  const [acceptance, setAcceptance] = useState<Record<string, { notice: boolean; waiver: boolean }>>({});
  const cartEvent = cart?.eventId;
  const policy = policyEvent === cartEvent ? policyValue : null;
  const policyReady = Boolean(policy);
  const policyGeneration = useRef(0);
  const readPolicy = useCallback(async () => {
    const generation = ++policyGeneration.current;
    if (!cartEvent) return;
    const { data, error } = await supabase.rpc('actv_registration_policy', { p_event_id: cartEvent });
    if (generation !== policyGeneration.current) return;
    if (error) throw new Error('No se pudo consultar la información de inscripción. Actualiza antes de preparar la orden.');
    setPolicy(data as RegistrationPolicy); setPolicyEvent(cartEvent); setAcceptance({});
  }, [cartEvent]);
  useEffect(() => {
    const generation = policyGeneration.current + 1;
    void readPolicy().catch(error => setMessage(error.message));
    return () => { policyGeneration.current = generation + 1; };
  }, [readPolicy]);

  const storeDraft = useCallback((value: Draft | null) => {
    // A different race station may already have opened this retained draft.
    // Leave its storage alone if the response belongs to an unmounted station.
    if (!mounted.current) return;
    if (value) sessionStorage.setItem(key, JSON.stringify({
      ...value, order: value.order ? { ...value.order, registrations: undefined } : undefined,
    }));
    else sessionStorage.removeItem(key);
    setDraft(value);
    onLock(Boolean(value));
  }, [key, onLock]);

  const readShift = useCallback(async () => {
    const { data, error } = await supabase.rpc('actv_cash_shift');
    if (error) throw error;
    setShift(data as Shift | null);
    setShiftKnown(true);
  }, []);

  const readRecovery = useCallback(async () => {
    const status = await supabase.rpc('actv_sales_status');
    if (status.error) throw status.error;
    setSales(status.data as SalesStatus);
    const orders = await supabase.rpc('actv_staff_recent_orders', { p_limit: 30 });
    if (orders.error) throw orders.error;
    setRecent(orders.data as RecoverableOrder[]);
    return status.data as SalesStatus;
  }, []);

  useEffect(() => {
    let active = true;
    onLock(Boolean(restored.draft));
    void Promise.all([supabase.rpc('actv_cash_shift'), supabase.rpc('actv_sales_status'),
      supabase.rpc('actv_staff_recent_orders', { p_limit: 30 })]).then(([shiftResult, salesResult, ordersResult]) => {
      if (!active) return;
      if (shiftResult.error) setMessage('No se pudo consultar el turno de Caja. Vuelve a consultar antes de cobrar en efectivo.');
      else { setShift(shiftResult.data as Shift | null); setShiftKnown(true); }
      if (salesResult.error || ordersResult.error) setMessage('No se pudo consultar la pausa de ventas y las órdenes del servidor. Consulta antes de preparar otro cobro.');
      else { setSales(salesResult.data as SalesStatus); setRecent(ordersResult.data as RecoverableOrder[]); }
    }).catch(() => { if (active) setMessage('No se pudo consultar Caja. Verifica el turno y las órdenes antes de cobrar.'); });
    return () => { active = false; };
  }, [onLock, restored]);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const run = async (operation: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setMessage('');
    try {
      await operation();
    } catch (error) {
      const detail = (error as { message?: string })?.message;
      setMessage(detail || 'No se pudo completar la operación. Consulta la orden existente antes de volver a cobrar.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  };

  const changeShift = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      const amount = centavos(shiftAmount);
      if (amount === null) throw new Error('Escribe un importe MXN válido con hasta dos decimales.');
      if (shift) {
        const { data, error } = await supabase.rpc('actv_close_shift', { p_shift_id: shift.id, p_counted: amount });
        if (error) throw error;
        setClosedShift(data as Shift);
        setShift(null);
      } else {
        const { data, error } = await supabase.rpc('actv_open_shift', { p_opening: amount });
        if (error) throw error;
        setShift(data as Shift);
        setClosedShift(null);
      }
      setShiftAmount('');
      setShiftKnown(true);
    });
  };

  const createOrder = async (current: Draft) => {
    const { data, error } = await supabase.rpc('actv_create_staff_order', {
      p_event_id: current.cart.eventId,
      p_request_id: current.requestId,
      p_channel: current.channel,
      p_items: current.cart.items,
      p_relay: current.cart.relay,
    });
    if (!mounted.current) return;
    if (error) {
      // A PostgreSQL statement error rolls back that request. Transport and gateway
      // errors preserve its original key so the operator can recover the same order.
      if (error.code === 'P0001' || error.code === '42501' || error.code?.startsWith('22')) storeDraft(null);
      if (error.code === 'P0001' && error.message.includes('Atleta ya inscrito en esta carrera')) {
        await onDuplicate(current.cart.eventId,current.cart.items.map(item=>item.athlete_id));
        setTool('recovery');
        throw new Error('Un participante ya tiene inscripción o una reserva activa. Consulta el folio u orden existente antes de repetir el cobro.');
      }
      throw error;
    }
    storeDraft({ ...current, order: readOrder(data as StaffOrder) });
    requestAnimationFrame(() => orderPanel.current?.focus());
  };

  const prepare = () => void run(async () => {
    if (draft) return createOrder(draft);
    if (!cart) return;
    if (!policyReady) throw new Error('Consulta los requisitos de inscripción antes de preparar la orden.');
    if (cart.items.some(item => (policy?.notice_version && !acceptance[item.athlete_id]?.notice)
      || (policy?.waiver_version && !acceptance[item.athlete_id]?.waiver))) {
      throw new Error('Muestra los documentos y registra la aceptación de cada participante antes de preparar la orden.');
    }
    if (channel === 'cash' && !shift) throw new Error('Abre un turno de Caja para cobrar en efectivo.');
    const acceptedCart = { ...cart, items: cart.items.map(item => ({ ...item,
      ...(consentFor(policy, acceptance[item.athlete_id]?.notice ?? false, acceptance[item.athlete_id]?.waiver ?? false)
        ? { consent: consentFor(policy, acceptance[item.athlete_id]?.notice ?? false, acceptance[item.athlete_id]?.waiver ?? false) } : {}),
    })) };
    // Freeze the visible selection before an asynchronous preflight so the
    // basket confirmed by Caja is the same one the cashier saw.
    onLock(true, false);
    let saved = false;
    try {
      const status = await readRecovery();
      if (!mounted.current) return;
      if (status.paused) throw new Error('Las ventas están pausadas. Puedes consultar órdenes y recibos existentes.');
      const attempt = { cart: acceptedCart, channel, requestId: crypto.randomUUID() };
      storeDraft(attempt);
      saved = true;
      await createOrder(attempt);
    } finally {
      if (!saved && mounted.current) onLock(false);
    }
  });

  const refreshOrder = useCallback(async (current: Draft) => {
    const { data, error } = await supabase.rpc('actv_staff_order_status', { p_order_id: current.order?.order_id });
    if (error) throw error;
    const next = { ...current, order: readOrder(data as StaffOrder) };
    if (current.channel === 'cash' && next.order.state === 'pending') {
      const incident = await supabase.rpc('actv_cash_incident_status', { p_order_id: next.order.order_id });
      if (!incident.error && ['prepared','retained'].includes(incident.data?.custody)) {
        next.custodyRetained = incident.data.custody === 'retained';
        next.tenderPrepared = true; next.received = incident.data.tendered; next.shiftId = incident.data.shift_id;
        if (typeof incident.data.tendered === 'number') setTender((incident.data.tendered / 100).toFixed(2));
      } else if (!incident.error && incident.data?.custody === null) {
        // The server proved that no custody intent exists. A failed lookup
        // preserves the local lock until it can be checked safely.
        next.tenderPrepared = false; next.custodyRetained = false;
        next.received = undefined; next.shiftId = undefined;
      }
    }
    storeDraft(next);
  }, [storeDraft]);

  useEffect(() => {
    if (draft?.channel !== 'terminal' || !draft.terminalTouched || draft.order?.state !== 'pending') return;
    const timer = window.setInterval(() => {
      if (Date.parse(draft.order!.expires_at) + 300_000 <= Date.now()) {
        window.clearInterval(timer);
        return;
      }
      if (busy.current || document.hidden) return;
      busy.current = true;
      void refreshOrder(draft)
        .catch(() => setMessage('No se pudo actualizar la orden. Usa Consultar estado antes de repetir el cobro.'))
        .finally(() => { busy.current = false; });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [draft, refreshOrder]);

  const prepareCashTender = () => void run(async () => {
    if (!draft?.order || !shift || !reviewAccepted) return;
    const amount = centavos(tender);
    if (amount === null || amount < draft.order.amount || amount > 100000000) throw new Error('Revisa el efectivo y el importe de la orden.');
    const current = { ...draft, received: amount, shiftId: shift.id };
    storeDraft(current);
    const { data, error } = await supabase.rpc('actv_prepare_cash_tender', {
      p_order_id: draft.order.order_id, p_shift_id: shift.id, p_received: amount,
    });
    if (error) throw new Error(`${error.message}. No recibas efectivo hasta confirmar la preparación. Consulta la misma orden.`);
    if (data.state !== 'prepared') { await refreshOrder(current); return; }
    storeDraft({ ...current, tenderPrepared: true });
    setMessage(data.collection_allowed === true
      ? 'Recepción preparada. Recibe el importe indicado, entrega el cambio y confirma una sola vez.'
      : 'Recepción anterior recuperada. No cobres de nuevo. Confirma solo si ya recibiste el dinero o consulta con administración.');
  });

  const confirmCash = () => void run(async () => {
    if (!draft?.order || !draft.tenderPrepared || draft.custodyRetained || draft.received === undefined || !draft.shiftId) return;
    const { data, error } = await supabase.rpc('actv_confirm_cash', {
      p_order_id: draft.order.order_id, p_shift_id: draft.shiftId, p_received: draft.received,
    });
    if (error) {
      setMessage(`${error.message}. No vuelvas a cobrar ni entregues dinero sin revisar la orden con administración.`);
      await refreshOrder(draft);
      return;
    }
    storeDraft({ ...draft, order: readOrder(data as StaffOrder) });
    await readShift();
  });

  const cancelCash = () => void run(async () => {
    if (!draft?.order || draft.received !== undefined) return;
    const { data, error } = await supabase.rpc('actv_cancel_cash', { p_order_id: draft.order.order_id });
    if (error) throw error;
    storeDraft({ ...draft, order: readOrder(data as StaffOrder) });
  });

  const terminal = (action: 'start' | 'status' | 'retry' | 'cancel') => void run(async () => {
    if (!draft?.order || ((action === 'start' || action === 'retry') && !reviewAccepted)) return;
    const retryId = action === 'retry' ? (draft.terminalRetry ?? crypto.randomUUID()) : undefined;
    const current = {
      ...draft,
      terminalTouched: true,
      terminalRetry: retryId ?? draft.terminalRetry,
    };
    storeDraft(current);
    const { data, error } = await supabase.functions.invoke('actv-stripe-terminal', {
      body: { action, orderId: draft.order.order_id, idempotencyKey: retryId },
    });
    if (error) {
      const response = (error as { context?: Response }).context;
      const details = response instanceof Response ? await response.json().catch(() => null) : null;
      throw new Error(terminalProblem(details?.error));
    }
    setReader({ status: data.readerStatus ?? null, provider: data.provider_status ?? null });
    if (data.providerError) setMessage(terminalProblem(data.providerError));
    else if (action === 'cancel' && data.status === 'pending') {
      setMessage('El cobro sigue pendiente. Si la terminal espera la tarjeta, cancela en el dispositivo y vuelve a consultar esta orden.');
    }
    const retryFinished = !data.providerError && (
      (action === 'retry' && (data.readerStatus === 'failed' || data.readerStatus === 'in_progress')) ||
      (data.status && data.status !== 'pending')
    );
    await refreshOrder(retryFinished ? { ...current, terminalRetry: undefined } : current);
  });

  const finish = () => void run(async () => {
    if (!draft?.order) return;
    const { data, error } = await supabase.rpc('actv_staff_order_status', { p_order_id: draft.order.order_id });
    if (!mounted.current) return;
    if (error) throw error;
    const current = readOrder(data as StaffOrder);
    if (current.state === 'issued' && current.registrations?.length) await onReceipt(current, draft.cart, draft.channel);
    else if (current.state !== 'closed' && current.state !== 'voided') {
      storeDraft({ ...draft, order: current });
      setMessage('La orden no tiene folios vigentes para imprimir.');
      return;
    }
    storeDraft(null);
    setTender('');
    setReader({ status: null, provider: null });
    setMessage('');
    await readRecovery();
  });

  const recover = (id: string) => void run(async () => {
    if (draft) throw new Error('Resuelve la orden que está abierta antes de recuperar otra.');
    const { data, error } = await supabase.rpc('actv_staff_recover_order', { p_order_id: id.trim() });
    if (error) {
      const incident = await supabase.rpc('actv_cash_incident_status', { p_order_id: id.trim() });
      if (incident.error || !incident.data) throw error;
      setMessage(`Orden de efectivo de otro operador: ${incident.data.race}, ${formatMoney(incident.data.amount)}. Estado: ${orderLabels[incident.data.state as State] ?? incident.data.state}. Comparte la referencia con administración para resolverla.`);
      return;
    }
    const recovered = data as RecoverableOrder;
    const next: Draft = { cart: recovered.cart, channel: recovered.channel, requestId: recovered.request_id,
      order: readOrder(recovered), shiftId: recovered.shift_id ?? undefined,
      received: recovered.received ?? undefined, terminalTouched: recovered.channel === 'terminal',
      terminalRetry: recovered.reader_attempt && recovered.reader_attempt !== 'initial' ? recovered.reader_attempt : undefined };
    if (recovered.channel === 'cash' && recovered.state === 'pending') await refreshOrder(next); else storeDraft(next);
    if (recovered.channel !== 'cash' || recovered.state !== 'pending') setTender(recovered.received === null ? '' : (recovered.received / 100).toFixed(2));
    setReader({ status: null, provider: null });
    setTool(null);
    requestAnimationFrame(() => orderPanel.current?.focus());
    setMessage(recovered.state === 'pending' && recovered.channel === 'cash'
      ? 'Orden recuperada sin pago confirmado. Verifica con el responsable si se recibió efectivo antes de confirmar; no cobres dos veces.'
      : 'Orden recuperada del servidor con su identidad y folios originales. Consulta su estado antes de repetir una operación.');
  });

  const changeSales = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void run(async () => {
      if (!sales?.can_manage) return;
      const { data, error } = await supabase.rpc('actv_set_sales_pause', {
        p_paused: !sales.paused, p_reason: pauseReason,
      });
      if (error) throw error;
      setSales(data as SalesStatus);
      setPauseReason('');
      setMessage('Cambio de ventas registrado. Las confirmaciones y los recibos existentes siguen disponibles.');
    });
  };

  const order = draft?.order;
  const cash = draft?.channel === 'cash';
  const subtotal = order ? formatMoney(order.amount) : formatMoney(estimate);
  const received = draft?.received ?? centavos(tender);
  const pending = order?.state === 'pending';
  const expired = pending && Date.parse(order.expires_at) <= now;
  const hasUnresolvedTender = Boolean(draft && cash && draft.received !== undefined && pending);
  const readerLabel = reader.status ?? reader.provider;
  const shiftOpen = tool === 'shift';
  const recoveryOpen = tool === 'recovery';
  const receiptOpen = tool === 'receipt';
  const participantCount = draft?.cart.items.length ?? Object.keys(participantNames).length;
  const missingConsent = cart?.items.some(item =>
    (policy?.notice_version && !acceptance[item.athlete_id]?.notice)
    || (policy?.waiver_version && !acceptance[item.athlete_id]?.waiver));

  return (
    <div className={station.cashDesk}>
      <div className={station.shiftBar}>
        <div className={station.shiftIdentity}>
          <span className={station.shiftIcon} data-open={Boolean(shift)}><Wallet size={19} aria-hidden="true" /></span>
          <div className={station.shiftStatus}>
            <strong>{shift ? 'Turno abierto' : shiftKnown ? 'Sin turno de efectivo' : 'Turno sin confirmar'}</strong>
            {shift && <span className="tabular-nums">Efectivo esperado {formatMoney(shift.expected)} MXN</span>}
          </div>
          {remainingCapacity != null && <div className={station.capacity}><strong>{remainingCapacity}</strong><span>{remainingCapacity === 1 ? 'lugar disponible' : 'lugares disponibles'}</span></div>}
        </div>
        <div className={station.shiftActions}>
          <button data-actv-command="secondary" type="button" aria-expanded={receiptOpen} aria-controls="caja-receipt" onClick={() => { setTool(receiptOpen ? null : 'receipt'); if (!receiptOpen) requestAnimationFrame(() => receiptPanel.current?.querySelector('input')?.focus()); }}><Printer size={17} aria-hidden="true" /> Reimprimir recibo</button>
          <button data-actv-command={shiftKnown && !shift ? "primary" : "secondary"} data-actv-disclosure type="button" aria-expanded={shiftOpen} aria-controls="caja-turno"
            onClick={() => {setTool(shiftOpen ? null : 'shift');if(!shiftOpen) requestAnimationFrame(() => shiftPanel.current?.focus());}}>{shift ? 'Gestionar turno' : shiftKnown ? 'Abrir turno de efectivo' : 'Consultar turno'} <ChevronDown size={15} data-actv-chevron aria-hidden="true" /></button>
          <button data-actv-command="secondary" data-actv-disclosure type="button" aria-expanded={recoveryOpen} aria-controls="caja-recovery"
            onClick={() => { setTool(recoveryOpen ? null : 'recovery'); if (!recoveryOpen) requestAnimationFrame(() => recoveryPanel.current?.focus()); }}>Recuperar orden <ChevronDown size={15} data-actv-chevron aria-hidden="true" /></button>
        </div>
      </div>
      <p className={closedShift ? 'actv-feedback rounded-lg bg-green-50 p-3 text-sm text-green-900' : 'sr-only'} role="status">
        {closedShift && <>Cierre registrado. Esperado {formatMoney(closedShift.expected)} · contado {formatMoney(closedShift.counted ?? 0)} · diferencia {formatMoney(closedShift.variance ?? 0)}.</>}
      </p>
      <section id="caja-receipt" ref={receiptPanel} hidden={!receiptOpen} aria-label="Reimpresión de recibos" className={station.counterTool}>
        {receiptLookup}
      </section>
      <section id="caja-turno" ref={shiftPanel} tabIndex={-1} hidden={!shiftOpen} aria-label="Turno de caja"
        className={station.counterTool}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold">Turno de efectivo</h3>
            <p className="mt-1 text-sm text-slate-600">{shift
              ? `Fondo de apertura ${formatMoney(shift.opening)} · esperado ${formatMoney(shift.expected)} MXN`
              : shiftKnown ? 'Abre el turno para cobrar en efectivo.' : 'Consulta el turno para confirmar si está abierto.'}</p>
          </div>
          <button data-actv-command="text" type="button" disabled={loading} onClick={() => void run(readShift)}>Consultar turno</button>
        </div>
        {shiftKnown && <form className={station.toolForm} onSubmit={changeShift}>
          <label className="text-sm font-semibold text-slate-700">
            {shift ? 'Efectivo contado (MXN)' : 'Fondo de apertura (MXN)'}
            <input className={field} inputMode="decimal" required value={shiftAmount} onChange={event => setShiftAmount(event.target.value)} placeholder="0.00" />
          </label>
          <button data-actv-command="primary" type="submit" disabled={!ready || loading || Boolean(draft && cash && (!order || pending || order.state === 'review'))}>
            {shift ? 'Cerrar turno' : 'Abrir turno'}
          </button>
        </form>}
      </section>
      <section id="caja-recovery" ref={recoveryPanel} tabIndex={-1} hidden={!recoveryOpen} aria-labelledby="caja-recovery-title"
        className={station.counterTool}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="caja-recovery-title" className="text-base font-bold">Recuperar una orden existente</h3>
            <p className="mt-1 max-w-lg text-sm text-slate-600">Si el resultado de un cobro es incierto, consulta la orden original antes de volver a cobrar.</p>
          </div>
          <button data-actv-command="text" type="button" disabled={loading} onClick={() => void run(readRecovery)}>Actualizar órdenes</button>
        </div>
        {draft && <p className="mt-3 text-sm font-semibold text-amber-900">Resuelve la orden abierta antes de recuperar otra.</p>}
        <form className={station.toolForm} onSubmit={event => { event.preventDefault(); if (!draft) recover(recoveryId); }}>
          <label className="min-w-0 flex-[1_1_16rem] text-sm font-semibold">Identificador de orden a recuperar
            <input className={field} placeholder="Escribe o pega la referencia" value={recoveryId} onChange={event => setRecoveryId(event.target.value)} required disabled={Boolean(draft)} />
          </label>
          <button data-actv-command="secondary" type="submit" disabled={loading || Boolean(draft)}>Recuperar por identificador</button>
        </form>
        <h4 className={station.recentHeading}>Órdenes recientes</h4>
        {!recent.length && <p className="text-sm text-slate-600">No hay órdenes recientes disponibles para este usuario.</p>}
        {!!recent.length && <ul aria-label="Órdenes recientes" className={station.recentList}>{recent.map(item => (
          <li key={item.order_id} className={station.recentRow}>
            <div className={station.recentIdentity}>
              <strong>{formatMoney(item.amount)} · {item.channel === 'cash' ? 'Efectivo' : 'Terminal'}</strong>
              <span>{item.cart?.items?.length ?? 0} participante(s){item.cart?.eventId && item.cart.eventId !== eventId && ' · Otra carrera'}</span>
              {!!item.registrations?.length && <span>Folios {item.registrations.map(registration => registration.folio_asignado).join(', ')}</span>}
              <code>{item.order_id}</code>
            </div>
            <p className={station.orderStatus} data-order-state={item.state}><span aria-hidden="true"/>{orderLabels[item.state]}</p>
            <button data-actv-command="secondary" type="button" disabled={loading || Boolean(draft)} onClick={() => recover(item.order_id)}>Recuperar</button>
          </li>
        ))}</ul>}
      </section>

      {sales?.paused && <p role="status" className="actv-feedback rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        Ventas pausadas. Puedes consultar las órdenes existentes desde Recuperar orden.
      </p>}
      {message && <p role="alert" className="actv-feedback rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">{message}</p>}
      {draft && draft.cart.eventId !== eventId && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        La orden abierta corresponde a otra carrera. Los cobros y folios se conservan en esa orden original.
      </p>}
      <div className={station.saleGrid}>
      {children}
      <section id="caja-payment-panel" ref={orderPanel} tabIndex={-1} className={`space-y-4 ${station.order}`} aria-label="Cobro y emisión de folios">
        <div className={station.paymentTop}>
          <div className={station.totals} aria-live="polite">
            <div><h3>{order ? 'Total de la orden' : 'Total estimado'}</h3><span>{participantCount} {participantCount === 1 ? 'participante' : 'participantes'}</span></div>
            <p key={subtotal} data-actv-swap>{subtotal} <span>MXN</span></p>
          </div>
          {!draft && (
            <fieldset className={station.method} disabled={loading}>
              <legend>Método de pago</legend>
              <div className={station.methodOptions}>
                <label className="actv-choice"><input type="radio" name="caja-method" value="cash" checked={channel === 'cash'} onChange={() => setChannel('cash')}/><span><Banknote size={17} aria-hidden="true" /> Efectivo</span></label>
                <label className="actv-choice"><input type="radio" name="caja-method" value="terminal" checked={channel === 'terminal'} onChange={() => setChannel('terminal')}/><span><CreditCard size={17} aria-hidden="true" /> Tarjeta · terminal</span></label>
              </div>
            </fieldset>
          )}
        </div>

        {!draft && cart && <div className={station.policyLine}>
          <span>{!policyReady ? 'Requisitos pendientes de consultar' : policy?.notice_version || policy?.waiver_version ? 'Documentos de inscripción' : 'Sin documentos configurados'}</span>
          <button data-actv-command="text" data-actv-icon type="button" aria-label="Actualizar requisitos y documentos" title="Actualizar requisitos y documentos" disabled={loading} onClick={() => void run(readPolicy)}><RefreshCw size={16} aria-hidden="true"/></button>
        </div>}
        {!draft && cart && (policy?.notice_version || policy?.waiver_version) && <div className="space-y-3">{cart.items.map((item, index) => <section key={item.athlete_id}>
          <h4 className="mb-2 text-sm font-bold">{participantNames[item.athlete_id] || `Participante ${index + 1}`}</h4>
          <RegistrationConsentFields policy={policy} staff notice={acceptance[item.athlete_id]?.notice ?? false} waiver={acceptance[item.athlete_id]?.waiver ?? false}
            onNotice={value => setAcceptance(previous => ({ ...previous, [item.athlete_id]: { notice: value, waiver: previous[item.athlete_id]?.waiver ?? false } }))}
            onWaiver={value => setAcceptance(previous => ({ ...previous, [item.athlete_id]: { waiver: value, notice: previous[item.athlete_id]?.notice ?? false } }))} />
        </section>)}</div>}
        {!order && <>
          {!draft && !cart && <p className="text-sm text-slate-600">{saleBlock ?? 'Agrega al menos un participante para preparar la orden.'}</p>}
          {!draft && cart && channel === 'cash' && !shift && <p className="text-sm text-amber-900">
            <button data-actv-command="text" type="button"  onClick={() => {
              setTool('shift');
              requestAnimationFrame(() => shiftPanel.current?.focus());
            }}>Abre un turno</button> antes de preparar este cobro en efectivo.
          </p>}
          {!draft && missingConsent && <p className="text-sm text-slate-700">Registra la aceptación de los documentos para cada participante antes de continuar.</p>}
          <button data-actv-command="primary" type="button" disabled={!ready || loading || (!draft && (!cart || !sales || sales.paused || !policyReady || missingConsent || (channel === 'cash' && !shift)))}
            className={station.prepare} onClick={prepare}>{loading ? 'Consultando…' : draft ? 'Recuperar orden' : 'Continuar al cobro'}</button>
        </>}
        {order && (
          <>
            <div className={station.orderMeta}>
              <p role="status" className={station.orderStatus} data-order-state={expired ? 'review' : order.state}>
                <span aria-hidden="true"/><strong>{expired ? 'Reserva vencida · verificar cobro' : orderLabels[order.state]}</strong>
              </p>
              <p className={station.orderMethod}>{cash ? 'Efectivo' : 'Stripe Terminal'}{pending && <> · Reserva hasta {new Date(order.expires_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Matamoros' })}</>}</p>
              <div className={station.orderReference}><div><span>Referencia de orden</span><code>{order.order_id}</code></div>
                <button data-actv-command="text" type="button" aria-label="Copiar referencia de orden" onClick={() => {
                  if (!navigator.clipboard) {
                    setMessage('Selecciona la referencia de la orden para copiarla.');
                    return;
                  }
                  void navigator.clipboard.writeText(order.order_id).then(() => setCopiedOrder(order.order_id), () => setMessage('No se pudo copiar. Selecciona la referencia de la orden.'));
                }}>{copiedOrder === order.order_id ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />} {copiedOrder === order.order_id ? 'Copiada' : 'Copiar'}</button>
              </div>
            </div>
            {pending && <section className="space-y-2" aria-label="Datos aceptados de la orden">
              <h4 className="font-semibold text-sm">Revisa la orden antes de cobrar</h4>
              {!currentReview ? <p className="text-sm" role="status">Consultando participantes y paquetes…</p>
                : !currentReview.data?.complete ? <p className="text-sm text-amber-900">{currentReview.data
                  ? 'Esta orden no tiene todos los datos de aceptación. Consulta con administración antes de iniciar un cobro.'
                  : 'No se pudieron consultar los datos de la orden.'} <button data-actv-command="text" type="button" onClick={() => { setReviewedOrder(null); setReview(null); setReviewRevision(value => value + 1); }}>Volver a consultar</button></p>
                  : <>
                    <ul className="divide-y">
                      {currentReview.data.items.map(item => <li className="flex items-start justify-between gap-3 py-2 text-sm" key={item.id}>
                        <div><strong>{item.participant_name}</strong><p>{item.package} · {item.shirt_size ? 'Talla ' + item.shirt_size : 'Sin talla registrada'}</p></div>
                        <strong className="tabular-nums">{formatMoney(item.amount)}</strong>
                      </li>)}
                    </ul>
                    {currentReview.data.amount !== estimate && !draft?.tenderPrepared && !draft?.terminalTouched && <p className="text-sm text-amber-900">Verifica el total confirmado por el servidor antes de recibir el pago.</p>}
                    {!draft?.tenderPrepared && <label className="actv-choice"><input type="checkbox" checked={reviewAccepted} onChange={event => setReviewedOrder(event.target.checked ? reviewOrderId : null)} /><span>Revisé participantes, tallas, paquetes e importe.</span></label>}
                  </>}
            </section>}
            {pending && cash && (
              <>
                <div data-console-cash-tender>
                  <label className="block text-sm font-semibold text-slate-700">
                    Efectivo a recibir (MXN)
                    <input className={field} value={tender} inputMode="decimal" disabled={loading || hasUnresolvedTender} onChange={event => setTender(event.target.value)} placeholder="0.00" />
                  </label>
                  <button data-actv-command="secondary" type="button" disabled={loading || hasUnresolvedTender || expired} onClick={() => setTender((order.amount / 100).toFixed(2))}>Pago exacto</button>
                </div>
                {received !== null && <p data-console-cash-change data-short={received < order.amount} className="tabular-nums" aria-live="polite">
                  {received >= order.amount ? <>Cambio a entregar <strong>{formatMoney(received - order.amount)}</strong></>
                    : <>Faltan <strong>{formatMoney(order.amount - received)}</strong></>}
                </p>}
                <div className={station.tenderActions}>
                  {!draft?.tenderPrepared ? <button data-actv-command="primary" type="button" disabled={loading || !reviewAccepted || !shift || received === null || received < order.amount || expired} onClick={prepareCashTender}>Preparar recepción de efectivo</button>
                    : <button data-actv-command="primary" type="button" disabled={loading || expired || draft.custodyRetained} onClick={confirmCash}>Confirmar efectivo recibido</button>}
                  <button data-actv-command="danger" type="button" disabled={loading || hasUnresolvedTender} onClick={cancelCash}>Cancelar orden</button>
                </div>
                {draft?.tenderPrepared && <p className="text-sm text-amber-900">{draft.custodyRetained ? 'Administración registró efectivo retenido. Espera la resolución de esta orden.' : 'Confirma únicamente el efectivo que ya recibiste. Si la carrera se suspendió, no recibas dinero. Pide a administración resolver la orden si no se recibió o se devolvió el efectivo.'}</p>}
                {hasUnresolvedTender && !draft?.tenderPrepared && <p className="text-sm text-amber-900">Consulta la recepción en el servidor antes de recibir efectivo.</p>}
              </>
            )}
            {pending && !cash && (
              <>
                {readerLabel && <p className="text-sm text-slate-700">Estado de la terminal: {readerLabels[readerLabel] ?? 'Consulta el estado de la orden'}</p>}
                <div className={station.tenderActions}>
                  <button data-actv-command="primary" type="button" disabled={loading || !reviewAccepted || expired || reader.status === 'in_progress' || reader.status === 'failed'} onClick={() => terminal('start')}>Enviar a la terminal</button>
                  {reader.status === 'failed' && reader.provider === 'requires_payment_method' && (
                    <button data-actv-command="secondary" type="button" disabled={loading || !reviewAccepted || expired} onClick={() => terminal('retry')}>Reintentar en la misma orden</button>
                  )}
                  <button data-actv-command="text" type="button" disabled={loading} onClick={() => terminal('status')}>Consultar terminal</button>
                  <button data-actv-command="danger" type="button" disabled={loading} onClick={() => terminal('cancel')}>Cancelar cobro</button>
                </div>
              </>
            )}
            {(pending || order.state === 'review') && (
              <button data-actv-command="text" type="button" disabled={loading} onClick={() => draft && void run(() => refreshOrder(draft))}>Consultar estado</button>
            )}
            {order.state === 'review' && <p className="text-sm text-amber-800">Comparte esta orden con la persona responsable de la conciliación antes de cobrar de nuevo.</p>}
            {order.state === 'issued' && (
              <button data-actv-command="primary" type="button" disabled={loading} onClick={finish}>Ver recibo</button>
            )}
            {(order.state === 'closed' || order.state === 'voided') && (
              <button data-actv-command="secondary" type="button" disabled={loading} onClick={finish}>Preparar otro cobro</button>
            )}
          </>
        )}
      </section>
      </div>
      {sales?.can_manage && <CashCustodyDesk onResolved={() => { if (draft?.order) void run(() => refreshOrder(draft)); else void run(readRecovery); }} />}
      {sales?.can_manage && <details data-console-disclosure className={station.salesControl}>
        <summary data-actv-disclosure>
          <Activity size={20} aria-hidden="true" />
          <span data-console-disclosure-copy><strong>Estado general de ventas</strong><span data-console-status={sales.paused ? "paused" : "active"}>{sales.paused ? "Ventas pausadas" : "Ventas habilitadas"}</span></span>
          <ChevronDown size={20} data-actv-chevron aria-hidden="true" />
        </summary>
        <div data-console-disclosure-body>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Control de ventas de todo ACTV</h3>
            <p className="mt-1 text-sm text-slate-600">{sales.reason || 'El servidor confirma si se pueden crear órdenes nuevas.'}</p>
            <p className="mt-1 text-sm text-slate-600">Este cambio afecta a todas las carreras y estaciones de venta. Los cobros y recibos existentes siguen disponibles.</p>
          </div>
          <button data-actv-command="text" type="button" disabled={loading} onClick={() => void run(readRecovery)}><RefreshCw size={16} aria-hidden="true" /> Consultar ventas</button>
        </div>
        <form data-console-disclosure-form onSubmit={changeSales}>
          <label className="text-sm font-semibold">Motivo operativo
            <input className={field} value={pauseReason} minLength={5} maxLength={500} required onChange={event => setPauseReason(event.target.value)} />
          </label>
          <button data-actv-command={sales.paused ? 'primary' : 'danger'} type="submit" disabled={loading}>{sales.paused ? 'Reanudar ventas' : 'Pausar ventas nuevas'}</button>
        </form>
        <PilotEnrollment eventId={eventId} paused={sales.paused} />
        </div>
      </details>}
    </div>
  );
}
