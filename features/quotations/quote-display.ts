import type { Quote } from '../event-operations/staff-types';

export function describeQuoteDiscount(quote: Quote) {
  const amount = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' }).format(Number(quote.descuento));
  if (quote.descuento_valor == null) return amount;
  const rate = Number(quote.descuento_valor).toLocaleString('es-MX', { maximumFractionDigits: 2 });
  if (quote.tipo_descuento === 'Porcentaje') return `${rate}% · ${amount}`;
  if (quote.tipo_descuento === 'Por Atleta') return `${rate} MXN por atleta · ${amount}`;
  return amount;
}
