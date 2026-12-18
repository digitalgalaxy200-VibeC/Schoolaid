/**
 * Read every row a query matches.
 *
 * Supabase returns at most 1,000 rows per request, so a large class's scores
 * would otherwise be cut off silently. The ids are also split into chunks so an
 * `.in()` filter never builds a URL too long for the API.
 *
 * `build` receives one chunk of ids and must return a fresh query each call
 * (the helper adds `.range()` to it).
 */
const PAGE_SIZE = 1000;
const ID_CHUNK = 150;

type RangeQuery<T> = {
  range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
};

export async function fetchAllRows<T>(
  ids: string[],
  build: (chunk: string[]) => RangeQuery<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += ID_CHUNK) {
    const chunk = ids.slice(start, start + ID_CHUNK);
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await build(chunk).range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(error.message);
      const page = data ?? [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
  }
  return rows;
}
