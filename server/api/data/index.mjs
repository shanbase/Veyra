import { cachedRead, invalidateReadCache } from '../../services/redis.mjs';
import { decryptRowsForTable } from '../../services/encryption.mjs';
import { columnsFor, refreshColumns } from './schema.mjs';
import { queryDataUncached } from './queries.mjs';
import { mergeQueuedSelect } from './ezmsg.mjs';

export { columnsFor, TABLES } from './schema.mjs';
export { policy } from './policies.mjs';
export { queryDataUncached } from './queries.mjs';

// A stale schema cache (pre-migration column map) surfaces as
// 'Unsupported column: <name>'. Refresh that table's columns once and retry —
// genuinely unknown columns simply fail again on the second pass.
async function queryDataWithSchemaRetry(userId, payload) {
  try {
    return await queryDataUncached(userId, payload);
  } catch (error) {
    if (!String(error?.message || '').startsWith('Unsupported column:')) throw error;
    await refreshColumns(payload?.table).catch((refreshError) => console.error('Column cache refresh failed:', refreshError));
    return await queryDataUncached(userId, payload);
  }
}

export async function queryData(userId, payload) {
  const table = payload?.table;
  const operation = payload?.operation || 'select';
  // Decryption happens after the Redis read cache so cached payloads only ever
  // contain ciphertext, never plaintext message content.
  const withDecryptedData = (result) => {
    if (result && result.data != null) result.data = decryptRowsForTable(table, result.data);
    return result;
  };
  if (operation === 'select') {
    return cachedRead(userId, table, payload, () => queryDataWithSchemaRetry(userId, payload))
      .then(withDecryptedData)
      .then((result) => mergeQueuedSelect(table, payload, result));
  }
  const result = await queryDataWithSchemaRetry(userId, payload);
  if (result?.count > 0) await invalidateReadCache(table);
  return withDecryptedData(result);
}
