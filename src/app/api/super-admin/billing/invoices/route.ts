import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, oneOf, uuid } from "@/lib/validate";
import {
  buildInvoice,
  countActiveStudents,
  firstRow,
  isPlatformBillingUnavailable,
  loadInvoiceBundle,
  PlatformBillingError,
  listInvoices,
} from "@/lib/platform-billing/server";
import { parseInvoiceInput } from "@/lib/platform-billing/parse";

const UNAVAILABLE =
  "Platform billing is not enabled on this database yet: migration 088 has not been applied.";

export async function GET(request: Request) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const errors = new ValidationErrors();
  const schoolId = uuid({ school_id: searchParams.get("school_id") }, "school_id", errors);
  const status = oneOf(
    { status: searchParams.get("status") },
    "status",
    ["draft", "issued", "void"] as const,
    errors,
  );
  const kind = oneOf(
    { kind: searchParams.get("kind") },
    "kind",
    ["invoice", "credit_note", "adjustment"] as const,
    errors,
  );
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  try {
    const invoices = await listInvoices(getServiceClient(), {
      schoolId,
      status,
      kind,
    });
    return NextResponse.json({ invoices });
  } catch (err) {
    const error = err as PlatformBillingError;
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const errors = new ValidationErrors();
  const input = parseInvoiceInput(body, errors);
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { data: school } = await supabase
    .from("schools")
    .select("id")
    .eq("id", input.schoolId)
    .maybeSingle();
  if (!school) return NextResponse.json({ error: "School not found" }, { status: 404 });

  const autoCount = await countActiveStudents(supabase, input.schoolId);
  const studentCount = input.studentCount ?? autoCount;

  if (!Number.isInteger(studentCount) || studentCount < 0) {
    return NextResponse.json({ error: "student count must be a whole number" }, { status: 400 });
  }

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

  let built;
  try {
    built = await buildInvoice(supabase, {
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
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not calculate the invoice" },
      { status: 400 },
    );
  }

  const { data, error } = await supabase.rpc("platform_create_invoice", {
    p_payload: built.payload,
    p_actor: userId,
  });

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const invoiceId = firstRow<string>(data as string | string[] | null);
  if (!invoiceId) {
    return NextResponse.json({ error: "The invoice could not be created" }, { status: 500 });
  }

  const bundle = await loadInvoiceBundle(supabase, invoiceId);
  return NextResponse.json(bundle, { status: 201 });
}
