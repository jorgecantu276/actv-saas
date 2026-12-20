export type KitEvidence = { id: string; path: string; state: 'reserved' | 'committed' | 'rejected' | 'deleted' | 'superseded'; legal_hold?: boolean };

type PendingKitRecovery = {
  reserve: (request: string) => Promise<KitEvidence>;
  exists: (path: string) => Promise<boolean>;
  finalize: (request: string) => Promise<KitEvidence>;
  clear: (request: string) => void;
};

/** Only a returned, committed reservation establishes the server-side record. */
export async function recoverStoredKitRequest(request: string, operations: PendingKitRecovery) {
  let evidence = await operations.reserve(request);
  if (evidence.id !== request) throw new Error('La solicitud de entrega no coincide. Consulta el folio con el encargado.');
  if (evidence.state === 'reserved' && await operations.exists(evidence.path)) {
    // The photo already exists. The same authoritative transaction must still
    // check event access, eligibility and whether another station committed it.
    evidence = await operations.finalize(request);
    if (evidence.id !== request) throw new Error('La solicitud de entrega no coincide. Consulta el folio con el encargado.');
  }
  if (evidence.state === 'committed') {
    // Preserve the committed request until the operator acknowledges the result.
    return true;
  }
  if (evidence.state === 'rejected' || evidence.state === 'superseded') {
    operations.clear(request);
    throw new Error('La solicitud fue rechazada. Consulta el folio con el encargado antes de entregar el kit.');
  }
  if (evidence.state === 'deleted') operations.clear(request);
  return false;
}
