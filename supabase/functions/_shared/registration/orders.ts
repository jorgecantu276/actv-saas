import { field, HttpError, liveMode, raceRpc, rpc, uuid } from '../http.ts';

export interface Registration {
  id: string;
  created_at: string;
  folio_asignado: string;
  monto_pagado: number;
  paquete_comprado: string;
}

export interface Order {
  provider?: 'stripe' | 'mercadopago' | 'cash';
  mercadopago_collector_id?: string | null;
  provider_preference_id?: string | null;
  mercadopago_claim_id?: string | null;
  mercadopago_payment_id?: string | null;
  order_id: string;
  event_id?: string;
  status_token: string;
  state: 'pending' | 'issued' | 'closed' | 'review' | 'voided';
  channel: 'online' | 'terminal' | 'cash';
  amount: number;
  application_fee_amount: number;
  buyer_email: string | null;
  currency: string;
  account_id: string | null;
  live_mode: boolean;
  reader_id: string | null;
  expires_at: string;
  created_at?: string;
  items: { name: string; amount: number }[];
  provider_session_id: string | null;
  provider_payment_id: string | null;
  stripe_elements?: boolean;
  mercadopago_direct?: boolean;
  registrations?: Registration[];
}

export function orderResult(order: Order) {
  const registrations = order.state === 'issued' ? order.registrations ?? [] : [];
  return {
    orderId: order.order_id,
    provider: order.provider ?? (order.channel === 'cash' ? 'cash' : 'stripe'),
    status: order.state,
    amount: order.amount,
    currency: order.currency,
    folios: registrations.map((item) => item.folio_asignado),
    registrations,
  };
}

// Never choose a provider from a return URL or substitute another seller on recovery.
export function requireOnlineProvider(order: Order, expected?: 'stripe' | 'mercadopago') {
  const provider = order.provider;
  if (order.channel !== 'online' || order.live_mode !== liveMode() ||
    (provider !== 'stripe' && provider !== 'mercadopago') || (expected && provider !== expected) ||
    (order.stripe_elements && provider !== 'stripe') || (order.mercadopago_direct && provider !== 'mercadopago')) {
    throw new HttpError(404, 'record_not_found');
  }
  return provider;
}

export function providerContext(order: Order, channel: 'online' | 'terminal'): string {
  if (
    order.channel !== channel || order.live_mode !== liveMode() ||
    !order.account_id?.startsWith('acct_') || order.currency.toLowerCase() !== 'mxn'
  ) {
    throw new HttpError(409, 'payment_channel_unavailable');
  }
  return order.account_id;
}

export function getOrder(orderId: string, statusToken: string | null, userId: string | null) {
  return rpc<Order>('actv_order_status', {
    p_order_id: orderId,
    p_status_token: statusToken,
    p_operator: userId,
  });
}

// These validation failures roll back the reservation RPC before any payment-provider call.
// Idempotency mismatches and provider failures must keep their original request key.
const reservationChanges: Readonly<Record<string, readonly string[]>> = {
  P0001: ['Cupo agotado', 'Evento no disponible', 'Evento no configurado', 'Modo de pago no disponible', 'Canal no disponible', 'Precio no disponible'],
  '23514': ['Las ventas de esta carrera están pausadas', 'Modalidad de inscripción cambió', 'Inscripción no habilitada para el piloto', 'El organizador seleccionó otro proveedor de pago'],
  '22023': ['Confirma los documentos vigentes para cada participante'],
};

export function checkoutReservationFailure(error: { code: string; message: string }) {
  if (error.code === 'PT429' && error.message === 'mp_sandbox_10107_cooldown') {
    return new HttpError(429, 'mercadopago_sandbox_cooldown');
  }
  if (error.code === 'PT429' && ['Ya hay una reserva activa con este correo', 'Hay cupo temporalmente reservado sin pagar'].includes(error.message)) {
    return new HttpError(429, 'checkout_hold_budget');
  }
  if (reservationChanges[error.code]?.includes(error.message)) {
    return new HttpError(409, 'checkout_reservation_changed');
  }
  if (error.code === '22023' || (error.code === 'P0001' &&
    ['Correo inválido', 'Datos del participante inválidos'].includes(error.message))) {
    return new HttpError(400, 'checkout_registration_invalid');
  }
}

export function createOrder(args: {
  eventId: string;
  requestId: string;
  channel: 'online' | 'terminal';
  items: unknown[];
  operator: string | null;
  relay: boolean;
  email: string | null;
}) {
  return raceRpc<Order>(args.eventId, 'reserve', 'actv_create_order', {
    p_event_id: args.eventId,
    p_request_id: args.requestId,
    p_channel: args.channel,
    p_items: args.items,
    p_operator: args.operator,
    p_relay: args.relay,
    p_buyer_email: args.email,
    p_live_mode: liveMode(),
  }, args.channel === 'online' ? checkoutReservationFailure : undefined);
}

export function parseItems(value: unknown, staff: boolean): unknown[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    throw new HttpError(400, 'invalid_participants');
  }
  return value.map((item) => {
    if (!item || typeof item !== 'object' || (item.package !== 1 && item.package !== 2)) {
      throw new HttpError(400, 'invalid_participants');
    }
    let consent: Record<string, string | boolean | number> | undefined;
    if (item.consent !== undefined) {
      if (!item.consent || typeof item.consent !== 'object' || Array.isArray(item.consent)) {
        throw new HttpError(400, 'invalid_participants');
      }
      consent = {};
      if (item.consent.policy_revision !== undefined) {
        if (!Number.isSafeInteger(item.consent.policy_revision) || item.consent.policy_revision < 0) throw new HttpError(400, 'invalid_participants');
        consent.policy_revision = item.consent.policy_revision;
      }
      for (const key of ['notice_version', 'waiver_version'] as const) {
        if (item.consent[key] !== undefined) consent[key] = field(item.consent[key], 100);
      }
      for (const key of ['notice_accepted', 'waiver_accepted'] as const) {
        if (item.consent[key] !== undefined) {
          if (typeof item.consent[key] !== 'boolean') throw new HttpError(400, 'invalid_participants');
          consent[key] = item.consent[key];
        }
      }
    }
    const accepted = consent ? { consent } : {};
    if (staff) return { athlete_id: uuid(item.athlete_id), package: item.package, ...accepted };
    // The marker expresses the modality shown to the buyer; the event's SQL config is authoritative.
    if (item.relay_size !== undefined && (!Number.isInteger(item.relay_size) || item.relay_size < 2 || item.relay_size > 20)) {
      throw new HttpError(400, 'invalid_participants');
    }
    const relay = item.relay_size === undefined ? {} : { relay_size: item.relay_size };
    const extra: Record<string, string> = {};
    for (const [key, max] of [['fecha_nacimiento', 10], ['genero', 30], ['ciudad', 100], ['club', 120], ['email', 254]] as const) {
      if (item[key] !== undefined) extra[key] = field(item[key], max, false);
    }
    return {
      nombre: field(item.nombre, 100),
      apellido: field(item.apellido, 100),
      telefono: field(item.telefono, 35),
      telefono_emergencia: field(item.telefono_emergencia, 35),
      talla_playera: field(item.talla_playera, 30),
      package: item.package,
      ...extra,
      ...relay,
      ...accepted,
    };
  });
}
