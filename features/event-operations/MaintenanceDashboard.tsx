'use client';

import { BellRing, ShoppingBag, Power, Activity, ArrowLeft, ArrowUpRight, CreditCard, Server, Radio, RefreshCw, Timer, ShieldCheck, Ticket, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IncidentBoard } from './IncidentBoard';
import { paymentPath } from '@/features/payments/actv-payment-paths';
import { supabase } from '@/shared/supabase/client';
import { actvDisplay } from '@/shared/ui/public-type';
import { ActvMasthead } from '@/shared/ui/actv-masthead';
import Link from '@/shared/ui/RouteLink';
import type { Monitor } from './maintenance-monitor';
import styles from './MaintenanceDashboard.module.css';

type Worker = { worker: string; enabled_at: string | null; last_succeeded_at: string | null;
  last_finished_at: string | null; last_run_healthy: boolean | null };
type Overview = {
  health: { mode: 'live' | 'sandbox'; signals: string[]; observed_at: string; sample_age_seconds: number | null;
    status: string; backlog: Record<string, number | null> };
  sample_at: string | null; sample: Record<string, number | boolean | null>; workers: Worker[];
  sales: { paused: boolean; changed_at: string } | null; monitor: Monitor;
  identity: { environment: string; sourceSha: string | null; sourceTree: string | null; releaseId: string | null; targetSha256: string | null };
};
const format = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'long', timeZone: 'America/Monterrey' });
function time(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? format.format(new Date(value)) : 'Sin registro';
}
const counts = {
  provider_orders_overdue: 'Órdenes vencidas con proveedor',
  expired_orders_without_provider_reference: 'Órdenes vencidas sin referencia',
  orders_require_review: 'Órdenes en revisión',
  mercadopago_attempts_overdue: 'Intentos vencidos de Mercado Pago',
  mercadopago_lookup_unmatched_overdue: 'Búsquedas de Mercado Pago sin conciliar',
};
const sampledCounts = { webhooks_overdue: 'Webhooks vencidos', captured_without_eligible_folios: 'Cobros sin folios elegibles',
  refund_recovery_failed: 'Reembolsos con recuperación fallida', failed_payouts_last_24h: 'Depósitos fallidos en 24 h' };
const backlogAges: Record<string, string> = { provider_orders_overdue: 'oldest_provider_order_age_seconds',
  expired_orders_without_provider_reference: 'oldest_expired_without_provider_reference_seconds',
  orders_require_review: 'oldest_review_order_age_seconds' };
const workers = { stripe_reconciliation: 'Conciliación de Stripe', mercadopago_reconciliation: 'Conciliación de Mercado Pago',
  kit_evidence_cleanup: 'Limpieza de evidencias de kits' };
const monitorLabels = { unknown: 'Sin verificar', pending: 'En curso', skipped: 'Omitida', passed: 'Verificación correcta',
  failed: 'Sonda fallida', stale: 'Verificación vencida' };
const workflows = 'https://github.com/jorgecantu276/actv-saas/actions/workflows/';

function Evidence({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className={styles.row}><dt>{label}</dt><dd>{children}</dd></div>;
}
type Incident = {
  order_id: string; event_name?: string; created_at: string; payment_provider: string;
  amount: number; currency: string; expired: boolean; review: boolean; mp_unmatched: boolean; mp_pending: boolean;
};
type Queue = { total: number; orders: Incident[] };
const limit = 5;

function IncidentDesk({ live, observed }: { live: boolean; observed: string }) {
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{ offset: number; observed: string; page?: Queue }>();
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const { data, error } = await supabase.rpc('actv_payment_incident_page',
        { p_live_mode: live, p_offset: offset, p_limit: limit }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      const queue = (data as {backlog_queue?: Queue} | null)?.backlog_queue;
      if (error || !queue || !Array.isArray(queue.orders) || !Number.isSafeInteger(queue.total)) {
        setResult({ offset, observed });
        return;
      }
      if (offset && offset >= queue.total) {
        setOffset(0);
        return;
      }
      setResult({ offset, observed, page: queue });
    }
    void load();
    return () => controller.abort();
  }, [offset, live, observed]);
  const current = result?.offset === offset && result.observed === observed ? result : undefined;
  const page = current?.page;
  async function handoff(order: Incident, instruction: string) {
    const url = new URL(paymentPath({orderId: order.order_id}), location.origin);
    try {
      await navigator.clipboard.writeText([live ? 'Producción' : 'Sandbox', 'Finanzas', time(order.created_at), instruction, url.href].join(' · '));
      setNotice('Enlace privado e instrucciones copiados.');
    } catch { setNotice('No se pudo copiar. Abre el pedido en Finanzas.'); }
  }
  return <section className={styles.queue} aria-label="Atención de pedidos">
    <h2>Pedidos por resolver {page && '· ' + page.total}</h2>
    <p>Finanzas · Más antiguos primero. Confirma el cobro original antes de cobrar de nuevo o entregar un folio.</p>
    {!current ? <p role="status">Buscando pedidos…</p> : !page ? <p role="alert">Cola sin verificar. Actualiza el estado o consulta Finanzas.</p> :
      page.total === 0 ? <p>No hay pedidos pendientes en la cola de pagos.</p> : <>
        {page.orders.map(order => {
          const instruction = order.mp_unmatched ? 'Localiza el pago en Mercado Pago y coteja la referencia.' :
            order.review ? 'Compara el cobro con los folios emitidos y el importe del pedido.' :
            order.expired ? 'Verifica si el proveedor confirmó el pago después del vencimiento.' :
            'Consulta el intento pendiente en Mercado Pago.';
          return <article key={order.order_id}><div>
            <strong>{order.event_name || 'Pedido'} · {order.order_id.slice(-8)}</strong>
            <small>{order.payment_provider} · {new Intl.NumberFormat('es-MX',{style:'currency',currency:order.currency || 'MXN'}).format(order.amount / 100)} · {time(order.created_at)}</small>
            {instruction}
          </div><div>
            <Link href={paymentPath({orderId:order.order_id})}>Revisar pedido <ArrowUpRight size={16} aria-hidden="true" /></Link>
            <button type="button" onClick={() => void handoff(order,instruction)}>Copiar para investigar</button>
          </div></article>;
        })}
        {page.total > limit && <footer>
          <button disabled={!offset} onClick={() => setOffset(offset-limit)}>Anteriores</button>
          <button disabled={offset+limit>=page.total} onClick={() => setOffset(offset+limit)}>Siguientes</button>
        </footer>}
      </>}
    <div role="status">{notice}</div>
  </section>;
}

function Details({ data }: { data: Overview }) {
  const { health, sales, identity, monitor, sample } = data;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);
  const sampleAge = data.sample_at ? (now - Date.parse(data.sample_at)) / 1000 : null;
  const sampleStale = sampleAge !== null && (sampleAge > 180 || sampleAge < -60 || health.signals.includes('health_sampler_stale'));
  const sampleState = sampleAge === null ? 'Sin muestra' : sampleStale ? 'Muestra vencida' : 'Muestra reciente';
  const state = monitor.observedAt && ['passed','failed'].includes(monitor.state) &&
    now - Date.parse(monitor.observedAt) > 30 * 60000 ? 'stale' : monitor.state;
  const signalNames: Record<string, string> = { ...counts, ...sampledCounts,
    health_sampler_stale: 'Muestra de salud vencida', health_sampler_missing: 'Falta la primera muestra de salud',
    incident_delivery_failed: 'Falló la entrega de una alerta', incident_delivery_delayed: 'Entrega de alerta retrasada',
    kit_evidence_cleanup_attention: 'Evidencia de kits pendiente de limpieza', refund_recovery_attention: 'Revisar recuperación de reembolsos' };
  for (const [key, label] of Object.entries(workers)) {
    signalNames[key + '_not_enabled'] = label + ' sin activar';
    signalNames[key + '_stale'] = label + ' sin confirmación reciente';
    signalNames[key + '_failed'] = label + ' con ejecución fallida';
  }
  return <>
    <div className={styles.summary}>
      <a href="#senales"><BellRing aria-hidden="true"/><span>Señales</span>
        <strong>{health.signals.length || (sampleStale || sampleAge===null?'—':0)}</strong><small>Ver alertas ↗</small></a>
      <a href="#pedidos"><ShoppingBag aria-hidden="true"/><span>Órdenes en revisión</span>
        <strong>{health.backlog.orders_require_review ?? '—'}</strong><small>Ir a pagos ↓</small></a>
      <a href="#monitor"><Activity aria-hidden="true"/><span>Monitor externo</span>
        <strong>{monitorLabels[state]}</strong><small>Revisar sonda ↓</small></a>
      <a href="#ventas"><Power aria-hidden="true"/><span>Control de ventas</span>
        <strong>{sales ? sales.paused ? 'Pausadas' : 'Abierto' : 'Sin verificar'}</strong>
        <small>{health.mode === 'live' ? 'Producción' : 'Sandbox'} · Solo lectura</small></a>
    </div>
    <div className={styles.stamp}>Consulta · {time(health.observed_at)} · {sampleState}</div>
    <IncidentBoard observed={health.observed_at} live={health.mode === 'live'} labels={signalNames} />
    <div id="pedidos">
    <IncidentDesk observed={health.observed_at} live={health.mode === 'live'} />
    </div>
    <div id="senales">
    {health.signals.length > 0 && <details className={styles.signals}>
      <summary><TriangleAlert size={18} aria-hidden="true" />Alertas operativas</summary>
      <ul>{health.signals.map(s => <li key={s}>{signalNames[s] ?? s}</li>)}</ul>
    </details>}
    {(state !== 'passed' || sampleAge === null || sampleStale) && <div className={styles.notice}>
      <strong>Supervisión automática · {state === 'failed' ? 'Falló la comprobación externa' : 'Cobertura incompleta'}</strong>
      <p>{sampleAge === null || sampleStale ? 'Comprueba el muestreo de la base y la entrega de alertas. Los conteos históricos no confirman el estado actual.' : 'Verifica que la sonda corresponda al entorno y al commit desplegado.'}</p>
      <a href={monitor.run ?? workflows + 'ops-health.yml'}>Investigar la sonda externa <ArrowUpRight size={16} aria-hidden="true" /></a>
    </div>}
    </div>
    <div className={styles.grid}>
      <section><h2><CreditCard size={21} aria-hidden="true" />Cola de pagos</h2><p>Una orden puede aparecer en varias filas.</p>
        <dl>{Object.entries(counts).map(([key,label]) => {
          const age = health.backlog[backlogAges[key]];
          return <Evidence key={key} label={label}><span data-overdue={(health.backlog[key] ?? 0) > 0}>{health.backlog[key] ?? 'Sin registro'}</span>
            {typeof age === 'number' && <small>Mayor antigüedad · {Math.ceil(age / 60)} min</small>}</Evidence>;
        })}</dl>
        <Link href="/pdv/finanzas#incidencias">Abrir incidencias de pagos <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </section>
      <section><h2><Ticket size={21} aria-hidden="true" />Conciliación y folios</h2><p className={sampleAge === null || sampleStale ? styles.caution : undefined}>
        {sampleAge === null ? 'Sin muestra. Los conteos aún no están disponibles.' : sampleStale ?
          'Muestra vencida. Estos conteos son históricos.' : 'Conteos de la última muestra del sistema.'}</p>
        <dl>{Object.entries(sampledCounts).map(([key,label]) => <Evidence key={key} label={label}>{typeof sample[key] === 'number' ? sample[key] : 'Sin registro'}</Evidence>)}</dl>
      </section>
      <section><h2><Activity size={21} aria-hidden="true" />Salud operativa</h2>
        <dl><Evidence label="Consulta a la base">{time(health.observed_at)}</Evidence>
          <Evidence label="Última muestra del sistema">{sampleState}<small>{time(data.sample_at)}</small></Evidence>
          <Evidence label="Notificaciones en esa muestra">{typeof sample.notifications_enabled === 'boolean' ?
            sample.notifications_enabled ? 'Habilitadas' : 'Deshabilitadas' : 'Sin verificar'}</Evidence></dl>

      </section>
      <section id="monitor"><h2><Radio size={21} aria-hidden="true" />Monitor externo</h2><dl>
        <Evidence label="Sonda de GitHub Actions">{monitorLabels[state]}</Evidence>
        <Evidence label="Última comprobación observada">{time(monitor.observedAt)}</Evidence>
        {monitor.workflowSha && <Evidence label="Revisión del monitor"><code>{monitor.workflowSha}</code></Evidence>}
      </dl><a href={monitor.run ?? workflows + 'ops-health.yml'}>Ver ejecuciones de la sonda</a></section>
      <section><h2><Timer size={21} aria-hidden="true" />Procesos programados</h2><dl>{Object.entries(workers).map(([key,label]) => {
        const w = data.workers.find(row => row.worker === key);
        return <Evidence key={key} label={label}>{w?.enabled_at ? 'Habilitado' : 'Sin activación registrada'}
          <small>Última ejecución · {time(w?.last_finished_at)}{w?.last_run_healthy === false && ' · Fallida'}</small>
          <small>Último éxito · {time(w?.last_succeeded_at)}</small></Evidence>;
      })}</dl></section>
      <section><h2><Server size={21} aria-hidden="true" />Despliegue</h2><dl><Evidence label="Entorno del build">{identity.environment}</Evidence>
        <Evidence label="Versión del paquete">{identity.releaseId ?? 'Sin registro'}</Evidence>
        <Evidence label="Commit de origen"><code>{identity.sourceSha ?? 'Sin registro'}</code></Evidence>
        <Evidence label="Árbol fuente"><code>{identity.sourceTree ?? 'Sin registro'}</code></Evidence>
        <Evidence label="Huella del destino"><code>{identity.targetSha256 ?? 'Sin registro'}</code></Evidence>
        <Evidence label="Build de Hostinger observado">Sin verificar</Evidence>
      </dl><a href={workflows + 'release.yml'}>Consultar entregas y comprobantes</a>
        {identity.sourceSha && <p><a href={'https://github.com/jorgecantu276/actv-saas/commit/' + identity.sourceSha + '/checks'}>Ver CI del commit</a></p>}
      </section>
      <section id="ventas"><h2><ShieldCheck size={21} aria-hidden="true" />Autorización y recuperación</h2><dl>
        <Evidence label="Último cambio del control de ventas">{time(sales?.changed_at)}</Evidence>

        <Evidence label="Respaldo y prueba de restauración">Sin verificar</Evidence>
      </dl></section>
    </div>
  </>;
}

export default function MaintenanceDashboard() {
  const [auth, setAuth] = useState<string | null>();
  const [result, setResult] = useState<{ token: string; revision: number; data?: Overview; error?: string }>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const subscription = supabase.auth.onAuthStateChange((_event, session) => {
      setAuth(session?.access_token ?? null);
    }).data.subscription;
    return () => subscription.unsubscribe();
  }, []);
  const token = auth;
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    async function read() {
      if (!token) return;
      let data: Overview | undefined;
      let error: string | undefined;
      try {
        const response = await fetch('/api/maintenance', { headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store', signal: controller.signal });
        if (response.ok) data = await response.json();
        else error = response.status === 401 || response.status === 403 ? 'restricted' : 'unavailable';
      } catch { error = 'unavailable'; }
      if (!controller.signal.aborted) setResult({ token, revision: refresh, data, error });
    }
    void read();
    const update = () => { if (document.visibilityState === 'visible') setRefresh(n => n + 1); };
    const timer = setInterval(update, 60000);
    document.addEventListener('visibilitychange', update);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [token, refresh]);
  const current = result?.token === token ? result : undefined;
  return <div className={actvDisplay.variable + ' ' + styles.shell}><ActvMasthead suite="Operaciones" href="/pdv/finanzas" skipTo="mantenimiento" />
    <main id="mantenimiento" className={styles.main}><header className={styles.header}><div>
      <Link href="/pdv/finanzas"><ArrowLeft size={15} aria-hidden="true" /> Finanzas</Link><h1>Mantenimiento</h1>
    </div>{auth && <button type="button" disabled={current?.revision !== refresh} onClick={() => setRefresh(n => n + 1)}>
      <RefreshCw size={16} aria-hidden="true" />{current?.revision === refresh ? 'Actualizar estado' : 'Actualizando…'}</button>}</header>
      {current?.data ? <Details data={current.data} /> : <div role="status" className={styles.notice}>
        {auth === null || current?.error === 'restricted' ? <>Se requiere una cuenta administradora. <Link href="/pdv/carreras?continuar=pagos">Acceder a finanzas</Link></> :
          current?.error ? 'No se pudo consultar el backend. Vuelve a actualizar el estado.' : 'Consultando acceso y estado del sistema…'}
      </div>}
    </main></div>;
}
