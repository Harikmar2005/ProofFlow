import { getTableColumns, getTableName, is, Param } from 'drizzle-orm';
import { SQL } from 'drizzle-orm/sql';
import type { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

type Row = Record<string, unknown>;

interface TableStore {
  rows: Row[];
  nextId: number;
  columns: Record<string, { sqlName: string; col: Record<string, unknown> }>;
  sqlNameToKey: Map<string, string>;
  uniqueKeys: string[];
  compositeUniqueKeys: string[][];
}

const COMPOSITE_UNIQUE_KEYS: Record<string, string[][]> = {
  execution_events: [
    ['executionId', 'sequenceIndex'],
    ['executionId', 'idempotencyKey'],
  ],
};

const EXTRA_UNIQUE_KEYS: Record<string, string[]> = {
  api_keys: ['keyHash'],
};

function deepClone<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepClone(v);
    }
    return out as T;
  }
  return value;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return false;
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function toSnakeCaseRow(store: TableStore, row: Row): Row {
  const out: Row = {};
  for (const [key, meta] of Object.entries(store.columns)) {
    if (key in row) {
      out[meta.sqlName] = deepClone(row[key]);
    }
  }
  return out;
}

function getColumnFromChunk(chunk: unknown): { name?: string } | null {
  if (
    chunk &&
    typeof chunk === 'object' &&
    'name' in chunk &&
    typeof (chunk as { name?: unknown }).name === 'string' &&
    'columnType' in chunk
  ) {
    return chunk as { name: string };
  }
  return null;
}

function isStringChunk(chunk: unknown): chunk is { value: string[] } {
  return (
    Boolean(chunk) &&
    typeof chunk === 'object' &&
    chunk?.constructor?.name === 'StringChunk' &&
    Array.isArray((chunk as { value?: unknown }).value)
  );
}

function extractSqlText(expr: SQL): { text: string; params: unknown[] } {
  let text = '';
  const params: unknown[] = [];

  const visit = (chunks: unknown[]) => {
    for (const chunk of chunks) {
      if (isStringChunk(chunk)) {
        text += chunk.value.join('');
      } else if (is(chunk, SQL)) {
        visit(chunk.queryChunks);
      } else if (is(chunk, Param)) {
        params.push(chunk.value);
        text += `$${params.length}`;
      } else {
        const col = getColumnFromChunk(chunk);
        if (col?.name) {
          text += col.name;
        } else {
          params.push(chunk);
          text += `$${params.length}`;
        }
      }
    }
  };

  visit(expr.queryChunks);
  return { text, params };
}

function isCountSql(expr: unknown): boolean {
  if (!is(expr, SQL)) return false;
  const { text } = extractSqlText(expr);
  return /^\s*count\s*\(\s*\*\s*\)(::int)?\s*$/i.test(text);
}

function extractPredicates(expr: SQL, store: TableStore): Array<{ key: string; value: unknown }> {
  const predicates: Array<{ key: string; value: unknown }> = [];

  const visit = (node: SQL) => {
    const meaningful = node.queryChunks.filter(
      (c) => !(isStringChunk(c) && ['', '(', ')'].includes(c.value.join('').trim())),
    );

    // Check if this is a simple `col = param` expression
    if (meaningful.length === 3) {
      const col = getColumnFromChunk(meaningful[0]);
      const op = isStringChunk(meaningful[1]) ? meaningful[1].value.join('').trim() : '';
      if (col?.name && op === '=') {
        const key = store.sqlNameToKey.get(col.name) ?? col.name;
        const rhs = meaningful[2];
        const value = is(rhs, Param) ? (rhs as Param).value : rhs;
        predicates.push({ key, value });
        return;
      }
    }

    // Otherwise recurse into nested SQL chunks (e.g. from `and(...)`)
    for (const chunk of node.queryChunks) {
      if (is(chunk, SQL)) {
        visit(chunk);
      }
    }
  };

  visit(expr);
  return predicates;
}

function matchesWhere(row: Row, whereExpr: unknown, store: TableStore): boolean {
  if (!whereExpr) return true;
  if (!is(whereExpr, SQL)) return true;
  const preds = extractPredicates(whereExpr, store);
  if (preds.length === 0) return true;
  return preds.every((p) => valuesEqual(row[p.key], p.value));
}

function parseOrderBy(
  orderExprs: unknown[],
  store: TableStore,
): Array<{ key: string; dir: 'asc' | 'desc' }> {
  const clauses: Array<{ key: string; dir: 'asc' | 'desc' }> = [];
  for (const expr of orderExprs) {
    if (is(expr, SQL)) {
      let colName: string | undefined;
      let dir: 'asc' | 'desc' = 'asc';
      for (const chunk of expr.queryChunks) {
        const col = getColumnFromChunk(chunk);
        if (col?.name) colName = col.name;
        if (isStringChunk(chunk)) {
          const t = chunk.value.join('').trim().toLowerCase();
          if (t === 'desc') dir = 'desc';
          if (t === 'asc') dir = 'asc';
        }
      }
      if (colName) {
        clauses.push({ key: store.sqlNameToKey.get(colName) ?? colName, dir });
      }
    } else {
      const col = getColumnFromChunk(expr);
      if (col?.name) {
        clauses.push({ key: store.sqlNameToKey.get(col.name) ?? col.name, dir: 'asc' });
      }
    }
  }
  return clauses;
}

function sortRows(rows: Row[], clauses: Array<{ key: string; dir: 'asc' | 'desc' }>): Row[] {
  if (clauses.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const clause of clauses) {
      const cmp = compareValues(a[clause.key], b[clause.key]);
      if (cmp !== 0) return clause.dir === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

function projectRow(row: Row, projection: Record<string, unknown> | undefined, store: TableStore): Row {
  if (!projection) return deepClone(row);
  const out: Row = {};
  for (const [alias, expr] of Object.entries(projection)) {
    const col = getColumnFromChunk(expr);
    if (col?.name) {
      const key = store.sqlNameToKey.get(col.name) ?? col.name;
      out[alias] = deepClone(row[key]);
    } else {
      out[alias] = deepClone(row[alias]);
    }
  }
  return out;
}

function applyDefaults(store: TableStore, input: Row): Row {
  const row: Row = {};
  for (const [key, meta] of Object.entries(store.columns)) {
    if (key in input && input[key] !== undefined) {
      row[key] = deepClone(input[key]);
      continue;
    }
    const col = meta.col;
    if (col.primary && col.columnType === 'PgSerial') {
      row[key] = store.nextId++;
    } else if (col.hasDefault) {
      const def = col.default;
      if (typeof col.defaultFn === 'function') {
        row[key] = (col.defaultFn as () => unknown)();
      } else if (is(def, SQL) || col.columnType === 'PgTimestamp') {
        row[key] = new Date();
      } else if (def !== undefined) {
        row[key] = deepClone(def);
      } else {
        row[key] = null;
      }
    } else {
      row[key] = null;
    }
  }
  return row;
}

function findConflictRow(store: TableStore, candidate: Row, targetKeys?: string[]): Row | null {
  const keysToCheck = targetKeys && targetKeys.length > 0 ? targetKeys : store.uniqueKeys;
  for (const existing of store.rows) {
    for (const k of keysToCheck) {
      if (candidate[k] !== null && candidate[k] !== undefined && valuesEqual(existing[k], candidate[k])) {
        return existing;
      }
    }
    if (!targetKeys) {
      for (const comp of store.compositeUniqueKeys) {
        const allNonNull = comp.every((k) => candidate[k] !== null && candidate[k] !== undefined);
        if (allNonNull && comp.every((k) => valuesEqual(existing[k], candidate[k]))) {
          return existing;
        }
      }
    }
  }
  return null;
}

function extractTargetKeys(target: unknown, store: TableStore): string[] | undefined {
  if (!target) return undefined;
  const list = Array.isArray(target) ? target : [target];
  const keys: string[] = [];
  for (const item of list) {
    const col = getColumnFromChunk(item);
    if (col?.name) {
      keys.push(store.sqlNameToKey.get(col.name) ?? col.name);
    }
  }
  return keys.length > 0 ? keys : undefined;
}

function uniqueViolationError(tableName: string): Error & { code: string } {
  const err = new Error(`duplicate key value violates unique constraint on ${tableName}`) as Error & {
    code: string;
  };
  err.code = '23505';
  return err;
}

export function createInMemoryDb(): ReturnType<typeof drizzle<typeof schema>> {
  const tables = new Map<string, TableStore>();
  let txChain: Promise<unknown> = Promise.resolve();

  const getStore = (table: unknown): TableStore => {
    const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
    let store = tables.get(tableName);
    if (!store) {
      const cols = getTableColumns(table as Parameters<typeof getTableColumns>[0]);
      const columns: TableStore['columns'] = {};
      const sqlNameToKey = new Map<string, string>();
      const uniqueKeys = new Set<string>(EXTRA_UNIQUE_KEYS[tableName] ?? []);

      for (const [key, col] of Object.entries(cols)) {
        const c = col as unknown as Record<string, unknown> & { name: string; isUnique?: boolean; primary?: boolean };
        columns[key] = { sqlName: c.name, col: c };
        sqlNameToKey.set(c.name, key);
        if (c.isUnique || c.primary) {
          uniqueKeys.add(key);
        }
      }

      store = {
        rows: [],
        nextId: 1,
        columns,
        sqlNameToKey,
        uniqueKeys: Array.from(uniqueKeys),
        compositeUniqueKeys: COMPOSITE_UNIQUE_KEYS[tableName] ?? [],
      };
      tables.set(tableName, store);
    }
    return store;
  };

  const buildApi = () => ({
    select(projection?: Record<string, unknown>) {
      let targetTable: unknown;
      let whereExpr: unknown;
      let orderExprs: unknown[] = [];
      let limitCount: number | undefined;

      const executeSelect = (): Row[] => {
        const store = getStore(targetTable);
        if (projection && Object.values(projection).some((v) => isCountSql(v))) {
          const matched = store.rows.filter((r) => matchesWhere(r, whereExpr, store));
          const out: Row = {};
          for (const [alias, expr] of Object.entries(projection)) {
            if (isCountSql(expr)) {
              out[alias] = matched.length;
            }
          }
          return [out];
        }
        let rows = store.rows.filter((r) => matchesWhere(r, whereExpr, store));
        rows = sortRows(rows, parseOrderBy(orderExprs, store));
        if (typeof limitCount === 'number') {
          rows = rows.slice(0, limitCount);
        }
        return rows.map((r) => projectRow(r, projection, store));
      };

      const query = {
        from(table: unknown) {
          targetTable = table;
          return query;
        },
        where(expr: unknown) {
          whereExpr = expr;
          return query;
        },
        orderBy(...exprs: unknown[]) {
          orderExprs = exprs;
          return query;
        },
        limit(n: number) {
          limitCount = n;
          return query;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return Promise.resolve()
            .then(executeSelect)
            .then(onfulfilled, onrejected);
        },
      };

      return query;
    },

    insert(table: unknown) {
      const store = getStore(table);
      const tableName = getTableName(table as Parameters<typeof getTableName>[0]);
      let pendingValues: Row[] = [];
      let conflictMode: 'error' | 'nothing' | 'update' = 'error';
      let conflictTargetKeys: string[] | undefined;
      let conflictSet: Row | undefined;
      let returningProjection: Record<string, unknown> | undefined;
      let hasReturning = false;

      const executeInsert = (): Row[] => {
        const affected: Row[] = [];
        for (const raw of pendingValues) {
          const candidate = applyDefaults(store, raw);
          const existing = findConflictRow(store, candidate, conflictTargetKeys);
          if (existing) {
            if (conflictMode === 'nothing') {
              continue;
            }
            if (conflictMode === 'update' && conflictSet) {
              for (const [k, v] of Object.entries(conflictSet)) {
                if (v !== undefined) existing[k] = deepClone(v);
              }
              affected.push(existing);
              continue;
            }
            throw uniqueViolationError(tableName);
          }
          store.rows.push(candidate);
          affected.push(candidate);
        }
        return hasReturning
          ? affected.map((r) => projectRow(r, returningProjection, store))
          : [];
      };

      const query = {
        values(vals: Row | Row[]) {
          pendingValues = Array.isArray(vals) ? vals : [vals];
          return query;
        },
        onConflictDoNothing(opts?: { target?: unknown }) {
          conflictMode = 'nothing';
          conflictTargetKeys = extractTargetKeys(opts?.target, store);
          return query;
        },
        onConflictDoUpdate(opts: { target?: unknown; set: Row }) {
          conflictMode = 'update';
          conflictTargetKeys = extractTargetKeys(opts?.target, store);
          conflictSet = opts.set;
          return query;
        },
        returning(projection?: Record<string, unknown>) {
          hasReturning = true;
          returningProjection = projection;
          return query;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return Promise.resolve()
            .then(executeInsert)
            .then(onfulfilled, onrejected);
        },
      };

      return query;
    },

    update(table: unknown) {
      const store = getStore(table);
      let patch: Row = {};
      let whereExpr: unknown;
      let returningProjection: Record<string, unknown> | undefined;
      let hasReturning = false;

      const executeUpdate = (): Row[] => {
        const matched = store.rows.filter((r) => matchesWhere(r, whereExpr, store));
        for (const row of matched) {
          for (const [k, v] of Object.entries(patch)) {
            if (v !== undefined) {
              row[k] = deepClone(v);
            }
          }
        }
        return hasReturning
          ? matched.map((r) => projectRow(r, returningProjection, store))
          : [];
      };

      const query = {
        set(values: Row) {
          patch = values;
          return query;
        },
        where(expr: unknown) {
          whereExpr = expr;
          return query;
        },
        returning(projection?: Record<string, unknown>) {
          hasReturning = true;
          returningProjection = projection;
          return query;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return Promise.resolve()
            .then(executeUpdate)
            .then(onfulfilled, onrejected);
        },
      };

      return query;
    },

    delete(table: unknown) {
      const store = getStore(table);
      let whereExpr: unknown;
      let returningProjection: Record<string, unknown> | undefined;
      let hasReturning = false;

      const executeDelete = (): Row[] => {
        const removed: Row[] = [];
        store.rows = store.rows.filter((r) => {
          if (matchesWhere(r, whereExpr, store)) {
            removed.push(r);
            return false;
          }
          return true;
        });
        return hasReturning
          ? removed.map((r) => projectRow(r, returningProjection, store))
          : [];
      };

      const query = {
        where(expr: unknown) {
          whereExpr = expr;
          return query;
        },
        returning(projection?: Record<string, unknown>) {
          hasReturning = true;
          returningProjection = projection;
          return query;
        },
        then<TResult1 = Row[], TResult2 = never>(
          onfulfilled?: ((value: Row[]) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return Promise.resolve()
            .then(executeDelete)
            .then(onfulfilled, onrejected);
        },
      };

      return query;
    },

    async execute(expr: unknown): Promise<{ rows: Row[] }> {
      if (is(expr, SQL)) {
        const { text, params } = extractSqlText(expr);
        const execById = /FROM\s+executions\s+WHERE\s+id\s*=\s*\$1/i.exec(text);
        if (execById) {
          const store = getStore(schema.executions);
          const row = store.rows.find((r) => valuesEqual(r.id, params[0]));
          return { rows: row ? [toSnakeCaseRow(store, row)] : [] };
        }
        const execByRef = /FROM\s+executions\s+WHERE\s+execution_id\s*=\s*\$1/i.exec(text);
        if (execByRef) {
          const store = getStore(schema.executions);
          const row = store.rows.find((r) => valuesEqual(r.executionId, params[0]));
          return { rows: row ? [toSnakeCaseRow(store, row)] : [] };
        }
      }
      return { rows: [] };
    },

    async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const txApi = buildApi();
      const run = () => fn(txApi);
      const result = txChain.then(run, run);
      txChain = result.catch(() => {});
      return result;
    },
  });

  return buildApi() as unknown as ReturnType<typeof drizzle<typeof schema>>;
}
