/**
 * Which classes a bulk action may touch.
 *
 * The list screen disables a button when nothing selected is eligible, and the
 * server enforces the same rule per class — so an ineligible class is never sent
 * and never silently half-processed.
 */

export type BulkAction = "approve" | "publish" | "return";

export type BulkEligibleClass = {
  status: string;
  format?: "academic" | "developmental";
};

export function eligibleForBulk(cls: BulkEligibleClass, action: BulkAction): boolean {
  if (action === "approve") return cls.status === "pending_approval";
  if (action === "publish") {
    // Early Years cards are issued by approval; there is no second publish step.
    return cls.status === "approved" && cls.format !== "developmental";
  }
  return cls.status === "pending_approval" || cls.status === "approved";
}

/** "3 of 5 approved. Not done: Year 4 — Only approved classes can be published" */
export function summariseBulkResults(
  action: BulkAction,
  results: { className: string | null; ok: boolean; error?: string }[],
): string {
  const verb = action === "approve" ? "approved" : action === "publish" ? "published" : "returned";
  const failed = results.filter((row) => !row.ok);
  const done = results.length - failed.length;

  if (failed.length === 0) {
    return `${done} ${done === 1 ? "class" : "classes"} ${verb}.`;
  }

  return `${done} of ${results.length} ${verb}. Not done: ${failed
    .map((row) => `${row.className ?? "class"} — ${row.error ?? "refused"}`)
    .join("; ")}`;
}
