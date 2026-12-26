import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js/pure';
import type { StripeElementsPayment } from '../payments/payment-api';
import styles from '../race-discovery/race-journey.module.css';

function CardForm({ payment, amount, verify, cancel, prepareReturn }: {
  payment: StripeElementsPayment;
  amount: string;
  verify: (message?: string) => void;
  cancel: () => Promise<void>;
  prepareReturn: () => string | null;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const returnUrl = prepareReturn();
      if (!returnUrl) {
        setError('No podemos guardar el pedido para recuperarlo después de la verificación bancaria. Conserva el enlace privado del pedido y habilita el almacenamiento antes de continuar.');
        return;
      }
      const result = payment.actionRequired
        ? await stripe.handleNextAction({ clientSecret: payment.clientSecret })
        : await stripe.confirmPayment({
          elements,
          confirmParams: { return_url: returnUrl },
          redirect: 'if_required',
        });
      if (!payment.actionRequired && result.error?.type === 'validation_error') {
        setError(result.error.message ?? 'Revisa los datos de la tarjeta y vuelve a intentar.');
      } else {
        verify(result.error?.type === 'card_error' ? result.error.message : undefined);
      }
    } catch {
      verify();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function cancelOrder() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try { await cancel(); } finally { running.current = false; setBusy(false); }
  }

  return (
    <form method="post" onSubmit={submit} className={styles.cardFields}>
      <h2>{payment.actionRequired ? 'Verifica tu pago' : 'Pago con tarjeta'}</h2>
      {!payment.actionRequired && <p className={styles.secureCardHint}>Introduce los datos de tu tarjeta en el formulario seguro de Stripe.</p>}
      {payment.actionRequired
        ? <p>Tu banco necesita verificar la tarjeta para continuar.</p>
        : <PaymentElement options={{ wallets: { applePay: 'never', googlePay: 'never' } }}
            onLoadError={() => setError('No pudimos cargar el formulario. Puedes consultar el pedido o cancelarlo.')} />}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <button data-actv-command="primary" type="submit" className={styles.action} disabled={!stripe || !elements || busy}>
        {busy ? 'Procesando…' : payment.actionRequired ? 'Continuar verificación' : `Pagar ${amount}`}
      </button>
      <button data-actv-command="danger" type="button" className={styles.outline} disabled={busy} onClick={() => void cancelOrder()}>
        Cancelar el pedido
      </button>
    </form>
  );
}

export default function StripePayment(props: Parameters<typeof CardForm>[0]) {
  const { publishableKey, account, clientSecret } = props.payment;
  const stripe = useMemo(() => loadStripe(publishableKey, { stripeAccount: account }).catch(() => null),
    [publishableKey, account]);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    void stripe.then(instance => { if (active) setUnavailable(!instance); });
    return () => { active = false; };
  }, [stripe]);
  if (unavailable) return <div className={styles.providerError}>
    <p role="alert" className={styles.error}>No pudimos cargar Stripe. Tu pedido sigue disponible.</p>
    <button data-actv-command="text" type="button" className={styles.outline} onClick={() => props.verify()}>Consultar el pedido</button>
  </div>;
  return <Elements stripe={stripe} options={{ clientSecret, locale: 'es-419' }}><CardForm {...props} /></Elements>;
}
