import { supabase } from './supabase';

type StaffTable = 'atletas' | 'clientes' | 'servicios' | 'cotizaciones';
type Payload = Record<string, unknown>;

export type StaffCreation = { id: string; fingerprint: string };

/** Reconcile a lost insert response by the same UUID. Never overwrite an existing row. */
export async function createStaffRecord<T>(
  table: StaffTable,
  operation: { current: StaffCreation | null },
  payload: Payload,
  olderPayload?: Payload,
): Promise<{ data: T | null; error: string | null }> {
  const fingerprint = JSON.stringify(payload);
  if (operation.current && operation.current.fingerprint !== fingerprint) {
    return { data: null, error: 'Hay un guardado pendiente de confirmar. Vuelve a los datos que enviaste para recuperar ese intento.' };
  }
  const current = operation.current ?? { id: crypto.randomUUID(), fingerprint };
  operation.current = current;
  let { data, error } = await supabase.from(table).insert([{ id: current.id, ...payload }]).select().single();
  if (olderPayload && error?.code === 'PGRST204') {
    ({ data, error } = await supabase.from(table).insert([{ id: current.id, ...olderPayload }]).select().single());
  }
  if (data && !error) {
    operation.current = null;
    return { data: data as T, error: null };
  }
  const recovered = await supabase.from(table).select('*').eq('id', current.id).maybeSingle();
  if (recovered.data?.id === current.id && !recovered.error) {
    operation.current = null;
    return { data: recovered.data as T, error: null };
  }
  if (error?.code && /^(22|23|42501|PGRST204)/.test(error.code) && !recovered.error) {
    operation.current = null;
    return { data: null, error: table === 'atletas' && error.code === '23505'
      ? 'El atleta ya existe con esos datos. Búscalo en el padrón.'
      : 'El registro fue rechazado. Revisa los campos y vuelve a intentar.' };
  }
  return { data: null, error: 'No se pudo confirmar el guardado. Reintenta con los mismos datos para recuperar el registro.' };
}
