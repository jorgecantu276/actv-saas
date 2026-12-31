import type { Athlete } from './staff-types';
import { supabase } from '../../shared/supabase/client';

const phoneText = /^\+?[0-9(). -]+$/;

export function staffPhone(country: string, input: string): string | null {
  if (!['+52', '+1'].includes(country) || !phoneText.test(input.trim())) return null;
  const text = input.trim();
  const digits = text.replace(/\D/g, '');
  const prefix = country.slice(1);
  if (!text.startsWith('+') && digits.length === 10) return country + digits;
  if (digits.length === 10 + prefix.length && digits.startsWith(prefix)) return '+' + digits;
  return null;
}

export function staffPhoneEntry(input: string): { country: string; national: string } | null {
  if (!phoneText.test(input.trim())) return null;
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10 && !input.trim().startsWith('+')) return { country: '+52', national: digits };
  if (digits.length === 12 && digits.startsWith('52')) return { country: '+52', national: digits.slice(2) };
  if (digits.length === 11 && digits.startsWith('1')) return { country: '+1', national: digits.slice(1) };
  return null;
}

const spanishAccents: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ü: 'u', ñ: 'n' };
function nameKey(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/[áéíóúüñ]/g, letter => spanishAccents[letter]);
}

function contactKey(value: string | null | undefined) {
  if (!value || !phoneText.test(value.trim())) return null;
  const digits = value.replace(/\D/g, '');
  if (/^(52\d{10}|1\d{10})$/.test(digits)) return '+' + digits;
  if (/^\d{10}$/.test(digits) && !value.trim().startsWith('+')) return '+52' + digits;
  return null;
}

export function sameAthleteName(a: Pick<Athlete, 'nombre' | 'apellido'>, b: Pick<Athlete, 'nombre' | 'apellido'>) {
  return nameKey(a.nombre) === nameKey(b.nombre) && nameKey(a.apellido) === nameKey(b.apellido);
}

export type IntakeIdentity = { nombre: string; apellido: string; telefono: string; fecha_nacimiento: string };
export type IntakeMatch = { athlete: Athlete; sameName: boolean; exact: boolean };
export type IntakeReview = { key: string; candidates: IntakeMatch[]; nameContactWarning: boolean };

export function intakeIdentityKey(identity: IntakeIdentity) {
  return JSON.stringify([nameKey(identity.nombre),nameKey(identity.apellido),identity.telefono,identity.fecha_nacimiento]);
}

export async function reviewStaffAthlete(identity: IntakeIdentity): Promise<IntakeReview> {
  const key = intakeIdentityKey(identity);
  const national = identity.telefono.slice(-10);
  const duplicate = await supabase.rpc('actv_operations_athlete_duplicate', {
    p_name: identity.nombre.trim(), p_surname: identity.apellido.trim(), p_phone_last4: national.slice(-4),
  });
  if (duplicate.error) throw new Error('No pudimos verificar si la ficha existe. Vuelve a intentar.');
  const candidates: IntakeMatch[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await supabase.rpc('actv_operations_athletes', {
      p_query: national, p_offset: offset, p_limit: 100,
    });
    if (error || !data || !Array.isArray(data.rows)) throw new Error('No pudimos consultar las fichas con este teléfono. Vuelve a intentar.');
    const total = Number(data.total);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('No pudimos comprobar todas las fichas. Vuelve a intentar.');
    const rows = data.rows as Athlete[];
    for (const athlete of rows) {
      const storedContact = contactKey(athlete.telefono);
      // A scoped match is a suggestion only. Never infer identity from a masked number.
      const masked = athlete.telefono === '•••• ' + national.slice(-4);
      if (!masked && storedContact?.slice(-10) !== national) continue;
      const sameName = sameAthleteName(athlete, identity);
      const exact = sameName && storedContact === identity.telefono && Boolean(identity.fecha_nacimiento) &&
        athlete.fecha_nacimiento === identity.fecha_nacimiento;
      candidates.push({ athlete, sameName, exact });
    }
    if (rows.length < 100 || offset + rows.length >= total) break;
  }
  return { key, candidates, nameContactWarning: duplicate.data === true };
}

export function needsIntakeReview(review: IntakeReview) {
  return review.nameContactWarning || review.candidates.length > 0;
}
