import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = JSON.parse(readFileSync(new URL('../../ops/staging-target.json', import.meta.url), 'utf8'));
const stagingRef = 'fwbvbppwixzbearrlsza';
const stagingOrigin = 'https://staging.actv.mx';
const endpoint = `https://api.supabase.com/v1/projects/${stagingRef}/config/auth`;
const required = ['ACTV_STAGING_SMTP_SENDER', 'ACTV_STAGING_SMTP_USER', 'ACTV_STAGING_SMTP_PASSWORD', 'SUPABASE_ACCESS_TOKEN'];

export function stagingEmailConfiguration(environment) {
  const missing = required.filter(key => !environment[key]?.trim());
  if (missing.length) return { missing };
  const host = environment.ACTV_STAGING_SMTP_HOST || 'smtp.gmail.com';
  const port = environment.ACTV_STAGING_SMTP_PORT || '587';
  const sender = environment.ACTV_STAGING_SMTP_SENDER.trim();
  const user = environment.ACTV_STAGING_SMTP_USER.trim();
  const senderName = environment.ACTV_STAGING_SMTP_SENDER_NAME || 'ACTV Staging';
  const workspaceAddress = /^[A-Za-z0-9._%+-]+@actv\.mx$/i;
  if (!['smtp.gmail.com', 'smtp-relay.gmail.com'].includes(host) || !['465','587'].includes(port) ||
      !workspaceAddress.test(sender) || !workspaceAddress.test(user) || /[\r\n\0]/.test(senderName) ||
      /[\r\n\0]/.test(environment.ACTV_STAGING_SMTP_PASSWORD) || /\s/.test(environment.SUPABASE_ACCESS_TOKEN)) {
    throw Error('Use an approved ACTV Workspace SMTP sender, secure port and valid credentials.');
  }
  return { missing: [], patch: { smtp_host: host, smtp_port: port, smtp_admin_email: sender,
    smtp_user: user, smtp_pass: environment.ACTV_STAGING_SMTP_PASSWORD, smtp_sender_name: senderName } };
}

export async function applyStagingEmail(environment, fetcher = fetch) {
  if (target.environment !== 'staging' || target.supabaseProjectRef !== stagingRef || target.origin !== stagingOrigin ||
      target.syntheticOnly !== true || target.productionProjectRef === stagingRef) throw Error('Staging target binding changed.');
  const { patch } = stagingEmailConfiguration(environment);
  if (!patch) throw Error('Fill the staging SMTP values before applying.');
  const headers = { Authorization: `Bearer ${environment.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' };
  const request = async (method, body) => {
    try {
      const response = await fetcher(endpoint, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw Error('request failed');
      if (method === 'PATCH') { await response.body?.cancel(); return; }
      return await response.json();
    } catch { throw Error(`Staging Auth ${method} failed. Check the target and credential; observe current settings before retrying a write.`); }
  };
  const before = await request('GET');
  if (before.site_url !== stagingOrigin || before.mailer_autoconfirm !== false) throw Error('Staging Auth origin or confirmation setting differs.');
  await request('PATCH', patch);
  const after = await request('GET');
  if (after.site_url !== before.site_url || after.mailer_autoconfirm !== before.mailer_autoconfirm ||
      Object.entries(patch).some(([key,value]) => key !== 'smtp_pass' && String(after[key]) !== value)) {
    throw Error('Staging SMTP configuration requires read-back review.');
  }
  return { stage: stagingRef, settingsVerified: true, deliveryVerified: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3 || !['--check','--apply'].includes(process.argv[2])) throw Error('Use --check or --apply (ACTV-Staging only).');
    const configuration = stagingEmailConfiguration(process.env);
    const result = process.argv[2] === '--apply' ? await applyStagingEmail(process.env)
      : { stage: stagingRef, missing: configuration.missing, ready: configuration.missing.length === 0, settingsVerified: false, deliveryVerified: false };
    console.log(JSON.stringify(result));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
