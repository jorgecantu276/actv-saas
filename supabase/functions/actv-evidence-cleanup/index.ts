import { db, env, handler, HttpError, liveMode, rpc } from '../_shared/http.ts';
import { cleanupEvidence, type EvidenceClaim, sameSecret } from '../_shared/kit-handover/evidence-cleanup.ts';

export const evidenceCleanupHandler = handler('actv-evidence-cleanup', async (request) => {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!sameSecret(token, env('ACTV_EVIDENCE_CLEANUP_SECRET'))) throw new HttpError(401, 'cleanup_authorization_required');
  const mode = liveMode();
  const recordHealth = (healthy: boolean) => rpc('actv_record_worker_health', {
    p_live_mode: mode, p_worker: 'kit_evidence_cleanup', p_healthy: healthy,
  });
  try {
    const result = await cleanupEvidence({
      claim: () => rpc<EvidenceClaim | null>('actv_evidence_claim_cleanup', {}),
      remove: async (path) => {
        const { error } = await db().storage.from('evidencias_kits').remove([path]);
        return !error;
      },
      finish: (claim, error) => rpc<void>('actv_evidence_finish_cleanup', {
        p_evidence: claim.id, p_lease: claim.lease, p_error: error,
      }),
    });
    await recordHealth(result.failed === 0);
    return result;
  } catch (error) {
    try { await recordHealth(false); }
    catch { console.error(JSON.stringify({ component: 'actv-evidence-cleanup', code: 'worker_health_write_failed' })); }
    throw error;
  }
});
if (import.meta.main) Deno.serve(evidenceCleanupHandler);
