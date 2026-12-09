import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculateInvoice,
  PLATFORM_ACCESS_KEY,
  roundMoney,
  signedDocumentTotal,
} from "./calc";
import type {
  AdjustmentInput,
  FeaturePrice,
  InvoiceCalc,
  InvoiceKind,
  PlatformCurrency,
} from "./types";

/**
 * Server-side helpers for platform billing. Every function here is called only
 * from `/api/super-admin/billing/*` after `verifySuperAdmin`, and every query
 * uses the service client. Nothing in this file is reachable by a school admin.
 */

export class PlatformBillingError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "PlatformBillingError";
    this.code = code;
  }
}

export type BillingSettings = {
  id: string;
  currency: PlatformCurrency;
  account_name: string | null;
  bank_name: string | null;
  account_number: string | null;
  phone: string | null;
  whatsapp: string | null;
  website: string | null;
  invoice_prefix: string;
  invoice_footer: string | null;
  logo_url: string | null;
};

export type PriceRow = {
  feature_key: string;
  label: string;
  description: string | null;
  billing_mode: "per_student" | "fixed";
  amount: number;
  is_active: boolean;
};

export type InvoiceRow = {
  id: string;
  school_id: string;
  kind: InvoiceKind;
  parent_invoice_id: string | null;
  invoice_number: string | null;
  status: "draft" | "issued" | "void";
  session_id: string | null;
  term_id: string | null;
  period_label: string;
  currency: PlatformCurrency;
  student_count: number;
  student_count_manual: boolean;
  student_count_reason: string | null;
  subtotal: number;
  adjustments_total: number;
  total: number;
  amount_paid: number;
  payment_status: string;
  notes: string | null;
  due_at: string | null;
  issued_at: string | null;
  issued_by: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type InvoiceLineRow = {
  id: string;
  invoice_id: string;
  line_type: "feature" | "adjustment";
  feature_key: string | null;
  label: string;
  billing_mode: "per_student" | "fixed" | null;
  unit_amount: number;
  quantity: number;
  amount: number;
  reason: string | null;
  display_order: number;
};

export type PaymentRow = {
  id: string;
  invoice_id: string;
  receipt_number: string;
  amount: number;
  paid_at: string;
  method: string;
  reference: string | null;
  evidence_url: string | null;
  notes: string | null;
  payment_source: string;
  recorded_by: string | null;
  recorded_at: string;
  voided_at: string | null;
  void_reason: string | null;
};

export async function loadSettings(supabase: SupabaseClient): Promise<BillingSettings | null> {
  const { data } = await supabase
    .from("platform_billing_settings")
    .select("*")
    .eq("singleton", true)
    .maybeSingle();
  return (data as BillingSettings | null) ?? null;
}

export async function loadPrices(supabase: SupabaseClient): Promise<PriceRow[]> {
  const { data } = await supabase
    .from("platform_feature_prices")
    .select("feature_key, label, description, billing_mode, amount, is_active")
    .order("feature_key");
  return ((data ?? []) as PriceRow[]).map((row) => ({
    ...row,
    amount: Number(row.amount),
  }));
}

export async function countActiveStudents(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<number> {
  const { count } = await supabase
    .from("students")
    .select("id, profiles!inner(is_active)", { count: "exact", head: true })
    .eq("school_id", schoolId)
    .eq("profiles.is_active", true);
  return count ?? 0;
}

export async function loadEnabledFeatureKeys(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<string[]> {
  const { data } = await supabase
    .from("school_features")
    .select("feature_key, is_enabled")
    .eq("school_id", schoolId)
    .eq("is_enabled", true);
  return ((data ?? []) as { feature_key: string }[]).map((row) => row.feature_key);
}

export type Period = { sessionName: string | null; termName: string | null; periodLabel: string };

export async function resolvePeriod(
  supabase: SupabaseClient,
  args: { schoolId: string; sessionId?: string | null; termId?: string | null; label?: string | null },
): Promise<Period> {
  let sessionName: string | null = null;
  let termName: string | null = null;

  if (args.sessionId) {
    const { data } = await supabase
      .from("academic_sessions")
      .select("id, name")
      .eq("id", args.sessionId)
      .eq("school_id", args.schoolId)
      .maybeSingle();
    if (!data) throw new Error("session does not belong to this school");
    sessionName = (data.name as string) ?? null;
  }

  if (args.termId) {
    const { data } = await supabase
      .from("academic_terms")
      .select("id, name, session_id")
      .eq("id", args.termId)
      .eq("school_id", args.schoolId)
      .maybeSingle();
    if (!data) throw new Error("term does not belong to this school");
    termName = (data.name as string) ?? null;

    const termSessionId = (data.session_id as string | null) ?? null;
    if (args.sessionId && termSessionId && termSessionId !== args.sessionId) {
      throw new Error("term does not belong to the selected session");
    }
    if (!args.sessionId && termSessionId) {
      const { data: session } = await supabase
        .from("academic_sessions")
        .select("name")
        .eq("id", termSessionId)
        .eq("school_id", args.schoolId)
        .maybeSingle();
      sessionName = (session?.name as string | undefined) ?? null;
    }
  }

  const label = args.label?.trim() || [termName, sessionName].filter(Boolean).join(" · ");
  return {
    sessionName,
    termName,
    periodLabel: label || "Billing period",
  };
}

export type InvoiceBuildInput = {
  schoolId: string;
  sessionId?: string | null;
  termId?: string | null;
  periodLabel?: string | null;
  currency?: PlatformCurrency;
  studentCount: number;
  studentCountManual: boolean;
  studentCountReason?: string | null;
  adjustments?: AdjustmentInput[];
  notes?: string | null;
  dueAt?: string | null;
  kind?: InvoiceKind;
  parentInvoiceId?: string | null;
};

export type BuiltInvoice = {
  calc: InvoiceCalc;
  currency: PlatformCurrency;
  payload: Record<string, unknown>;
};

export async function buildInvoice(
  supabase: SupabaseClient,
  input: InvoiceBuildInput,
): Promise<BuiltInvoice> {
  const [settings, prices, enabledFeatureKeys, period] = await Promise.all([
    loadSettings(supabase),
    loadPrices(supabase),
    loadEnabledFeatureKeys(supabase, input.schoolId),
    resolvePeriod(supabase, {
      schoolId: input.schoolId,
      sessionId: input.sessionId,
      termId: input.termId,
      label: input.periodLabel,
    }),
  ]);

  const base = prices.find((row) => row.feature_key === PLATFORM_ACCESS_KEY && row.is_active);
  if (!base) throw new Error("the platform access price is not configured");

  const currency: PlatformCurrency =
    input.currency === "XOF" ? "XOF" : input.currency === "NGN" ? "NGN" : (settings?.currency ?? "NGN");

  const calc = calculateInvoice({
    currency,
    studentCount: input.studentCount,
    base: base as FeaturePrice,
    prices: prices as FeaturePrice[],
    enabledFeatureKeys,
    adjustments: input.adjustments ?? [],
  });

  const lines = calc.lines.map((line) => ({
    line_type: line.type,
    feature_key: line.key,
    label: line.label,
    billing_mode: line.mode,
    unit_amount: line.unitAmount,
    quantity: line.quantity,
    amount: line.amount,
    reason: line.reason ?? null,
  }));

  return {
    calc,
    currency,
    payload: {
      school_id: input.schoolId,
      kind: input.kind ?? "invoice",
      parent_invoice_id: input.parentInvoiceId ?? null,
      session_id: input.sessionId ?? null,
      term_id: input.termId ?? null,
      period_label: period.periodLabel,
      currency,
      student_count: input.studentCount,
      student_count_manual: input.studentCountManual,
      student_count_reason: input.studentCountManual ? input.studentCountReason ?? null : null,
      notes: input.notes ?? null,
      due_at: input.dueAt ?? null,
      lines,
    },
  };
}

export async function loadInvoice(
  supabase: SupabaseClient,
  invoiceId: string,
): Promise<InvoiceRow | null> {
  const { data } = await supabase
    .from("platform_invoices")
    .select("*")
    .eq("id", invoiceId)
    .maybeSingle();
  return (data as InvoiceRow | null) ?? null;
}

export async function loadInvoiceBundle(supabase: SupabaseClient, invoiceId: string) {
  const invoice = await loadInvoice(supabase, invoiceId);
  if (!invoice) return null;

  const [{ data: lines }, { data: payments }, { data: events }] = await Promise.all([
    supabase
      .from("platform_invoice_lines")
      .select("*")
      .eq("invoice_id", invoiceId)
      .order("display_order"),
    supabase
      .from("platform_invoice_payments")
      .select("*")
      .eq("invoice_id", invoiceId)
      .order("paid_at", { ascending: false }),
    supabase
      .from("platform_billing_events")
      .select("id, action, reason, new_value, created_at, actor_id")
      .eq("invoice_id", invoiceId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  return {
    invoice,
    lines: (lines ?? []) as InvoiceLineRow[],
    payments: (payments ?? []) as PaymentRow[],
    events: events ?? [],
  };
}

export async function listInvoices(
  supabase: SupabaseClient,
  filters: { schoolId?: string | null; status?: string | null; kind?: string | null },
) {
  let query = supabase
    .from("platform_invoices")
    .select("*, schools(name, slug)")
    .order("created_at", { ascending: false })
    .limit(200);

  if (filters.schoolId) query = query.eq("school_id", filters.schoolId);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.kind) query = query.eq("kind", filters.kind);

  const { data, error } = await query;
  if (error) throw new PlatformBillingError(error.message, error.code);
  return data ?? [];
}

export async function loadSchoolContext(supabase: SupabaseClient, schoolId: string) {
  const [
    { data: school },
    settings,
    prices,
    enabledFeatureKeys,
    { data: sessions },
    { data: terms },
    activeStudentCount,
    { data: recentInvoices },
  ] = await Promise.all([
    supabase
      .from("schools")
      .select("id, name, slug, email, phone, subscription_status, is_archived")
      .eq("id", schoolId)
      .maybeSingle(),
    loadSettings(supabase),
    loadPrices(supabase),
    loadEnabledFeatureKeys(supabase, schoolId),
    supabase
      .from("academic_sessions")
      .select("id, name, is_active, start_date, end_date")
      .eq("school_id", schoolId)
      .order("start_date", { ascending: false }),
    supabase
      .from("academic_terms")
      .select("id, name, session_id, is_active, start_date, end_date")
      .eq("school_id", schoolId)
      .order("start_date", { ascending: false }),
    countActiveStudents(supabase, schoolId),
    supabase
      .from("platform_invoices")
      .select("id, kind, status, total, amount_paid, payment_status, due_at, period_label, invoice_number, created_at")
      .eq("school_id", schoolId)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  if (!school) return null;

  // Recent invoices are for the card; the BALANCE must use every document, not
  // just the latest ten.
  const { data: allForBalance } = await supabase
    .from("platform_invoices")
    .select("kind, status, total, amount_paid")
    .eq("school_id", schoolId);

  const documents = ((allForBalance ?? []) as Array<{
    kind: InvoiceKind;
    status: "draft" | "issued" | "void";
    total: number;
    amount_paid: number;
  }>).map((row) => ({ ...row, total: Number(row.total), paid: Number(row.amount_paid) }));

  const invoiced = roundMoney(
    documents
      .filter((row) => row.status !== "void")
      .reduce((sum, row) => sum + signedDocumentTotal(row), 0),
  );
  const collected = roundMoney(
    documents.filter((row) => row.status !== "void").reduce((sum, row) => sum + row.paid, 0),
  );

  return {
    school,
    currency: settings?.currency ?? "NGN",
    settings,
    prices,
    enabled_feature_keys: enabledFeatureKeys,
    sessions: sessions ?? [],
    terms: terms ?? [],
    active_student_count: activeStudentCount,
    recent_invoices: recentInvoices ?? [],
    balance: {
      invoiced,
      collected,
      outstanding: roundMoney(invoiced - collected),
    },
  };
}

export async function loadOverview(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("platform_invoices")
    .select(
      "id, school_id, kind, status, total, amount_paid, payment_status, due_at, invoice_number, period_label, created_at, issued_at, schools(name, slug)",
    )
    .order("created_at", { ascending: false });
  if (error) throw new PlatformBillingError(error.message, error.code);

  const rows = (data ?? []) as Array<{
    id: string;
    school_id: string;
    kind: InvoiceKind;
    status: "draft" | "issued" | "void";
    total: number;
    amount_paid: number;
    payment_status: string;
    due_at: string | null;
    invoice_number: string | null;
    period_label: string;
    created_at: string;
    issued_at: string | null;
    schools: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
  }>;

  const active = rows.filter((row) => row.status !== "void");
  const billed = roundMoney(
    active.reduce(
      (sum, row) => sum + signedDocumentTotal({ kind: row.kind, total: Number(row.total) }),
      0,
    ),
  );
  const collected = roundMoney(active.reduce((sum, row) => sum + Number(row.amount_paid || 0), 0));
  const outstanding = roundMoney(billed - collected);

  const today = new Date().toISOString().slice(0, 10);
  const overdue = roundMoney(
    active
      .filter(
        (row) =>
          row.kind === "invoice" &&
          row.status === "issued" &&
          row.due_at !== null &&
          row.due_at < today &&
          Number(row.amount_paid) < Number(row.total),
      )
      .reduce((sum, row) => sum + (Number(row.total) - Number(row.amount_paid)), 0),
  );

  return {
    totals: { billed, collected, outstanding, overdue },
    counts: {
      invoices: rows.filter((row) => row.kind === "invoice").length,
      drafts: rows.filter((row) => row.status === "draft").length,
      issued: rows.filter((row) => row.status === "issued").length,
      voided: rows.filter((row) => row.status === "void").length,
    },
    recent: rows.slice(0, 12),
  };
}

/** PostgREST may return a composite RPC result as an object or a one-item array. */
export function firstRow<T>(data: T | T[] | null): T | null {
  if (Array.isArray(data)) return data[0] ?? null;
  return data ?? null;
}

/**
 * True when migration 088 (or one of its functions) is not present. The routes
 * turn this into a plain 503 instead of a raw Postgres error in the panel.
 */
export function isPlatformBillingUnavailable(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error) return false;
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code ?? "")) return true;
  return /could not find the (function|table)|does not exist|schema cache/i.test(
    error.message ?? "",
  );
}
