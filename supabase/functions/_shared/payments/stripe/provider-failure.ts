import { Stripe, stripeErrorCode } from './stripe.ts';

type FailureContext = {
  component: 'actv-stripe-webhook' | 'actv-stripe-reconcile' | 'actv-admin-payments';
  category: 'events' | 'orders' | 'refunds' | 'participant_refunds';
  accountId: string | null;
  liveMode: boolean;
  orderId: string | null;
  eventId?: string;
  refundRequestId?: string;
};

// The SDK's outbound request identifier is distinct from an inbound evt_ ID.
// Never serialize a StripeError: its raw response may contain purchaser data.
export function reportStripeFailure(error: unknown, context: FailureContext) {
  const requestId = error instanceof Stripe.errors.StripeError ? error.requestId : undefined;
  const providerRequestId = typeof requestId === 'string' && /^req_[A-Za-z0-9]{1,100}$/.test(requestId)
    ? requestId : null;
  const candidate = stripeErrorCode(error);
  const code = /^[A-Za-z0-9_]{1,80}$/.test(candidate) ? candidate : 'payment_operation_unavailable';
  console.error(JSON.stringify({ ...context, code, providerRequestId }));
  return { code, providerRequestId };
}
