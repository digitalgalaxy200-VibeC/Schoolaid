import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { getActiveTerm, resolveTemplateRows } from "@/lib/report-card";
import { listResolvedReportCardPolicies } from "@/lib/report-card-policy";
import { resolveDevelopmentalTemplateForClass } from "@/lib/developmental/service";
import { visibleCategories } from "@/lib/developmental/types";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  academicProgress,
  developmentalProgress,
  displayStatus,
  type Progress,
} from "@/lib/report-card-progress";

export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const activeTerm = await getActiveTerm(school_id);
  if (!activeTerm) return NextResponse.json({ activeTerm: null, classes: [] });

  const supabase = getServiceClient();

  const { data: classTeachers } = await supabase
    .from("class_teachers")
    .select("class_id, role, classes(name, grade_level), teachers(profiles(full_name))")
    .eq("school_id", school_id)
    .eq("is_active", true)
    .eq("role", "primary");

  const classMap = new Map<string, { id: string; name: string; grade: string; formTeacher: string }>();
  for (const ct of (classTeachers || []) as any[]) {
    const cls = Array.isArray(ct.classes) ? ct.classes[0] : ct.classes;
    const teacher = Array.isArray(ct.teachers) ? ct.teachers[0] : ct.teachers;
    const profile = teacher ? (Array.isArray(teacher.profiles) ? teacher.profiles[0] : teacher.profiles) : null;
    classMap.set(ct.class_id, {
      id: ct.class_id,
      name: cls?.name || "Unknown",
      grade: cls?.grade_level || "",
      formTeacher: profile?.full_name || "Unassigned",
    });
  }

  const classIds = Array.from(classMap.keys());
  if (classIds.length === 0) return NextResponse.json({ activeTerm, classes: [] });

  const [{ data: submissions }, { data: studentCounts }, { data: devSubmissions }, resolved] =
    await Promise.all([
      supabase
        .from("report_card_submissions")
        .select("class_id, status, submitted_by, submitted_at, reviewed_at")
        .eq("school_id", school_id)
        .eq("term_id", activeTerm.id)
        .in("class_id", classIds),
      supabase.from("students").select("class_id, profiles!inner(is_active)").eq("school_id", school_id).eq("profiles.is_active", true).in("class_id", classIds),
      supabase
        .from("developmental_submissions")
        .select("class_id, status, submitted_at, reviewed_at, publication_version, return_reason")
        .eq("school_id", school_id)
        .eq("term_id", activeTerm.id)
        .in("class_id", classIds),
      listResolvedReportCardPolicies(supabase, school_id),
    ]);

  const formatByClass = new Map(resolved.map((row) => [row.classId, row.format] as const));

  const submitterIds = [...new Set((submissions || []).map((s) => s.submitted_by).filter(Boolean))] as string[];
  const submitterNames = new Map<string, string>();
  if (submitterIds.length > 0) {
    const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", submitterIds);
    for (const p of profiles || []) submitterNames.set(p.id, p.full_name);
  }

  const countMap = new Map<string, number>();
  for (const r of studentCounts || []) countMap.set(r.class_id, (countMap.get(r.class_id) || 0) + 1);

  // Progress: how much of each class's report card has actually been filled in.
  // The class review page runs the same calculation, so the two always agree.
  const { data: allClassStudents } = await supabase
    .from("students")
    .select("id, class_id, profiles!inner(is_active)")
    .eq("school_id", school_id)
    .eq("profiles.is_active", true)
    .in("class_id", classIds);
  const studentsByClass = new Map<string, string[]>();
  for (const s of allClassStudents || []) {
    const list = studentsByClass.get(s.class_id) ?? [];
    list.push(s.id);
    studentsByClass.set(s.class_id, list);
  }

  const academicIds = classIds.filter((id) => formatByClass.get(id) !== "developmental");
  const developmentalIds = classIds.filter((id) => formatByClass.get(id) === "developmental");

  const [classSubjectsRes, componentsByClass, statementsByClass, scoreRows, ratingRows] = await Promise.all([
    academicIds.length
      ? supabase
          .from("class_subjects")
          .select("class_id, subject_id")
          .eq("school_id", school_id)
          .eq("is_active", true)
          .in("class_id", academicIds)
      : Promise.resolve({ data: [] as { class_id: string; subject_id: string }[] }),
    Promise.all(
      academicIds.map(async (id) => {
        const rows = await resolveTemplateRows(
          school_id, id, "class_components_templates", "components_templates", "components_rows", "display_order", supabase,
        );
        return [id, rows.map((r) => String(r.id))] as const;
      }),
    ),
    Promise.all(
      developmentalIds.map(async (id) => {
        const resolvedTemplate = await resolveDevelopmentalTemplateForClass(supabase, school_id, id);
        const statementIds = resolvedTemplate
          ? visibleCategories(resolvedTemplate.template.categories)
              .flatMap((category) => category.statements.map((statement) => statement.id))
              .filter((sid): sid is string => Boolean(sid))
          : [];
        return [id, statementIds] as const;
      }),
    ),
    fetchAllRows<{ student_id: string; subject_id: string; component_id: string; score: unknown }>(
      academicIds.flatMap((id) => studentsByClass.get(id) ?? []),
      (chunk) =>
        supabase
          .from("student_scores")
          .select("student_id, subject_id, component_id, score")
          .eq("school_id", school_id)
          .eq("term_id", activeTerm.id)
          .in("student_id", chunk)
          .order("student_id")
          .order("subject_id")
          .order("component_id"),
    ),
    fetchAllRows<{ student_id: string; statement_id: string; rating_option_id: unknown }>(
      developmentalIds.flatMap((id) => studentsByClass.get(id) ?? []),
      (chunk) =>
        supabase
          .from("developmental_ratings")
          .select("student_id, statement_id, rating_option_id")
          .eq("school_id", school_id)
          .eq("term_id", activeTerm.id)
          .in("student_id", chunk)
          .order("student_id")
          .order("statement_id"),
    ),
  ]);

  const subjectsByClass = new Map<string, string[]>();
  for (const row of classSubjectsRes.data || []) {
    const list = subjectsByClass.get(row.class_id) ?? [];
    list.push(row.subject_id);
    subjectsByClass.set(row.class_id, list);
  }
  const componentMap = new Map(componentsByClass);
  const statementMap = new Map(statementsByClass);

  const progressByClass = new Map<string, Progress>();
  for (const id of academicIds) {
    progressByClass.set(
      id,
      academicProgress({
        studentIds: studentsByClass.get(id) ?? [],
        subjectIds: subjectsByClass.get(id) ?? [],
        componentIds: componentMap.get(id) ?? [],
        scores: scoreRows,
      }),
    );
  }
  for (const id of developmentalIds) {
    progressByClass.set(
      id,
      developmentalProgress({
        studentIds: studentsByClass.get(id) ?? [],
        statementIds: statementMap.get(id) ?? [],
        ratings: ratingRows,
      }),
    );
  }

  const classes = classIds.map((id) => {
    const c = classMap.get(id)!;
    const format = formatByClass.get(id) ?? "academic";
    const sub = (submissions || []).find((s) => s.class_id === id);
    const devSub = (devSubmissions || []).find((s) => s.class_id === id);
    const rawStatus =
      format === "developmental" ? devSub?.status : sub?.status;
    const progress = progressByClass.get(id) ?? { filled: 0, expected: 0, percent: null };
    return {
      ...c,
      format,
      studentCount: countMap.get(id) || 0,
      status: displayStatus(rawStatus, progress),
      progress,
      submittedAt:
        (format === "developmental" ? devSub?.submitted_at : sub?.submitted_at) || null,
      submittedBy:
        format === "developmental"
          ? null
          : sub?.submitted_by
            ? submitterNames.get(sub.submitted_by) || null
            : null,
      reviewedAt:
        (format === "developmental" ? devSub?.reviewed_at : sub?.reviewed_at) || null,
      returnReason: format === "developmental" ? devSub?.return_reason ?? null : null,
    };
  });

  return NextResponse.json({ activeTerm, classes });
}
