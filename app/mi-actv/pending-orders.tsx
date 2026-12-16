'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { RacePhoto } from '@/app/_pagos/race-art';
import { actvPhotography } from '@/app/_pagos/race-photography';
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

export function PendingOrders({ liveMode, requested, refresh }: {
  liveMode: boolean;
  requested: boolean;
  refresh: number;
}) {
  const [page, setPage] = useState<OrderPage>();
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const args = { p_live_mode: liveMode, p_offset: offset };
        let { data, error: loadError } = await supabase.rpc('actv_my_online_orders', args).abortSignal(request.signal);
        if (!request.signal.aborted && loadError?.code === 'PGRST202') {
          ({ data, error: loadError } = await supabase.rpc('actv_my_unresolved_online_orders', args).abortSignal(request.signal));
        }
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
  if (firstPageEmpty && !requested) return null;

  return <section id="pedidos" className={styles.historyPanel} aria-labelledby="pending-orders-title">
    <div className={styles.sectionHeader} data-photo-header>
      <h2 id="pending-orders-title">Mis pedidos en línea</h2>
      <RacePhoto fallback={actvPhotography.expo} decorative className={styles.sectionPhoto} sizes="112px" />
    </div>
    {firstPageEmpty && error && <div className={styles.empty}>
      <p role="alert">No pudimos consultar tus pedidos. Confirma tu correo o vuelve a intentar.</p>
      <button data-actv-command="text" type="button" className={styles.textButton} onClick={() => setRetry(value => value + 1)}>Volver a intentar</button>
    </div>}
    {page?.orders.length ? <ul className={styles.raceList} role="list">
      {page.orders.map(order => <li key={order.status_path.split('#', 1)[0]} className={styles.race}>
        <div className={styles.raceInformation}>
          <div className={styles.raceText}>
            <h3>{order.event_name}</h3>
            <p>{{ review: 'Pedido en revisión', pending: 'Confirmación pendiente', issued: 'Pedido confirmado', voided: 'Pedido anulado' }[order.status]} · <time dateTime={order.created_at}>{orderDate.format(new Date(order.created_at))}</time></p>
          </div>
          <Link data-actv-nav-item="tabs" href={order.status_path} prefetch={false} className={styles.secondary}>Consultar pedido</Link>
        </div>
      </li>)}
    </ul> : !(firstPageEmpty && error) && <p role="status" className={styles.loading}>{
      error ? 'No pudimos cargar estos pedidos.'
        : !page ? 'Consultando tus pedidos…'
        : firstPageEmpty ? 'No encontramos pedidos en línea con este correo.'
        : 'Ya no hay más pedidos en esta página.'
    }</p>}
    {(offset > 0 || page?.has_more) && <div className={styles.empty}>
      {offset > 0 && <button data-actv-command="text" type="button" className={styles.secondary} disabled={!page && !error} onClick={() => openPage(Math.max(0, offset - 10))}>Anterior</button>}
      {page?.has_more && <button data-actv-command="text" type="button" className={styles.secondary} onClick={() => openPage(offset + 10)}>Siguiente</button>}
    </div>}
  </section>;
}
