import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Deciding whether a class is empty enough to delete.
 *
 * Deleting a class row does three different things to the tables that point at
 * it, depending on each foreign key:
 *  - CASCADE wipes rows (report card submissions, CBT tests, …),
 *  - SET NULL silently orphans rows (students, scores, term results, bills, …),
 *  - no action makes the delete fail (fee setup, AI import logs).
 *
 * None of that is acceptable for real school records, so a class may only be
 * deleted when every table below has no row for it. Configuration that only
 * describes the class (its subjects, staff, templates, report card policy,
 * promotion mappings) is not listed: it is meaningless without the class and is
 * removed with it.
 */
export type ClassUsageCheck = { table: string; column: string; label: string };

export const CLASS_USAGE_CHECKS: ClassUsageCheck[] = [
  { table: "students", column: "class_id", label: "students" },
  { table: "students", column: "graduation_class_id", label: "graduated students" },
  { table: "student_scores", column: "class_id", label: "scores" },
  { table: "term_results", column: "class_id", label: "term results" },
  { table: "report_card_submissions", column: "class_id", label: "report card submissions" },
  { table: "developmental_submissions", column: "class_id", label: "Early Years report card submissions" },
  { table: "developmental_published_cards", column: "class_id", label: "published Early Years report cards" },
  { table: "student_bills", column: "class_id", label: "student bills" },
  { table: "student_fees", column: "class_id", label: "student fee records" },
  { table: "class_fees", column: "class_id", label: "fee setup entries" },
  { table: "class_fee_overrides", column: "class_id", label: "fee overrides" },
  { table: "cbt_assessments", column: "class_id", label: "CBT tests" },
  { table: "promotion_run_items", column: "from_class_id", label: "promotion records" },
  { table: "promotion_run_items", column: "to_class_id", label: "promotion records" },
  { table: "attendance", column: "class_id", label: "attendance records" },
  { table: "enrollments", column: "class_id", label: "enrolments" },
  { table: "ai_import_logs", column: "class_id", label: "AI import records" },
];

export type ClassUsage = { label: string; count: number };

/** A table that an older database never got. It cannot hold rows for the class. */
function isMissingTable(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "42703" ||
    /does not exist|could not find the table/i.test(error.message ?? "")
  );
}

/**
 * Every kind of record still attached to the class, merged by label.
 * Throws if a check cannot be run, so an unreadable table never counts as empty.
 */
export async function findClassUsage(db: SupabaseClient, classId: string): Promise<ClassUsage[]> {
  const results = await Promise.all(
    CLASS_USAGE_CHECKS.map(async (check) => {
      const { count, error } = await db
        .from(check.table)
        .select("*", { count: "exact", head: true })
        .eq(check.column, classId);
      if (error) {
        if (isMissingTable(error)) return { label: check.label, count: 0 };
        throw new Error(`Could not check ${check.label}: ${error.message}`);
      }
      return { label: check.label, count: count ?? 0 };
    }),
  );
  return mergeUsage(results);
}

export function mergeUsage(rows: ClassUsage[]): ClassUsage[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.count > 0) totals.set(row.label, (totals.get(row.label) ?? 0) + row.count);
  }
  return [...totals].map(([label, count]) => ({ label, count }));
}

/** "This class still has 3 students and 1 CBT test. Move or remove them first." */
export function describeUsage(className: string, usage: ClassUsage[]): string {
  const parts = usage.map(({ label, count }) => `${count.toLocaleString()} ${count === 1 ? singular(label) : label}`);
  const list =
    parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${className} cannot be deleted because it still has ${list}. Move or remove them first.`;
}

function singular(label: string): string {
  if (label.endsWith("entries")) return label.slice(0, -"entries".length) + "entry";
  return label.endsWith("s") ? label.slice(0, -1) : label;
}
