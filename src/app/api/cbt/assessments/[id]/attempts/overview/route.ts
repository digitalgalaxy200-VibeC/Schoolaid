import { NextResponse } from "next/server";
import { assessmentFailure, jsonError, openClientOr503, staffGate } from "@/lib/cbt/api";
import { authorizeCbtAssessment } from "@/lib/cbt/authz";
import { countUsedAttempts, type AttemptSummary } from "@/lib/cbt/delivery";
import { loadAttemptGrants, netGranted, resolveAllowance } from "@/lib/cbt/grants";
import { ValidationErrors, uuid } from "@/lib/validate";

/**
 * GET /api/cbt/assessments/{id}/attempts/overview — the "Manage Student
 * Attempts" worklist.
 *
 * One request answers three questions for a teacher standing on the marking
 * screen:
 *
 *   - how many attempts has each student used,
 *   - how many may they use (base limit plus individually granted retakes),
 *   - what is the full attempt and grant history behind that number?
 *
 * Read-only. Grants are written by the sibling routes, and nothing here touches
 * `cbt_attempts`, `cbt_results` or `student_scores`.
 *
 * The roster is the assessment's class, filtered to active students, exactly as
 * the marking worklist does — the two screens must describe the same class.
 */

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const gate = await staffGate(request);
  if (!gate.ok) return gate.response;
  const { actor } = gate;

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) return jsonError(400, "a valid assessment id is required");

  const access = await authorizeCbtAssessment({ actor, assessmentId: id, intent: "staff" });
  if (!access.ok) return assessmentFailure(access);

  const opened = await openClientOr503(actor);
  if (!opened.ok) return opened.response;
  const scoped = opened.client;

  const { data: assessment } = await scoped
    .from("cbt_assessments")
    .select("id, title, class_id, status, max_attempts")
    .eq("id", id)
    .eq("school_id", actor.schoolId)
    .maybeSingle();
  if (!assessment) return jsonError(404, "assessment not found");

  const maxAttempts = Number(assessment.max_attempts);

  const { data: studentRows } = await scoped
    .from("students")
    .select("id, profiles!inner(full_name, is_active)")
    .eq("school_id", actor.schoolId)
    .eq("class_id", assessment.class_id)
    .eq("profiles.is_active", true)
    .order("id");

  const students = (studentRows ?? []).map((s) => {
    const profile = Array.isArray(s.profiles) ? s.profiles[0] : s.profiles;
    return {
      student_id: s.id as string,
      name: (profile?.full_name as string) ?? "Unnamed student",
    };
  });
  const studentIds = students.map((s) => s.student_id);

  const { data: attemptRows } = studentIds.length
    ? await scoped
        .from("cbt_attempts")
        .select("id, student_id, attempt_number, status, started_at, submitted_at, marked_at, expires_at")
        .eq("school_id", actor.schoolId)
        .eq("assessment_id", id)
        .in("student_id", studentIds)
        .order("attempt_number")
    : { data: [] };

  const attempts = attemptRows ?? [];
  const attemptIds = attempts.map((a) => a.id as string);

  const { data: resultRows } = attemptIds.length
    ? await scoped
        .from("cbt_results")
        .select("attempt_id, total_score, max_score, percentage, is_official")
        .eq("school_id", actor.schoolId)
        .in("attempt_id", attemptIds)
    : { data: [] };

  const resultByAttempt = new Map((resultRows ?? []).map((r) => [r.attempt_id as string, r]));

  // Staff can read grants; the explicit school filter still holds if this client
  // is ever misconfigured. A missing table (pre-migration) reads as no grants.
  const grants = await loadAttemptGrants(scoped, {
    schoolId: actor.schoolId,
    assessmentId: id,
    studentIds,
  });

  const grantsByStudent = new Map<string, typeof grants>();
  for (const grant of grants) {
    const list = grantsByStudent.get(grant.student_id) ?? [];
    list.push(grant);
    grantsByStudent.set(grant.student_id, list);
  }

  const payload = students.map((student) => {
    const own = attempts.filter((a) => a.student_id === student.student_id);
    const ownGrants = grantsByStudent.get(student.student_id) ?? [];

    const used = countUsedAttempts(own as Pick<AttemptSummary, "status">[]);
    const allowance = resolveAllowance(maxAttempts, ownGrants);
    const remaining = Math.max(0, allowance - used);
    const live = own.some((a) => a.status === "in_progress");

    const status = live
      ? "in_progress"
      : used === 0
        ? "not_started"
        : remaining > 0
          ? "attempts_remaining"
          : "completed";

    return {
      student_id: student.student_id,
      name: student.name,
      attempts_used: used,
      max_attempts: maxAttempts,
      granted: netGranted(ownGrants),
      allowance,
      remaining,
      status,
      attempts: own.map((a) => {
        const result = resultByAttempt.get(a.id as string);
        return {
          id: a.id as string,
          attempt_number: Number(a.attempt_number),
          status: a.status as string,
          submitted_at: (a.submitted_at as string | null) ?? null,
          total_score: result ? Number(result.total_score) : null,
          max_score: result ? Number(result.max_score) : null,
          percentage: result?.percentage ?? null,
          is_official: result?.is_official === true,
        };
      }),
      grants: ownGrants.map((g) => ({
        id: g.id,
        additional_attempts: g.additional_attempts,
        reversed_attempts: g.reversed_attempts,
        reason: g.reason,
        granted_by: g.granted_by,
        created_at: g.created_at,
        reversed_at: g.reversed_at,
        reversal_reason: g.reversal_reason,
      })),
    };
  });

  return NextResponse.json({
    assessment: {
      id: assessment.id,
      title: assessment.title,
      class_id: assessment.class_id,
      status: assessment.status,
      max_attempts: maxAttempts,
    },
    students: payload,
    summary: {
      class_size: payload.length,
      students_with_grants: payload.filter((s) => s.granted > 0).length,
      total_granted_attempts: payload.reduce((sum, s) => sum + s.granted, 0),
    },
  });
}
