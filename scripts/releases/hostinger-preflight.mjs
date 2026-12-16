import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTarget } from './contract.mjs';
import { parseAppEnvironment, validateAppEnvironment, verifyAppCredentials } from './hostinger.mjs';

export function checkStagingHostingAccess(target, {
  executable = 'hostinger', environment = process.env, runCommand = execFileSync,
} = {}) {
  validateTarget(target);
  if (target.environment !== 'staging') throw Error('Hosting access check requires the reviewed staging target');
  if (!environment.HOSTINGER_API_TOKEN?.trim()) throw Error('Set HOSTINGER_API_TOKEN in the actv-staging GitHub environment');

  const domain = new URL(target.origin).hostname;
  let inventory;
  try {
    const args = ['hosting', 'nodejs', 'list-builds', domain, '--per-page', '1', '--format', 'json', '--no-input'];
    inventory = JSON.parse(runCommand(executable, args, {
      env: environment, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, windowsHide: true,
    }));
  } catch {
    // Provider errors can include request or credential details.
    throw Error('Cannot read the staging Hostinger build inventory. Verify the GitHub staging credential and site access.');
  }
  if (!Array.isArray(inventory?.data)) throw Error('Hostinger returned an unexpected staging build inventory');
}

export async function preflightStagingDeployment(target, {
  environment = process.env, runCommand = execFileSync, fetcher = fetch,
} = {}) {
  const { ACTV_APP_ENV_JSON: encodedConfiguration, ...hostingEnvironment } = environment;
  checkStagingHostingAccess(target, { environment: hostingEnvironment, runCommand });
  const appEnvironment = validateAppEnvironment(parseAppEnvironment(encodedConfiguration), target);
  await verifyAppCredentials(appEnvironment, fetcher);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('Expected the reviewed staging target JSON path');
    const target = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    await preflightStagingDeployment(target);
    console.log('Staging build inventory, application configuration and Supabase Auth access verified');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
