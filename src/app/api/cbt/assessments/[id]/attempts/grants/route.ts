import { NextResponse } from "next/server";
import { assessmentFailure, jsonError, openClientOr503, readJson, staffGate } from "@/lib/cbt/api";
import { authorizeCbtAssessment } from "@/lib/cbt/authz";
import {
  isMissingGrantsTable,
  loadAttemptGrants,
  resolveAllowance,
} from "@/lib/cbt/grants";
import { ValidationErrors, number, text, uuid } from "@/lib/validate";

/**
 * POST /api/cbt/assessments/{id}/attempts/grants — grant EXTRA attempts to one
 * student on this paper.
 *
 * The grant is additive and permanent. It does not reopen the paper for anyone
 * else, and it does not bypass the paper's own status: if the assessment is not
 * available to students, the grant is recorded but the student cannot start
 * until the teacher makes the paper available again. "Manage Attempts" says so
 * on screen.
 *
 * Authorization is the same staff check every CBT authoring route uses, plus a
 * class check: a teacher may not grant attempts to a student who is not in this
 * assessment's class, even inside their own school.
 */

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const gate = await staffGate(request);
  if (!gate.ok) return gate.response;
  const { actor } = gate;

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) return jsonError(400, "a valid assessment id is required");

  const body = await readJson(request);
  const studentId = uuid(body, "student_id", errors, { required: true });
  const additional = number(body, "additional_attempts", errors, {
    required: true,
    integer: true,
    min: 1,
    max: 50,
  });
  const reason = text(body, "reason", errors, { max: 1000 });
  if (!errors.ok) return jsonError(400, errors.summary());
  // `uuid(..., { required: true })` guarantees this once `errors.ok` is true;
  // stating it narrows the type for the queries below.
  if (!studentId) return jsonError(400, "a valid student id is required");

  const access = await authorizeCbtAssessment({ actor, assessmentId: id, intent: "staff" });
  if (!access.ok) return assessmentFailure(access);

  const opened = await openClientOr503(actor);
  if (!opened.ok) return opened.response;
  const scoped = opened.client;

  // The student must be an ACTIVE member of this assessment's class in this
  // school. Both filters are explicit; RLS is not the only barrier.
  const { data: student } = await scoped
    .from("students")
    .select("id, class_id, profiles!inner(is_active)")
    .eq("id", studentId)
    .eq("school_id", actor.schoolId)
    .eq("class_id", access.assessment.classId)
    .maybeSingle();

  if (!student) {
    return jsonError(403, "that student is not in this assessment's class");
  }

  const profile = Array.isArray(student.profiles) ? student.profiles[0] : student.profiles;
  if ((profile?.is_active as boolean | undefined) === false) {
    return jsonError(409, "that student's account is inactive");
  }

  const { data: assessment } = await scoped
    .from("cbt_assessments")
    .select("max_attempts")
    .eq("id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();

  const { data: grant, error } = await scoped
    .from("cbt_attempt_grants")
    .insert({
      school_id: actor.schoolId,
      assessment_id: id,
      student_id: studentId,
      additional_attempts: additional,
      reason: reason ?? null,
      granted_by: actor.profileId,
    })
    .select(
      "id, additional_attempts, reversed_attempts, reason, granted_by, created_at",
    )
    .single();

  if (error) {
    if (isMissingGrantsTable(error)) {
      return jsonError(
        503,
        "Retake grants are not enabled on this database yet: migration 085 has not been applied.",
      );
    }
    return jsonError(500, error.message);
  }

  // Read the allowance back so the client can show the new total without
  // reconstructing the rule itself.
  const allGrants = await loadAttemptGrants(scoped, {
    schoolId: actor.schoolId,
    assessmentId: id,
    studentIds: [studentId],
  });
  const allowance = resolveAllowance(Number(assessment?.max_attempts ?? 0), allGrants);

  return NextResponse.json({ grant, allowance }, { status: 201 });
}
