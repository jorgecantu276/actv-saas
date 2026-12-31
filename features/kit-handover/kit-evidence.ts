import { supabase } from '../../shared/supabase/client';
import { measureOperation } from '../../shared/performance';
import type { Registration } from '../event-operations/staff-types';
import { recoverStoredKitRequest, type KitEvidence } from './kit-handover-recovery';

export function kitEvidenceStatus(row: Pick<Registration, 'evidence_state' | 'foto_evidencia'>) {
  // An older roster response has no verified state; never infer availability
  // from a historical URL or the presence of an opaque reference.
  const status = row.evidence_state ?? (row.foto_evidencia ? 'historical_reference' : 'none');
  const labels = {
    confirmed: 'Foto vinculada', missing: 'Foto no localizada', ambiguous: 'Referencia duplicada',
    historical_reference: 'Referencia pendiente de revisión', none: 'Sin referencia de foto',
  } as const;
  return { status, label: labels[status], available: status === 'confirmed' };
}

async function operation(registration: string, request: string, action: string): Promise<KitEvidence> {
  const { data, error } = await supabase.functions.invoke('actv-kit-evidence', { body: { registration, request, action } });
  if (error || !data?.state) throw new Error('No se pudo confirmar la operación. Reintenta para consultar su estado.');
  return data as KitEvidence;
}

export async function handoverKit(registration: string, file: File) {
  // The identity survives closing/reopening the modal, reloads, and lost responses.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Inicia sesión antes de entregar un kit.');
  const key = `actv-kit-request:${session.user.id}:${registration}`;
  let request = localStorage.getItem(key);
  if (!request) { request = crypto.randomUUID(); localStorage.setItem(key, request); }
  let evidence = await operation(registration, request, 'reserve');
  if (evidence.id !== request) throw new Error('La solicitud de entrega no coincide. Consulta el folio con el encargado.');
  if (evidence.state === 'reserved') {
    const started = performance.now();
    const uploaded = await supabase.storage.from('evidencias_kits').upload(evidence.path, file,
      { contentType: 'image/jpeg', upsert: false });
    measureOperation('kit-upload', started, !uploaded.error, file.size);
    // A duplicate can mean a prior upload succeeded before its response was lost.
    // Finalize checks the real object and registration atomically. Never compensate
    // an unknown finalization by deleting an object that may already be committed.
    if (uploaded.error && !['409', 'Duplicate'].includes(String(uploaded.error.statusCode ?? uploaded.error.name))) {
      evidence = await operation(registration, request, 'status');
      if (evidence.state !== 'committed') throw new Error('Carga pendiente de confirmación. Reintenta con la misma inscripción.');
    } else evidence = await operation(registration, request, 'finalize');
  }
  if (evidence.id !== request) throw new Error('La solicitud de entrega no coincide. Consulta el folio con el encargado.');
  if (evidence.state !== 'committed') {
    if (['rejected', 'superseded', 'deleted'].includes(evidence.state) && localStorage.getItem(key) === request) localStorage.removeItem(key);
    throw new Error('El folio cambió de estado. Consulta la inscripción antes de entregar el kit.');
  }
  return request;
}

export async function evidenceBlob(registration: string) {
  const evidence = await operation(registration, '', 'view');
  const { data, error } = await supabase.storage.from('evidencias_kits').download(evidence.path);
  if (error || !data) throw new Error('Evidencia no disponible para tu acceso actual.');
  return URL.createObjectURL(data);
}

export function evidenceReference(registration: string) { return operation(registration, '', 'view'); }

export function hasPendingKitHandover(userId: string, registration: string) {
  try { return Boolean(localStorage.getItem(`actv-kit-request:${userId}:${registration}`)); }
  catch { return false; }
}

export async function recoverKitHandover(registration: string) {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session) throw new Error('Inicia sesión antes de consultar una entrega.');
  const key = `actv-kit-request:${session.user.id}:${registration}`;
  const request = localStorage.getItem(key);
  if (!request) return null;
  // Reserve is idempotent even when the original reserve response was lost before
  // its transaction began; a status-only lookup could otherwise strand the key.
  const committed = await recoverStoredKitRequest(request, {
    reserve: identity => operation(registration, identity, 'reserve'),
    // HEAD reads only existence using current Storage authorization; no photo
    // is downloaded. The SDK rejects uncertain non-missing responses.
    exists: async path => (await supabase.storage.from('evidencias_kits').exists(path)).data,
    finalize: identity => operation(registration, identity, 'finalize'),
    clear: identity => { if (localStorage.getItem(key) === identity) localStorage.removeItem(key); },
  });
  return committed ? request : null;
}

/** Only acknowledge the exact server-confirmed attempt shown to this operator. */
export function acknowledgeKitHandover(userId: string, registration: string, request: string) {
  const key = `actv-kit-request:${userId}:${registration}`;
  if (localStorage.getItem(key) === request) localStorage.removeItem(key);
}
