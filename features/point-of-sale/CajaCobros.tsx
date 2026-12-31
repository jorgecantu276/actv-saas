'use client';

import { measureOperation } from '@/shared/performance';
import { centavos, formatMoney, maxCash } from './cash-amount';
import { CashCounter, CashPayment } from './CashCounter';
import station from './SaleStation.module.css';
import SaleLookup from './SaleLookup';
import type { SaleReceipt } from './sale-receipt';
import { Banknote, ChevronDown, CreditCard, Search, Wallet, Activity, RefreshCw, Copy, Check } from 'lucide-react';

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
  by_race?: {event_id:string; name:string; distance:string; date:string; received:number; refunded:number; net:number}[];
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

export { centavos, formatMoney } from './cash-amount';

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
  onReprint: (receipt: SaleReceipt) => void;
  eventId: string;
  saleBlock?: string;
  userId: string;
  cart: Cart | null;
  participantNames: Record<string, string>;
  ticket: ReactNode;
  ticketOpen: boolean;
  onAddParticipant: () => void;
  estimate: number;
  remainingCapacity?: number | null;
  onLock: (locked: boolean, durable?: boolean) => void;
  onNextSale: () => void;
  onReceipt: (order: StaffOrder, cart: Cart, method: Channel) => void | Promise<void>;
  onDuplicate: (eventId: string, athleteIds: string[]) => Promise<void>;
};
export default function CajaCobros(props: CajaProps) {
  const ready = useClientReady();
  return ready ? <CajaBody key={props.userId} {...props} /> : null;
}
function CajaBody({ eventId, userId, cart, participantNames, ticket, ticketOpen, onAddParticipant, estimate, remainingCapacity, onLock, onReceipt, onNextSale, onDuplicate, children, saleBlock, onReprint }: CajaProps) {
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
  const needsExplicitReview = draft?.channel !== 'cash' || currentReview?.data?.amount !== estimate;
  const reviewAccepted = Boolean(currentReview?.data?.complete && (!needsExplicitReview || reviewedOrder === reviewOrderId));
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
  const [openedShift, setOpenedShift] = useState(false);
  const [copiedOrder, setCopiedOrder] = useState<string | null>(null);
  // A restored draft never authorizes editing cash that may already be in custody.
  const [editableIntent, setEditableIntent] = useState<{ orderId: string; preparedAt: string } | null>(null);
  const [editingBill, setEditingBill] = useState(false);
  const [noCash, setNoCash] = useState(false);
  const [tender, setTender] = useState(restored.draft?.received === undefined ? '' : (restored.draft.received / 100).toFixed(2));
  const [message, setMessage] = useState(restored.failed ? 'La sesión local de Caja no está disponible. Recupera cualquier cobro con conciliación antes de continuar.' : '');
  const [reader, setReader] = useState<{ status: string | null; provider: string | null }>({ status: null, provider: null });
  const [loading, setLoading] = useState(false);
  const [sales, setSales] = useState<SalesStatus | null>(null);
  const [pauseReason, setPauseReason] = useState('');
  const [recent, setRecent] = useState<RecoverableOrder[]>([]);
  const [tool, setTool] = useState<'shift' | 'recovery' | null>(null);
  const shiftBlocked = Boolean(draft && draft.channel === 'cash' && (!draft.order || draft.order.state === 'pending' || draft.order.state === 'review'));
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

  const shiftRead = useRef(0);
  const readShift = useCallback(async () => {
    const revision = ++shiftRead.current;
    const { data, error } = await supabase.rpc('actv_cash_shift');
    if (revision !== shiftRead.current || !mounted.current) return;
    if (error) throw error;
    setShift(data as Shift | null);
    setShiftKnown(true);
  }, []);

  const readSales = useCallback(async () => {
    const status = await supabase.rpc('actv_sales_status');
    if (status.error) throw status.error;
    setSales(status.data as SalesStatus);
    return status.data as SalesStatus;
  }, []);

  const readRecovery = useCallback(async () => {
    const [, orders] = await Promise.all([
      readSales(), supabase.rpc('actv_staff_recent_orders', { p_limit: 30 }),
    ]);
    if (orders.error) throw orders.error;
    setRecent(orders.data as RecoverableOrder[]);
  }, [readSales]);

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
    setOpenedShift(false);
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

  const openCounter = () => {
    setMessage('');
    if (!shiftKnown) {
      void run(readShift);
      return;
    }
    setTool('shift');
  };

  const changeShift = (amount: number) => {
    if (!ready || !shiftKnown || shiftBlocked || !Number.isSafeInteger(amount) || amount < 0 || amount > maxCash) return;
    void run(async () => {
      if (shift) {
        const { data, error } = await supabase.rpc('actv_close_shift', { p_shift_id: shift.id, p_counted: amount });
        if (error) throw error;
        setClosedShift(data as Shift);
        setOpenedShift(false);
        setShift(null);
      } else {
        const { data, error } = await supabase.rpc('actv_open_shift', { p_opening: amount });
        if (error) throw error;
        setShift(data as Shift);
        setClosedShift(null);
        setOpenedShift(true);
        if (data.opening !== amount) setMessage('Ya existe un turno abierto. Verifica el fondo registrado antes de cobrar.');
      }
      setTool(null);
      setShiftKnown(true);
    });
  };

  const createOrder = async (current: Draft) => {
    const started = performance.now();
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
    measureOperation('counter-order', started);
    requestAnimationFrame(() => { orderPanel.current?.focus({ preventScroll: true }); orderPanel.current?.scrollIntoView({ block: 'start' }); });
  };

  const prepare = () => void run(async () => {
    if (draft) return createOrder(draft);
    if (!cart) return;
    if (!policyReady) throw new Error('Consulta los requisitos de inscripción antes de preparar la orden.');
    if (cart.items.some(item => (policy?.notice_version && !acceptance[item.athlete_id]?.notice)
      || (policy?.waiver_version && !acceptance[item.athlete_id]?.waiver))) {
      throw new Error('Muestra los documentos y registra la aceptación de cada participante antes de preparar la orden.');
    }
    if (channel === 'cash' && !shiftKnown) throw new Error('Consulta el turno antes de cobrar en efectivo.');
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
      const status = await readSales();
      if (!mounted.current) return;
      if (status.paused) throw new Error('Las ventas están pausadas. Puedes consultar órdenes y recibos existentes.');
      const attempt = { cart: acceptedCart, channel, requestId: crypto.randomUUID() };
      storeDraft(attempt);
      saved = true;
      setTool(null);
      await createOrder(attempt);
    } finally {
      if (!saved && mounted.current) onLock(false);
    }
  });

  const refreshOrder = useCallback(async (current: Draft) => {
    const { data, error } = await supabase.rpc('actv_staff_order_status', { p_order_id: current.order?.order_id });
    if (error) throw error;
    const next = { ...current, order: readOrder(data as StaffOrder) };
    setEditableIntent(null);
    setEditingBill(false);
    setNoCash(false);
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
    if (!draft?.order || !shift || !reviewAccepted || draft.received !== undefined) return;
    const amount = centavos(tender);
    if (amount === null || amount < draft.order.amount || amount > maxCash) throw new Error('Revisa el efectivo y el importe de la orden.');
    const current = { ...draft, received: amount, shiftId: shift.id };
    storeDraft(current);
    const { data, error } = await supabase.rpc('actv_prepare_cash_tender', {
      p_order_id: draft.order.order_id, p_shift_id: shift.id, p_received: amount,
    });
    if (error) throw new Error(`${error.message}. No recibas efectivo hasta confirmar la preparación. Consulta la misma orden.`);
    if (data.state !== 'prepared') { await refreshOrder(current); return; }
    setEditableIntent(data.collection_allowed === true && typeof data.prepared_at === 'string'
      ? { orderId: draft.order.order_id, preparedAt: data.prepared_at } : null);
    storeDraft({ ...current, tenderPrepared: true });
    requestAnimationFrame(() => orderPanel.current?.scrollIntoView({ block: 'start' }));
    setMessage(data.collection_allowed === true
      ? ''
      : 'Recepción anterior recuperada. No cobres de nuevo. Confirma solo si ya recibiste el dinero o consulta con administración.');
  });

  const changeBill = () => void run(async () => {
    if (!draft?.order || !draft.tenderPrepared || draft.custodyRetained || !draft.shiftId ||
        !editableIntent || editableIntent.orderId !== draft.order.order_id || !editingBill || !noCash || !draft.received) return;
    const amount = centavos(tender);
    if (amount === null || amount < draft.order.amount || amount > maxCash || amount === draft.received) return;
    const { data, error } = await supabase.rpc('actv_change_cash_tender', {
      p_order_id: draft.order.order_id, p_shift_id: draft.shiftId, p_previous: draft.received,
      p_received: amount, p_expected_prepared_at: editableIntent.preparedAt, p_no_cash_received: noCash,
    });
    if (error || data?.state !== 'prepared' || data.tendered !== amount || !data.collection_allowed || !data.prepared_at) {
      if (error?.code === 'P0001' && error.message.includes('Importe ya preparado')) throw error;
      setEditableIntent(null);
      await refreshOrder(draft);
      throw new Error('Verifica el importe de la orden con administración. No vuelvas a recibir efectivo.');
    }
    storeDraft({ ...draft, received: amount });
    requestAnimationFrame(() => orderPanel.current?.scrollIntoView({ block: 'start' }));
    setEditableIntent({ orderId: draft.order.order_id, preparedAt: data.prepared_at });
    setEditingBill(false);
    setNoCash(false);
    setMessage('');
  });

  const confirmCash = () => void run(async () => {
    if (editingBill) return;
    setEditableIntent(null);
    if (!draft?.order || !draft.tenderPrepared || draft.custodyRetained || draft.received === undefined || !draft.shiftId) return;
    const started = performance.now();
    const { data, error } = await supabase.rpc('actv_confirm_cash', {
      p_order_id: draft.order.order_id, p_shift_id: draft.shiftId, p_received: draft.received,
    });
    if (error) {
      setMessage(`${error.message}. No vuelvas a cobrar ni entregues dinero sin revisar la orden con administración.`);
      await refreshOrder(draft);
      return;
    }
    storeDraft({ ...draft, order: readOrder(data as StaffOrder) });
    measureOperation('cash-confirmed', started);
    requestAnimationFrame(() => orderPanel.current?.scrollIntoView({ block: 'start' }));
    // A failed balance refresh must not make a confirmed payment look failed.
    setShiftKnown(false);
    void readShift().catch(() => {
      if (mounted.current) setMessage('Pago registrado. Consulta el turno para actualizar el saldo.');
    });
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

  const finish = (showReceipt = false) => void run(async () => {
    if (!draft?.order) return;
    const { data, error } = await supabase.rpc('actv_staff_order_status', { p_order_id: draft.order.order_id });
    if (!mounted.current) return;
    if (error) throw error;
    const current = readOrder(data as StaffOrder);
    if (current.state === 'issued' && current.registrations?.length) {
      if (showReceipt) {
        await onReceipt(current, draft.cart, draft.channel);
        return;
      }
      onNextSale();
    }
    else if (current.state !== 'closed' && current.state !== 'voided') {
      storeDraft({ ...draft, order: current });
      setMessage('La orden no tiene folios vigentes para imprimir.');
      return;
    }
    storeDraft(null);
    setEditableIntent(null);
    setEditingBill(false);
    setNoCash(false);
    setAcceptance({});
    setChannel('cash');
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
  const received = editingBill ? centavos(tender) : draft?.received ?? centavos(tender);
  const pending = order?.state === 'pending';
  const expired = pending && Date.parse(order.expires_at) <= now;
  const canChange = editableIntent && editableIntent.orderId === order?.order_id && draft?.tenderPrepared &&
    !draft.custodyRetained && draft.received !== undefined && shift?.id === draft.shiftId && !expired;
  const canPrepare = !loading && !expired && reviewAccepted && shift && received !== null &&
    received >= (order?.amount ?? 0) && received <= maxCash;
  const hasUnresolvedTender = Boolean(draft && cash && draft.received !== undefined && pending);
  const readerLabel = reader.status ?? reader.provider;
  const shiftOpen = tool === 'shift';
  const recoveryOpen = tool === 'recovery';
  const participantCount = draft?.cart.items.length ?? Object.keys(participantNames).length;
  const missingConsent = cart?.items.some(item =>
    (policy?.notice_version && !acceptance[item.athlete_id]?.notice)
    || (policy?.waiver_version && !acceptance[item.athlete_id]?.waiver));

  return (
    <div className={station.cashDesk} data-checkout={draft ? true : undefined}>
      <div className={station.shiftBar} hidden={Boolean(draft)}>
        <div className={station.shiftIdentity}>
          <span className={station.shiftIcon} data-open={Boolean(shift)}><Wallet size={19} aria-hidden="true" /></span>
          <div className={station.shiftStatus}>
            <strong>{shift ? 'Turno abierto' : shiftKnown ? 'Sin turno de efectivo' : 'Turno sin confirmar'}</strong>
            {shift && shiftKnown && <span className="tabular-nums">Esperado {formatMoney(shift.expected)}</span>}
          </div>
          {remainingCapacity != null && <div className={station.capacity}><strong>{remainingCapacity}</strong><span>{remainingCapacity === 1 ? 'lugar disponible' : 'lugares disponibles'}</span></div>}
        </div>
        <div className={station.shiftActions}>
          <button data-actv-command={shiftKnown && !shift ? 'primary' : 'secondary'} type="button" aria-haspopup="dialog"
            disabled={loading} onClick={openCounter}><Wallet size={17} aria-hidden="true" /> {!shiftKnown ? 'Consultar turno' : shift ? 'Cerrar turno' : 'Abrir turno'}</button>
          <button data-actv-command="secondary" data-actv-disclosure type="button" aria-expanded={recoveryOpen} aria-controls="caja-recovery"
            onClick={() => { setTool(recoveryOpen ? null : 'recovery'); if (!recoveryOpen) requestAnimationFrame(() => recoveryPanel.current?.querySelector('input')?.focus()); }}><Search size={16} aria-hidden="true" /> Buscar venta <ChevronDown size={15} data-actv-chevron aria-hidden="true" /></button>
        </div>
      </div>
      <p className={closedShift || (openedShift && shift) ? 'actv-feedback rounded-lg bg-green-50 p-3 text-sm text-green-900' : 'sr-only'} role="status">
        {openedShift && shift && <>Turno abierto con {formatMoney(shift.opening)} de fondo.</>}
        {closedShift && <>Cierre registrado. Esperado {formatMoney(closedShift.expected)} · contado {formatMoney(closedShift.counted ?? 0)} · diferencia {formatMoney(closedShift.variance ?? 0)}.</>}
      </p>
      {Boolean((closedShift ?? (shiftKnown ? shift : null))?.by_race?.length) && (
        <details className="my-2 rounded-lg border border-slate-200 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Efectivo por carrera · {closedShift ? 'corte' : 'turno actual'}</summary>
          <p className="mt-1 text-slate-600">El fondo se cuenta una sola vez. El total del turno incluye todas las carreras. Aquí se detallan las que tienes asignadas.</p>
          {(closedShift ?? shift)?.by_race?.map(row => <div key={row.event_id} className="mt-2 border-t border-slate-200 pt-2">
            <strong>{row.name} · {row.distance} · {row.date}</strong>
            <p className="tabular-nums">Cobros {formatMoney(row.received)} · Devoluciones {formatMoney(row.refunded)} · Neto {formatMoney(row.net)}</p>
          </div>)}
        </details>
      )}
      {shiftOpen && <CashCounter key={shift?.id ?? 'opening'} shift={shift} blocked={shiftBlocked || !ready}
        message={message} loading={loading} onSave={changeShift}
        onDismiss={() => { if (!loading) { setTool(null); setMessage(''); } }}
        onRefresh={() => void run(readShift)} />}
      <section id="caja-recovery" ref={recoveryPanel} tabIndex={-1} hidden={!recoveryOpen} aria-labelledby="caja-recovery-title"
        className={station.counterTool}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="caja-recovery-title" className="text-base font-bold">Buscar venta</h3>
          </div>
          <button data-actv-command="text" type="button" disabled={loading} onClick={() => void run(readRecovery)}>Actualizar órdenes</button>
        </div>
        {draft && <p className="mt-3 text-sm font-semibold text-amber-900">Resuelve la orden abierta antes de recuperar otra.</p>}
        {recoveryOpen && <SaleLookup key={eventId} eventId={eventId} blocked={Boolean(draft)} busy={loading}
          onRecover={recover} onReprint={onReprint} />}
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

      {!draft && sales?.paused && <p role="status" className="actv-feedback rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        Ventas pausadas. Puedes recuperar una orden o reimprimir un recibo.
      </p>}
      {message && !shiftOpen && !draft && <p role="alert" className="actv-feedback rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">{message}</p>}
      {draft && draft.cart.eventId !== eventId && <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        La orden abierta corresponde a otra carrera. Los cobros y folios se conservan en esa orden original.
      </p>}
      <div className={draft ? station.checkout : station.saleGrid} data-pane={ticketOpen && participantCount ? 'ticket' : 'search'}>
      {!draft && children}
      <section data-counter-order={order?.state} id="caja-payment-panel" ref={orderPanel} tabIndex={-1} className={`space-y-4 ${station.order}`} aria-label="Cobro y emisión de folios">
        {!draft && participantCount > 0 && <button data-actv-command="text" type="button"
          className={station.returnSearch} onClick={onAddParticipant}>← Agregar otro atleta</button>}
        {!draft && (participantCount ? ticket : <div className={station.emptySelection}>
          <h3>Ticket vacío</h3>
          <p>{saleBlock ?? 'Busca por nombre o teléfono.'}</p>
        </div>)}
        {(draft || participantCount > 0) && <div className={station.paymentTop}>
          <div className={station.totals} aria-live="polite">
            <div><h3>{order ? 'Total de la orden' : 'Total'}</h3><span>{participantCount} {participantCount === 1 ? 'participante' : 'participantes'}</span></div>
            <p key={subtotal} data-actv-swap>{subtotal} <span>MXN</span></p>
          </div>
          {!draft && cart && (
            <fieldset className={station.method} disabled={loading}>
              <legend>Método de pago</legend>
              <div className={station.methodOptions}>
                <label className="actv-choice"><input type="radio" name="caja-method" value="cash" checked={channel === 'cash'} onChange={() => setChannel('cash')}/><span><Banknote size={17} aria-hidden="true" /> Efectivo</span></label>
                <label className="actv-choice"><input type="radio" name="caja-method" aria-label="Tarjeta · terminal" value="terminal" checked={channel === 'terminal'} onChange={() => setChannel('terminal')}/><span><CreditCard size={17} aria-hidden="true" /> Tarjeta</span></label>
              </div>
            </fieldset>
          )}
        </div>}

        {!draft && cart && (!policyReady || policy?.notice_version || policy?.waiver_version) && <div className={station.policyLine}>
          <span>{policyReady ? 'Documentos de inscripción' : 'Consultando requisitos…'}</span>
          <button data-actv-command="text" data-actv-icon type="button" aria-label="Actualizar requisitos y documentos" title="Actualizar requisitos y documentos" disabled={loading} onClick={() => void run(readPolicy)}><RefreshCw size={16} aria-hidden="true"/></button>
        </div>}
        {!draft && cart && (policy?.notice_version || policy?.waiver_version) && <div className="space-y-3">{cart.items.map((item, index) => <section key={item.athlete_id}>
          <h4 className="mb-2 text-sm font-bold">{participantNames[item.athlete_id] || `Participante ${index + 1}`}</h4>
          <RegistrationConsentFields policy={policy} staff notice={acceptance[item.athlete_id]?.notice ?? false} waiver={acceptance[item.athlete_id]?.waiver ?? false}
            onNotice={value => setAcceptance(previous => ({ ...previous, [item.athlete_id]: { notice: value, waiver: previous[item.athlete_id]?.waiver ?? false } }))}
            onWaiver={value => setAcceptance(previous => ({ ...previous, [item.athlete_id]: { waiver: value, notice: previous[item.athlete_id]?.notice ?? false } }))} />
        </section>)}</div>}
        {!order && (draft || participantCount > 0) && <>
          {!draft && !cart && participantCount > 0 && <p className="text-sm text-slate-600">{saleBlock ?? 'Agrega al menos un participante para preparar la orden.'}</p>}
          {!draft && cart && channel === 'cash' && !shift && <p className="text-sm text-amber-900">
            <button data-actv-command="text" type="button"  onClick={openCounter}>Abre un turno</button> antes de preparar este cobro en efectivo.
          </p>}
          {!draft && missingConsent && <p className="text-sm text-slate-700">Faltan aceptaciones para continuar.</p>}
          <button data-actv-command="primary" type="button" disabled={!ready || loading || (!draft && (!cart || !sales || sales.paused || !policyReady || missingConsent || (channel === 'cash' && !shift)))}
            className={station.prepare} onClick={prepare}>{loading ? 'Consultando…' : draft ? 'Recuperar orden' : channel === 'cash' ? 'Cobrar en efectivo' : 'Revisar cobro'}</button>
        </>}
        {draft && message && <p role="alert" className={station.paymentFeedback}>{message}</p>}
        {order && (
          <>
            <div className={station.orderMeta}>
              <p role="status" className={station.orderStatus} data-order-state={expired ? 'review' : order.state}>
                <span aria-hidden="true"/><strong>{expired ? 'Reserva vencida · revisar pago' : orderLabels[order.state]}</strong>
              </p>
              <p className={station.orderMethod}>{cash ? 'Efectivo' : 'Stripe Terminal'}{pending && <> · Reserva hasta {new Date(order.expires_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Matamoros' })}</>}</p>
              <details className={station.referenceDetails}><summary>Referencia de orden</summary>
              <div className={station.orderReference}><div><code>{order.order_id}</code></div>
                <button data-actv-command="text" type="button" aria-label="Copiar referencia de orden" onClick={() => {
                  if (!navigator.clipboard) {
                    setMessage('Selecciona la referencia de la orden para copiarla.');
                    return;
                  }
                  void navigator.clipboard.writeText(order.order_id).then(() => setCopiedOrder(order.order_id), () => setMessage('No se pudo copiar. Selecciona la referencia de la orden.'));
                }}>{copiedOrder === order.order_id ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />} {copiedOrder === order.order_id ? 'Copiada' : 'Copiar'}</button>
              </div></details>
            </div>
            {pending && <section className={station.reviewItems} aria-label="Datos aceptados de la orden">
              {!cash && <h4 className="font-semibold text-sm">Confirma los datos</h4>}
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
                    {needsExplicitReview && !draft?.tenderPrepared && <label className={'actv-choice ' + station.reviewChoice}><input type="checkbox" checked={reviewAccepted} onChange={event => setReviewedOrder(event.target.checked ? reviewOrderId : null)} /><span>Confirmo los datos y el total.</span></label>}
                  </>}
            </section>}
            {pending && cash && (
              <div className={station.paymentColumn}>
                {editingBill && <div className={station.editBill}>
                  <strong>Cambiar billete · antes de recibir dinero</strong>
                  <p>Importe anterior: {draft.received !== undefined && formatMoney(draft.received)}</p>
                  <label><input type="checkbox" checked={noCash} disabled={loading}
                    onChange={event => setNoCash(event.target.checked)} /> Aún no recibí el efectivo.</label>
                </div>}
                <CashPayment amount={order.amount} tender={tender} received={received} locked={hasUnresolvedTender && !editingBill}
                  disabled={loading || (hasUnresolvedTender && !editingBill) || expired} onChange={setTender} />
                <div className={station.paymentAction}>
                  {editingBill
                    ? <button data-actv-command="primary" type="button" disabled={!canPrepare || !canChange || !noCash || received === draft.received} onClick={changeBill}>Actualizar importe</button>
                    : !draft.tenderPrepared
                      ? <button data-actv-command="primary" type="button" disabled={!canPrepare} onClick={prepareCashTender}>Confirmar datos y preparar · {formatMoney(order.amount)}</button>
                      : <button data-actv-command="primary" type="button" disabled={loading || expired || draft.custodyRetained} onClick={confirmCash}>Confirmar efectivo recibido</button>}
                </div>
                <div className={station.tenderActions}>
                  {canChange && <button data-actv-command="secondary" type="button" disabled={loading} onClick={() => {
                    setNoCash(false);
                    setEditingBill(!editingBill);
                    setMessage('');
                    setTender(editingBill ? ((draft.received ?? 0) / 100).toFixed(2) : '');
                  }}>{editingBill ? 'Mantener importe anterior' : 'Cambiar billete'}</button>}
                  {!hasUnresolvedTender && <button data-actv-command="danger" type="button" disabled={loading} onClick={cancelCash}>Cancelar orden</button>}
                </div>
                {!hasUnresolvedTender && <p className={station.cashHint}>Revisa el total antes de preparar. Solo podrás cambiar el billete antes de recibirlo.</p>}
                {draft.tenderPrepared && !editingBill && <p className={station.cashHint}>{draft.custodyRetained
                  ? 'Efectivo retenido. Espera la resolución de administración.'
                  : 'Si la venta se suspendió o devolviste el dinero, detente y avisa a administración.'}</p>}
                {hasUnresolvedTender && !draft?.tenderPrepared && <p className="text-sm text-amber-900">Consulta la recepción en el servidor antes de recibir efectivo.</p>}
              </div>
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
            {!editingBill && (pending || order.state === 'review') && (
              <button data-actv-command="text" type="button" disabled={loading} onClick={() => draft && void run(() => refreshOrder(draft))}>Consultar estado</button>
            )}
            {order.state === 'review' && <p className="text-sm text-amber-800">Comparte esta orden con la persona responsable de la conciliación antes de cobrar de nuevo.</p>}
            {order.state === 'issued' && (
              <>
                <ul className={station.folios} aria-label="Folios emitidos">
                  {order.registrations?.map(row => <li key={row.id}>
                    <span>{row.paquete_comprado}</span><strong>{row.folio_asignado}</strong>
                  </li>)}
                </ul>
                {cash && draft.received !== undefined && draft.received >= order.amount && <div className={station.paidChange} role="status">
                  <div><span>Recibido</span><strong>{formatMoney(draft.received)}</strong></div>
                  <div><span>{draft.received === order.amount ? 'Pago exacto' : 'Cambio a entregar'}</span><strong>{formatMoney(draft.received - order.amount)}</strong></div>
                </div>}
                <div className={station.nextActions}>
                  <button data-actv-command="secondary" type="button" disabled={loading} onClick={() => finish(true)}>Ver recibo</button>
                  <button data-actv-command="primary" type="button" disabled={loading} onClick={() => finish()}>Nueva venta</button>
                </div>
              </>
            )}
            {(order.state === 'closed' || order.state === 'voided') && (
              <button data-actv-command="secondary" type="button" disabled={loading} onClick={() => finish()}>Preparar otro cobro</button>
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
