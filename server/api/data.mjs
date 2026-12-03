// /api/data entry point. The implementation lives in ./data/ split by
// concern: schema (table/column registry), filters (WHERE/SELECT builders),
// policies (row-level authorization), validation (payload rules + insert
// checks), ezmsg (Redis write-behind queue), and queries (CRUD engine).
export { queryData } from './data/index.mjs';
