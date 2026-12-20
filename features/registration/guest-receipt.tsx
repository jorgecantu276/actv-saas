'use client';

import { Download } from 'lucide-react';
import { formattedPrice, providerLabels, type GuestReceipt } from '../payments/payment-api';
import styles from '../race-discovery/race-journey.module.css';

const eventDate = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Matamoros',
});

export function GuestPaymentReceipt({ receipt, eventName }: { receipt: GuestReceipt; eventName?: string }) {
  const format = (amount: number) => formattedPrice(amount, receipt.currency) + ' ' + receipt.currency.toUpperCase();
  const paidAt = eventDate.format(new Date(receipt.paidAt));
  const rows = [
    ['Pedido', receipt.orderId],
    ['Fecha de pago', paidAt],
    ['Medio de pago', providerLabels[receipt.provider]],
    ['Importe cobrado', format(receipt.captured)],
    ['Importe devuelto', format(receipt.refunded)],
    ...(receipt.pendingRefund > 0 ? [['Devolución pendiente', format(receipt.pendingRefund)]] : []),
    ['Importe neto', format(Math.max(0, receipt.captured - receipt.refunded))],
  ];

  function download() {
    const documentText = [
      'ACTV · Comprobante operativo de pago',
      eventName || '',
      ...rows.map(([label, value]) => label + ' — ' + value),
      ...receipt.items.map(item => item.name + ' · ' + format(item.amount) + (item.folio ? ' · Folio ' + item.folio + (item.entryAllowed ? '' : ' · Sin acceso vigente') : '')),
      'No es CFDI. Consulta el estado actual de tu inscripción por separado.',
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([documentText], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Comprobante-ACTV-' + receipt.orderId + '.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className={styles.workflowPanel + ' ' + styles.guestReceipt + ' actv-reveal'} aria-labelledby="guest-receipt-title">
    <header><h2 id="guest-receipt-title">Comprobante de pago</h2>
      <p>{eventName && <strong>{eventName}</strong>} Conserva este registro operativo de pago. No es CFDI.</p>
      {receipt.items.length > 1 && <p>El comprobante incluye todos los folios de la compra. Guárdalo de forma privada y comparte con cada participante únicamente su folio.</p>}
    </header>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {receipt.items.length > 0 && <ul>{receipt.items.map((item, index) => (
      <li key={item.folio ?? index}>{item.name} · {format(item.amount)}{item.folio && <> · Folio {item.folio}{!item.entryAllowed && ' · Sin acceso vigente'}</>}</li>
    ))}</ul>}
    <button type="button" data-actv-command="secondary" className={styles.outline} onClick={download}>
      <Download size={16} aria-hidden="true" /> Descargar comprobante (.txt)
    </button>
  </section>;
}
