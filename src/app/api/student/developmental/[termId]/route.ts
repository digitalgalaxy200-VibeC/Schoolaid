import { NextResponse } from "next/server";
import { verifyStudent } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { loadPublishedDevelopmentalCard } from "@/lib/developmental/service";

/**
 * GET /api/student/developmental/{termId}
 *
 * The student's own developmental card, frozen at publish time. Returns
 * `has_card: false` until the school publishes that class for the term, so the
 * results screen can fall back to the academic card or to "not available".
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ termId: string }> },
) {
  const { authorized, school_id, userId } = await verifyStudent();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { termId } = await params;
  const supabase = getServiceClient();

  const { data: student } = await supabase
    .from("students")
    .select("id, student_id, gender, photo_url, profiles(full_name)")
    .eq("profile_id", userId)
    .maybeSingle();

  if (!student) return NextResponse.json({ error: "Student not found" }, { status: 404 });

  const card = await loadPublishedDevelopmentalCard(supabase, student.id as string, termId);
  if (!card) return NextResponse.json({ has_card: false });

  const [{ data: school }, { data: term }, { data: klass }] = await Promise.all([
    supabase
      .from("schools")
      .select("name, logo_url, address, phone, email, motto")
      .eq("id", school_id)
      .single(),
    supabase
      .from("academic_terms")
      .select("name, session_id")
      .eq("id", termId)
      .eq("school_id", school_id)
      .maybeSingle(),
    supabase.from("classes").select("name").eq("id", card.class_id).maybeSingle(),
  ]);

  let sessionName = "";
  if (term?.session_id) {
    const { data: session } = await supabase
      .from("academic_sessions")
      .select("name")
      .eq("id", term.session_id)
      .maybeSingle();
    sessionName = (session?.name as string) ?? "";
  }

  const profile = Array.isArray(student.profiles) ? student.profiles[0] : student.profiles;

  return NextResponse.json({
    has_card: true,
    school: school ?? {},
    student: {
      name: (profile as { full_name?: string } | null)?.full_name ?? "Student",
      admission_number: student.student_id,
      photo_url: student.photo_url,
      gender: student.gender,
      class_name: (klass?.name as string | undefined) ?? "",
    },
    session: sessionName,
    term: (term?.name as string | undefined) ?? "",
    template_name: card.template_name,
    theme: card.theme,
    ratings: card.ratings,
    rows: card.rows,
    attendance: card.attendance,
    teacher_remark: card.teacher_remark,
    principal_remark: card.principal_remark,
    vacation: card.vacation,
    resumption: card.resumption,
    published_at: card.published_at,
  });
}
