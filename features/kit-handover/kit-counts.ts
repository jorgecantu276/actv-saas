type KitItem = {
  paquete_comprado?: string | null;
  atletas?: { talla_playera?: string | null } | null;
  kit_entregado?: boolean | null;
  kit_pickup_allowed?: boolean | null;
};

type KitRow = {
  packageName: string;
  size: string;
  authorized: number;
  review: number;
};

export function countOutstandingKits(records: KitItem[]) {
  const byPackage = new Map<string, Map<string, KitRow>>();
  let authorized = 0;
  let review = 0;
  for (const item of records) {
    if (item.kit_entregado === true) continue;
    const packageName = item.paquete_comprado?.trim() || 'Sin paquete';
    const size = item.atletas?.talla_playera?.trim().toUpperCase() || 'Sin talla';
    const sizes = byPackage.get(packageName) ?? new Map<string, KitRow>();
    const row = sizes.get(size) ?? { packageName, size, authorized: 0, review: 0 };
    if (item.kit_pickup_allowed === true) {
      row.authorized++;
      authorized++;
    } else {
      row.review++;
      review++;
    }
    sizes.set(size, row);
    byPackage.set(packageName, sizes);
  }
  const rows = Array.from(byPackage.values()).flatMap(sizes => [...sizes.values()]);
  const sizeOrder = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
  const rank = (size: string) => sizeOrder.includes(size) ? sizeOrder.indexOf(size) : sizeOrder.length;
  rows.sort((a, b) => a.packageName.localeCompare(b.packageName, 'es-MX', { numeric: true })
    || rank(a.size) - rank(b.size) || a.size.localeCompare(b.size, 'es-MX', { numeric: true }));
  return { rows, authorized, review };
}
