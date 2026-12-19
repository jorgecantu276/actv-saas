import 'server-only';
import { createClient } from '@supabase/supabase-js';
import type { PublishedPrivacyPolicy } from './privacy-policy';

export function privacyPublicClient() {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}) : null;
}

function isPublishedPolicy(value: unknown): value is PublishedPrivacyPolicy {
  if (!value || typeof value !== 'object') return false;
  const policy = value as PublishedPrivacyPolicy;
  return Number.isSafeInteger(policy.revision) && policy.revision > 0
    && typeof policy.controller_name === 'string' && policy.controller_name.trim().length >= 2
    && typeof policy.domicile === 'string' && policy.domicile.trim().length >= 5
    && typeof policy.notice_text === 'string' && policy.notice_text.trim().length >= 10
    && typeof policy.arco_email === 'string' && /^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(policy.arco_email)
    && typeof policy.published_at === 'string' && Number.isFinite(Date.parse(policy.published_at));
}

export async function loadPrivacyPolicy(): Promise<{ policy: PublishedPrivacyPolicy | null; unavailable: boolean }> {
  const db=privacyPublicClient();
  if(!db)return {policy:null,unavailable:true};
  try {
    const {data,error}=await db.rpc('actv_public_privacy_policy').abortSignal(AbortSignal.timeout(3000));
    if (error || (data !== null && !isPublishedPolicy(data))) return {policy:null,unavailable:true};
    return {policy:data,unavailable:false};
  } catch {
    return {policy:null,unavailable:true};
  }
}

export async function publicCaptureAllowed(): Promise<boolean> {
  const db=privacyPublicClient();
  if(!db)return false;
  try {
    const {data,error}=await db.rpc('actv_public_capture_status').abortSignal(AbortSignal.timeout(3000));
    // A mismatched deployment mode is not a reason to collect data.
    const sandbox=process.env.ACTV_PUBLIC_RACE_MODE!=='live';
    return !error && data?.sandbox_enabled===sandbox && data?.allowed===true;
  } catch {
    return false;
  }
}
