"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, toast } from "@/components/ui";
import { formatMoney } from "@/lib/finance/currency";

type SchoolOption = { id: string; name: string; is_archived?: boolean };

type Context = {
  school: { id: string; name: string };
  currency: string;
  enabled_feature_keys: string[];
  sessions: Array<{ id: string; name: string; is_active: boolean }>;
  terms: Array<{ id: string; name: string; session_id: string | null; is_active: boolean }>;
  active_student_count: number;
  settings: { currency: string } | null;
};

type Adjustment = { label: string; amount: string; reason: string };

type Preview = {
  school: { id: string; name: string };
  student_count: number;
  auto_student_count: number;
  student_count_manual: boolean;
  currency: string;
  period_label: string;
  calc: {
    currency: string;
    studentCount: number;
    lines: Array<{
      type: "feature" | "adjustment";
      key: string | null;
      label: string;
      mode: "per_student" | "fixed" | null;
      unitAmount: number;
      quantity: number;
      amount: number;
      reason?: string | null;
    }>;
    subtotal: number;
    adjustmentsTotal: number;
    total: number;
  };
};

export default function NewInvoicePage() {
  const router = useRouter();

  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [schoolId, setSchoolId] = useState("");
  const [context, setContext] = useState<Context | null>(null);

  const [sessionId, setSessionId] = useState("");
  const [termId, setTermId] = useState("");
  const [periodLabel, setPeriodLabel] = useState("");
  const [studentCount, setStudentCount] = useState("");
  const [reason, setReason] = useState("");
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [notes, setNotes] = useState("");
  const [dueAt, setDueAt] = useState("");

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/super-admin/schools")
      .then((res) => res.json())
      .then((rows) => {
        const list = (rows as SchoolOption[]).filter((row) => !row.is_archived);
        setSchools(list);
        const preselected = new URLSearchParams(window.location.search).get("school_id");
        if (preselected && list.some((row) => row.id === preselected)) setSchoolId(preselected);
      })
      .catch(() => toast.error("Could not load the school list"));
  }, []);

  useEffect(() => {
    if (!schoolId) return;
    let alive = true;
    fetch(`/api/super-admin/billing/schools/${schoolId}/context`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Could not load this school's billing context");
        return body as Context;
      })
      .then((data) => {
        if (!alive) return;
        setContext(data);
        setStudentCount(String(data.active_student_count));
        setSessionId("");
        setTermId("");
        setPeriodLabel("");
        setReason("");
        setAdjustments([]);
        setNotes("");
        setDueAt("");
        setPreview(null);
        setPreviewKey(null);
        setError(null);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "Could not load the school");
      });
    return () => {
      alive = false;
    };
  }, [schoolId]);

  const autoCount = context?.active_student_count ?? 0;
  const manual = context !== null && Number(studentCount) !== autoCount;
  const contextLoading = Boolean(schoolId) && context?.school.id !== schoolId && !error;

  const termsForSession = useMemo(() => {
    if (!context) return [];
    if (!sessionId) return context.terms;
    return context.terms.filter((term) => term.session_id === sessionId);
  }, [context, sessionId]);

  const body = useMemo(
    () => ({
      school_id: schoolId,
      session_id: sessionId || null,
      term_id: termId || null,
      period_label: periodLabel.trim() || null,
      student_count: studentCount === "" ? null : Number(studentCount),
      student_count_manual: manual,
      student_count_reason: manual ? reason.trim() || null : null,
      adjustments: adjustments
        .filter((row) => row.label.trim() && row.amount !== "" && row.reason.trim())
        .map((row) => ({
          label: row.label.trim(),
          amount: Number(row.amount),
          reason: row.reason.trim(),
        })),
      notes: notes.trim() || null,
      due_at: dueAt || null,
    }),
    [
      schoolId,
      sessionId,
      termId,
      periodLabel,
      studentCount,
      manual,
      reason,
      adjustments,
      notes,
      dueAt,
    ],
  );

  const currentKey = JSON.stringify(body);
  const previewFresh = preview !== null && previewKey === currentKey;

  const runPreview = async () => {
    if (!schoolId) {
      toast.error("Choose a school first");
      return;
    }
    if (manual && !reason.trim()) {
      toast.error("Give a reason for using a different student count");
      return;
    }
    setPreviewing(true);
    setError(null);
    try {
      const res = await fetch("/api/super-admin/billing/invoices/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not calculate the invoice");
        return;
      }
      setPreview(data as Preview);
      setPreviewKey(currentKey);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPreviewing(false);
    }
  };

  const save = async (issue: boolean) => {
    if (!previewFresh) {
      toast.error("Preview the calculation first");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/super-admin/billing/invoices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Could not create the invoice");
        return;
      }
      const id = (data.invoice?.id as string | undefined) ?? null;
      if (!id) {
        setError("The invoice was created but no id was returned");
        return;
      }
      if (issue) {
        const issued = await fetch(`/api/super-admin/billing/invoices/${id}/issue`, {
          method: "POST",
        });
        const issueBody = await issued.json().catch(() => ({}));
        if (!issued.ok) {
          setError(issueBody.error || "The draft was saved, but issuing it failed");
          return;
        }
      }
      toast.success(issue ? "Invoice issued" : "Draft saved");
      router.push(`/super-admin/billing/invoices/${id}`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  };

  const addAdjustment = () =>
    setAdjustments((rows) => [...rows, { label: "", amount: "", reason: "" }]);

  const removeAdjustment = (index: number) =>
    setAdjustments((rows) => rows.filter((_, i) => i !== index));

  const updateAdjustment = (index: number, patch: Partial<Adjustment>) =>
    setAdjustments((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );

  return (
    <div className="space-y-5">
      <div>
        <button
          type="button"
          onClick={() => router.push("/super-admin/billing/invoices")}
          className="text-caption text-text-muted hover:text-primary"
        >
          ← Invoices
        </button>
        <h1 className="text-h1 font-bold text-text-primary mt-1">New platform invoice</h1>
        <p className="text-small text-text-muted mt-1">
          Nothing is written until you save a draft or issue. Payment does not activate features.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 desktop:grid-cols-2 gap-4">
        <Card variant="default" className="p-4 space-y-4">
          <div>
            <label className="text-caption font-semibold text-text-muted">School</label>
            <select
              value={schoolId}
              onChange={(e) => {
                const next = e.target.value;
                setSchoolId(next);
                if (!next) {
                  setContext(null);
                  setPreview(null);
                  setPreviewKey(null);
                  setError(null);
                }
              }}
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            >
              <option value="">Choose a school</option>
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </select>
          </div>

          {contextLoading && <p className="text-small text-text-muted">Loading school…</p>}

          {context && (
            <>
              <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
                <div>
                  <label className="text-caption font-semibold text-text-muted">Session</label>
                  <select
                    value={sessionId}
                    onChange={(e) => {
                      setSessionId(e.target.value);
                      setTermId("");
                    }}
                    className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                  >
                    <option value="">None</option>
                    {context.sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-caption font-semibold text-text-muted">Term</label>
                  <select
                    value={termId}
                    onChange={(e) => setTermId(e.target.value)}
                    className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                  >
                    <option value="">None</option>
                    {termsForSession.map((term) => (
                      <option key={term.id} value={term.id}>
                        {term.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-caption font-semibold text-text-muted">
                  Period label (optional override)
                </label>
                <input
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  placeholder="e.g. Second Term · 2026/2027"
                  className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                />
              </div>

              <div>
                <label className="text-caption font-semibold text-text-muted">
                  Active students on the invoice
                </label>
                <input
                  type="number"
                  min={0}
                  value={studentCount}
                  onChange={(e) => setStudentCount(e.target.value)}
                  className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                />
                <p className="text-caption text-text-muted mt-1">
                  The school currently has <strong>{autoCount}</strong> active student(s).
                  {manual ? " The count has been adjusted." : ""}
                </p>
              </div>

              {manual && (
                <div>
                  <label className="text-caption font-semibold text-text-muted">
                    Reason for the adjusted count
                  </label>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Why is this different from the active-student count?"
                    className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-caption font-semibold text-text-muted">
                    Adjustments (optional)
                  </label>
                  <Button size="sm" variant="ghost" onClick={addAdjustment}>
                    + Add
                  </Button>
                </div>
                {adjustments.length === 0 ? (
                  <p className="text-caption text-text-muted mt-1">
                    Discounts are negative; surcharges are positive. A reason is required.
                  </p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {adjustments.map((row, index) => (
                      <div key={index} className="grid grid-cols-1 tablet:grid-cols-[1fr_110px_1fr_auto] gap-2">
                        <input
                          value={row.label}
                          onChange={(e) => updateAdjustment(index, { label: e.target.value })}
                          placeholder="Label"
                          className="px-3 py-2 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                        />
                        <input
                          type="number"
                          value={row.amount}
                          onChange={(e) => updateAdjustment(index, { amount: e.target.value })}
                          placeholder="Amount"
                          className="px-3 py-2 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                        />
                        <input
                          value={row.reason}
                          onChange={(e) => updateAdjustment(index, { reason: e.target.value })}
                          placeholder="Reason"
                          className="px-3 py-2 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                        />
                        <Button size="sm" variant="ghost" onClick={() => removeAdjustment(index)}>
                          ✕
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
                <div>
                  <label className="text-caption font-semibold text-text-muted">Due date (optional)</label>
                  <input
                    type="date"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                    className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                  />
                </div>
                <div>
                  <label className="text-caption font-semibold text-text-muted">Notes (optional)</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Shown on the invoice"
                    className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                  />
                </div>
              </div>

              <p className="text-caption text-text-muted">
                Enabled modules considered for billing:{" "}
                {context.enabled_feature_keys.length > 0
                  ? context.enabled_feature_keys.join(", ")
                  : "none"}
                . Only keys with a price in the catalogue are billed; zero-priced features add zero.
              </p>
            </>
          )}
        </Card>

        <div className="space-y-3">
          <Card variant="default" className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-h3 font-bold text-text-primary">Calculation preview</h2>
              <Button variant="secondary" size="sm" loading={previewing} onClick={() => void runPreview()}>
                Calculate
              </Button>
            </div>

            {!preview ? (
              <p className="text-small text-text-muted">
                Choose a school, then calculate. Nothing is written by this preview.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="text-caption text-text-muted">
                  {preview.school.name} · {preview.period_label} · {preview.student_count} active student(s)
                  {preview.student_count_manual ? " (adjusted)" : ""}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-small">
                    <thead>
                      <tr className="text-left text-caption text-text-muted border-b border-border">
                        <th className="py-2 pr-2 font-medium">Item</th>
                        <th className="py-2 pr-2 font-medium text-right">Qty</th>
                        <th className="py-2 pr-2 font-medium text-right">Rate</th>
                        <th className="py-2 font-medium text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.calc.lines.map((line, index) => (
                        <tr key={`${line.label}-${index}`} className="border-b border-border/60 last:border-0">
                          <td className="py-2 pr-2">{line.label}</td>
                          <td className="py-2 pr-2 text-right">{line.quantity}</td>
                          <td className="py-2 pr-2 text-right font-mono">
                            {formatMoney(line.unitAmount, preview.currency)}
                          </td>
                          <td className="py-2 text-right font-mono">
                            {formatMoney(line.amount, preview.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-border pt-2 space-y-1 text-small">
                  <div className="flex justify-between">
                    <span className="text-text-muted">Subtotal</span>
                    <span className="font-mono">{formatMoney(preview.calc.subtotal, preview.currency)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Adjustments</span>
                    <span className="font-mono">{formatMoney(preview.calc.adjustmentsTotal, preview.currency)}</span>
                  </div>
                  <div className="flex justify-between text-h3 font-bold">
                    <span>Total</span>
                    <span className="font-mono">{formatMoney(preview.calc.total, preview.currency)}</span>
                  </div>
                </div>
                <p className="text-caption text-text-muted">
                  Illustration only. No invoice has been issued.
                </p>
                {!previewFresh && (
                  <p className="text-caption text-warning">
                    The inputs changed after this preview. Calculate again before saving.
                  </p>
                )}
              </div>
            )}
          </Card>

          <div className="flex flex-col tablet:flex-row gap-2">
            <Button
              variant="secondary"
              className="w-full tablet:w-auto"
              loading={saving}
              disabled={!previewFresh}
              onClick={() => void save(false)}
            >
              Save draft
            </Button>
            <Button
              variant="primary"
              className="w-full tablet:w-auto"
              loading={saving}
              disabled={!previewFresh}
              onClick={() => void save(true)}
            >
              Save &amp; issue
            </Button>
          </div>
          <p className="text-caption text-text-muted">
            Issued invoices freeze the student count, prices, currency and period. Later changes become
            a reissue, adjustment or credit note.
          </p>
        </div>
      </div>
    </div>
  );
}
