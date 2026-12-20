import { supabase } from '../../shared/supabase/client';

type ExportRequest = { p_query: string; p_sort?: string } & (
  { p_kind: 'athletes'; p_club: string } |
  { p_kind: 'clubs' } |
  { p_kind: 'roster'; p_event_id: string; p_filter?: string }
);

/** One server-authorized database snapshot, verified before generating the file. */
export async function readExportSnapshot<T extends { id: string | number }>(request: ExportRequest, signal: AbortSignal): Promise<T[]> {
  signal.throwIfAborted();
  const { data, error } = await supabase.rpc('actv_operations_export', request).abortSignal(signal);
  signal.throwIfAborted();
  if (error) throw new Error(error.message);
  if (!data || !Number.isSafeInteger(data.total) || data.total < 0 || !Array.isArray(data.rows) || data.rows.length !== data.total) {
    throw new Error('No se confirmó el contenido de la exportación.');
  }
  const ids = new Set<string | number>();
  for (const row of data.rows) {
    if (row?.id == null || ids.has(row.id)) throw new Error('No se confirmó la identidad de todos los registros de la exportación.');
    ids.add(row.id);
  }
  return data.rows as T[];
}

/** Keep untrusted text literal when opened in a spreadsheet. */
export function spreadsheetCell(value: unknown): string {
  const text = String(value ?? '');
  return /^\s*[=+@-]/.test(text) ? "'" + text : text;
}
