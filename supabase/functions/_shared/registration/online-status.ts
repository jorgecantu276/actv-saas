import { db, HttpError, liveMode, rpc } from '../http.ts';
import { getOrder, type Order, orderResult } from './orders.ts';

export type PublicRaceInfo = {
  slug: string;
  name: string;
  date: string;
  distance: string | null;
  description: string | null;
  image_url: string | null;
  venue: string | null;
  start_time: string | null;
  pickup_details: string | null;
  phase: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused: boolean;
  public_message: string;
};

type GuestParticipant = { folio: string; name: string | null; package_name: string | null };

type GuestOrder = Order & {
  guest?: { race: PublicRaceInfo | null; receipt: unknown; participants: GuestParticipant[] | null };
};

export async function guestCheckoutStatus(id: string, token: string) {
  try {
    return await rpc<GuestOrder>('actv_guest_checkout_status', {
      p_order_id: id, p_status_token: token, p_live_mode: liveMode(),
    });
  } catch (error) {
    // If optional receipt/metadata reads fail or the RPC is not yet deployed,
    // re-authorize the original read. Never retry an access or mode denial.
    if (!(error instanceof HttpError && error.code === 'database_temporarily_unavailable')) throw error;
    return getOrder(id, token, null);
  }
}

export async function onlineStatus(order: GuestOrder, checkoutUrl?: string, includeReceipt = false) {
  // The private status RPC projects only valid registrations for disputed
  // online orders. Keep the financial state intact for staff and reconciliation.
  const showEntries = order.channel === 'online' && order.state === 'review' && Boolean(order.registrations?.length);
  const { registrations, ...summary } = orderResult(showEntries ? { ...order, state: 'issued' } : order);
  const result = {
    ...summary,
    resumeInApp: Boolean(order.stripe_elements || order.mercadopago_direct),
    paymentNeedsReview: order.state === 'pending' && Date.parse(order.expires_at) <= Date.now(),
  };
  if (!order.event_id) return { ...result, checkoutUrl };

  // The order has already been authorized by its private status token.
  const database = db();
  const wantsReceipt = includeReceipt && order.state !== 'pending' && order.state !== 'closed';
  const receiptRequest = !order.guest && wantsReceipt
    ? Promise.resolve(database.rpc('actv_guest_payment_receipt', {
        p_order_id: order.order_id, p_status_token: order.status_token, p_live_mode: liveMode(),
      }).abortSignal(AbortSignal.timeout(2500)))
    : null;
  const participantsRequest = !order.guest && registrations.length > 1
    ? Promise.resolve(database.rpc('actv_guest_order_participants', {
        p_order_id: order.order_id, p_status_token: order.status_token,
      }).abortSignal(AbortSignal.timeout(2000)))
    : null;
  const [metadata, receipt, snapshotsResult] = order.guest ? [
    { data: order.guest.race },
    wantsReceipt ? { data: order.guest.receipt, error: null } : null,
    { data: order.guest.participants },
  ] as const : await Promise.all([
    database.rpc('actv_guest_race_info', { p_event_id: order.event_id })
      .abortSignal(AbortSignal.timeout(2500)),
    receiptRequest,
    participantsRequest,
  ]);
  let race = metadata.data as PublicRaceInfo | { name: string; date: string; distance: string | null } | null;
  if (!race) {
    const { data } = await database.from('eventos').select('nombre_carrera,fecha,distancia')
      .eq('id', order.event_id).abortSignal(AbortSignal.timeout(2000)).maybeSingle();
    race = data?.nombre_carrera ? { name: data.nombre_carrera, date: data.fecha, distance: data.distancia } : null;
  }
  let participants;
  if (registrations.length > 1) {
    const data = snapshotsResult?.data;
    const snapshots = new Map((Array.isArray(data) ? data as GuestParticipant[] : []).map(row => [row.folio, row]));
    participants = registrations.map((registration) => {
      const snapshot = snapshots.get(registration.folio_asignado);
      return {
        folio: registration.folio_asignado,
        name: snapshot?.name ?? '',
        packageName: snapshot?.package_name ?? registration.paquete_comprado,
      };
    });
  }
  return { ...result, race: race ?? undefined, admissionStatusKnown: Boolean(metadata.data), participants, checkoutUrl,
    ...(receipt && { receipt: receipt.data ?? undefined, receiptUnavailable: Boolean(receipt.error) }) };
}

// Send folios without exposing registration records in the checkout response.
export function checkoutSummary(order: Order) {
  const { orderId, provider, status, amount, currency, folios } = orderResult(order);
  return { orderId, provider, status, amount, currency, folios };
}
