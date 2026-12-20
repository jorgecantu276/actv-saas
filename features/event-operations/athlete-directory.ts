import type { Athlete } from './staff-types';
import { supabase } from '../../shared/supabase/client';

export const athleteDirectorySorts = [
  { value: 'nombre_asc', label: 'Nombre (A - Z)' },
  { value: 'nombre_desc', label: 'Nombre (Z - A)' },
  { value: 'recientes', label: 'Registro más reciente' },
] as const;

export type AthleteDirectoryFilters = {
  query: string;
  club: string;
  sort: (typeof athleteDirectorySorts)[number]['value'];
};

export type AthleteDirectoryPage = { rows: Athlete[]; total: number };

export async function loadAthleteDirectoryPage(filters: AthleteDirectoryFilters, offset: number, limit: number, signal: AbortSignal): Promise<AthleteDirectoryPage> {
  const { data, error } = await supabase.rpc('actv_operations_athletes_page', {
    p_query: filters.query, p_club: filters.club, p_sort: filters.sort, p_offset: offset, p_limit: limit,
  }).abortSignal(signal);
  if (error) throw new Error(error.message);
  if (!data || !Array.isArray(data.rows) || !Number.isSafeInteger(data.total) || data.total < 0) {
    throw new Error('No se pudo confirmar la página del padrón.');
  }
  return data as AthleteDirectoryPage;
}
