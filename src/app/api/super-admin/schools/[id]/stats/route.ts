import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase/service";
import { verifySuperAdmin } from "@/lib/api-auth";

function isUUID(str: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const { id } = await params;

  // First resolve slug to school_id if needed
  let schoolId = id;
  if (!isUUID(id)) {
    const { data: school } = await supabase
      .from("schools")
      .select("id")
      .eq("slug", id)
      .single();
    if (!school) return NextResponse.json({ error: "School not found" }, { status: 404 });
    schoolId = school.id;
  }

  // These tiles describe the school as it is NOW — the roster they are actually
  // running. Archived students and staff count as nothing: a child who has left
  // is still on file, but including them inflated the number every head counted.
  //
  // "Active" is the same definition the student list uses: the account is on
  // (`profiles.is_active`) and the enrollment has not ended. `students.is_active`
  // is the finance-side mirror kept in step by migration 078, so both are checked.
  // Subjects have their own soft-disable flag; classes have no archive concept
  // and are counted as they exist.
  const [teachersRes, studentsRes, classesRes, subjectsRes] = await Promise.all(
    [
      supabase
        .from("teachers")
        .select("id, profiles!inner(is_active)", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("profiles.is_active", true),
      supabase
        .from("students")
        .select("id, profiles!inner(is_active)", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("is_active", true)
        .eq("profiles.is_active", true)
        .neq("status", "graduated"),
      supabase
        .from("classes")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId),
      supabase
        .from("subjects")
        .select("id", { count: "exact", head: true })
        .eq("school_id", schoolId)
        .eq("is_active", true),
    ],
  );

  return NextResponse.json({
    teachers: teachersRes.count || 0,
    students: studentsRes.count || 0,
    classes: classesRes.count || 0,
    subjects: subjectsRes.count || 0,
  });
}
