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
  const running = useRef(false);
  return <details className={styles.detailId}>
    <summary data-actv-disclosure>Vincular un reembolso de Mercado Pago</summary>
    <p>Busca la devolución en el movimiento del cobro en Mercado Pago. Usa la referencia de la devolución para verificarla y vincularla a esta solicitud.</p>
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
