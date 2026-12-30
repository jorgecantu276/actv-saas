import QRCode from 'react-qr-code';
import { raceDate } from '@/shared/ui/race-date';
import { receiptAmount, type SaleReceipt } from './sale-receipt';
import paper from './ThermalTicket.module.css';

export type PrintScope = 'both' | 'buyer' | 'organizer';

type TicketProps = {
  receipt: SaleReceipt;
  title: string;
  adjustments: string;
  reprint: boolean;
  organizer: boolean;
};

function method(channel: string | null) {
  if (channel === 'cash') return 'Efectivo';
  if (channel === 'terminal') return 'Terminal';
  if (channel === 'online') return 'En línea';
  return channel || 'Sin registro';
}

export default function ThermalTicket({ receipt, title, adjustments, reprint, organizer }: TicketProps) {
  const historical = receipt.payment_status === 'payment_unverified';
  const issued = receipt.issued_at ? new Date(receipt.issued_at).toLocaleString('es-MX', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Matamoros',
  }) : 'Fecha desconocida';
  return <article className={paper.ticket}>
    <header className={paper.brand}>
      <strong>ACTV</strong>
      <span>{organizer ? 'Organizador' : receipt.order_id ? 'Comprador' : 'Copia de registro'}</span>
    </header>
    <h3>{receipt.event_name}</h3>
    <p className={paper.date}>{receipt.event_date ? raceDate(receipt.event_date) : 'Fecha por confirmar'}</p>
    <div className={paper.stamp}>
      {reprint && !title.startsWith('REIMPRESIÓN') && <div>REIMPRESIÓN</div>}
      {title}
    </div>
    {receipt.participants.map(row => <section key={row.registration_id} className={paper.pass}>
      <div className={paper.identity}>
        <div><span>Folio</span><strong>{row.folio}</strong></div>
        <div><span>Talla</span><strong>{row.shirt_size || '—'}</strong></div>
      </div>
      <h4>{[row.name, row.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}</h4>
      <p>{row.package || 'Paquete no registrado'}</p>
      {row.club && <p>{row.club}</p>}
      {row.revision > 0 && <p>Corrección · revisión {row.revision}</p>}
      {row.entry_allowed === false && <p className={paper.flag}>ACCESO NO VIGENTE<br/>{row.refunded_minor ? 'Participante reembolsado' : 'Consulta operaciones'}</p>}
      {row.provenance !== 'accepted_order' && <p className={paper.small}>Registro histórico. Aceptación original incompleta.</p>}
      <div className={paper.qr}>
        <QRCode value={`ACTV1|${receipt.event_id}|${row.registration_id}`} size={144} level="M" />
      </div>
      {row.entry_allowed !== false && <p className={paper.hint}>Presenta este QR al recoger tu kit</p>}
    </section>)}
    <div className={paper.total}><strong>{historical ? 'Importe histórico' : 'Pago total'}</strong><b>{receiptAmount(receipt)}</b></div>
    {adjustments && <p className={paper.flag}>{adjustments}<br/>Evento: {receipt.event_status}. El pago original no acredita acceso vigente.</p>}
    {receipt.financial_hold && <p className={paper.flag}>Pago en revisión · consulta operaciones</p>}
    <div className={paper.meta}>
      <p>Método: {method(receipt.channel)}</p>
      <p>Cajero: {receipt.cashier_name || 'Sin registro'}</p>
      <p>Emisión: {issued}</p>
      <p>Recibo: {receipt.receipt_id}</p>
    </div>
    {organizer && <div className={paper.signature}>Firma de recepción</div>}
    <footer><strong>actv.mx</strong><p>Comprobante de inscripción. No es CFDI.</p></footer>
  </article>;
}
