import { NextResponse } from "next/server";
import { assessmentFailure, jsonError, openClientOr503, readJson, staffGate } from "@/lib/cbt/api";
import { authorizeCbtAssessment } from "@/lib/cbt/authz";
import { correctResultScore } from "@/lib/cbt/corrections";
import { readReportCardLock } from "@/lib/report-card";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, number, text, uuid } from "@/lib/validate";

/**
 * POST /api/cbt/attempts/{id}/correct-score — correct the FINAL total of a marked
 * attempt.
 *
 * This is the deliberate adjustment a teacher makes when the paper itself was
 * right but the total needs to move (a mis-keyed answer, a moderation decision).
 * It is NOT a marking action: per-answer awards go through /mark, and this route
 * never touches the attempt's answers.
 *
 * A REASON IS REQUIRED. The correction is written to `cbt_correction_events`
 * before the result is updated — the same order the marking path uses, so a
 * failure can never leave a score nobody authorised.
 *
 * WHAT IT REFUSES, AND WHY
 *   - an attempt still `submitted` (theory answers unmarked): the total is not
 *     final yet, and the next award would overwrite the correction;
 *   - a class+term whose report cards are locked (pending_approval / approved /
 *     published): PD-3. The School Admin retracts first, exactly as for manual
 *     scores — otherwise CBT and the report card would disagree about a
 *     published result;
 *   - a score above the paper's maximum or below zero.
 */

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const gate = await staffGate(request);
  if (!gate.ok) return gate.response;
  const { actor } = gate;

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) return jsonError(400, "a valid attempt id is required");

  const body = await readJson(request);
  const newScore = number(body, "new_score", errors, { required: true, min: 0 });
  const reason = text(body, "reason", errors, { required: true, max: 1000 });
  if (!errors.ok) return jsonError(400, errors.summary());
  if (newScore === null || !reason) {
    return jsonError(400, "new_score and reason are required");
  }

  const opened = await openClientOr503(actor);
  if (!opened.ok) return opened.response;
  const scoped = opened.client;

  const { data: attempt } = await scoped
    .from("cbt_attempts")
    .select("id, assessment_id, student_id, status")
    .eq("id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();
  if (!attempt) return jsonError(404, "attempt not found");

  if (attempt.status === "submitted") {
    return jsonError(
      409,
      "This paper still has written answers to mark. Finish marking it before correcting the total.",
    );
  }
  if (attempt.status !== "marked") {
    return jsonError(
      409,
      `Only a marked attempt can have its score corrected (this one is ${attempt.status}).`,
    );
  }

  // Same class/subject guard every staff route uses.
  const access = await authorizeCbtAssessment({
    actor,
    assessmentId: attempt.assessment_id,
    intent: "staff",
  });
  if (!access.ok) return assessmentFailure(access);

  const { data: result } = await scoped
    .from("cbt_results")
    .select("total_score, max_score")
    .eq("attempt_id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();
  if (!result) return jsonError(409, "no computed result exists for this attempt");

  // PD-3, read from the assessment's own class+term rather than the request.
  const lock = await readReportCardLock(
    scoped,
    actor.schoolId,
    access.assessment.classId,
    access.assessment.termId,
  );
  if (lock.locked) {
    return jsonError(
      423,
      "These report cards are published and locked. A School Admin must retract " +
        "them, with a reason, before the score can be corrected.",
    );
  }

  // A score already pushed into the report card is not a refusal: a retracted
  // class is exactly when corrections happen. We only tell the caller that the
  // result must be published again for the report card to pick the new total up.
  const { data: link } = await scoped
    .from("cbt_score_links")
    .select("id")
    .eq("attempt_id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();

  // The audit row and the result update both run with the service client: RLS
  // gives teachers no write policy on `cbt_correction_events` or `cbt_results`.
  const corrected = await correctResultScore(getServiceClient(), {
    schoolId: actor.schoolId,
    assessmentId: attempt.assessment_id,
    attemptId: id,
    studentId: attempt.student_id ?? null,
    actorId: actor.profileId,
    newScore,
    reason,
    maxScore: Number(result.max_score),
    currentScore: Number(result.total_score),
    now: new Date(),
  });
  if ("error" in corrected) return jsonError(400, corrected.error);

  const maxScore = Number(result.max_score);
  return NextResponse.json({
    ok: true,
    total_score: newScore,
    max_score: maxScore,
    percentage: maxScore > 0 ? Math.round((newScore / maxScore) * 10000) / 100 : null,
    pushed_to_report_card: Boolean(link),
  });
}
