import type { PackageNumber, Race } from '../../_pagos/api';
import { participantFields, type ParticipantData, type ParticipantField } from '../../../lib/registration-contract.ts';

export type ParticipantForm = ParticipantData & {
  rowId: string;
  package: PackageNumber | '';
  noticeAccepted: boolean;
  waiverAccepted: boolean;
};

export type FieldIssue = { target: string; message: string; participantId?: string };

export const emailId = 'checkout-buyer-email';
export const shirtSizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const baseFields: ParticipantField[] = ['nombre', 'apellido', 'telefono', 'telefono_emergencia'];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function createParticipant(options: Race['options']): ParticipantForm {
  return {
    rowId: crypto.randomUUID(),
    package: options.length === 1 ? options[0].id : '',
    noticeAccepted: false,
    waiverAccepted: false,
  };
}

export function initialParticipants(race: Race) {
  return race.options.length ? Array.from({ length: race.onlineRelaySize ?? 1 }, () => createParticipant(race.options)) : [];
}

const draftLifetime = 20 * 60 * 1000;

export function restoreCheckoutDraft(key: string, race: Race) {
  try {
    const saved = sessionStorage.getItem(key);
    if (!saved) return null;
    const { savedAt, eventId, buyerEmail, rows, packages, onlineRelaySize } = JSON.parse(saved);
    if (eventId !== race.id || !Number.isFinite(savedAt) || savedAt > Date.now() || Date.now() - savedAt >= draftLifetime ||
      (onlineRelaySize ?? null) !== (race.onlineRelaySize ?? null) || (race.onlineRelaySize != null && rows?.length !== race.onlineRelaySize) ||
      typeof buyerEmail !== 'string' || !Array.isArray(rows) || rows.length < 1 || rows.length > 20 || !Array.isArray(packages)) {
      sessionStorage.removeItem(key);
      return null;
    }
    const participants = rows.map(row => {
      const updated = createParticipant(race.options);
      if (!row || typeof row !== 'object') return updated;
      for (const [field, , , length] of draftFields(race)) {
        if (typeof row[field] === 'string') updated[field] = row[field].slice(0, length);
      }
      if (race.options.length > 1) {
        const saved = packages.find(pkg => pkg?.id === row.package);
        const current = race.options.find(pkg => pkg.id === row.package);
        if (saved && current && saved.amountMinor === current.amountMinor && saved.currency === current.currency &&
          saved.name === current.name) updated.package = current.id;
      }
      return updated;
    });
    return { buyerEmail: buyerEmail.slice(0, 250), participants };
  } catch { return null; }
}

export function saveCheckoutDraft(key: string, race: Race, buyerEmail: string, participants: ParticipantForm[]) {
  const rows = participants.map(row => {
    const fields = Object.fromEntries(draftFields(race).map(([key]) => [key, row[key]]));
    return { ...fields, package: row.package };
  });
  try { sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), eventId: race.id, buyerEmail, rows, packages: race.options, onlineRelaySize: race.onlineRelaySize ?? null })); }
  catch { /* The in-memory form remains usable when browser storage is disabled. */ }
}

export function clearCheckoutDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* The browser has no usable draft store. */ }
}

export function participantInputId(rowId: string, field: string) {
  return `participant-${rowId}-${field}`;
}

export function editableFields(race: Race) {
  return participantFields.filter(([key]) => key !== 'talla_playera' &&
    (baseFields.includes(key) || race.registrationPolicy?.required_fields.includes(key)));
}

function draftFields(race: Race) {
  return participantFields.filter(([key]) => key === 'talla_playera' ||
    baseFields.includes(key) || race.registrationPolicy?.required_fields.includes(key));
}

export function participantName(participant: ParticipantForm) {
  return [participant.nombre?.trim(), participant.apellido?.trim()].filter(Boolean).join(' ');
}

export function normalizedBirthDate(input: string | null | undefined) {
  if (!input) return undefined;
  const value = input.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const local = /^(\d{1,2})[/.\s-](\d{1,2})[/.\s-](\d{4})$/.exec(value) ||
    /^(\d{2})(\d{2})(\d{4})$/.exec(value);
  const date = iso?.[0] || (local
    ? `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}`
    : '');
  if (!date || date.startsWith('0000')) return undefined;
  const timestamp = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(timestamp.getTime()) || timestamp.toISOString().slice(0, 10) !== date) return undefined;
  return date <= new Date().toISOString().slice(0, 10) ? date : undefined;
}

export function validateBuyer(email: string): FieldIssue[] {
  return email.trim().length <= 250 && emailPattern.test(email.trim())
    ? []
    : [{ target: emailId, message: 'Escribe un correo de contacto válido.' }];
}

export function validateParticipant(participant: ParticipantForm, race: Race): FieldIssue[] {
  const issues: FieldIssue[] = [];
  function add(field: string, message: string) {
    issues.push({ target: participantInputId(participant.rowId, field), message, participantId: participant.rowId });
  }
  for (const [key, label, type, maximum] of editableFields(race)) {
    const value = participant[key]?.trim() ?? '';
    if (type === 'date') {
      if (!normalizedBirthDate(value)) add(key, 'Escribe una fecha de nacimiento válida en formato DD/MM/AAAA.');
    } else if (type === 'email') {
      if (value.length > maximum || !emailPattern.test(value)) add(key, 'Escribe un correo válido para este participante.');
    } else if (type === 'tel') {
      if (value.length < 7 || value.length > maximum) add(key, `Escribe un ${label.toLowerCase()} con 7 a ${maximum} caracteres.`);
    } else if (!value || value.length > maximum) {
      add(key, `Completa este campo: ${label.toLowerCase()}.`);
    }
  }
  if (!race.options.some(option => option.id === participant.package)) add('package', 'Elige un paquete.');
  if (!shirtSizes.includes(participant.talla_playera ?? '')) add('talla_playera', 'Elige una talla de playera.');
  if (race.registrationPolicy?.notice_version && !participant.noticeAccepted) add('notice', 'Acepta el aviso de privacidad.');
  if (race.registrationPolicy?.waiver_version && !participant.waiverAccepted) add('waiver', 'Acepta las condiciones de participación.');
  return issues;
}
