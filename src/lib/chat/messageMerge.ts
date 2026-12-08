import { serverDateMs } from "./dates";

export function prependOlderMessages<T extends { id: string }>(
  previous: T[],
  older: T[],
): T[] {
  const existingIds = new Set(previous.map((m) => m.id));
  return [...older.filter((m) => !existingIds.has(m.id)), ...previous];
}

export function mergeMessagePage<
  T extends { id: string; created_at: string },
>(previous: T[], page: T[]): T[] {
  const merged = new Map<string, T>();
  for (const m of previous) merged.set(m.id, m);
  for (const m of page) merged.set(m.id, m);
  return [...merged.values()].sort(
    (a, b) => serverDateMs(a.created_at) - serverDateMs(b.created_at),
  );
}
