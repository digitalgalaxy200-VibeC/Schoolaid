import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors } from "@/lib/validate";
import { buildInvoice, countActiveStudents } from "@/lib/platform-billing/server";
import { parseInvoiceInput } from "@/lib/platform-billing/parse";

export async function POST(request: Request) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const errors = new ValidationErrors();
  const input = parseInvoiceInput(body, errors);
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { data: school } = await supabase
    .from("schools")
    .select("id, name")
    .eq("id", input.schoolId)
    .maybeSingle();
  if (!school) return NextResponse.json({ error: "School not found" }, { status: 404 });

  const autoCount = await countActiveStudents(supabase, input.schoolId);
  const studentCount = input.studentCount ?? autoCount;
  const manual = input.studentCount !== null && input.studentCount !== autoCount;

  if (manual && !input.studentCountManual) {
    return NextResponse.json(
      {
        error:
          "the student count differs from the active-student count; set student_count_manual and give a reason",
      },
      { status: 400 },
    );
  }

  try {
    const built = await buildInvoice(supabase, {
      schoolId: input.schoolId,
      sessionId: input.sessionId,
      termId: input.termId,
      periodLabel: input.periodLabel,
      currency: input.currency ?? undefined,
      studentCount,
      studentCountManual: manual || input.studentCountManual,
      studentCountReason: input.studentCountReason,
      adjustments: input.adjustments,
      notes: input.notes,
      dueAt: input.dueAt,
    });

    return NextResponse.json({
      school: { id: school.id, name: school.name },
      student_count: studentCount,
      auto_student_count: autoCount,
      student_count_manual: manual || input.studentCountManual,
      currency: built.currency,
      period_label: built.payload.period_label,
      calc: built.calc,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not calculate the invoice" },
      { status: 400 },
    );
  }
}
