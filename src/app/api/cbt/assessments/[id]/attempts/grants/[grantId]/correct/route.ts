import { NextResponse } from "next/server";
import { assessmentFailure, jsonError, openClientOr503, readJson, staffGate } from "@/lib/cbt/api";
import { authorizeCbtAssessment } from "@/lib/cbt/authz";
import { countUsedAttempts, type AttemptSummary } from "@/lib/cbt/delivery";
import {
  allowanceAfterReversal,
  loadAttemptGrants,
  recordGrantCorrection,
  reverseableAttempts,
} from "@/lib/cbt/grants";
import { ValidationErrors, number, text, uuid } from "@/lib/validate";

/**
 * POST /api/cbt/assessments/{id}/attempts/grants/{grantId}/correct — reverse
 * some (or all) of the still-unused attempts in a grant.
 *
 * This is the audited correction path Decision 1 requires. A grant is never
 * deleted; taking attempts back increases `reversed_attempts` and records who,
 * when and why in `cbt_correction_events`.
 *
 * It refuses to reverse below what the student has already used: an allowance
 * smaller than the attempt history would make `decideStartAttempt` read its own
 * data as inconsistent, and could silently strand an in-progress retake.
 */

type Params = { params: Promise<{ id: string; grantId: string }> };

export async function POST(request: Request, { params }: Params) {
  const gate = await staffGate(request);
  if (!gate.ok) return gate.response;
  const { actor } = gate;

  const { id, grantId } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors) || !uuid({ grantId }, "grantId", errors)) {
    return jsonError(400, "valid assessment and grant ids are required");
  }

  const body = await readJson(request);
  const reverse = number(body, "reverse_attempts", errors, {
    required: true,
    integer: true,
    min: 1,
    max: 50,
  });
  const reason = text(body, "reason", errors, { required: true, min: 5, max: 1000 });
  if (!errors.ok) return jsonError(400, errors.summary());

  const access = await authorizeCbtAssessment({ actor, assessmentId: id, intent: "staff" });
  if (!access.ok) return assessmentFailure(access);

  const opened = await openClientOr503(actor);
  if (!opened.ok) return opened.response;
  const scoped = opened.client;

  const { data: grant } = await scoped
    .from("cbt_attempt_grants")
    .select(
      "id, assessment_id, student_id, additional_attempts, reversed_attempts, reason, created_at, reversed_at",
    )
    .eq("id", grantId)
    .eq("assessment_id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();

  if (!grant) return jsonError(404, "grant not found");

  const grantRow = {
    id: grant.id as string,
    additional_attempts: Number(grant.additional_attempts),
    reversed_attempts: Number(grant.reversed_attempts),
  };

  const available = reverseableAttempts(grantRow);
  if ((reverse as number) > available) {
    return jsonError(
      400,
      available === 0
        ? "this grant has no unused attempts left to reverse"
        : `only ${available} unused attempt(s) can be reversed from this grant`,
    );
  }

  const [{ data: attemptRows }, { data: assessment }, allGrants] = await Promise.all([
    scoped
      .from("cbt_attempts")
      .select("status")
      .eq("school_id", actor.schoolId)
      .eq("assessment_id", id)
      .eq("student_id", grant.student_id),
    scoped
      .from("cbt_assessments")
      .select("max_attempts")
      .eq("id", id)
      .eq("school_id", actor.schoolId)
      .maybeSingle(),
    loadAttemptGrants(scoped, {
      schoolId: actor.schoolId,
      assessmentId: id,
      studentIds: [grant.student_id as string],
    }),
  ]);

  const used = countUsedAttempts((attemptRows ?? []) as Pick<AttemptSummary, "status">[]);
  const maxAttempts = Number(assessment?.max_attempts ?? 0);
  const allowanceAfter = allowanceAfterReversal({
    maxAttempts,
    studentGrants: allGrants,
    grantId,
    reverseAttempts: reverse as number,
  });

  if (allowanceAfter < used) {
    return jsonError(
      409,
      `this student has already used ${used} attempt(s); reversing would leave an allowance of ${allowanceAfter}`,
    );
  }

  const nextReversed = grantRow.reversed_attempts + (reverse as number);

  // Audit first, on the same convention as `setOfficialAttempt`: if the audit
  // row cannot be written, the grant does not move.
  const audit = await recordGrantCorrection(scoped, {
    schoolId: actor.schoolId,
    assessmentId: id,
    studentId: grant.student_id as string,
    actorId: actor.profileId,
    previousValue: {
      reversed_attempts: grantRow.reversed_attempts,
      allowance: allowanceAfterReversal({
        maxAttempts,
        studentGrants: allGrants,
        grantId,
        reverseAttempts: 0,
      }),
    },
    newValue: {
      reversed_attempts: nextReversed,
      allowance: allowanceAfter,
      reverse_attempts: reverse,
    },
    reason: reason as string,
  });
  if ("error" in audit) return jsonError(500, audit.error);

  const { data: updated, error } = await scoped
    .from("cbt_attempt_grants")
    .update({
      reversed_attempts: nextReversed,
      reversed_at: new Date().toISOString(),
      reversed_by: actor.profileId,
      reversal_reason: reason,
    })
    .eq("id", grantId)
    .eq("school_id", actor.schoolId)
    .select(
      "id, additional_attempts, reversed_attempts, reason, granted_by, created_at, reversed_at, reversed_by, reversal_reason",
    )
    .single();

  if (error) return jsonError(500, error.message);

  return NextResponse.json({ grant: updated, allowance: allowanceAfter });
}
