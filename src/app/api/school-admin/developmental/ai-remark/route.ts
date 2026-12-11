import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { resolveDevelopmentalTemplateForClass } from "@/lib/developmental/service";
import { generateDevelopmentalRemarkWithAi } from "@/lib/developmental/ai-remark";

/**
 * POST /api/school-admin/developmental/ai-remark
 *
 * Writes the Principal's Comment for ONE child on an Early Years card.
 *
 * It is deliberately a developmental route: it reads the child's own template
 * (categories and indicators as the school configured them), the rating columns,
 * the attendance register and, when one exists, the previous term's assessment.
 * It never reads marks, because a developmental card has none.
 *
 * AI is best effort. When it is off, out of credits or failing, the deterministic
 * remark from `lib/developmental/remark.ts` is saved instead and the response says
 * so, so the screen can be honest about where the text came from.
 */
export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { student_id?: string; term_id?: string } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { student_id, term_id } = body;
  if (!student_id || !term_id) {
    return NextResponse.json({ error: "student_id and term_id are required" }, { status: 400 });
  }

  const supabase = getServiceClient();

  // Tenant guard: the child must belong to this school.
  const { data: student } = await supabase
    .from("students")
    .select("id, class_id, profiles(full_name)")
    .eq("id", student_id)
    .eq("school_id", school_id)
    .maybeSingle();

  if (!student?.class_id) {
    return NextResponse.json({ error: "Student not found in this school" }, { status: 404 });
  }

  const { data: term } = await supabase
    .from("academic_terms")
    .select("id, name, start_date")
    .eq("id", term_id)
    .eq("school_id", school_id)
    .maybeSingle();

  if (!term) {
    return NextResponse.json({ error: "Term not found in this school" }, { status: 404 });
  }

  const resolved = await resolveDevelopmentalTemplateForClass(supabase, school_id, student.class_id);
  if (!resolved) {
    return NextResponse.json(
      { error: "This class does not use a developmental report card." },
      { status: 409 },
    );
  }
  const template = resolved.template;

  const [{ data: ratingRows }, { data: attendance }, { data: previousTerm }] = await Promise.all([
    supabase
      .from("developmental_ratings")
      .select("statement_id, rating_option_id")
      .eq("school_id", school_id)
      .eq("student_id", student_id)
      .eq("term_id", term_id),
    supabase
      .from("attendance_records")
      .select("days_school_opened, days_present")
      .eq("school_id", school_id)
      .eq("student_id", student_id)
      .eq("term_id", term_id)
      .maybeSingle(),
    supabase
      .from("academic_terms")
      .select("id, start_date")
      .eq("school_id", school_id)
      .lt("start_date", term.start_date)
      .order("start_date", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const values: Record<string, string> = {};
  for (const row of ratingRows ?? []) {
    values[row.statement_id as string] = row.rating_option_id as string;
  }

  // The previous term's ticks, read against the SAME template. A template that
  // has since been edited yields fewer comparable indicators — the generator
  // matches by indicator text, so a changed indicator is ignored rather than
  // reported as a regression.
  let previous: {
    categories: typeof template.categories;
    ratings: typeof template.ratings;
    values: Record<string, string>;
    attendance: null;
  } | null = null;

  if (previousTerm?.id) {
    const { data: previousRows } = await supabase
      .from("developmental_ratings")
      .select("statement_id, rating_option_id")
      .eq("school_id", school_id)
      .eq("student_id", student_id)
      .eq("term_id", previousTerm.id);

    if (previousRows && previousRows.length > 0) {
      const previousValues: Record<string, string> = {};
      for (const row of previousRows) {
        previousValues[row.statement_id as string] = row.rating_option_id as string;
      }
      previous = {
        categories: template.categories,
        ratings: template.ratings,
        values: previousValues,
        attendance: null,
      };
    }
  }

  const profile = Array.isArray(student.profiles) ? student.profiles[0] : student.profiles;
  const fullName = (profile as { full_name?: string | null } | null)?.full_name ?? "";

  const result = await generateDevelopmentalRemarkWithAi(supabase, {
    schoolId: school_id,
    actorProfileId: userId,
    input: {
      categories: template.categories,
      ratings: template.ratings,
      values,
      attendance: attendance
        ? { daysOpened: attendance.days_school_opened, daysPresent: attendance.days_present }
        : null,
      childName: fullName || null,
      previous,
    },
  });

  // Saved as a generated remark (is_manual = false), so regenerating replaces it
  // and a later resubmission may refresh it, exactly like the academic flow.
  const { error } = await supabase.from("school_admin_comments").upsert(
    {
      school_id,
      student_id,
      term_id,
      comment: result.text,
      is_manual: false,
    },
    { onConflict: "student_id,term_id" },
  );

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabase.from("report_card_audit_logs").insert({
    school_id,
    class_id: student.class_id,
    term_id,
    user_id: userId,
    action: "developmental_remark_ai",
    details: { student_id, source: result.source, ai_error: result.aiError ?? null },
  });

  return NextResponse.json({
    comment: result.text,
    source: result.source,
    aiError: result.aiError ?? null,
  });
}
