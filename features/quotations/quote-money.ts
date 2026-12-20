// The quote form previews the cent-rounded database contract in migration 179.
// The database independently validates and records all prices and totals.
const maxCents = BigInt(99_999_999_999_999);

type MoneyInput = string | number;
type Line = {id: string; nombre: string; tipo: string; precio_unitario: MoneyInput};

function cents(value: MoneyInput): bigint {
  const raw = String(value).trim();
  const parsed = /^(?:(\d+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(raw);
  if (!parsed) throw new Error('Usa importes positivos con hasta dos decimales.');
  const valueCents = BigInt(parsed[1] ?? '0') * BigInt(100) + BigInt((parsed[2] ?? parsed[3] ?? '').padEnd(2,'0'));
  if (valueCents > maxCents) throw new Error('El importe supera el rango admitido.');
  return valueCents;
}

function halfUp(numerator: bigint, denominator: bigint) {
  return (numerator + denominator/BigInt(2)) / denominator;
}

function amount(value: bigint) {
  if (value > maxCents) throw new Error('El importe supera el rango admitido.');
  return Number(value) / 100;
}

export function calculateQuoteMoney(lines: Line[], athletes: number, discountType: string, discountValue: MoneyInput) {
  if (!Number.isSafeInteger(athletes) || athletes < 0 || athletes > 2_147_483_647) throw new Error('Indica una cantidad válida de atletas.');
  const quantity = BigInt(athletes);
  let subtotal = BigInt(0);
  const canonicalLines = lines.map(line => {
    if (line.tipo !== 'Fijo' && line.tipo !== 'Por Atleta') throw new Error('El tipo de servicio no es válido.');
    const unit = cents(line.precio_unitario);
    const total = line.tipo === 'Por Atleta' ? unit * quantity : unit;
    subtotal += total;
    return {...line, precio_unitario: amount(unit), total_linea: amount(total)};
  });
  const units = cents(discountValue);
  let discount: bigint;
  if (discountType === 'Porcentaje') {
    if (units > BigInt(10_000)) throw new Error('El porcentaje no puede superar 100.');
    discount = halfUp(subtotal * units, BigInt(10_000));
  } else if (discountType === 'Por Atleta') {
    discount = units * quantity;
  } else if (discountType === 'Fijo') {
    discount = units;
  } else {
    throw new Error('El tipo de descuento no es válido.');
  }
  if (discount > subtotal) throw new Error('El descuento debe estar entre cero y el subtotal.');
  const iva = halfUp((subtotal-discount) * BigInt(16), BigInt(100));
  return {lines: canonicalLines, subtotal:amount(subtotal), descuento:amount(discount), iva:amount(iva),
    total:amount(subtotal-discount+iva), discountValue:amount(units)};
}
