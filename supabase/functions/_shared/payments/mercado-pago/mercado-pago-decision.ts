type PaymentObservation = {
  status: unknown;
  statusDetail: unknown;
  captured: unknown;
  refunded: number;
};

// A rejection or authentication challenge is safe to act on only with
// explicit evidence that the provider neither captured nor refunded money.
export function paymentDecision({ status, statusDetail, captured, refunded }: PaymentObservation) {
  const rejected = status === 'rejected' || status === 'cancelled';
  const challenge = status === 'pending' && statusDetail === 'pending_challenge';
  const state = status === 'charged_back' ? 'disputed'
    : status === 'refunded' || (status === 'approved' && refunded > 0) ? 'reversed'
    : status === 'approved' && statusDetail === 'accredited' ? 'captured'
    : rejected ? 'rejected'
    : challenge ? 'action_required' : 'processing';
  const requiresCapture = state === 'captured' || state === 'reversed' || state === 'disputed';
  const conflict = requiresCapture ? captured !== true
    : (rejected || challenge) && (captured !== false || refunded !== 0);
  return { state, conflict };
}
