import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Per-student CBT retake grants (Stage 1).
 *
 * A grant is an ADDITIONAL allowance for one student on one assessment. It is
 * additive and permanent: it never expires and is never deleted. A grant that
 * was made in error is corrected by reversing some (or all) of its unused
 * attempts, which records who reversed it, when, and why.
 *
 * The single allowance formula used everywhere is:
 *
 *     allowance = assessment.max_attempts
 *               + SUM(additional_attempts - reversed_attempts)  for that student
 *
 * Nothing here writes attempts, results or marks. A grant only changes how many
 * times `decideStartAttempt` will let a student start.
 *
 * SAFE BEFORE THE MIGRATION
 * -------------------------
 * `loadAttemptGrants` returns an empty list when the table does not exist (or
 * cannot be read), so the application can be deployed before migration 085 is
 * applied and every student simply keeps `max_attempts`.
 */

export type AttemptGrant = {
  id: string;
  school_id: string;
  assessment_id: string;
  student_id: string;
  additional_attempts: number;
  reversed_attempts: number;
  reason: string | null;
  granted_by: string | null;
  created_at: string;
  reversed_at: string | null;
  reversed_by: string | null;
  reversal_reason: string | null;
};

export const MAX_ADDITIONAL_ATTEMPTS = 50;

/** A reason must be substantive enough to mean something later. */
export const MIN_REVERSAL_REASON = 5;
export const MAX_REVERSAL_REASON = 1000;

const GRANT_COLUMNS =
  "id, school_id, assessment_id, student_id, additional_attempts, reversed_attempts, reason, granted_by, created_at, reversed_at, reversed_by, reversal_reason";

/**
 * True when the error means "migration 085 has not been applied here".
 *
 * PostgREST reports a table missing from its schema cache as PGRST205; a raw
 * Postgres missing-table error is 42P01. Both are expected before the migration
 * is applied and must not be treated as a broken read.
 */
export function isMissingGrantsTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return /does not exist|could not find the table|schema cache/i.test(message);
}

/**
 * Loads grants, tolerantly.
 *
 * `studentIds` narrows the read to the students the caller actually cares about.
 * Passing the caller's tenant-scoped client is preferred; the query still names
 * `school_id` explicitly so a misconfigured client cannot widen it.
 */
export async function loadAttemptGrants(
  supabase: SupabaseClient,
  args: {
    schoolId: string;
    /** One assessment (the teacher screens). */
    assessmentId?: string;
    /** Many assessments (the student dashboard lists several). */
    assessmentIds?: string[];
    studentIds?: string[];
  },
): Promise<AttemptGrant[]> {
  let query = supabase
    .from("cbt_attempt_grants")
    .select(GRANT_COLUMNS)
    .eq("school_id", args.schoolId)
    .order("created_at", { ascending: true });

  if (args.assessmentId) {
    query = query.eq("assessment_id", args.assessmentId);
  } else if (args.assessmentIds !== undefined) {
    // An explicit empty list means "nothing to read", not "every assessment".
    if (args.assessmentIds.length === 0) return [];
    query = query.in("assessment_id", args.assessmentIds);
  }

  if (args.studentIds !== undefined) {
    // An explicit empty roster means "nobody to show", not "every grant".
    if (args.studentIds.length === 0) return [];
    query = query.in("student_id", args.studentIds);
  }

  const { data, error } = await query;
  if (error) {
    // A missing table is the deploy-before-migration case and is silent on
    // purpose. Any other failure is logged once and still degrades to "no
    // grants", because refusing to start any examination would be worse.
    if (!isMissingGrantsTable(error)) {
      console.error("[cbt/grants] could not read attempt grants:", error.message);
    }
    return [];
  }

  // The generated database types do not know this table yet (migration 085),
  // so the rows are narrowed here rather than trusted as a parsed shape.
  const rows = (data ?? []) as unknown as Record<string, unknown>[];

  return rows.map((g) => ({
    id: g.id as string,
    school_id: g.school_id as string,
    assessment_id: g.assessment_id as string,
    student_id: g.student_id as string,
    additional_attempts: Number(g.additional_attempts),
    reversed_attempts: Number(g.reversed_attempts),
    reason: (g.reason as string | null) ?? null,
    granted_by: (g.granted_by as string | null) ?? null,
    created_at: g.created_at as string,
    reversed_at: (g.reversed_at as string | null) ?? null,
    reversed_by: (g.reversed_by as string | null) ?? null,
    reversal_reason: (g.reversal_reason as string | null) ?? null,
  }));
}

/** The unused part of a single grant. Never negative, even if data drifts. */
export function remainingGrant(grant: Pick<AttemptGrant, "additional_attempts" | "reversed_attempts">): number {
  return Math.max(0, Number(grant.additional_attempts) - Math.max(0, Number(grant.reversed_attempts)));
}

/** Total additional attempts still available across a student's grants. */
export function netGranted(grants: Pick<AttemptGrant, "additional_attempts" | "reversed_attempts">[]): number {
  return grants.reduce((sum, grant) => sum + remainingGrant(grant), 0);
}

/**
 * The number of attempts this student may use in total.
 *
 * The assessment's own `max_attempts` remains the base; grants only ever add to
 * it. A student with no grants gets exactly today's behaviour.
 */
export function resolveAllowance(
  maxAttempts: number,
  grants: Pick<AttemptGrant, "additional_attempts" | "reversed_attempts">[],
): number {
  const base = Number.isFinite(maxAttempts) ? Math.max(0, Math.floor(maxAttempts)) : 0;
  return base + netGranted(grants);
}

/**
 * The allowance that WOULD apply if `reverseAttempts` were taken back from one
 * grant. Pure, so the correction route can refuse before writing anything.
 */
export function allowanceAfterReversal(args: {
  maxAttempts: number;
  studentGrants: Pick<AttemptGrant, "id" | "additional_attempts" | "reversed_attempts">[];
  grantId: string;
  reverseAttempts: number;
}): number {
  const base = Number.isFinite(args.maxAttempts) ? Math.max(0, Math.floor(args.maxAttempts)) : 0;
  const granted = args.studentGrants.reduce((sum, grant) => {
    const reversed =
      Math.max(0, Number(grant.reversed_attempts)) +
      (grant.id === args.grantId ? args.reverseAttempts : 0);
    return sum + Math.max(0, Number(grant.additional_attempts) - reversed);
  }, 0);
  return base + granted;
}

export function validateGrantAmount(additional: number): { ok: true } | { error: string } {
  if (!Number.isInteger(additional) || additional < 1 || additional > MAX_ADDITIONAL_ATTEMPTS) {
    return { error: `grant between 1 and ${MAX_ADDITIONAL_ATTEMPTS} additional attempt(s)` };
  }
  return { ok: true };
}

/**
 * How many of a grant's attempts may still be reversed.
 *
 * Only UNUSED grant capacity can be taken back: reversing below what the student
 * has already sat would make their history exceed their allowance, which the
 * attempt engine would then read as an inconsistency.
 */
export function reverseableAttempts(
  grant: Pick<AttemptGrant, "additional_attempts" | "reversed_attempts">,
): number {
  return remainingGrant(grant);
}

/** One audited correction of a grant, written before the grant itself is moved. */
export async function recordGrantCorrection(
  supabase: SupabaseClient,
  args: {
    schoolId: string;
    assessmentId: string;
    studentId: string;
    actorId: string;
    previousValue: unknown;
    newValue: unknown;
    reason: string;
  },
): Promise<{ ok: true } | { error: string }> {
  const { error } = await supabase.from("cbt_correction_events").insert({
    school_id: args.schoolId,
    attempt_id: null,
    assessment_id: args.assessmentId,
    student_id: args.studentId,
    question_id: null,
    actor_id: args.actorId,
    action: "attempt_grant_correction",
    previous_value: args.previousValue,
    new_value: args.newValue,
    reason: args.reason,
  });

  return error ? { error: error.message } : { ok: true };
}
