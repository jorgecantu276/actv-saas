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

const peso = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const refundHistoryNotice = {
  empty: 'Mercado Pago devolvió una lista independiente vacía. Conserva la solicitud en espera.',
  no_match: 'Hay devoluciones en el historial independiente, pero ninguna coincide con esta solicitud.',
  unavailable: 'No se pudo consultar el historial independiente. Conserva la solicitud pendiente.',
  inconsistent: 'El historial independiente contiene referencias inconsistentes. Solicita una revisión.',
  review: 'El historial independiente muestra una posible devolución ausente del cobro. Verifica el movimiento con el vendedor antes de continuar.',
} as const;

type RefundInspection = {
  matches: { id: string; amount: number; status: string; createdAt: string | null }[];
  separateHistory?: keyof typeof refundHistoryNotice | null;
  refundedMinor?: number | null;
  definitelyUnsubmitted: boolean;
  checkedAt: string;
  requestKey: string;
  boundReference: string | null;
  canReview: boolean;
};

export default function MercadoPagoRefundRecovery({ orderId, request, disabled, onRecovered }: Props) {
  const [refundId, setRefundId] = useState('');
  const [supportCase, setSupportCase] = useState('');
  const [originalRequest, setOriginalRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [checked, setChecked] = useState<RefundInspection | null>(null);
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
      setRefundId(result.boundReference ?? '');
      setSupportCase('');
      setOriginalRequest('');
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
      {checked.refundedMinor != null && <p>El cobro original informa un total devuelto de {peso.format(checked.refundedMinor / 100)} MXN.</p>}
      {checked.separateHistory && <p role="status">{refundHistoryNotice[checked.separateHistory]}</p>}
      {checked.matches.length > 0 ? <ul>{checked.matches.map((match) => <li key={match.id}>
        <code>{match.id}</code>
        {' · '}{peso.format(match.amount / 100)} · {match.status === 'approved' ? 'Confirmado' : 'Pendiente'}
      </li>)}</ul> : checked.separateHistory === 'review' || checked.separateHistory === 'inconsistent' ? null : <p>No se encontró una devolución compatible. La ausencia de un movimiento no demuestra que no se haya enviado.</p>}
      {'requestId' in request && checked.definitelyUnsubmitted && checked.matches.length === 0 && <div className={styles.recoveryForm}>
        <p>ACTV confirma que todavía no autorizó el envío de esta solicitud. Puedes cancelarla si corresponde.</p>
        <label>Motivo de cancelación<textarea value={reason} maxLength={500} disabled={disabled || busy} onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
        <label><input type="checkbox" checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)} /> Confirmo cancelar la solicitud sin devolver dinero.</label>
        <button type="button" data-actv-command="confirm-danger" disabled={disabled || busy || !confirmed || reason.trim().length < 3} onClick={() => void cancelUnsubmitted()}>Cancelar solicitud sin enviar</button>
      </div>}
    </div>}
    {checked && !checked.boundReference && checked.matches.length > 1 && <p role="alert">Hay varios movimientos compatibles. Conserva la solicitud en revisión y solicita el desglose al vendedor.</p>}
    {checked && (checked.boundReference || checked.canReview) && <form className={styles.recoveryForm} onSubmit={async (event) => {
      event.preventDefault();
      if (running.current || disabled || (!checked.boundReference &&
        (!confirmed || originalRequest.trim() !== checked.requestKey || refundId.trim() !== checked.matches[0]?.id))) return;
      running.current = true;
      setBusy(true);
      setMessage('');
      try {
        const result = await paymentFunction<{ status: string }>('actv-admin-payments', {
          action: 'reconcile-mp-refund', orderId, ...request, providerRefundId: refundId.trim(),
          ...(checked.boundReference ? {} : { originalRequest: originalRequest.trim(), supportCase: supportCase.trim(), confirmed }),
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
      {!checked.boundReference && <>
        <p>Solicitud ACTV <code>{checked.requestKey}</code>. Pide al vendedor el caso de soporte que vincula esta solicitud y sus participantes con la devolución original.</p>
        <label>Folio del caso de soporte<input required className="actv-control" pattern="[A-Za-z0-9][A-Za-z0-9._\-]{5,79}" maxLength={80} value={supportCase}
          disabled={disabled || busy} onChange={event => {setSupportCase(event.target.value);setConfirmed(false);}} /></label>
        <label>Clave original confirmada por soporte<input required className="actv-control" maxLength={36} value={originalRequest}
          disabled={disabled || busy} onChange={event => {setOriginalRequest(event.target.value);setConfirmed(false);}} /></label>
      </>}
      <label>Referencia de la devolución<input className="actv-control" inputMode="numeric" pattern="[1-9][0-9]{0,18}" maxLength={19}
        required value={refundId} readOnly={Boolean(checked.boundReference)} disabled={disabled || busy} onChange={event => {setRefundId(event.target.value); setConfirmed(false);}} /></label>
      {!checked.boundReference && <label><input type="checkbox" required checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)} />
        Verifiqué con soporte la solicitud, el pago, la devolución y el alcance original. Esta vinculación quedará registrada.</label>}
      <button type="submit" data-actv-command="secondary" disabled={disabled || busy || (!checked.boundReference && (!confirmed || originalRequest.trim() !== checked.requestKey || refundId.trim() !== checked.matches[0]?.id || supportCase.trim().length < 6))}>{busy ? 'Verificando…' : 'Verificar y vincular'}</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </details>;
}
