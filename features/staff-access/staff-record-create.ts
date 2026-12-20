import { supabase } from '../../shared/supabase/client';

type StaffTable = 'atletas' | 'clientes' | 'servicios' | 'cotizaciones';
type Payload = Record<string, unknown>;

export type StaffCreation = { id: string; fingerprint: string; actor?: string };

async function fingerprintFor(payload: Payload): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const hash = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function readAttempt(key: string): StaffCreation | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as StaffCreation | null;
    return value && /^[a-f0-9-]{36}$/.test(value.id) && /^[0-9a-f]{64}$/.test(value.fingerprint) ? value : null;
  } catch { return null; }
}

function saveAttempt(key: string, attempt: StaffCreation) {
  try { sessionStorage.setItem(key, JSON.stringify(attempt)); } catch { /* Memory retry remains available. */ }
}

function clearAttempt(key: string, id: string) {
  try { if (readAttempt(key)?.id === id) sessionStorage.removeItem(key); } catch { /* Memory retry remains available. */ }
}

/** Discover stored retry identities without discarding acknowledgements on navigation. */
export async function hasPendingStaffCreation(tables: StaffTable[]): Promise<boolean> {
  try {
    const { data, error } = await supabase.auth.getSession();
    const actor = data.session?.user.id;
    if (error || !actor) return false;
    return tables.some(table => readAttempt(`actv-staff-create:${actor}:${table}`) !== null);
  } catch { return false; }
}

/** Look up a prior attempt without making a second insert or discarding uncertainty. */
export async function recoverStaffCreation(
  table: StaffTable,
  operation: { current: StaffCreation | null },
): Promise<'none' | 'saved' | 'pending'> {
  try {
    const { data, error } = await supabase.auth.getSession();
    const actor = data.session?.user.id;
    if (error || !actor) return 'pending';
    const key = `actv-staff-create:${actor}:${table}`;
    const memory = operation.current?.actor === actor ? operation.current : null;
    const pending = readAttempt(key) ?? memory;
    if (!pending) return 'none';
    const recovered = await supabase.from(table).select('id').eq('id', pending.id).maybeSingle();
    if (recovered.error || recovered.data?.id !== pending.id) return 'pending';
    clearAttempt(key, pending.id);
    if (operation.current?.id === pending.id) operation.current = null;
    return 'saved';
  } catch { return 'pending'; }
}

/** Preserve the original UUID across a same-tab refresh without storing contact data or quote contents. */
export async function createStaffRecord<T>(
  table: StaffTable,
  operation: { current: StaffCreation | null },
  payload: Payload,
  olderPayload?: Payload,
  beforeNewAttempt?: () => Promise<string | null>,
): Promise<{ data: T | null; error: string | null }> {
  try {
    const { data, error: sessionError } = await supabase.auth.getSession();
    const actor = data.session?.user.id;
    if (sessionError || !actor) return { data: null, error: 'Vuelve a iniciar sesión antes de guardar.' };
    const key = `actv-staff-create:${actor}:${table}`;
    const fingerprint = await fingerprintFor(payload);
    const stored = readAttempt(key);
    const memory = operation.current?.actor === actor ? operation.current : null;
    const pending = stored ?? memory;
    if (pending && pending.fingerprint !== fingerprint) {
      const recovered = await supabase.from(table).select('id').eq('id', pending.id).maybeSingle();
      if (recovered.data?.id === pending.id && !recovered.error) {
        clearAttempt(key, pending.id);
        operation.current = null;
        return { data: null, error: 'El registro anterior ya se guardó. Actualiza el directorio o catálogo antes de preparar otro.' };
      }
      operation.current = pending;
      return { data: null, error: 'Hay un guardado pendiente de confirmar. Vuelve a introducir los mismos datos para recuperar ese intento.' };
    }
    if (!pending && beforeNewAttempt) {
      const reason = await beforeNewAttempt();
      if (reason) return { data: null, error: reason };
    }
    const current = pending ?? { id: crypto.randomUUID(), fingerprint, actor };
    operation.current = current;
    saveAttempt(key, current);
    let { data: inserted, error } = await supabase.from(table).insert([{ id: current.id, ...payload }]).select().single();
    if (olderPayload && error?.code === 'PGRST204') {
      ({ data: inserted, error } = await supabase.from(table).insert([{ id: current.id, ...olderPayload }]).select().single());
    }
    if (inserted && !error) {
      clearAttempt(key, current.id);
      operation.current = null;
      return { data: inserted as T, error: null };
    }
    const recovered = await supabase.from(table).select('*').eq('id', current.id).maybeSingle();
    if (recovered.data?.id === current.id && !recovered.error) {
      clearAttempt(key, current.id);
      operation.current = null;
      return { data: recovered.data as T, error: null };
    }
    if (error?.code && /^(22|23|42501|PGRST204)/.test(error.code) && !recovered.error) {
      clearAttempt(key, current.id);
      operation.current = null;
      return { data: null, error: table === 'atletas' && error.code === '23505'
        ? 'El atleta ya existe con esos datos. Búscalo en el padrón.'
        : 'El registro fue rechazado. Revisa los campos y vuelve a intentar.' };
    }
  } catch { /* Keep a pending identity for retry after an uncertain network response. */ }
  return { data: null, error: 'No se pudo confirmar el guardado. Reintenta con los mismos datos para recuperar el registro.' };
}
