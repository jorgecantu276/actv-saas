const raceDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const racePriceLimits = { min: 0.01, max: 999999.99, onlineMin: 10 } as const;
export const raceSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function raceDateBounds(now = new Date()) {
  const min = raceDateFormat.format(now);
  const max = new Date(min + 'T00:00:00Z');
  max.setUTCDate(max.getUTCDate() + 3650);
  return { min, max: max.toISOString().slice(0, 10) };
}

export function raceSlug(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 80).replace(/-$/, '');
}

export type RaceConfiguration = {
  name: string;
  date: string;
  distance: string;
  capacity: number;
  price: number;
  package_name: string;
  price2?: number | null;
  package_name2?: string | null;
  slug: string;
  mode: string;
  online_enabled: boolean;
  folio_start: number;
};

function validPrice(value: number) {
  return Number.isFinite(value) && value >= racePriceLimits.min && value <= racePriceLimits.max
    && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
}

/** Mirror the event-save RPC's input limits. The server still checks authority,
 * existing sale obligations, capacity, provider readiness and unique links. */
export function raceConfigurationError(values: RaceConfiguration, creating: boolean) {
  const name = values.name.trim();
  if (name.length < 3 || name.length > 100) return 'Escribe un nombre de carrera de 3 a 100 caracteres.';
  const date = new Date(values.date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== values.date) {
    return 'Selecciona una fecha válida.';
  }
  const bounds = raceDateBounds();
  if (creating && (values.date < bounds.min || values.date > bounds.max)) return 'Selecciona una fecha entre hoy y los próximos diez años.';
  if (!values.distance.trim() || values.distance.length > 45) return 'Escribe una distancia de hasta 45 caracteres.';
  if (!Number.isInteger(values.capacity) || values.capacity < 1 || values.capacity > 20000) return 'El cupo debe estar entre 1 y 20,000 personas.';
  if (!validPrice(values.price) || !values.package_name.trim() || values.package_name.length > 100) return 'Indica un paquete y un precio válido de $0.01 a $999,999.99 MXN.';
  if (values.price2 != null && (!validPrice(values.price2) || !values.package_name2?.trim() || values.package_name2.length > 100)) {
    return 'Completa el nombre y precio del segundo paquete.';
  }
  if (values.online_enabled && (values.price < racePriceLimits.onlineMin || (values.price2 != null && values.price2 < racePriceLimits.onlineMin))) {
    return 'Para inscripciones en línea, los precios deben ser de al menos $10 MXN.';
  }
  const slug = values.slug.trim();
  if (slug && (slug.length < 2 || slug.length > 80 || !raceSlugPattern.test(slug) || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(slug))) {
    return 'Usa de 2 a 80 caracteres en la dirección, con letras minúsculas, números y guiones.';
  }
  if (values.mode !== 'test' && values.mode !== 'live') return 'Selecciona el entorno de cobro.';
  if (creating && (!Number.isInteger(values.folio_start) || values.folio_start < 1 || values.folio_start > 99999999)) return 'El primer folio debe estar entre 1 y 99,999,999.';
  return null;
}
