'use client';

import { useRef, useState } from 'react';
import { paymentFunction } from '@/features/payments/payment-api';
import styles from './AdminPayments.module.css';

type Props = {
  orderId: string;
  request: { requestId: string } | { attemptId: string };
  disabled?: boolean;
  onRecovered: () => void;
};

export default function MercadoPagoRefundRecovery({ orderId, request, disabled, onRecovered }: Props) {
  const [refundId, setRefundId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checked, setChecked] = useState<{ matches: { id: string; amount: number; status: string; createdAt: string | null }[]; definitelyUnsubmitted: boolean; checkedAt: string } | null>(null);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const running = useRef(false);
  async function inspect() {
    if (running.current || disabled) return;
    running.current = true;
    setBusy(true);
    setChecked(null);
    setConfirmed(false);
    setMessage('');
    try {
      const result = await paymentFunction<NonNullable<typeof checked>>('actv-admin-payments', {
        action: 'inspect-mp-refund', orderId, ...request,
      });
      setChecked(result);
    } catch {
      setMessage('No se pudo consultar el historial del proveedor. Conserva la solicitud hasta verificarla.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function cancelUnsubmitted() {
    if (running.current || disabled || !checked?.definitelyUnsubmitted || !confirmed || reason.trim().length < 3) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      await paymentFunction('actv-admin-payments', {
        action: 'cancel-unsubmitted-mp-refund', orderId, ...request, reason: reason.trim(), confirmed: true,
      });
      setChecked(null);
      setMessage('Solicitud cancelada sin enviar devolución. Se actualizó la elegibilidad del pedido.');
      onRecovered();
    } catch {
      setMessage('La solicitud puede haber sido enviada. Consulta su estado antes de actuar.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return <details className={styles.detailId}>
    <summary data-actv-disclosure>Vincular un reembolso de Mercado Pago</summary>
    <p>Busca la devolución en el movimiento del cobro en Mercado Pago. Usa la referencia de la devolución para verificarla y vincularla a esta solicitud.</p>
    <button type="button" data-actv-command="secondary" disabled={disabled || busy} onClick={() => void inspect()}>Consultar movimientos sin enviar devolución</button>
    {checked && <div className={styles.recoveryForm}>
      <p>Consulta del proveedor: {new Date(checked.checkedAt).toLocaleString('es-MX')}.</p>
      {checked.matches.length > 0 ? <ul>{checked.matches.map((match) => <li key={match.id}>
        <button type="button" data-actv-command="secondary" disabled={busy || disabled} onClick={() => setRefundId(match.id)}>Usar referencia {match.id}</button>
        {' · '}{new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(match.amount / 100)} · {match.status === 'approved' ? 'Confirmado' : 'Pendiente'}
      </li>)}</ul> : <p>No se encontró una devolución compatible. La ausencia de un movimiento no demuestra que no se haya enviado.</p>}
      {'requestId' in request && checked.definitelyUnsubmitted && checked.matches.length === 0 && <div className={styles.recoveryForm}>
        <p>ACTV confirma que todavía no autorizó el envío de esta solicitud. Puedes cancelarla si corresponde.</p>
        <label>Motivo de cancelación<textarea value={reason} maxLength={500} disabled={disabled || busy} onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
        <label><input type="checkbox" checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)} /> Confirmo cancelar la solicitud sin devolver dinero.</label>
        <button type="button" data-actv-command="confirm-danger" disabled={disabled || busy || !confirmed || reason.trim().length < 3} onClick={() => void cancelUnsubmitted()}>Cancelar solicitud sin enviar</button>
      </div>}
    </div>}
    <form className={styles.recoveryForm} onSubmit={async (event) => {
      event.preventDefault();
      if (running.current || disabled) return;
      running.current = true;
      setBusy(true);
      setMessage('');
      try {
        const result = await paymentFunction<{ status: string }>('actv-admin-payments', {
          action: 'reconcile-mp-refund', orderId, ...request, providerRefundId: refundId.trim(),
        });
        setMessage(result.status === 'succeeded' ? 'Devolución vinculada y confirmada.' : 'Devolución vinculada. Pendiente de confirmación.');
        onRecovered();
      } catch {
        setMessage('No se pudo verificar la devolución. Compara la referencia, el pago y el importe con Mercado Pago.');
      } finally {
        running.current = false;
        setBusy(false);
      }
    }}>
      <label>Referencia de la devolución<input className="actv-control" inputMode="numeric" pattern="[1-9][0-9]{0,18}" maxLength={19}
        required value={refundId} disabled={disabled || busy} onChange={event => setRefundId(event.target.value)} /></label>
      <button type="submit" data-actv-command="secondary" disabled={disabled || busy}>{busy ? 'Verificando…' : 'Verificar y vincular'}</button>
    </form>
    {message && <p role="status">{message}</p>}
  </details>;
}
