'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { ArrowLeft, ArrowRight, CreditCard, MapPin } from 'lucide-react';
import { checkoutItems, clearPurchasedCart, finishCheckoutAttempt, useCart } from './cart';
import { darkButton, lightPanel } from './cart-panel';

type Summary = {
  amountTotal: number;
  currency: 'MXN';
  fulfillment: 'pickup';
  items: { variantId: number; quantity: number; name: string; unitAmount: number }[];
};
type Result = Summary & { status: 'open' | 'complete' | 'expired'; paymentStatus: 'paid' | 'unpaid' | 'no_payment_required' };
type Started = Summary & { id: string; clientSecret: string; publishableKey: string };
type Screen = { type: 'error'; message: string } | { type: 'started'; session: Started };
const peso = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const formatAmount = (amount: number) => peso.format(amount / 100) + ' MXN';
const sessionPattern = /^cs_test_[A-Za-z0-9]+$/;

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'No pudimos abrir el pago de prueba.');
  return body;
}

function OrderSummary({ order }: { order: Summary }) {
  return (
    <aside className={lightPanel}>
      <h2 className="text-xl font-extrabold">Tu pedido</h2>
      <ul className="mt-4 divide-y divide-[#e0e8df]" aria-label="Productos del pedido">
        {order.items.map((item) => <li key={item.variantId} className="flex justify-between gap-4 py-3 text-sm">
          <span>{item.quantity} × {item.name}</span><span className="shrink-0 font-semibold">{formatAmount(item.unitAmount * item.quantity)}</span>
        </li>)}
      </ul>
      <p className="flex items-center gap-2 border-y border-[#e0e8df] py-3 text-sm"><MapPin size={17} aria-hidden /> Recoger en Matamoros · Gratis</p>
      <p className="flex justify-between gap-5 pt-4 text-base font-extrabold"><span>Total</span><span>{formatAmount(order.amountTotal)}</span></p>
    </aside>
  );
}

function StripeForm({ session, onError }: { session: Started; onError: () => void }) {
  const stripe = useMemo(() => loadStripe(session.publishableKey).catch(() => {
    onError();
    return null;
  }), [session.publishableKey, onError]);
  return (
    <EmbeddedCheckoutProvider stripe={stripe} options={{ clientSecret: session.clientSecret }}>
      <EmbeddedCheckout />
    </EmbeddedCheckoutProvider>
  );
}

export function CheckoutPanel() {
  const cart = useCart();
  const items = checkoutItems(cart);
  const cartVersion = JSON.stringify(items);
  return (
    <section className="py-7 sm:py-10">
      <Link href="/carrito" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold hover:underline"><ArrowLeft size={16} aria-hidden /> Volver al carrito</Link>
      <h1 className="text-5xl leading-none font-black tracking-[-.065em] sm:text-6xl">Pago</h1>
      <p className="mt-3 text-[#43574d]">Compra de prueba. Usa una tarjeta de prueba de Stripe.</p>
      {!cart.length ? (
        <div className={lightPanel + ' mt-6 max-w-xl space-y-4'}>
          <h2 className="text-xl font-bold">Tu carrito está vacío</h2>
          <Link href="/tienda" className={darkButton}>Ver productos <ArrowRight size={17} aria-hidden /></Link>
        </div>
      ) : <PaymentStep key={cartVersion} items={items} cartVersion={cartVersion} />}
    </section>
  );
}

function PaymentStep({ items, cartVersion }: { items: ReturnType<typeof checkoutItems>; cartVersion: string }) {
  const [screen, setScreen] = useState<Screen>();
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const onStripeError = useMemo(() => () => setLoadError(true), []);

  async function start() {
    if (busy) return;
    setBusy(true);
    setScreen(undefined);
    try {
      let requestId = crypto.randomUUID();
      try {
        const saved = JSON.parse(sessionStorage.getItem('actv.store.attempt') ?? 'null');
        if (saved?.cartVersion === cartVersion && typeof saved.requestId === 'string') requestId = saved.requestId;
        sessionStorage.setItem('actv.store.attempt', JSON.stringify({ cartVersion, requestId }));
      } catch {
        // The payment can still start with cookies enabled if sessionStorage is unavailable.
      }
      const response = await fetch('/api/tienda/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, items }),
      });
      const session = await readResponse<Started & Partial<Pick<Result, 'status' | 'paymentStatus'>>>(response);
      if (!sessionPattern.test(session.id) || !session.publishableKey?.startsWith('pk_test_')) throw new Error('No encontramos una sesión de prueba.');
      try {
        sessionStorage.setItem('actv.store.checkout', JSON.stringify({ id: session.id, items }));
      } catch {
        // Confirmation is authorized by the server cookie even without sessionStorage.
      }
      if (session.status && session.status !== 'open') {
        window.location.assign('/tienda/confirmacion?session_id=' + encodeURIComponent(session.id));
        return;
      }
      if (!session.clientSecret) throw new Error('No encontramos una sesión de prueba.');
      setScreen({ type: 'started', session });
    } catch (error) {
      setScreen({ type: 'error', message: error instanceof Error ? error.message : 'Intenta abrir el pago de nuevo.' });
    } finally {
      setBusy(false);
    }
  }

  if (screen?.type === 'started') return (
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="lg:order-last"><OrderSummary order={screen.session} /></div>
      <section aria-label="Pago seguro con Stripe" className="min-w-0">
        {loadError
          ? <p className={lightPanel} role="alert">No se pudo cargar el formulario de pago. Recarga la página para intentarlo de nuevo.</p>
          : <StripeForm session={screen.session} onError={onStripeError} />}
      </section>
    </div>
  );

  return (
    <div className={lightPanel + ' mt-6 max-w-xl space-y-4'}>
      <CreditCard size={25} aria-hidden />
      <h2 className="text-xl font-extrabold">Revisa tu pedido y paga</h2>
      <p className="text-sm text-[#43574d]">Recogida en Matamoros. El precio y la disponibilidad se verifican al continuar.</p>
      {screen?.type === 'error' && <p role="alert" className="text-sm font-semibold text-[#763b30]">{screen.message}</p>}
      <button type="button" onClick={start} disabled={busy} className={darkButton + ' cursor-pointer'}>
        {busy ? 'Preparando pago…' : screen?.type === 'error' ? 'Volver a intentar' : 'Continuar al pago'} <ArrowRight size={17} aria-hidden />
      </button>
    </div>
  );
}

export function CheckoutConfirmation({ id }: { id: string }) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const valid = sessionPattern.test(id);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/tienda/checkout?session_id=' + encodeURIComponent(id), { signal: controller.signal, cache: 'no-store' });
        const data = await readResponse<Result>(response);
        if (controller.signal.aborted) return;
        if (data.status === 'complete' && data.paymentStatus === 'paid') {
          finishCheckoutAttempt(id);
          clearPurchasedCart(id, data.items);
        }
        if (data.status === 'expired') finishCheckoutAttempt(id);
        setResult(data);
        setError('');
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Intenta consultar de nuevo.');
      }
    })();
    return () => controller.abort();
  }, [id, retry, valid]);

  const paid = result?.status === 'complete' && result.paymentStatus === 'paid';
  const title = paid ? 'Pago de prueba confirmado' : result?.status === 'expired' ? 'La sesión de pago venció'
    : result ? 'Pago pendiente' : 'Confirmación del pedido';

  return (
    <section className="max-w-2xl space-y-5 py-8 sm:py-12" aria-live="polite">
      <h1 className="text-4xl leading-none font-black tracking-[-.06em] sm:text-6xl">{title}</h1>
      {!valid && <p role="alert">No encontramos este pago de prueba.</p>}
      {error && <p role="alert" className="text-[#763b30]">{error}</p>}
      {valid && !result && !error && <p>Verificando el pago con Stripe…</p>}
      {paid && <><p>Stripe confirmó el pago. Esta compra de prueba no se enviará.</p><OrderSummary order={result} /></>}
      {result?.status === 'expired' && <p>Vuelve al carrito para iniciar un pago nuevo.</p>}
      {result && !paid && result.status !== 'expired' && <p>Stripe todavía no confirma el pago. Puedes volver a consultar su estado.</p>}
      <div className="flex flex-wrap gap-4">
        <Link href={paid || !valid ? '/tienda' : '/carrito'} className={darkButton}>{paid || !valid ? 'Volver a la tienda' : 'Volver al carrito'} <ArrowRight size={16} aria-hidden /></Link>
        {valid && (error || (result && !paid && result.status !== 'expired')) && <button className="cursor-pointer font-semibold underline underline-offset-4" type="button" onClick={() => { setError(''); setRetry((value) => value + 1); }}>Consultar de nuevo</button>}
      </div>
    </section>
  );
}
