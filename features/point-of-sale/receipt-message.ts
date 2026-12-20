import type { SaleReceipt } from './sale-receipt';

type Audience = { kind: 'participant'; registrationId: string } | { kind: 'buyer' };

export function receiptMessage(receipt: SaleReceipt, audience: Audience, title: string, amount: string, adjustments: string) {
  if (audience.kind === 'participant') {
    const person = receipt.participants.find(row => row.registration_id === audience.registrationId);
    if (!person) throw new Error('Selecciona un participante válido.');
    return [
      'ACTV · Folio de inscripción',
      receipt.event_name,
      `Participante: ${[person.name, person.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}`,
      `Folio: ${person.folio}`,
      `Paquete: ${person.package ?? 'Por confirmar'}`,
      person.entry_allowed === false ? 'Acceso no vigente. Consulta con ACTV.'
        : 'Consulta la carrera para los datos de entrega de kit.',
      receipt.payment_status === 'payment_unverified' ? 'Folio histórico. Pago sin validar.' : '',
    ].filter(Boolean).join('\n');
  }

  if (!receipt.order_id) throw new Error('No hay un pedido verificado para compartir el recibo completo.');
  return [
    'ACTV · Comprobante operativo de inscripción',
    title, receipt.event_name,
    ...receipt.participants.map(p => `${[p.name, p.surname].filter(Boolean).join(' ') || 'Nombre no registrado'}: ${p.folio}${p.entry_allowed === false ? ' · ACCESO NO VIGENTE' : ''}`),
    amount, adjustments,
    `Evento: ${receipt.event_status ?? 'Consultar ACTV'}`,
    `Recibo: ${receipt.receipt_id}`, 'No es CFDI.',
  ].filter(Boolean).join('\n');
}
