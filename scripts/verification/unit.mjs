import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const features = readdirSync(join(root, 'features'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name);
const edgeSuites = {
  registration: ['_shared/registration'],
  payments: ['_shared/payments', 'actv-admin-payments', 'actv-stripe-reconcile'],
  'kit-handover': ['_shared/kit-handover'],
  'organizer-portal': ['actv-organizer-connect', 'actv-mercadopago-connect'],
};
const args = process.argv.slice(2);
const tasks = [];
if (args.length === 0) {
  tasks.push(['--test', 'tests/**/*.test.mjs']);
} else {
  const [flag, feature] = args;
  if (flag !== '--feature' || args.length !== 2 || !features.includes(feature)) {
    throw Error('Choose one feature: ' + features.join(', '));
  }
  const tests = join(root, 'tests', feature);
  if (existsSync(tests) && readdirSync(tests, { recursive: true }).some(name => String(name).endsWith('.test.mjs'))) {
    tasks.push(['--test', 'tests/' + feature + '/**/*.test.mjs']);
  }
  if (edgeSuites[feature]) {
    tasks.push(['node_modules/deno/bin.cjs', 'test', '--allow-env', '--config', 'supabase/functions/deno.json',
      ...edgeSuites[feature].map(path => 'supabase/functions/' + path)]);
  }
  if (!tasks.length) throw Error('No standalone unit tests for ' + feature + '; run npm run verify for its integration contracts.');
}
for (const task of tasks) {
  const result = spawnSync(process.execPath, task, { cwd: root, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    break;
  }
}
