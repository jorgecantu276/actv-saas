import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const indexPath = join(root, 'docs/schema-index.txt');
const inventoryPath = join(root, '.verification/effective-schema.json');
const typesPath = join(root, 'shared/supabase/database.types.ts');
const generatedTypesPath = join(root, '.verification/database.types.ts');

export const normalizeDatabaseTypes = source => source.replace(/\r\n/g, '\n').split('\n').map(line => line.trimEnd()).join('\n').trim() + '\n';

export function verifyDatabaseTypes(source) {
  if (normalizeDatabaseTypes(source) !== normalizeDatabaseTypes(readFileSync(typesPath, 'utf8'))) {
    throw Error('Database types differ from the applied synthetic database. Run npm run schema -- --write after reviewing the schema change.');
  }
}

export function schemaIndex(inventory) {
  const tables = inventory.tables.map(table =>
    `TABLE ${table.schema}.${table.table} (${table.columns.map(column => column.name + ' ' + column.type).join(', ')})`);
  const routines = inventory.functions.map(definition => {
    const [signature, returns] = definition.split('\n');
    return signature.replace(/^CREATE OR REPLACE FUNCTION /, 'FUNCTION ') + ' ' + returns.trim();
  });
  return [...tables, ...routines].sort().join('\n') + '\n';
}

export function verifySchemaIndex(inventory) {
  if (schemaIndex(inventory) !== readFileSync(indexPath, 'utf8').replace(/\r\n/g, '\n')) {
    throw Error('Schema index differs from the applied synthetic database. Inspect the migration change, run npm run schema -- --write, then verify again.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--write') {
    writeFileSync(indexPath, schemaIndex(JSON.parse(readFileSync(inventoryPath, 'utf8'))));
    writeFileSync(typesPath, normalizeDatabaseTypes(readFileSync(generatedTypesPath, 'utf8')));
    console.log('Updated schema index and public database types from the local synthetic schema.');
  } else {
    const [query, option] = args;
    if (!query || args.length > 2 || (option && option !== '--definition')) throw Error('Usage: npm run schema -- <table-or-routine> [--definition]');
    const terms = query.toLowerCase();
    if (option === '--definition') {
      const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'));
      const matches = inventory.functions.filter(definition => definition.split('\n')[0].toLowerCase().includes(terms));
      if (!matches.length) throw Error('No matching function in generated effective schema');
      if (matches.length > 1) {
        console.log(matches.slice(0, 20).map(definition => definition.split('\n')[0]).join('\n'));
        throw Error('Provide a more specific routine signature');
      }
      console.log(matches[0]);
    } else {
      const matches = readFileSync(indexPath, 'utf8').trim().split(/\r?\n/).filter(line => line.toLowerCase().includes(terms));
      if (!matches.length) throw Error('No matching schema objects');
      console.log(matches.slice(0, 20).join('\n'));
      if (matches.length > 20) console.log(`${matches.length - 20} more; narrow your search.`);
    }
  }
}
