import { pool } from '../../core/db.mjs';
import { columnsFor } from './schema.mjs';
import { identifier, normalizeRowTemporalValues } from './filters.mjs';
import { MESSAGE_TABLES } from './validation.mjs';
import { ezmsgPush, ezmsgPop, ezmsgAck, ezmsgPending, ezmsgRecover, ezmsgMarkFailed, ezmsgScheduleRetry, ezmsgMoveDueRetries, isTransientQueueError, invalidateReadCache } from '../../services/redis.mjs';
import { encryptRowForTable } from '../../services/encryption.mjs';
import { publishMariaDbChanges } from '../../realtime/realtime.mjs';
import { notifyNewMessage } from '../../services/notifications.mjs';
import { bumpThreadReplyCount } from '../../services/threads.mjs';

export const EZMSG_ENABLED = process.env.REDIS_EZMSG === 'true' && !process.env.VERCEL;
const EZMSG_DRAIN_BATCH = 200;
const EZMSG_DRAIN_BUDGET_MS = 4000;
const EZMSG_MAX_ATTEMPTS = 8;
const EZMSG_RETRY_DELAYS_MS = [1000, 2000, 5000, 15000, 60000];

let ezmsgDraining = false;
let ezmsgDrainTimer = null;
let ezmsgRecovered = false;

function ezmsgResponseRow(table, row, columns, requested) {
  const shaped = Object.fromEntries([...columns.keys()].map((column) => [column, null]));
  Object.assign(shaped, row);
  if (requested !== '*') {
    const wanted = new Set(String(requested).split(',').map((part) => part.trim().replace(/^`|`$/g, '')));
    return Object.fromEntries(Object.entries(shaped).filter(([key]) => wanted.has(key)));
  }
  return shaped;
}

export async function ezmsgEnqueue(table, normalizedRow, sourceRow, userId, columns, requested) {
  const now = new Date().toISOString().slice(0, 23).replace('T', ' ');
  const queuedRow = { ...normalizedRow };
  if (columns.has('created_at') && queuedRow.created_at == null) queuedRow.created_at = now;
  if (columns.has('updated_at') && queuedRow.updated_at == null) queuedRow.updated_at = now;
  const pushed = await ezmsgPush({
    v: 1,
    table,
    row: queuedRow,
    actorId: userId,
    queuedAt: Date.now(),
  });
  if (!pushed) return null;
  scheduleEzmsgDrain();
  return { response: ezmsgResponseRow(table, queuedRow, columns, requested), plain: sourceRow };
}

function scheduleEzmsgDrain(delay = 0) {
  if (!EZMSG_ENABLED || ezmsgDrainTimer) return;
  ezmsgDrainTimer = setTimeout(() => {
    ezmsgDrainTimer = null;
    void drainEzmsgQueue();
  }, delay);
  ezmsgDrainTimer.unref?.();
}

async function insertQueuedRow(item) {
  const { table, row, actorId } = item;
  const columns = await columnsFor(table);
  const storedRow = encryptRowForTable(table, normalizeRowTemporalValues(row, columns));
  const keys = Object.keys(storedRow);
  for (const key of keys) identifier(key, columns);
  if (!keys.length) throw new Error('Queued message row is empty.');
  try {
    await pool.execute(
      `INSERT INTO \`${table}\` (${keys.map((key) => `\`${key}\``).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
      keys.map((key) => storedRow[key]),
    );
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') return { duplicate: true };
    throw error;
  }
  void notifyNewMessage(table, row).catch((error) => console.error('Notification delivery failed:', error));
  if (table === 'messages') void bumpThreadReplyCount(row.conversation_id).catch(() => {});
  return { table, row, actorId };
}

async function drainEzmsgQueue() {
  if (ezmsgDraining) return;
  ezmsgDraining = true;
  try {
    if (!ezmsgRecovered) {
      ezmsgRecovered = true;
      await ezmsgRecover();
    }
    await ezmsgMoveDueRetries(EZMSG_DRAIN_BATCH);
    const deadline = Date.now() + EZMSG_DRAIN_BUDGET_MS;
    let processed = 0;
    const changesByActor = new Map();
    const touchedTables = new Set();
    while (processed < EZMSG_DRAIN_BATCH && Date.now() < deadline) {
      const raw = await ezmsgPop();
      if (!raw) break;
      let item = null;
      try { item = JSON.parse(raw); } catch {  }
      if (!item || typeof item.table !== 'string' || !MESSAGE_TABLES.has(item.table) || !item.row || typeof item.row !== 'object') {
        await ezmsgAck(raw);
        continue;
      }
      try {
        const change = await insertQueuedRow(item);
        await ezmsgAck(raw);
        processed += 1;
        if (change?.duplicate) continue;
        touchedTables.add(item.table);
        const list = changesByActor.get(item.actorId) || [];
        list.push({
          table: item.table,
          operation: 'insert',
          eventType: 'INSERT',
          values: item.row,
          data: item.row,
        });
        changesByActor.set(item.actorId, list);
      } catch (error) {
        const attempts = (Number(item.attempts) || 0) + 1;
        const annotated = { ...item, attempts, lastError: String(error?.message || error) };
        console.error(`EZMSG drain failed for ${item.table} row ${item.row?.id} (attempt ${attempts}):`, error);
        if (isTransientQueueError(error) && attempts < EZMSG_MAX_ATTEMPTS) {
          annotated.notBefore = Date.now() + EZMSG_RETRY_DELAYS_MS[Math.min(attempts - 1, EZMSG_RETRY_DELAYS_MS.length - 1)];
          if (!await ezmsgScheduleRetry(annotated)) await ezmsgPush(annotated);
        } else {
          await ezmsgMarkFailed(annotated, error);
        }
        await ezmsgAck(raw);
      }
    }
    for (const table of touchedTables) await invalidateReadCache(table);
    for (const [actorId, changes] of changesByActor) {
      await publishMariaDbChanges(changes, actorId).catch((error) => console.error('EZMSG realtime publish failed:', error));
    }
    if (processed >= EZMSG_DRAIN_BATCH) scheduleEzmsgDrain(10);
  } finally {
    ezmsgDraining = false;
  }
}

if (EZMSG_ENABLED) {
  setInterval(() => scheduleEzmsgDrain(), 1000).unref();
}

export async function mergeQueuedSelect(table, payload, result) {
  if (!EZMSG_ENABLED || !MESSAGE_TABLES.has(table) || !Array.isArray(result?.data)) return result;
  const pending = await ezmsgPending(500);
  const relevant = pending.filter((item) => item.table === table);
  if (!relevant.length) return result;
  const convEq = (payload.filters || []).find((filter) => filter?.column === 'conversation_id' && filter?.op === 'eq');
  const columns = await columnsFor(table);
  const wanted = payload.columns && String(payload.columns).trim() !== '*'
    ? new Set(String(payload.columns).split(',').map((part) => part.trim()))
    : null;
  const rows = relevant
    .filter((item) => table !== 'messages' || (convEq && item.row.conversation_id === convEq.value))
    .map((item) => {
      const shaped = ezmsgResponseRow(table, item.row, columns, wanted ? [...wanted].join(',') : '*');
      return wanted ? Object.fromEntries(Object.entries(shaped).filter(([key]) => wanted.has(key))) : shaped;
    });
  if (!rows.length) return result;
  const seen = new Set(result.data.map((entry) => entry?.id));
  const fresh = rows.filter((entry) => entry?.id && !seen.has(entry.id));
  if (!fresh.length) return result;
  const orderColumn = payload.order?.[0]?.column || 'created_at';
  const descending = payload.order?.[0]?.ascending === false;
  result.data = [...result.data, ...fresh].sort((a, b) => {
    const av = String(a?.[orderColumn] ?? '');
    const bv = String(b?.[orderColumn] ?? '');
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return descending ? -cmp : cmp;
  });
  if (typeof result.count === 'number') result.count += fresh.length;
  return result;
}
