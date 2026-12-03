import { isPostgres } from '../../core/db.mjs';
import { columnsFor } from './schema.mjs';

// Escapes LIKE metacharacters so user input can't inject wildcards; `*` is
// still mapped to `%` as the PostgREST-style wildcard the client sends.
function escapeLike(value) {
  return String(value)
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_')
    .replaceAll('*', '%');
}

const MAX_FILTERS = 25;
const MAX_IN_VALUES = 200;
const MAX_OR_LENGTH = 500;

function identifier(value, columns) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value) || !columns.has(value)) {
    throw new Error(`Unsupported column: ${value}`);
  }
  return `\`${value}\``;
}

function normalizeTemporalValue(value, columnType) {
  // PostgreSQL BOOLEAN columns reject integer 0/1 params; coerce them while
  // MariaDB tinyint(1) columns keep accepting raw values.
  if (isPostgres && /^boolean$/i.test(columnType || '') && value !== null && value !== undefined) {
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
  }
  if (value == null || typeof value !== 'string' || !/^(?:date|datetime|timestamp)\b/i.test(columnType || '')) return value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error('Invalid date or time value.');
  const iso = parsed.toISOString();
  if (/^date\b/i.test(columnType) && !/^datetime\b/i.test(columnType)) return iso.slice(0, 10);
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
}

function normalizeRowTemporalValues(row, columns) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key,
    normalizeTemporalValue(value, columns.get(key)),
  ]));
}

export function filterSql(filters, columns) {
  const parts = [];
  const args = [];
  if (!Array.isArray(filters)) filters = [];
  if (filters.length > MAX_FILTERS) throw new Error('Too many filters.');
  for (const filter of filters) {
    const col = identifier(filter.column, columns);
    switch (filter.op) {
      case 'eq': parts.push(`${col} = ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'neq': parts.push(`${col} <> ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'gt': parts.push(`${col} > ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'gte': parts.push(`${col} >= ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'lt': parts.push(`${col} < ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'lte': parts.push(`${col} <= ?`); args.push(normalizeTemporalValue(filter.value, columns.get(filter.column))); break;
      case 'in': {
        if (!Array.isArray(filter.value) || !filter.value.length) parts.push('1 = 0');
        else if (filter.value.length > MAX_IN_VALUES) throw new Error('Too many values in filter.');
        else {
          parts.push(`${col} IN (${filter.value.map(() => '?').join(',')})`);
          args.push(...filter.value.map((value) => normalizeTemporalValue(value, columns.get(filter.column))));
        }
        break;
      }
      case 'is':
        if (filter.value === null) {
          parts.push(`${col} IS NULL`);
        } else if (isPostgres) {
          // `IS ?` is not valid PostgreSQL; IS NOT DISTINCT FROM covers all types.
          parts.push(`${col} IS NOT DISTINCT FROM ?`);
          args.push(normalizeTemporalValue(filter.value, columns.get(filter.column)));
        } else if (/^(?:tinyint\(1\)|boolean)/i.test(columns.get(filter.column) || '')) {
          // MariaDB `IS` only accepts boolean/NULL literals — tinyint(1) and
          // boolean columns can take a real comparison value.
          parts.push(`${col} IS ?`);
          args.push(normalizeTemporalValue(filter.value, columns.get(filter.column)));
        } else {
          throw new Error('Unsupported IS filter value for this column.');
        }
        break;
      case 'ilike': parts.push(`LOWER(${col}) LIKE LOWER(?)`); args.push(escapeLike(filter.value)); break;
      default: throw new Error(`Unsupported filter: ${filter.op}`);
    }
  }
  return { sql: parts.length ? parts.join(' AND ') : '1 = 1', args };
}

function parseOr(raw, columns) {
  if (!raw) return { sql: '', args: [] };
  const text = String(raw);
  if (text.length > MAX_OR_LENGTH) throw new Error('OR filter is too long.');
  const args = [];

  const parseCondition = (clause) => {
    const match = clause.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.(eq|neq|ilike)\.(.*)$/);
    if (!match) throw new Error('Unsupported OR filter.');
    const col = identifier(match[1], columns);
    const op = match[2];
    const value = match[3];
    if (op === 'ilike') { args.push(escapeLike(value)); return `LOWER(${col}) LIKE LOWER(?)`; }
    args.push(normalizeTemporalValue(value, columns.get(match[1])));
    return `${col} ${op === 'eq' ? '=' : '<>'} ?`;
  };

  // Split on top-level commas only — and(col.op.val,...) groups contain
  // commas of their own.
  const topLevel = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      topLevel.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  topLevel.push(current);

  const clauses = topLevel.map((clause) => {
    const trimmed = clause.trim();
    const andMatch = trimmed.match(/^and\((.*)\)$/is);
    if (andMatch) {
      return `(${andMatch[1].split(',').map(parseCondition).join(' AND ')})`;
    }
    return `(${parseCondition(trimmed)})`;
  });

  return { sql: `(${clauses.join(' OR ')})`, args };
}

export function selection(select, columns) {
  const value = select || '*';
  if (value.trim() === '*') return '*';
  return value.split(',').map((part) => identifier(part.trim(), columns)).join(', ');
}

export { identifier, normalizeTemporalValue, normalizeRowTemporalValues, parseOr };
