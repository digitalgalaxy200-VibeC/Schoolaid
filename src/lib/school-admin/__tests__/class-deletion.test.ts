import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLASS_USAGE_CHECKS, describeUsage, findClassUsage, mergeUsage } from "../class-deletion";

/** A fake client whose count for each table.column comes from `counts`. */
function fakeDb(
  counts: Record<string, number>,
  errors: Record<string, { code?: string; message: string }> = {},
): SupabaseClient {
  return {
    from(table: string) {
      return {
        select() {
          return {
            eq(column: string) {
              const key = `${table}.${column}`;
              return Promise.resolve(
                errors[key] ? { count: null, error: errors[key] } : { count: counts[key] ?? 0, error: null },
              );
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
}

describe("findClassUsage", () => {
  it("is empty when nothing points at the class", async () => {
    expect(await findClassUsage(fakeDb({}), "c1")).toEqual([]);
  });

  it("reports each kind of record, merging checks with the same label", async () => {
    const usage = await findClassUsage(
      fakeDb({
        "students.class_id": 2,
        "promotion_run_items.from_class_id": 1,
        "promotion_run_items.to_class_id": 3,
      }),
      "c1",
    );
    expect(usage).toEqual([
      { label: "students", count: 2 },
      { label: "promotion records", count: 4 },
    ]);
  });

  it("treats a table the database never had as empty", async () => {
    const usage = await findClassUsage(
      fakeDb({}, { "enrollments.class_id": { code: "42P01", message: 'relation "enrollments" does not exist' } }),
      "c1",
    );
    expect(usage).toEqual([]);
  });

  it("refuses to call a class empty when a check fails", async () => {
    await expect(
      findClassUsage(fakeDb({}, { "student_bills.class_id": { code: "500", message: "timeout" } }), "c1"),
    ).rejects.toThrow(/student bills/);
  });

  it("checks students, results and finance records", () => {
    const keys = CLASS_USAGE_CHECKS.map((c) => `${c.table}.${c.column}`);
    for (const key of ["students.class_id", "students.graduation_class_id", "term_results.class_id", "student_bills.class_id", "class_fees.class_id"]) {
      expect(keys).toContain(key);
    }
  });
});

describe("describeUsage", () => {
  it("names what is left, in singular or plural", () => {
    expect(describeUsage("JSS 1", [{ label: "students", count: 1 }])).toBe(
      "JSS 1 cannot be deleted because it still has 1 student. Move or remove them first.",
    );
    expect(
      describeUsage("JSS 1", [
        { label: "students", count: 3 },
        { label: "fee setup entries", count: 1 },
        { label: "CBT tests", count: 2 },
      ]),
    ).toBe("JSS 1 cannot be deleted because it still has 3 students, 1 fee setup entry and 2 CBT tests. Move or remove them first.");
  });

  it("drops zero counts when merging", () => {
    expect(mergeUsage([{ label: "scores", count: 0 }])).toEqual([]);
  });
});
