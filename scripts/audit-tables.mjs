#!/usr/bin/env node
// Audit every table in the application database:
//   - exact row count (use --approx for information_schema estimates)
//   - on-disk size (best effort, both dialects)
//   - whether the table name is referenced anywhere in src/, server/,
//     scripts/ or api/ (quoted identifiers and SQL keywords only, so plain
//     English words like "messages" don't count)
//   - drift: tables present in the DB but missing from database/schema*.sql,
//     and schema tables missing from the DB
//
// Usage: node scripts/audit-tables.mjs [--approx]
// Uses the same env config as the API (USE_MARIADB, POSTGRES_*/MARIADB_*).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, isPostgres, dialect } from '../server/core/db.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const approx = process.argv.includes('--approx');

const SCAN_DIRS = ['src', 'server', 'scripts', 'api'];
const SCAN_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.sql']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'android', 'release', '.git', 'build', '.next']);
const MAX_FILE_BYTES = 512 * 1024;

// Tables the schema files declare — used for drift detection.
function schemaTables(file) {
  try {
    const sql = readFileSync(join(root, 'database', file), 'utf8');
    return new Set([...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1]));
  } catch {
    return new Set();
  }
}
const schemaNames = new Set([...schemaTables('schema.sql'), ...schemaTables('schema.postgres.sql')]);

// Recursively collect candidate source files.
function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(full);
    } else if (SCAN_EXT.has(extname(entry.name)) && statSync(full).size <= MAX_FILE_BYTES) {
      yield full;
    }
  }
}

const files = [];
for (const dir of SCAN_DIRS) {
  for (const file of walk(join(root, dir))) files.push(file);
}
const contents = files.map((file) => {
  try { return { file: file.slice(root.length), text: readFileSync(file, 'utf8') }; }
  catch { return null; }
}).filter(Boolean);

// A table counts as "referenced" when its name shows up as a quoted
// identifier ('.from("x")', `"x"` in types) or after a SQL keyword
// (FROM/INTO/UPDATE/JOIN/TABLE). Plain prose mentions don't match.
function codeRefs(table) {
  const escaped = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(['"\x60]${escaped}['"\x60])|\\b(?:FROM|INTO|UPDATE|JOIN|TABLE|TRUNCATE)\\s+[\x60"']?${escaped}\\b`,
    'i',
  );
  return contents.filter(({ text }) => pattern.test(text)).map(({ file }) => file);
}

const qi = (name) => (isPostgres ? `"${name.replace(/"/g, '""')}"` : `\`${name.replace(/`/g, '')}\``);

async function listTables() {
  // pool.query returns [rows, fields] on both dialects (see server/core/db.mjs).
  if (isPostgres) {
    const [rows] = await pool.query(
      `SELECT table_name AS name, pg_total_relation_size(quote_ident(table_name)::regclass) AS bytes
       FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    return rows;
  }
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS name, (DATA_LENGTH + INDEX_LENGTH) AS bytes, TABLE_ROWS AS approx_rows
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME`,
  );
  return rows;
}

async function countRows(name) {
  const [rows] = await pool.query(`SELECT COUNT(*) AS c FROM ${qi(name)}`);
  return Number(rows[0]?.c ?? 0);
}

function fmtBytes(n) {
  const num = Number(n) || 0;
  if (num >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GB`;
  if (num >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(1)} MB`;
  if (num >= 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${num} B`;
}

try {
  const tables = await listTables();
  console.log(`Dialect: ${dialect} | ${tables.length} tables in database\n`);

  const rows = [];
  for (const table of tables) {
    const refs = codeRefs(table.name);
    const count = approx
      ? Number(table.approx_rows ?? 0)
      : await countRows(table.name);
    rows.push({
      name: table.name,
      rows: count,
      bytes: table.bytes,
      refs,
      inSchema: schemaNames.has(table.name),
    });
  }

  rows.sort((a, b) => b.rows - a.rows);
  const w = Math.max(...rows.map((r) => r.name.length), 4);
  console.log(`${'TABLE'.padEnd(w)}  ${'ROWS'.padStart(12)}  ${'SIZE'.padStart(10)}  CODE-REFS  VERDICT`);
  console.log('-'.repeat(w + 60));
  for (const r of rows) {
    const verdict = !r.inSchema
      ? 'NOT IN SCHEMA (drift)'
      : r.refs.length === 0
        ? 'NO CODE REFERENCES'
        : 'in use';
    console.log(
      `${r.name.padEnd(w)}  ${String(r.rows).padStart(12)}  ${fmtBytes(r.bytes).padStart(10)}  ${String(r.refs.length).padStart(9)}  ${verdict}`,
    );
  }

  const unused = rows.filter((r) => r.refs.length === 0);
  const drift = rows.filter((r) => !r.inSchema);
  const missing = [...schemaNames].filter((n) => !rows.some((r) => r.name === n));

  console.log('\n--- Summary ---');
  if (unused.length) {
    console.log(`No code references (${unused.length}): ${unused.map((r) => r.name).join(', ')}`);
  } else {
    console.log('Every table has code references.');
  }
  if (drift.length) console.log(`In DB but not in schema files: ${drift.map((r) => r.name).join(', ')}`);
  if (missing.length) console.log(`In schema files but missing from DB: ${missing.join(', ')}`);
  if (unused.length === 0 && drift.length === 0 && missing.length === 0) console.log('No drift detected.');
} finally {
  await pool.end().catch(() => {});
  process.exit(0);
}
