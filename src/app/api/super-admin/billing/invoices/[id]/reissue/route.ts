import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import {
  buildInvoice,
  countActiveStudents,
  isPlatformBillingUnavailable,
  loadInvoice,
  loadInvoiceBundle,
} from "@/lib/platform-billing/server";
import { parseInvoiceInput } from "@/lib/platform-billing/parse";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) {
    return NextResponse.json({ error: "A valid invoice id is required" }, { status: 400 });
  }

  const supabase = getServiceClient();
  const invoice = await loadInvoice(supabase, id);
  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  if (invoice.status !== "issued") {
    return NextResponse.json(
      { error: "Only an issued invoice can be reissued" },
      { status: 409 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const input = parseInvoiceInput({ ...body, school_id: invoice.school_id }, errors);
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const autoCount = await countActiveStudents(supabase, invoice.school_id);
  const studentCount = input.studentCount ?? invoice.student_count;
  const manual =
    input.studentCount !== null
      ? input.studentCount !== autoCount
      : invoice.student_count_manual;
  const reason = input.studentCountReason ?? invoice.student_count_reason;

  if (manual && !reason) {
    return NextResponse.json(
      { error: "the student count is adjusted; a reason is required" },
      { status: 400 },
    );
  }

  let built;
  try {
    built = await buildInvoice(supabase, {
      schoolId: invoice.school_id,
      sessionId: input.sessionId ?? invoice.session_id,
      termId: input.termId ?? invoice.term_id,
      periodLabel: input.periodLabel ?? invoice.period_label,
      currency: input.currency ?? invoice.currency,
      studentCount,
      studentCountManual: manual,
      studentCountReason: reason,
      adjustments: input.adjustments,
      notes: input.notes ?? invoice.notes,
      dueAt: input.dueAt ?? invoice.due_at,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not calculate the replacement" },
      { status: 400 },
    );
  }

  const { data, error } = await supabase.rpc("platform_reissue_invoice", {
    p_invoice_id: id,
    p_payload: built.payload,
    p_actor: userId,
  });

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json(
        {
          error:
            "Platform billing is not enabled on this database yet: migration 088 has not been applied.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 409 });
  }

  const newId = Array.isArray(data) ? data[0] : data;
  if (!newId) {
    return NextResponse.json({ error: "The replacement invoice could not be created" }, { status: 500 });
  }

  const bundle = await loadInvoiceBundle(supabase, newId as string);
  return NextResponse.json(bundle, { status: 201 });
}
