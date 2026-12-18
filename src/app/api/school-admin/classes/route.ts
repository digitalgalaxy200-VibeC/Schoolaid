import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { describeUsage, findClassUsage } from "@/lib/school-admin/class-deletion";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getServiceClient();

  // Get classes
  const { data: classes } = await supabase
    .from("classes")
    .select("*")
    .eq("school_id", school_id)
    .order("grade_level")
    .order("name");

  if (!classes || classes.length === 0) return NextResponse.json([]);

  // Get primary teachers for all classes
  // Explicitly select nested fields so Supabase returns a consistent shape
  const classIds = classes.map((c) => c.id);
  const { data: classTeachers } = await supabase
    .from("class_teachers")
    .select("class_id, role, teacher_id, teachers!inner(profile_id, profiles!inner(full_name))")
    .eq("school_id", school_id)
    .in("class_id", classIds)
    .eq("role", "primary")
    .eq("is_active", true);

  // Build map: class_id → primary teacher name
  // Supabase may return `profiles` as an array OR an object depending on schema — normalise both shapes
  const teacherMap = new Map<string, string>();
  for (const ct of (classTeachers || []) as any[]) {
    if (ct.role !== "primary") continue;
    // profiles can be an array (one-to-many FK) or a single object (one-to-one FK)
    const rawProfiles = ct.teachers?.profiles;
    const profile = Array.isArray(rawProfiles) ? rawProfiles[0] : rawProfiles;
    const name = profile?.full_name;
    if (name) {
      teacherMap.set(ct.class_id, name);
    }
  }

  // Every student record in the class, active or not: an inactive student still
  // belongs to it, and the Delete button is only offered when this is zero.
  const studentRows = await fetchAllRows<{ id: string; class_id: string }>(classIds, (chunk) =>
    supabase.from("students").select("id, class_id").eq("school_id", school_id).in("class_id", chunk).order("id"),
  );
  const studentCounts = new Map<string, number>();
  for (const s of studentRows) studentCounts.set(s.class_id, (studentCounts.get(s.class_id) || 0) + 1);

  // Attach primary teacher name to each class
  const result = classes.map((c) => ({
    ...c,
    primary_teacher: teacherMap.get(c.id) || null,
    student_count: studentCounts.get(c.id) || 0,
  }));

  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json();
  const supabase = getServiceClient();
  const ownershipErr = await verifyClassLinks(supabase, school_id, body);
  if (ownershipErr) return NextResponse.json({ error: ownershipErr }, { status: 400 });
  const { data, error } = await supabase
    .from("classes")
    .insert({ ...body, school_id })
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function PUT(request: Request) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, ...body } = await request.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const supabase = getServiceClient();
  const ownershipErr = await verifyClassLinks(supabase, school_id, body);
  if (ownershipErr) return NextResponse.json({ error: ownershipErr }, { status: 400 });
  const { data, error } = await supabase
    .from("classes")
    .update(body)
    .eq("id", id)
    .eq("school_id", school_id)
    .select()
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

/**
 * Delete a class, but only an empty one. The full rule is in
 * `lib/school-admin/class-deletion.ts`; the UI hides the button for classes
 * with students, and this check is what actually protects the records.
 */
export async function DELETE(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const supabase = getServiceClient();
  const { data: cls } = await supabase
    .from("classes")
    .select("id, name")
    .eq("id", id)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!cls) return NextResponse.json({ error: "Class not found" }, { status: 404 });

  let usage;
  try {
    usage = await findClassUsage(supabase, id);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not check whether the class is empty." },
      { status: 500 },
    );
  }
  if (usage.length > 0) {
    return NextResponse.json({ error: describeUsage(cls.name, usage), usage }, { status: 409 });
  }

  const { error } = await supabase.from("classes").delete().eq("id", id).eq("school_id", school_id);
  if (error) {
    // A foreign key we do not know about refused the delete. Nothing was removed.
    if (error.code === "23503") {
      return NextResponse.json(
        { error: `${cls.name} is still linked to other records, so it was not deleted.` },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  console.info(`[classes] school ${school_id}: class "${cls.name}" (${id}) deleted by ${userId}`);
  return NextResponse.json({ success: true });
}

// A class may reference a section or academic level — those references must
// belong to this school (school_id is always stamped from the session).
async function verifyClassLinks(supabase: ReturnType<typeof getServiceClient>, school_id: string | null, body: Record<string, unknown>): Promise<string | null> {
  if (!school_id) return "School context missing";
  const refs: { key: string; table: string; value: unknown }[] = [
    { key: "section_id", table: "academic_sections", value: body.section_id },
    { key: "academic_level_id", table: "academic_levels", value: body.academic_level_id },
  ];
  for (const ref of refs) {
    if (!ref.value) continue;
    const { data } = await supabase
      .from(ref.table as "academic_sections" | "academic_levels")
      .select("id")
      .eq("id", ref.value as string)
      .eq("school_id", school_id)
      .maybeSingle();
    if (!data) return `${ref.key} does not belong to this school`;
  }
  return null;
}
