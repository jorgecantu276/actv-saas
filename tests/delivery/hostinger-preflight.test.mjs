import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkStagingHostingAccess } from '../../scripts/releases/hostinger-preflight.mjs';

const targetConfig = name => JSON.parse(readFileSync(new URL('../../ops/' + name + '-target.json', import.meta.url), 'utf8'));
const staging = targetConfig('staging');
const production = targetConfig('production');

test('staging hosting preflight uses only the reviewed build inventory and omits provider errors', () => {
  const environment = { HOSTINGER_API_TOKEN: 'synthetic-credential' };
  let calls = 0;
  const runCommand = (executable, args, options) => {
    calls++;
    assert.equal(executable, 'hostinger');
    assert.deepEqual(args, ['hosting', 'nodejs', 'list-builds', 'staging-pdv.actv.mx',
      '--per-page', '1', '--format', 'json', '--no-input']);
    assert.equal(options.env, environment);
    return '{"data":[]}';
  };
  assert.throws(() => checkStagingHostingAccess(production, { environment, runCommand }), /reviewed staging target/);
  assert.throws(() => checkStagingHostingAccess(staging, { environment: {}, runCommand }), /actv-staging/);
  assert.equal(calls, 0);
  checkStagingHostingAccess(staging, { environment, runCommand });
  assert.equal(calls, 1);
  assert.throws(() => checkStagingHostingAccess(staging, { environment, runCommand: () => '{}' }), /unexpected staging build inventory/);
  assert.throws(() => checkStagingHostingAccess(staging, {
    environment, runCommand: () => { throw Error('private provider response'); },
  }), { message: 'Cannot read the staging Hostinger build inventory. Verify the GitHub staging credential and site access.' });
});
