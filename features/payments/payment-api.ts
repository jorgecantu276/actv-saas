import { FunctionsHttpError, type FunctionInvokeOptions } from '@supabase/supabase-js';
import { supabase } from '@/shared/supabase/client';
import type { RegistrationPolicy } from '@/features/registration/registration-contract';

export type PackageNumber = 1 | 2;
export type OnlineProvider = 'stripe' | 'mercadopago';
export type RaceDetails = {
  slug?: string;
  name: string;
  date?: string | null;
  distance?: string | null;
  venue?: string | null;
  start_time?: string | null;
  image_url?: string | null;
  pickup_details?: string | null;
  phase?: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused?: boolean;
  public_message?: string;
};

export type Race = RaceDetails & {
  id: string;
  description?: string | null;
  available: number | null;
  paymentProviders?: OnlineProvider[];
  stripeElementsAvailable?: boolean;
  limits?: { maxParticipants?: number };
  onlineRelaySize?: number | null;
  options: { id: PackageNumber; name: string; amountMinor: number; currency: string }[];
  registrationPolicy?: RegistrationPolicy;
};

export type GuestReceipt = {
  orderId: string;
  provider: OnlineProvider;
  currency: string;
  paidAt: string;
  captured: number;
  refunded: number;
  pendingRefund: number;
  admission: 'active' | 'postponed' | 'cancelled' | 'review' | 'voided';
  items: { folio: string | null; name: string; amount: number; entryAllowed: boolean }[];
};

export type OrderStatus = {
  status: 'pending' | 'issued' | 'closed' | 'review' | 'voided';
  folios: string[];
  amount?: number;
  currency?: string;
  provider?: OnlineProvider;
  paymentNeedsReview?: boolean;
  resumeInApp?: boolean;
  admissionStatusKnown?: boolean;
  receipt?: GuestReceipt;
  receiptUnavailable?: boolean;
  race?: RaceDetails;
  participants?: { folio: string; name: string; packageName: string }[];
};
export type StartedOrder = OrderStatus & { orderId: string; orderToken: string; checkoutUrl?: string | null };

export type StripeElementsPayment = {
  account: string;
  publishableKey: string;
  clientSecret: string;
  actionRequired: boolean;
};

export type MercadoPagoPayment = {
  publicKey: string;
  retryAllowed: boolean;
  cardInputRejected?: boolean;
  challenge?: { url: string; creq: string };
};

export class PaymentsError extends Error {
  constructor(readonly status: number, readonly code?: string,
    readonly diagnostic?: { providerStatus: number; providerCauseCodes: string[] }) {
    super('No se pudo completar la solicitud.');
  }
}

export function mercadoPagoRefundFailureMessage(error: unknown) {
  if (!(error instanceof PaymentsError) || !error.diagnostic) return null;
  const { providerStatus, providerCauseCodes } = error.diagnostic;
  const codes = providerCauseCodes.length ? ' (códigos ' + providerCauseCodes.join(', ') + ')' : '';
  const observation = providerStatus === 0 ? 'Mercado Pago no devolvió una respuesta verificable.'
    : 'Mercado Pago devolvió HTTP ' + providerStatus + codes + '.';
  return observation + ' Conserva la solicitud y verifica su estado antes de iniciar otra devolución.';
}

export async function paymentFunction<T>(
  name: 'actv-checkout' | 'actv-organizer-connect' | 'actv-admin-payments',
  body: NonNullable<FunctionInvokeOptions['body']>,
  signal?: AbortSignal,
): Promise<T> {
  if (process.env.NODE_ENV === 'development' && name === 'actv-admin-payments' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL === 'https://fwbvbppwixzbearrlsza.supabase.co' &&
      typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new PaymentsError(401);
    try {
      const response = await fetch('/api/local/finanzas', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
      const result = await response.json();
      if (!response.ok) throw new PaymentsError(response.status, result?.error);
      return result as T;
    } catch (failure) {
      if (failure instanceof PaymentsError || signal?.aborted) throw failure;
      throw new PaymentsError(0);
    }
  }
  const { data, error } = await supabase.functions.invoke<T>(name, { body, signal, timeout: 25_000 });
  if (error instanceof FunctionsHttpError) {
    const response = await error.context.json().catch(() => null);
    const detail = response?.diagnostic;
    const validStatus = Number.isInteger(detail?.providerStatus) &&
      (detail.providerStatus === 0 || (detail.providerStatus >= 100 && detail.providerStatus <= 599));
    const diagnostic = name === 'actv-admin-payments' && validStatus ? {
      providerStatus: detail.providerStatus as number,
      providerCauseCodes: Array.isArray(detail.providerCauseCodes)
        ? detail.providerCauseCodes.filter((code: unknown): code is string => typeof code === 'string' && /^\d{1,10}$/.test(code)).slice(0, 5)
        : [],
    } : undefined;
    throw new PaymentsError(error.context.status,
      typeof response?.error === 'string' ? response.error : undefined, diagnostic);
  }
  if (error) throw new PaymentsError(0);
  if (!data) throw new PaymentsError(0);
  return data;
}

export const formattedPrice = (amount: number, currency: string) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: currency.toUpperCase() }).format(amount / 100);

export const orderStatusPath = (orderId: string, orderToken: string) =>
  `/registro/estado?orden=${encodeURIComponent(orderId)}#token=${encodeURIComponent(orderToken)}`;

export const resumeOrderPath = (slug: string, orderId: string, orderToken: string) =>
  `/carreras/${encodeURIComponent(slug)}?pago=retomar&orden=${encodeURIComponent(orderId)}#token=${encodeURIComponent(orderToken)}`;

export const providerLabels = { stripe: 'Stripe', mercadopago: 'Mercado Pago' } as const;

export function goToCheckout(link: string, provider: OnlineProvider) {
  if (provider === 'stripe') return goToStripe(link, 'checkout');
  const url = URL.parse(link);
  if (!url || url.origin !== 'https://www.mercadopago.com.mx' || url.username || url.password ||
    !/^\/(?:[Mm][Ll][Mm]\/)?checkout\/(?:v1\/redirect|pay|start|redirect)$/.test(url.pathname) ||
    !url.searchParams.has('pref_id')) throw new PaymentsError(0);
  window.location.assign(url.href);
}

export function goToStripe(link: string, purpose: 'checkout' | 'onboarding') {
  const url = new URL(link);
  const origins = purpose === 'checkout'
    ? ['https://checkout.stripe.com']
    : ['https://accounts.stripe.com', 'https://connect.stripe.com'];
  if (!origins.includes(url.origin) || url.username || url.password) throw new PaymentsError(0);
  window.location.assign(url.href);
}
