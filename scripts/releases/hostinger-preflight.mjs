import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, identityFor, validateTarget } from './contract.mjs';
import { parseAppEnvironment, readHostingPlan, verifyAppEnvironment, stagingApplicationOverrides, hostingEnvironmentOnly } from './hostinger.mjs';
import { verifyPayload } from './payload.mjs';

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
    throw Error('Cannot read the staging Hostinger build inventory. Verify the GitHub staging credential and site access.');
  }
  if (!Array.isArray(inventory?.data)) throw Error('Hostinger returned an unexpected staging build inventory');
}

export function preflightHostingPackage(packageDirectory, target, options = {}) {
  validateTarget(target);
  if (target.environment !== 'staging') throw Error('Package preflight requires the reviewed staging target');
  const manifest = JSON.parse(readFileSync(join(packageDirectory, 'release-manifest.json'), 'utf8'));
  const receipt = JSON.parse(readFileSync(join(packageDirectory, 'package-receipt.json'), 'utf8'));
  if (digest(manifest.target) !== digest(target) || receipt.manifestSha256 !== digest(manifest) ||
      digest(receipt.identity) !== digest(identityFor(manifest))) throw Error('Preflight package does not match the reviewed staging target');
  verifyPayload(join(packageDirectory, 'source'), manifest);
  return readHostingPlan(packageDirectory, manifest, options);
}

export async function preflightStagingDeployment(target, {
  environment = process.env, runCommand = execFileSync, fetcher = fetch,
} = {}) {
  checkStagingHostingAccess(target, { environment: hostingEnvironmentOnly(environment), runCommand });
  await verifyAppEnvironment(parseAppEnvironment(environment.ACTV_APP_ENV_JSON, stagingApplicationOverrides(environment, target)), target, fetcher);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw Error('Expected the reviewed staging target JSON path and prepared package directory');
    const target = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    await preflightStagingDeployment(target);
    const plan = preflightHostingPackage(resolve(process.argv[3]), target);
    console.log(JSON.stringify({ status: 'staging_preflight_passed', plan }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
