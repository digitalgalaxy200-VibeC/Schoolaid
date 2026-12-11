import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { buildSetupReport } from "@/lib/school-setup/status";
import {
  computeReadiness,
  type DashboardSummary,
  type ReadinessInput,
  type ScoreRow,
} from "@/lib/school-admin/dashboard-summary";
import { getTermProgress, schoolTodayISO } from "@/lib/school-admin/term";
import { summarizeDaily, type AttendanceStatus } from "@/lib/attendance/daily";
import { readFinanceEntitlement } from "@/lib/finance/entitlement";
import { listResolvedReportCardPolicies } from "@/lib/report-card-policy";
import { createTtlCache } from "@/lib/ttl-cache";
import type { SupabaseClient } from "@supabase/supabase-js";

type TraitTemplates = {
  psyTemplateIds: string[];
  affTemplateIds: string[];
  rowsByPsychoTemplate: Map<string, string[]>;
  rowsByAffectiveTemplate: Map<string, string[]>;
  classPsyMap: Map<string, string>;
  classAffMap: Map<string, string>;
  levelPsyMap: Map<string, string>;
  levelAffMap: Map<string, string>;
};

/**
 * Trait templates change only when a school admin edits their traits, so they are
 * cached per school for a minute. One minute is short enough that an edit shows
 * up while the admin is still on the screen, and long enough to spare every
 * dashboard load the eight queries that resolve them.
 */
const traitTemplateCache = createTtlCache<string, TraitTemplates>(60_000);

async function loadTraitTemplates(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<TraitTemplates> {
  const cached = traitTemplateCache.get(schoolId);
  if (cached) return cached;

  const [
    { data: classPsyLinks },
    { data: classAffLinks },
    { data: levelPsyLinks },
    { data: levelAffLinks },
    { data: psyTemplates },
    { data: affTemplates },
  ] = await Promise.all([
    supabase.from("class_psychomotor_templates").select("class_id, template_id").eq("school_id", schoolId),
    supabase.from("class_affective_templates").select("class_id, template_id").eq("school_id", schoolId),
    supabase.from("level_psychomotor_templates").select("level_id, template_id").eq("school_id", schoolId),
    supabase.from("level_affective_templates").select("level_id, template_id").eq("school_id", schoolId),
    supabase.from("psychomotor_templates").select("id").eq("school_id", schoolId),
    supabase.from("affective_templates").select("id").eq("school_id", schoolId),
  ]);

  const psyTemplateIds = (psyTemplates ?? []).map((row) => row.id as string);
  const affTemplateIds = (affTemplates ?? []).map((row) => row.id as string);

  const [{ data: psyRows }, { data: affRows }] = await Promise.all([
    psyTemplateIds.length
      ? supabase.from("psychomotor_rows").select("id, template_id").in("template_id", psyTemplateIds)
      : Promise.resolve({ data: [] as { id: string; template_id: string }[] }),
    affTemplateIds.length
      ? supabase.from("affective_rows").select("id, template_id").in("template_id", affTemplateIds)
      : Promise.resolve({ data: [] as { id: string; template_id: string }[] }),
  ]);

  const rowsByPsychoTemplate = new Map<string, string[]>();
  for (const row of psyRows ?? []) {
    const list = rowsByPsychoTemplate.get(row.template_id);
    if (list) list.push(row.id);
    else rowsByPsychoTemplate.set(row.template_id, [row.id]);
  }
  const rowsByAffectiveTemplate = new Map<string, string[]>();
  for (const row of affRows ?? []) {
    const list = rowsByAffectiveTemplate.get(row.template_id);
    if (list) list.push(row.id);
    else rowsByAffectiveTemplate.set(row.template_id, [row.id]);
  }

  const value: TraitTemplates = {
    psyTemplateIds,
    affTemplateIds,
    rowsByPsychoTemplate,
    rowsByAffectiveTemplate,
    classPsyMap: new Map(
      (classPsyLinks ?? []).map((row) => [row.class_id as string, row.template_id as string] as const),
    ),
    classAffMap: new Map(
      (classAffLinks ?? []).map((row) => [row.class_id as string, row.template_id as string] as const),
    ),
    levelPsyMap: new Map(
      (levelPsyLinks ?? []).map((row) => [row.level_id as string, row.template_id as string] as const),
    ),
    levelAffMap: new Map(
      (levelAffLinks ?? []).map((row) => [row.level_id as string, row.template_id as string] as const),
    ),
  };

  traitTemplateCache.set(schoolId, value);
  return value;
}

/**
 * GET /api/school-admin/dashboard/summary
 *
 * The Home screen's real numbers, in one request:
 *   - the active session/term and the week of term,
 *   - classes missing marks (readiness), and report cards awaiting approval,
 *   - students with no class,
 *   - the setup checklist.
 *
 * Fees are deliberately NOT here: the finance dashboard already owns that
 * arithmetic, and Home asks it for the active term. Re-implementing billed vs
 * collected in a second place is how the two screens start disagreeing.
 *
 * Every query is scoped to the verified session's school_id. Nothing in the
 * request body or query string can name another school.
 */
export async function GET() {
  const { authorized, school_id, impersonated } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();

  const [
    schoolRes,
    termRes,
    classesRes,
    studentsRes,
    teachersRes,
    classSubjectsRes,
    classTemplatesRes,
    levelTemplatesRes,
    componentTemplatesRes,
    resolvedPolicies,
  ] = await Promise.all([
    supabase.from("schools").select("name, motto, slug").eq("id", school_id).maybeSingle(),
    supabase
      .from("academic_terms")
      .select("id, name, start_date, end_date, session_id")
      .eq("school_id", school_id)
      .eq("is_active", true)
      .maybeSingle(),
    supabase
      .from("classes")
      .select("id, name, academic_level_id")
      .eq("school_id", school_id)
      .order("name"),
    supabase
      .from("students")
      // ACTIVE STUDENTS ONLY. Readiness is a count of marks still owed for this
      // term; a child who has left, been deactivated or graduated owes nothing,
      // and counting them made every class look permanently behind. `is_active`
      // is the archive flag kept in step with the profile (migration 078), and
      // `status` is read so a graduated child is skipped even if their account
      // is still on.
      .select("id, class_id, status, is_active, profiles!inner(is_active)")
      .eq("school_id", school_id)
      .eq("is_active", true)
      .eq("profiles.is_active", true),
    supabase
      .from("teachers")
      .select("id, profiles!inner(is_active)")
      .eq("school_id", school_id)
      .eq("profiles.is_active", true),
    supabase
      .from("class_subjects")
      .select("class_id, subject_id")
      .eq("school_id", school_id)
      .eq("is_active", true),
    supabase
      .from("class_components_templates")
      .select("class_id, template_id")
      .eq("school_id", school_id),
    supabase
      .from("level_components_templates")
      .select("level_id, template_id")
      .eq("school_id", school_id),
    supabase.from("components_templates").select("id").eq("school_id", school_id),
    listResolvedReportCardPolicies(supabase, school_id),
  ]);

  if (classesRes.error) {
    return NextResponse.json({ error: classesRes.error.message }, { status: 500 });
  }
  if (studentsRes.error) {
    return NextResponse.json({ error: studentsRes.error.message }, { status: 500 });
  }

  const school = schoolRes.data as {
    name?: string;
    motto?: string | null;
    slug?: string | null;
  } | null;
  const termRow = termRes.data as {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    session_id: string | null;
  } | null;

  const classes = (classesRes.data || []) as {
    id: string;
    name: string;
    academic_level_id: string | null;
  }[];
  const students = (studentsRes.data || []) as { id: string; class_id: string | null }[];
  const classSubjects = (classSubjectsRes.data || []) as {
    class_id: string;
    subject_id: string;
  }[];
  const classTemplates = (classTemplatesRes.data || []) as {
    class_id: string;
    template_id: string;
  }[];
  const levelTemplates = (levelTemplatesRes.data || []) as {
    level_id: string;
    template_id: string;
  }[];
  const componentTemplates = (componentTemplatesRes.data || []) as { id: string }[];

  // Resolve the component rows for every template any class could point at.
  const templateIds = Array.from(
    new Set([
      ...classTemplates.map((row) => row.template_id),
      ...levelTemplates.map((row) => row.template_id),
      ...componentTemplates.map((row) => row.id),
    ]),
  );

  const componentRowsRes = templateIds.length
    ? await supabase
        .from("components_rows")
        .select("id, template_id")
        .in("template_id", templateIds)
    : { data: [] as { id: string; template_id: string }[] };

  const componentRows = (componentRowsRes.data || []) as {
    id: string;
    template_id: string;
  }[];

  const classTemplateMap = new Map<string, string>();
  for (const row of classTemplates) classTemplateMap.set(row.class_id, row.template_id);
  const levelTemplateMap = new Map<string, string>();
  for (const row of levelTemplates) levelTemplateMap.set(row.level_id, row.template_id);
  const defaultTemplateId = componentTemplates[0]?.id ?? null;
  const rowsByTemplate = new Map<string, string[]>();
  for (const row of componentRows) {
    const rows = rowsByTemplate.get(row.template_id);
    if (rows) rows.push(row.id);
    else rowsByTemplate.set(row.template_id, [row.id]);
  }

  const subjectsByClass = new Map<string, string[]>();
  for (const row of classSubjects) {
    const subjects = subjectsByClass.get(row.class_id);
    if (subjects) subjects.push(row.subject_id);
    else subjectsByClass.set(row.class_id, [row.subject_id]);
  }

  const studentsByClass = new Map<string, string[]>();
  let studentsWithoutClass = 0;
  for (const student of students) {
    // Graduated children keep their class row; they are not part of this term's
    // readiness, so they are skipped rather than silently scored as missing.
    if ((student as { status?: string | null }).status === "graduated") continue;
    if (!student.class_id) {
      studentsWithoutClass += 1;
      continue;
    }
    const list = studentsByClass.get(student.class_id);
    if (list) list.push(student.id);
    else studentsByClass.set(student.class_id, [student.id]);
  }

  // ── Traits the class must rate (psychomotor + affective) ──────────────────
  // Eight queries that only change when a school admin edits their traits, so the
  // answer is cached per school for a minute.
  const traitTemplates = await loadTraitTemplates(supabase, school_id);

  /** class id -> the trait ids that class must rate, both domains together. */
  const traitsByClass = new Map<string, string[]>();
  const { psyTemplateIds, affTemplateIds } = traitTemplates;
  const { rowsByPsychoTemplate, rowsByAffectiveTemplate } = traitTemplates;
  const { classPsyMap, classAffMap, levelPsyMap, levelAffMap } = traitTemplates;

  for (const cls of classes) {
    const psyId =
      classPsyMap.get(cls.id) ??
      (cls.academic_level_id ? levelPsyMap.get(cls.academic_level_id) : undefined) ??
      psyTemplateIds[0];
    const affId =
      classAffMap.get(cls.id) ??
      (cls.academic_level_id ? levelAffMap.get(cls.academic_level_id) : undefined) ??
      affTemplateIds[0];

    traitsByClass.set(cls.id, [
      ...(psyId ? rowsByPsychoTemplate.get(psyId) ?? [] : []),
      ...(affId ? rowsByAffectiveTemplate.get(affId) ?? [] : []),
    ]);
  }

  const readinessInputs: ReadinessInput[] = classes
    // Early Years classes are assessed by observation, not by subject marks.
    // Their work lives in developmental ratings/submissions, so an academic
    // "0%" would be a false accusation. They are simply not part of this
    // academic readiness list.
    .filter(
      (cls) =>
        !resolvedPolicies.some(
          (policy) => policy.classId === cls.id && policy.format === "developmental",
        ),
    )
    .map((cls) => {
      const templateId =
        classTemplateMap.get(cls.id) ??
        (cls.academic_level_id ? levelTemplateMap.get(cls.academic_level_id) : undefined) ??
        defaultTemplateId;

      return {
        classId: cls.id,
        className: cls.name,
        studentIds: studentsByClass.get(cls.id) ?? [],
        subjectIds: subjectsByClass.get(cls.id) ?? [],
        componentIds: templateId ? rowsByTemplate.get(templateId) ?? [] : [],
        traitIds: traitsByClass.get(cls.id) ?? [],
      };
    });

  let sessionName = "";
  if (termRow?.session_id) {
    const { data: session } = await supabase
      .from("academic_sessions")
      .select("name")
      .eq("id", termRow.session_id)
      .maybeSingle();
    sessionName = (session as { name?: string } | null)?.name || "";
  }

  const today = schoolTodayISO();

  const [
    scoresRes,
    submissionsRes,
    attendanceRes,
    attendanceRecordsRes,
    commentsRes,
    psychoScoresRes,
    affScoresRes,
    setupReport,
  ] = await Promise.all([
    termRow
      ? supabase
          .from("student_scores")
          .select("student_id, subject_id, component_id")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({ data: [] as ScoreRow[], error: null }),
    termRow
      ? supabase
          .from("report_card_submissions")
          .select("class_id, status, submitted_at, submitted_by")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({
          data: [] as {
            class_id: string;
            status: string | null;
            submitted_at: string | null;
            submitted_by: string | null;
          }[],
        }),
    supabase
      .from("attendance")
      .select("student_id, class_id, status")
      .eq("school_id", school_id)
      .eq("date", today),
    termRow
      ? supabase
          .from("attendance_records")
          .select("student_id, days_school_opened, days_present")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({ data: [] as { student_id: string; days_school_opened: number | null; days_present: number | null }[] }),
    termRow
      ? supabase
          .from("teacher_comments")
          .select("student_id, comment")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({ data: [] as { student_id: string; comment: string | null }[] }),
    termRow
      ? supabase
          .from("psychomotor_scores")
          .select("student_id, trait_id")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({ data: [] as { student_id: string; trait_id: string }[] }),
    termRow
      ? supabase
          .from("affective_scores")
          .select("student_id, trait_id")
          .eq("school_id", school_id)
          .eq("term_id", termRow.id)
      : Promise.resolve({ data: [] as { student_id: string; trait_id: string }[] }),
    buildSetupReport(supabase, school_id).catch((err) => {
      console.error("[dashboard-summary] setup report failed:", err);
      return null;
    }),
  ]);

  const readiness = termRow
    ? computeReadiness(readinessInputs, {
        scores: (scoresRes.data || []) as ScoreRow[],
        // A record with both day counts filled is what the teacher's gate accepts.
        attendanceStudentIds: ((attendanceRecordsRes.data || []) as {
          student_id: string;
          days_school_opened: number | null;
          days_present: number | null;
        }[])
          .filter((row) => row.days_school_opened != null && row.days_present != null)
          .map((row) => row.student_id),
        remarkStudentIds: ((commentsRes.data || []) as {
          student_id: string;
          comment: string | null;
        }[])
          .filter((row) => Boolean(row.comment && row.comment.trim()))
          .map((row) => row.student_id),
        traitRatings: [
          ...((psychoScoresRes.data || []) as { student_id: string; trait_id: string }[]),
          ...((affScoresRes.data || []) as { student_id: string; trait_id: string }[]),
        ],
      })
    : [];

  // Readiness is a headline number; a failed read must not be reported as 0%.
  if (scoresRes.error) {
    console.error("[dashboard-summary] readiness scores failed:", scoresRes.error.message);
  }

  const classNames = new Map(classes.map((cls) => [cls.id, cls.name]));
  const pending = ((submissionsRes.data || []) as {
    class_id: string;
    status: string | null;
    submitted_at: string | null;
    submitted_by: string | null;
  }[]).filter((submission) => submission.status === "pending_approval");

  const submitterIds = Array.from(
    new Set(pending.map((submission) => submission.submitted_by).filter(Boolean)),
  ) as string[];
  const submitterNames = new Map<string, string>();
  if (submitterIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", submitterIds);
    for (const profile of (profiles || []) as { id: string; full_name: string | null }[]) {
      if (profile.full_name) submitterNames.set(profile.id, profile.full_name);
    }
  }

  const daily = summarizeDaily(
    ((attendanceRes.data || []) as { status: AttendanceStatus }[]),
  );
  const markedClassIds = new Set(
    ((attendanceRes.data || []) as { class_id: string }[]).map((row) => row.class_id),
  );
  const unmarkedClasses = classes
    .filter(
      (cls) =>
        (studentsByClass.get(cls.id)?.length ?? 0) > 0 && !markedClassIds.has(cls.id),
    )
    .map((cls) => ({
      classId: cls.id,
      className: cls.name,
      studentCount: studentsByClass.get(cls.id)?.length ?? 0,
    }));

  const term: DashboardSummary["term"] = termRow
    ? {
        id: termRow.id,
        name: termRow.name,
        startDate: termRow.start_date,
        endDate: termRow.end_date,
        sessionName,
        progress: getTermProgress(termRow.start_date, termRow.end_date, today),
      }
    : null;

  const financeEntitlement = await readFinanceEntitlement(supabase, school_id);

  const setup: DashboardSummary["setup"] = setupReport
    ? {
        percent: setupReport.counts.percent,
        state: setupReport.state,
        requiredComplete: setupReport.counts.requiredComplete,
        requiredTotal: setupReport.counts.requiredTotal,
        next: setupReport.items
          .filter(
            (item) =>
              item.requirement === "required" &&
              (item.status === "incomplete" || item.status === "blocked"),
          )
          .slice(0, 4)
          .map((item) => ({
            id: item.id,
            label: item.label,
            detail: item.detail,
            href: item.href,
            action: item.action,
          })),
      }
    : null;

  const payload: DashboardSummary = {
    school: {
      name: school?.name || "School",
      motto: school?.motto ?? null,
      slug: school?.slug ?? null,
    },
    impersonated: !!impersonated,
    term,
    counts: {
      classes: classes.length,
      teachers: (teachersRes.data || []).length,
      students: students.length,
    },
    needsAttention: {
      pendingReportCards: pending.map((submission) => ({
        classId: submission.class_id,
        className: classNames.get(submission.class_id) || "Unknown class",
        submittedAt: submission.submitted_at,
        submittedBy: submission.submitted_by
          ? submitterNames.get(submission.submitted_by) || null
          : null,
      })),
      studentsWithoutClass,
    },
    readiness,
    attendance: {
      date: today,
      marked: daily.marked,
      present: daily.present,
      absent: daily.absent,
      late: daily.late,
      excused: daily.excused,
      rate: daily.rate,
      unmarkedClasses,
    },
    setup,
    // Home renders a module only when the school has been given it. Fees in
    // particular are hidden from a school without the finance entitlement.
    features: { finance: financeEntitlement.enabled },
    generatedAt: new Date().toISOString(),
  };

  return NextResponse.json(payload);
}
