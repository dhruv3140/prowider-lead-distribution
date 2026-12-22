#!/usr/bin/env node
/* Fails if db/schema.sql and the SCHEMA_SQL string in lib/schema.ts have drifted. */
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const ts = fs.readFileSync(path.join(root, 'lib', 'schema.ts'), 'utf8');
const match = ts.match(/SCHEMA_SQL = `([\s\S]*?)`;/);
if (!match) {
  console.error('Could not find SCHEMA_SQL in lib/schema.ts');
  process.exit(1);
}
const fromTs = match[1].trim();
const fromSql = fs
  .readFileSync(path.join(root, 'db', 'schema.sql'), 'utf8')
  .split('\n')
  .slice(3)
  .join('\n')
  .trim();

const normalise = (value) => value.replace(/\s+/g, ' ').trim();
if (normalise(fromTs) !== normalise(fromSql)) {
  console.error('db/schema.sql and lib/schema.ts have drifted. Regenerate db/schema.sql from lib/schema.ts.');
  process.exit(1);
}
console.log('Schema copies are in sync.');
