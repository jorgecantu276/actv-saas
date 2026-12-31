'use client';

import { useEffect, useState } from 'react';
import Link from '@/shared/ui/RouteLink';
import { paymentRouteId } from '@/features/payments/actv-payment-paths';
import { supabase } from '@/shared/supabase/client';
import { PurchaseActions } from './pass-recovery';
import { GuestRecoveryRequest } from '../registration/guest-recovery-request';
import { clearPendingClaim, readPendingClaim } from '../registration/pending-order-claim';
import styles from './runner-space.module.css';

type PendingOrder = {
  event_name: string;
  created_at: string;
  status: 'pending' | 'review' | 'issued' | 'voided';
  status_path: string;
};

type OrderPage = { orders: PendingOrder[]; has_more: boolean };

const orderDate = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Matamoros',
});
const privateStatusPath = /^\/registro\/estado\?orden=[a-f0-9-]{36}#token=[a-f0-9-]{36}$/i;

export function PendingOrders({ liveMode, refresh, onLinked }: {
  liveMode: boolean;
  refresh: number;
  onLinked?: () => void;
}) {
  const [page, setPage] = useState<OrderPage>();
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const [privateLink, setPrivateLink] = useState(() => typeof window === 'undefined' ? '' : readPendingClaim());
  const [linking, setLinking] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function linkOrder() {
    if (linking) return;
    setFeedback('');
    let orderId: string | null = null;
    let token: string | null = null;
    try {
      const url = new URL(privateLink.trim(), window.location.origin);
      if (url.origin !== window.location.origin || url.pathname !== '/registro/estado') throw new Error();
      orderId = paymentRouteId(url.searchParams.get('orden')) ?? null;
      token = paymentRouteId(new URLSearchParams(url.hash.slice(1)).get('token')) ?? null;
      if (!orderId || !token) throw new Error();
    } catch {
      setFeedback('Pega el enlace privado completo que guardaste al realizar el pedido.');
      return;
    }
    setLinking(true);
    try {
      const { error } = await supabase.rpc('actv_claim_online_order', { p_order_id: orderId, p_status_token: token });
      if (error) throw error;
      clearPendingClaim();
      setPrivateLink('');
      setFeedback('Pedido vinculado a tu cuenta.');
      setOffset(0);
      setPage(undefined);
      setRetry(value => value + 1);
      window.dispatchEvent(new Event('actv-participant-linked'));
      onLinked?.();
    } catch {
      setFeedback('No pudimos vincular el pedido. Revisa el enlace original o solicita asistencia a ACTV con tu comprobante de pago.');
    } finally {
      setLinking(false);
    }
  }

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const args = { p_live_mode: liveMode, p_offset: offset };
        const { data, error: loadError } = await supabase.rpc('actv_my_online_orders', args).abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (loadError || !Array.isArray(data?.orders)) throw loadError ?? new Error('Pedidos no disponibles');
        setPage({
          orders: data.orders.filter((order: PendingOrder) => privateStatusPath.test(order.status_path)),
          has_more: data.has_more === true,
        });
        setError(false);
      } catch {
        if (request.signal.aborted) return;
        setPage(undefined);
        setError(true);
      }
    })();
    return () => request.abort();
  }, [liveMode, offset, refresh, retry]);

  function openPage(nextOffset: number) {
    setPage(undefined);
    setError(false);
    setOffset(nextOffset);
  }

  const firstPageEmpty = !page?.orders.length && !offset;

  return <section id="pedidos" className={styles.historyPanel} aria-labelledby="pending-orders-title" data-editorial-reveal>
    <div className={styles.sectionHeader}>
      <h2 id="pending-orders-title">Mis pedidos</h2>
    </div>
    <PurchaseActions showOrders={false} />
    <details className={styles.inboxDetails} open={privateLink !== '' || undefined}>
      <summary>Vincular un pedido</summary>
      <form onSubmit={event => { event.preventDefault(); void linkOrder(); }}>
        <label>Enlace privado original del pedido
          <input className="actv-control" type="text" required value={privateLink} onChange={event => setPrivateLink(event.target.value)} autoComplete="off" disabled={linking} placeholder="Pega el enlace completo" />
        </label>
        <p className={styles.sectionIntro}>Confirma que este es tu pedido antes de vincularlo a tu cuenta. Si perdiste el enlace, puedes solicitar una revisión.</p>
        <div><button type="submit" className={styles.secondary} disabled={linking}>{linking ? 'Vinculando…' : 'Vincular pedido'}</button></div>
      </form>
    </details>
    <GuestRecoveryRequest />
    {feedback && <p role="status" className={styles.sectionIntro}>{feedback}</p>}
    {error && <div className={styles.empty}>
      <p role="alert">No pudimos consultar tus pedidos. Vuelve a intentarlo.</p>
      <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => setRetry(value => value + 1)}>Volver a intentar</button>
    </div>}
    {page?.orders.length ? <ul className={styles.raceList} role="list">
      {page.orders.map(order => <li key={order.status_path.split('#', 1)[0]} className={styles.race}>
        <div className={styles.raceInformation}>
          <div className={styles.raceText}>
            <h3>{order.event_name}</h3>
            <p>{{ review: 'Pedido en revisión', pending: 'Confirmación pendiente', issued: 'Pedido confirmado', voided: 'Pedido anulado' }[order.status]} · <time dateTime={order.created_at}>{orderDate.format(new Date(order.created_at))}</time></p>
          </div>
          <Link data-actv-nav-item="tabs" href={order.status_path} prefetch={false} className={styles.secondary}>{order.status === 'issued' ? 'Ver comprobante' : order.status === 'pending' ? 'Consultar pago' : 'Ver detalle'}</Link>
        </div>
      </li>)}
    </ul> : !error && <p role="status" className={styles.loading}>{
      error ? 'No pudimos cargar estos pedidos.'
        : !page ? 'Consultando tus pedidos…'
        : firstPageEmpty ? 'Todavía no tienes pedidos vinculados.'
        : 'Ya no hay más pedidos en esta página.'
    }</p>}
    {(offset > 0 || page?.has_more) && <div className={styles.empty}>
      {offset > 0 && <button data-actv-command="text" type="button" className={styles.secondary} disabled={!page && !error} onClick={() => openPage(Math.max(0, offset - 10))}>Anterior</button>}
      {page?.has_more && <button data-actv-command="text" type="button" className={styles.secondary} onClick={() => openPage(offset + 10)}>Siguiente</button>}
    </div>}
  </section>;
}
