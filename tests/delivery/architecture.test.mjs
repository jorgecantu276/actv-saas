import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { posix, join } from 'node:path';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const lock = JSON.parse(readFileSync(join(root, 'ops/migration-lock.json'), 'utf8'));

test('reviewed migration history and baseline remain immutable', () => {
  for (const [path, expected] of Object.entries(lock)) {
    const file = join(root, path);
    assert(existsSync(file), path + ' must remain present');
    const sql = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(createHash('sha256').update(sql).digest('hex'), expected, path + ' changed; create a forward migration instead');
  }
});

test('application code respects the privileged client boundary', () => {
  function files(directory) {
    return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
      const file = directory + '/' + entry.name;
      return entry.isDirectory() ? files(file) : /\.(?:tsx?|mjs|js)$/.test(file) ? [file] : [];
    });
  }
  for (const file of ['app', 'features', 'shared', 'lib'].flatMap(files)) {
    const source = readFileSync(join(root, file), 'utf8');
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const client = parsed.statements.some(statement => ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression) && statement.expression.text === 'use client');
    const serverAction = parsed.statements.some(statement => ts.isExpressionStatement(statement) &&
      ts.isStringLiteral(statement.expression) && statement.expression.text === 'use server');
    if (client) assert(!source.includes('SUPABASE_SERVICE_ROLE_KEY'), file + ' exposes a privileged key in client code');
    function visit(node) {
      const moduleSpecifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
        : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : undefined;
      if (moduleSpecifier && ts.isStringLiteral(moduleSpecifier)) {
        const specifier = moduleSpecifier.text;
        const imported = specifier.startsWith('@/') ? specifier.slice(2)
          : specifier.startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), specifier)) : specifier;
        if (imported.replace(/\.tsx?$/, '') === 'shared/supabase/admin') {
          assert(serverAction || file.startsWith('app/api/'), file + ' imports the privileged client from outside a server entry point');
        }
        if (file.startsWith('features/') || file.startsWith('shared/')) {
          assert(!imported.startsWith('app/'), file + ' imports a Next route: ' + imported);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(parsed);
  }
});

test('Spanish UI source has no replacement characters or UTF-8 mojibake', () => {
  function checkDirectory(directory) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = directory + '/' + entry.name;
      if (entry.isDirectory()) checkDirectory(path);
      else if (/\.(tsx?|mjs)$/.test(path)) {
        const source = readFileSync(join(root, path), 'utf8');
        assert.doesNotMatch(source, /\uFFFD|[\u00C3\u00C2][\u0080-\u00BF]/u, path + ' contains corrupted text');
      }
    }
  }
  for (const directory of ['app', 'features', 'shared']) checkDirectory(directory);
});
