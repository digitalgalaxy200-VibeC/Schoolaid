import { NextResponse } from "next/server";
import { assessmentFailure, actorGate, jsonError, openClientOr503 } from "@/lib/cbt/api";
import { authorizeCbtAssessment, createCbtLookups } from "@/lib/cbt/authz";
import { createAttempt, decideStartAttempt, loadAttempts } from "@/lib/cbt/delivery";
import { loadAttemptGrants, resolveAllowance } from "@/lib/cbt/grants";
import { readQuestionMediaMap } from "@/lib/cbt/media";
import { getServiceClient } from "@/lib/supabase/service";
import type { QuestionType } from "@/lib/cbt/attempt";
import { ValidationErrors, uuid } from "@/lib/validate";

/**
 * POST /api/cbt/assessments/{id}/attempts — start an attempt as the signed-in
 * student.
 *
 * WHY THIS ROUTE TOUCHES THE SERVICE CLIENT
 * -----------------------------------------
 * Two rows are written here — the attempt and its frozen snapshot — and both
 * are server-owned by design (migration 046: a student has SELECT-only access
 * to `cbt_attempts`, "timing is server-owned", and to `cbt_attempt_questions`).
 * The snapshot additionally carries the answer key, which students cannot read.
 * Both writes therefore use the service client.
 *
 * The service client here is not a substitute for authorization: it runs only
 * after `authorizeCbtAssessment` and the start decision have passed on the
 * student's own scoped client, and every value written comes from that
 * authorization — never from the request body. A student inserting an attempt
 * directly over REST is still refused by policy; the transport harness pins
 * that refusal (D11).
 */

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const gate = await actorGate(request);
  if (!gate.ok) return gate.response;
  const { actor } = gate;

  const { id: assessmentId } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ assessmentId }, "assessmentId", errors)) {
    return jsonError(400, "a valid assessment id is required");
  }

  const access = await authorizeCbtAssessment({ actor, assessmentId, intent: "student" });
  if (!access.ok) return assessmentFailure(access);

  const opened = await openClientOr503(actor);
  if (!opened.ok) return opened.response;
  const scoped = opened.client;

  const lookups = createCbtLookups(scoped, actor.schoolId);
  const student = await lookups.getStudentForProfile(actor.profileId);
  if (!student) return jsonError(403, "no student record for this account in this school");

  const now = new Date();
  const attempts = await loadAttempts(scoped, {
    schoolId: actor.schoolId,
    assessmentId,
    studentId: student.studentId,
  });

  // `access.assessment` comes from the guard, so the runtime fields below are
  // read from one place rather than re-queried and possibly disagreeing.
  const { data: runtime } = await scoped
    .from("cbt_assessments")
    .select("max_attempts, time_limit_minutes, official_attempt_rule, status")
    .eq("id", assessmentId)
    .eq("school_id", actor.schoolId)
    .maybeSingle();
  if (!runtime) return jsonError(404, "assessment not found");

  // The bank and the question snapshots are read with the service client —
  // students may not read those. Individual retake grants are staff bookkeeping
  // too, so the same client counts them. This is NOT an authorization shortcut:
  // the student id comes from their own profile above, and the grant read names
  // the school and this assessment explicitly.
  const service = getServiceClient();

  // Migration 085 may not be applied yet. `loadAttemptGrants` then returns an
  // empty list, so the allowance falls back to `max_attempts` — identical to the
  // behaviour before grants existed.
  const grants = await loadAttemptGrants(service, {
    schoolId: actor.schoolId,
    assessmentId,
    studentIds: [student.studentId],
  });
  const allowance = resolveAllowance(Number(runtime.max_attempts), grants);

  // The paper's sections, frozen into the attempt below. Read separately and
  // tolerantly: the `sections` column arrives with migration 062, and an
  // un-migrated database should mean "no section headers", not a student who
  // cannot start their test.
  const { data: sectionRow } = await scoped
    .from("cbt_assessments")
    .select("sections")
    .eq("id", assessmentId)
    .eq("school_id", actor.schoolId)
    .maybeSingle();
  const sections = Array.isArray(sectionRow?.sections)
    ? (sectionRow.sections as { label?: unknown; instruction?: unknown }[])
        .filter((s) => s && typeof s.label === "string" && (s.label as string).trim() !== "")
        .map((s) => ({
          label: (s.label as string).trim(),
          instruction:
            typeof s.instruction === "string" && s.instruction.trim() !== ""
              ? s.instruction.trim()
              : null,
        }))
    : null;

  const decision = decideStartAttempt({
    assessment: {
      id: assessmentId,
      status: runtime.status,
      max_attempts: Number(runtime.max_attempts),
      allowance,
      time_limit_minutes: runtime.time_limit_minutes ?? null,
      official_attempt_rule: runtime.official_attempt_rule,
    },
    attempts,
    now,
  });

  if (!decision.allowed) {
    // A live attempt is not an error the student should have to guess at: hand
    // back its id so the client can resume it rather than showing a dead end.
    const resume = "resume" in decision ? decision.resume : undefined;
    return NextResponse.json(
      { error: decision.reason, code: decision.code, resume_attempt_id: resume?.id ?? null },
      { status: resume ? 409 : 403 },
    );
  }

  // The bank is read with the service client — students may not read it.

  const { data: links } = await service
    .from("cbt_assessment_questions")
    .select("question_id, display_order, marks_override")
    .eq("assessment_id", assessmentId)
    .eq("school_id", actor.schoolId)
    .order("display_order");

  const questionIds = (links ?? []).map((l) => l.question_id as string);
  if (questionIds.length === 0) {
    return jsonError(409, "this assessment has no questions");
  }

  const [{ data: questions }, { data: options }, { data: answerKeys }, mediaMap] = await Promise.all([
    service
      .from("cbt_questions")
      .select("id, question_type, question_text, marks, section")
      .eq("school_id", actor.schoolId)
      .in("id", questionIds),
    service
      .from("cbt_question_options")
      .select("id, question_id, label, option_text, display_order")
      .eq("school_id", actor.schoolId)
      .in("question_id", questionIds)
      .order("display_order"),
    service
      .from("cbt_question_answer_keys")
      .select("question_id, correct_option_id, model_answer, marking_rubric")
      .eq("school_id", actor.schoolId)
      .in("question_id", questionIds),
    // Students cannot read media rows; the snapshot freezes the path here and
    // the read route signs it per request.
    readQuestionMediaMap(service, actor.schoolId, questionIds),
  ]);

  const marksOverrides: Record<string, number> = {};
  for (const link of links ?? []) {
    if (link.marks_override !== null && link.marks_override !== undefined) {
      marksOverrides[link.question_id as string] = Number(link.marks_override);
    }
  }

  const created = await createAttempt(service, {
    schoolId: actor.schoolId,
    assessmentId,
    studentId: student.studentId,
    studentProfileId: actor.profileId,
    attemptNumber: (attempts.at(-1)?.attempt_number ?? 0) + 1,
    timeLimitMinutes: runtime.time_limit_minutes ?? null,
    questionIds,
    questionSources: (questions ?? []).map((q) => ({
      id: q.id,
      question_type: q.question_type as QuestionType,
      question_text: q.question_text,
      marks: Number(q.marks),
      section: (q.section as string | null) ?? null,
      media: mediaMap.get(q.id as string) ?? null,
    })),
    options: (options ?? []) as {
      id: string;
      question_id: string;
      label: string | null;
      option_text: string;
      display_order: number;
    }[],
    answerKeys: (answerKeys ?? []) as {
      question_id: string;
      correct_option_id: string | null;
      model_answer: string | null;
      marking_rubric: string | null;
    }[],
    marksOverrides,
    sections,
    now,
  });

  if ("error" in created) return jsonError(409, created.error);

  return NextResponse.json({ attempt_id: created.attemptId }, { status: 201 });
}
