const currencyFormatter = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const formatMoney = (amount: number) => currencyFormatter.format(amount / 100);

export function centavos(value: string): number | null {
  const valid = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!valid) return null;
  return Number(valid[1]) * 100 + Number((valid[2] ?? '').padEnd(2, '0'));
}

export const maxCash = 100_000_000;

export const notes = [20, 50, 100, 200, 500, 1000].map(pesos => pesos * 100);
export const coins = [50, 100, 200, 500, 1000, 2000];

export function cashDifference(counted: number, expected: number) {
  const delta = counted - expected;
  if (delta === 0) return 'Caja cuadrada';
  return (delta < 0 ? 'Faltan ' : 'Sobran ') + formatMoney(Math.abs(delta));
}

export function tenderOptions(total: number) {
  const options = new Set<number>();
  for (const unit of notes) {
    const rounded = Math.ceil(total / unit) * unit;
    if (rounded > total && rounded <= maxCash) options.add(rounded);
    if (unit > total) options.add(unit);
  }
  return [...options].sort((a, b) => a - b).slice(0, 3);
}

export function addCash(value: string, unit: number) {
  const current = value === '' ? 0 : centavos(value);
  if (current === null || current + unit > maxCash) return null;
  return ((current + unit) / 100).toFixed(2);
}
