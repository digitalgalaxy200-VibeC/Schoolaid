import { NextResponse } from "next/server";
import { verifyTeacher } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { getTeacherByProfile, isClassTeacher, getActiveTerm } from "@/lib/report-card";
import {
  resolveDevelopmentalTemplateForClass,
  submitDevelopmentalForApproval,
} from "@/lib/developmental/service";

type Params = { params: Promise<{ classId: string }> };

/**
 * POST /api/teacher/developmental/{classId}/submit
 *
 * Hands the class to the School Admin for approval. From this point the teacher
 * cannot change ticks or attendance until the class is returned or published —
 * the same rule the academic report card follows.
 */
export async function POST(_request: Request, { params }: Params) {
  const { authorized, school_id, userId, all_classes } = await verifyTeacher();
  if (!authorized || !school_id || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { classId } = await params;
  if (!all_classes) {
    const teacher = await getTeacherByProfile(userId);
    if (!teacher) return NextResponse.json({ error: "Teacher not found" }, { status: 404 });
    if (!(await isClassTeacher(school_id, teacher.id, classId))) {
      return NextResponse.json(
        { error: "Not the class teacher for this class" },
        { status: 403 },
      );
    }
  }

  const supabase = getServiceClient();
  const resolved = await resolveDevelopmentalTemplateForClass(supabase, school_id, classId);
  if (!resolved) {
    return NextResponse.json(
      { error: "This class does not use a developmental report card." },
      { status: 400 },
    );
  }

  const term = await getActiveTerm(school_id);
  if (!term) {
    return NextResponse.json({ error: "No active term configured" }, { status: 409 });
  }

  const result = await submitDevelopmentalForApproval(
    supabase,
    school_id,
    classId,
    term.id,
    userId,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ status: result.value.status, term_id: term.id });
}
