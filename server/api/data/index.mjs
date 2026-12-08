import { cachedRead, invalidateReadCache } from '../../services/redis.mjs';
import { decryptRowsForTable } from '../../services/encryption.mjs';
import { columnsFor, refreshColumns } from './schema.mjs';
import { queryDataUncached } from './queries.mjs';
import { mergeQueuedSelect } from './ezmsg.mjs';

export { columnsFor, TABLES } from './schema.mjs';
export { policy } from './policies.mjs';
export { queryDataUncached } from './queries.mjs';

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
