import { NextResponse } from "next/server";
import { verifyTeacher } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  isDevelopmentalLocked,
  resolveDevelopmentalTemplateForClass,
  saveRatings,
} from "@/lib/developmental/service";
import { completion, visibleCategories, type RatingValue } from "@/lib/developmental/types";
import { resolveTermDates } from "@/lib/developmental/service";

type Params = { params: Promise<{ classId: string }> };

/**
 * GET  /api/teacher/developmental/{classId} — the tick sheet for one class
 * POST /api/teacher/developmental/{classId} — save one student's ticks
 *
 * Every write is checked three ways: the class must be this teacher's class, the
 * statement must belong to the template assigned to that class, and the rating
 * must be one of that template's options. A tick cannot be smuggled in from
 * another school, another class, or another template.
 */
async function authorise(classId: string) {
  const teacher = await verifyTeacher();
  if (!teacher.authorized || !teacher.school_id || !teacher.userId) return { error: 401 as const };

  const supabase = getServiceClient();
  const { data: cls } = await supabase
    .from("classes")
    .select("id, name, grade_level")
    .eq("id", classId)
    .eq("school_id", teacher.school_id)
    .maybeSingle();
  if (!cls) return { error: 404 as const };

  if (!teacher.all_classes) {
    const { data: teacherRow } = await supabase
      .from("teachers")
      .select("id")
      .eq("profile_id", teacher.userId)
      .eq("school_id", teacher.school_id)
      .maybeSingle();
    const { data: owns } = teacherRow
      ? await supabase
          .from("class_teachers")
          .select("id")
          .eq("school_id", teacher.school_id)
          .eq("class_id", classId)
          .eq("teacher_id", teacherRow.id)
          .eq("is_active", true)
          .maybeSingle()
      : { data: null };
    if (!owns) return { error: 403 as const };
  }

  // The class always gets a template: its own when usable, otherwise the
  // SchoolAid default. Only a non-developmental class returns null here.
  const resolved = await resolveDevelopmentalTemplateForClass(
    supabase,
    teacher.school_id,
    classId,
  );
  if (!resolved) return { error: 409 as const };

  if (resolved.source === "platform_default") {
    console.warn(
      `[teacher/developmental] class ${classId} is using the SchoolAid default (${resolved.reason}).`,
    );
  }

  return {
    supabase,
    school_id: teacher.school_id,
    userId: teacher.userId,
    cls,
    template: resolved.template,
  };
}

export async function GET(_request: Request, { params }: Params) {
  const { classId } = await params;
  const auth = await authorise(classId);

  if ("error" in auth) {
    const message =
      auth.error === 409
        ? "This class does not use a developmental report card."
        : auth.error === 403
          ? "You are not the class teacher for this class."
          : auth.error === 404
            ? "Class not found."
            : "Unauthorized";
    return NextResponse.json({ error: message }, { status: auth.error });
  }

  const { supabase, school_id, cls, template } = auth;

  const { data: term } = await supabase
    .from("academic_terms")
    .select("id, name")
    .eq("school_id", school_id)
    .eq("is_active", true)
    .maybeSingle();
  if (!term) return NextResponse.json({ error: "No active term" }, { status: 400 });

  const { data: students } = await supabase
    .from("students")
    .select("id, student_id, photo_url, gender, profiles!inner(full_name, is_active)")
    .eq("school_id", school_id)
    .eq("class_id", classId)
    .eq("profiles.is_active", true);

  const studentIds = (students ?? []).map((s) => s.id as string);

  // Only ratings that belong to the class's CURRENT template may reach the sheet.
  // A class whose template was switched can still hold rows pointing at the old
  // template's statement ids; posting those back would be rejected as smuggled
  // statements, and they would show in the UI as invisible stale ticks.
  const statementIds = visibleCategories(template.categories)
    .flatMap((category) => category.statements.map((statement) => statement.id))
    .filter((id): id is string => Boolean(id));

  const [{ data: ratingRows }, { data: attendanceRows }, { data: commentRows }, { data: submission }] =
    await Promise.all([
      studentIds.length && statementIds.length
        ? supabase
            .from("developmental_ratings")
            .select("student_id, statement_id, rating_option_id")
            .eq("school_id", school_id)
            .eq("term_id", term.id)
            .in("student_id", studentIds)
            .in("statement_id", statementIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      studentIds.length
        ? supabase
            .from("attendance_records")
            .select("student_id, days_school_opened, days_present, days_absent")
            .eq("school_id", school_id)
            .eq("term_id", term.id)
            .in("student_id", studentIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      studentIds.length
        ? supabase
            .from("teacher_comments")
            .select("student_id, comment")
            .eq("school_id", school_id)
            .eq("term_id", term.id)
            .in("student_id", studentIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
      supabase
        .from("developmental_submissions")
        .select("status, publication_version")
        .eq("school_id", school_id)
        .eq("class_id", classId)
        .eq("term_id", term.id)
        .maybeSingle(),
    ]);

  const ratingsByStudent = new Map<string, Record<string, string>>();
  for (const row of ratingRows ?? []) {
    const key = row.student_id as string;
    const map = ratingsByStudent.get(key) ?? {};
    map[row.statement_id as string] = row.rating_option_id as string;
    ratingsByStudent.set(key, map);
  }

  const roster = (students ?? [])
    .map((s) => {
      const profile = Array.isArray(s.profiles) ? s.profiles[0] : s.profiles;
      const values = ratingsByStudent.get(s.id as string) ?? {};
      return {
        student_id: s.id as string,
        admission_no: (s.student_id as string | null) ?? null,
        photo_url: (s.photo_url as string | null) ?? null,
        gender: (s.gender as string | null) ?? null,
        name: ((profile as { full_name?: string } | null)?.full_name as string) ?? "Unnamed student",
        ratings: values,
        completion: completion(template.categories, values),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // The card prints the same vacation/resumption dates the school sets on
  // Report Cards → Settings; the preview must not show a dash for them.
  const dates = await resolveTermDates(supabase, school_id, classId, term.id);

  return NextResponse.json({
    class: cls,
    term: { id: term.id, name: term.name },
    vacation: dates.vacation,
    resumption: dates.resumption,
    template: {
      id: template.id,
      name: template.name,
      theme: template.theme ?? "classic",
      categories: visibleCategories(template.categories),
      ratings: template.ratings.filter((r) => r.is_active !== false),
    },
    students: roster,
    attendance: attendanceRows ?? [],
    remarks: commentRows ?? [],
    submission: submission ?? null,
  });
}

export async function POST(request: Request, { params }: Params) {
  const { classId } = await params;
  const auth = await authorise(classId);
  if ("error" in auth) {
    return NextResponse.json(
      {
        error:
          auth.error === 409
            ? "This class does not use a developmental report card."
            : "Unauthorized",
      },
      { status: auth.error },
    );
  }

  const { supabase, school_id, userId, template } = auth;
  const body = (await request.json().catch(() => ({}))) as {
    student_id?: string;
    term_id?: string;
    values?: Array<{ statement_id?: string; rating_option_id?: string }>;
  };

  const studentId = typeof body.student_id === "string" ? body.student_id : "";
  const termId = typeof body.term_id === "string" ? body.term_id : "";
  if (!studentId || !termId) {
    return NextResponse.json({ error: "student_id and term_id are required" }, { status: 400 });
  }

  // Locked while submitted, approved or published — the same rule the academic
  // card follows. A returned or retracted class is editable again.
  const { data: submission } = await supabase
    .from("developmental_submissions")
    .select("status")
    .eq("school_id", school_id)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();
  if (isDevelopmentalLocked(submission?.status as string | null)) {
    return NextResponse.json(
      { error: "This class has been submitted. It is locked until the School Admin returns or publishes it." },
      { status: 423 },
    );
  }

  const { data: student } = await supabase
    .from("students")
    .select("id")
    .eq("id", studentId)
    .eq("school_id", school_id)
    .eq("class_id", classId)
    .maybeSingle();
  if (!student) {
    return NextResponse.json({ error: "Student not found in this class" }, { status: 404 });
  }

  const { data: term } = await supabase
    .from("academic_terms")
    .select("id")
    .eq("id", termId)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!term) return NextResponse.json({ error: "Term not found" }, { status: 404 });

  const statementIds = new Set(
    visibleCategories(template.categories).flatMap((c) =>
      c.statements.map((s) => s.id as string),
    ),
  );
  const optionIds = new Set(
    template.ratings.filter((r) => r.is_active !== false).map((r) => r.id as string),
  );

  const values: RatingValue[] = [];
  for (const raw of body.values ?? []) {
    const statementId = typeof raw.statement_id === "string" ? raw.statement_id : "";
    const optionId = typeof raw.rating_option_id === "string" ? raw.rating_option_id : "";
    if (!statementIds.has(statementId)) {
      return NextResponse.json(
        { error: "That statement is not on this class's template." },
        { status: 400 },
      );
    }
    if (!optionIds.has(optionId)) {
      return NextResponse.json({ error: "That rating is not on this template." }, { status: 400 });
    }
    values.push({ statement_id: statementId, rating_option_id: optionId });
  }

  const result = await saveRatings(supabase, school_id, userId ?? null, studentId, termId, values);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ saved: result.value.saved });
}
