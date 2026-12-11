import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A minimal stand-in for the Supabase client, for tests that must not touch a
 * database.
 *
 * WHY THIS EXISTS
 * ---------------
 * The AI gateway's job is a sequence of database decisions: is a provider
 * enabled, can the school afford this, was the call recorded. Stubbing the whole
 * chain lets a test assert the SEQUENCE and the SIDE EFFECTS — that a refusal
 * never reached a provider, that a success wrote exactly one usage row, that the
 * charge amount was the pricing function's output — which a test against a live
 * database could not assert nearly as precisely.
 *
 * It is deliberately faithful about two things that are easy to get wrong and
 * that the real client does: the query builder is CHAINABLE AND AWAITABLE at the
 * same time (`.select().eq(...).eq(...)` then `await`), and `maybeSingle()`
 * returns the single row rather than a one-element array.
 *
 * The cast to `SupabaseClient` is unavoidable: no hand-written fake satisfies
 * that interface's full surface, and pretending otherwise would mean generating
 * hundreds of unused methods.
 */

export type QuerySpec = {
  table: string;
  /** Filters in the order they were applied, so a test can assert them. */
  filters: [string, unknown][];
  /** `neq` filters, kept apart so a test can tell `!=` from `=`. */
  notFilters: [string, unknown][];
  /** Recorded so a test could assert ordering; the fake does not apply it. */
  orders: [string, unknown][];
  /** Recorded so a test could assert a page size; the fake does not apply it. */
  limit: number | null;
  columns: string | null;
  single: boolean;
  /** `{ count: "exact", head: true }` — the fake answers with a row count. */
  head: boolean;
};

export type QueryResult = {
  data: unknown;
  /** Present for a head count; the caller asked for "how many", not rows. */
  count?: number | null;
  error: { message: string; code?: string } | null;
};

export type RecordedInsert = { table: string; row: Record<string, unknown> };
export type RecordedUpdate = {
  table: string;
  row: Record<string, unknown>;
  filters: [string, unknown][];
};
export type RecordedUpsert = {
  table: string;
  rows: Record<string, unknown>[];
  /** The conflict target, so a test can assert it matches a real unique key. */
  onConflict: string | null;
};
export type RecordedRpc = { name: string; args: Record<string, unknown> };

export type FakeOptions = {
  /** Answers a select. Return rows (an array) — `maybeSingle` unwraps it. */
  select?: (spec: QuerySpec) => QueryResult;
  /** Answers an insert. */
  insert?: (table: string, row: Record<string, unknown>) => QueryResult;
  /** Answers an update, after filters are known. */
  update?: (spec: QuerySpec & { row: Record<string, unknown> }) => QueryResult;
  /** Answers an upsert, with every row the caller sent. */
  upsert?: (
    table: string,
    rows: Record<string, unknown>[],
    onConflict: string | null,
  ) => QueryResult;
  /** Answers an rpc. */
  rpc?: (name: string, args: Record<string, unknown>) => QueryResult;
};

export type FakeSupabase = {
  client: SupabaseClient;
  selects: QuerySpec[];
  inserts: RecordedInsert[];
  updates: RecordedUpdate[];
  upserts: RecordedUpsert[];
  rpcs: RecordedRpc[];
};

const ok = (data: unknown): QueryResult => ({ data, error: null });
const failed = (message: string, code?: string): QueryResult => ({
  data: null,
  error: { message, code },
});

export function fakeSupabase(options: FakeOptions = {}): FakeSupabase {
  const selects: QuerySpec[] = [];
  const inserts: RecordedInsert[] = [];
  const updates: RecordedUpdate[] = [];
  const upserts: RecordedUpsert[] = [];
  const rpcs: RecordedRpc[] = [];

  class FakeTable implements PromiseLike<QueryResult> {
    private spec: QuerySpec;
    private insertedRow: Record<string, unknown> | null = null;
    private updatedRow: Record<string, unknown> | null = null;
    private upsertedRows: Record<string, unknown>[] | null = null;
    private onConflict: string | null = null;

    constructor(table: string) {
      this.spec = { table, filters: [], notFilters: [], orders: [], limit: null, columns: null, single: false, head: false };
    }

    select(columns?: string, options?: { count?: string; head?: boolean }): this {
      this.spec.columns = columns ?? "*";
      this.spec.head = options?.head === true;
      return this;
    }

    insert(row: Record<string, unknown>): this {
      this.insertedRow = row;
      return this;
    }

    update(row: Record<string, unknown>): this {
      this.updatedRow = row;
      return this;
    }

    /**
     * Batched write. `rows` may be a single object or an array, as the real
     * client allows; the conflict target is recorded so a test can prove it
     * names a key the database actually has.
     */
    upsert(
      rows: Record<string, unknown> | Record<string, unknown>[],
      options?: { onConflict?: string; ignoreDuplicates?: boolean },
    ): this {
      this.upsertedRows = Array.isArray(rows) ? rows : [rows];
      this.onConflict = options?.onConflict ?? null;
      return this;
    }

    eq(column: string, value: unknown): this {
      this.spec.filters.push([column, value]);
      return this;
    }

    neq(column: string, value: unknown): this {
      this.spec.notFilters.push([column, value]);
      return this;
    }

    // Recorded, not applied — like `order`, the fake answers with the rows the test
    // supplied. Needed by callers that filter a batch by id (`.in("student_id", ids)`),
    // which is how the report-card snapshot ranks a class.
    in(column: string, values: readonly unknown[]): this {
      this.spec.filters.push([column, [...values]]);
      return this;
    }

    // Recorded, not applied: the fake returns rows in the order the test supplied
    // them, so a test that cares about ordering must assert it on the real client.
    order(column: string, options?: unknown): this {
      this.spec.orders.push([column, options ?? {}]);
      return this;
    }

    // Recorded, not applied — the fake returns every row the test supplied.
    limit(count: number): this {
      this.spec.limit = count;
      return this;
    }

    maybeSingle(): this {
      this.spec.single = true;
      return this;
    }

    // `single()` differs from `maybeSingle()` in the real client by erroring on
    // zero rows. The fake treats them the same, so a test can never accidentally
    // pass because it used the stricter one.
    single(): this {
      this.spec.single = true;
      return this;
    }

    then<TResult1 = QueryResult, TResult2 = never>(
      onFulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
      onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      let result: QueryResult;

      const unwrapSingle = (raw: QueryResult): QueryResult => {
        if (raw.error) return raw;
        if (!this.spec.single) return raw;
        const rows = Array.isArray(raw.data) ? raw.data : raw.data ? [raw.data] : [];
        return ok(rows.length > 0 ? rows[0] : null);
      };

      if (this.upsertedRows) {
        upserts.push({
          table: this.spec.table,
          rows: this.upsertedRows,
          onConflict: this.onConflict,
        });
        result = unwrapSingle(
          options.upsert
            ? options.upsert(this.spec.table, this.upsertedRows, this.onConflict)
            : ok(null),
        );
      } else if (this.updatedRow) {
        updates.push({
          table: this.spec.table,
          row: this.updatedRow,
          filters: this.spec.filters,
        });
        result = unwrapSingle(
          options.update
            ? options.update({ ...this.spec, row: this.updatedRow })
            : ok(null),
        );
      } else if (this.insertedRow) {
        inserts.push({ table: this.spec.table, row: this.insertedRow });
        result = unwrapSingle(
          options.insert ? options.insert(this.spec.table, this.insertedRow) : ok(null),
        );
      } else {
        selects.push(this.spec);
        const raw = options.select ? options.select(this.spec) : ok([]);
        // A head count answers "how many rows", not the rows themselves — the
        // same thing PostgREST does, so an aggregate can be tested without a
        // database.
        result =
          this.spec.head && !raw.error
            ? { data: null, count: Array.isArray(raw.data) ? raw.data.length : 0, error: null }
            : unwrapSingle(raw);
      }

      return Promise.resolve(result).then(onFulfilled, onRejected);
    }
  }

  const client = {
    from(table: string) {
      return new FakeTable(table);
    },
    rpc(name: string, args: Record<string, unknown> = {}) {
      rpcs.push({ name, args });
      const result = options.rpc ? options.rpc(name, args) : ok(null);
      return Promise.resolve(result);
    },
  } as unknown as SupabaseClient;

  return { client, selects, inserts, updates, upserts, rpcs };
}

export { ok as fakeOk, failed as fakeError };
