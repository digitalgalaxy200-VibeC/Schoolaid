"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Badge, Button, Card, Modal, toast } from "@/components/ui";
import { formatMoney } from "@/lib/finance/currency";

type Line = {
  id: string;
  line_type: "feature" | "adjustment";
  label: string;
  billing_mode: "per_student" | "fixed" | null;
  unit_amount: number;
  quantity: number;
  amount: number;
  reason: string | null;
};

type Payment = {
  id: string;
  receipt_number: string;
  amount: number;
  paid_at: string;
  method: string;
  reference: string | null;
  evidence_url: string | null;
  notes: string | null;
  payment_source: string;
  voided_at: string | null;
  void_reason: string | null;
};

type Invoice = {
  id: string;
  school_id: string;
  kind: "invoice" | "credit_note" | "adjustment";
  parent_invoice_id: string | null;
  invoice_number: string | null;
  status: "draft" | "issued" | "void";
  period_label: string;
  currency: string;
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
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
};

type Settings = {
  currency: string;
  account_name: string | null;
  bank_name: string | null;
  account_number: string | null;
  phone: string | null;
  whatsapp: string | null;
  website: string | null;
  invoice_footer: string | null;
} | null;

type Bundle = { invoice: Invoice; lines: Line[]; payments: Payment[] };

type Recalc = {
  current_total: number;
  recalculated_total: number;
  delta: number;
  active_payment_count: number;
  plan:
    | { action: "none" }
    | { action: "reissue" }
    | { action: "adjustment"; kind: "adjustment" | "credit_note"; amount: number };
};

const STATUS_VARIANT: Record<string, "draft" | "info" | "success" | "default" | "warning"> = {
  draft: "warning",
  issued: "info",
  void: "default",
};

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;

  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [settings, setSettings] = useState<Settings>(null);
  const [schoolName, setSchoolName] = useState("School");
  const [schoolPhone, setSchoolPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [showPayment, setShowPayment] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState("bank_transfer");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentEvidence, setPaymentEvidence] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentKey, setPaymentKey] = useState("");

  const [voidTarget, setVoidTarget] = useState<"invoice" | string | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const [recalc, setRecalc] = useState<Recalc | null>(null);
  const [adjustReason, setAdjustReason] = useState("");

  const invoice = bundle?.invoice ?? null;

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/super-admin/billing/invoices/${id}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || `Could not load the invoice (HTTP ${res.status})`);
        return;
      }
      const data = body as Bundle;
      setBundle(data);

      const [settingsRes, contextRes] = await Promise.all([
        fetch("/api/super-admin/billing/settings").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`/api/super-admin/billing/schools/${data.invoice.school_id}/context`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      setSettings(settingsRes);
      setSchoolName(contextRes?.school?.name ?? "School");
      setSchoolPhone(contextRes?.school?.phone ?? null);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const balance = useMemo(
    () => (invoice ? Math.round((Number(invoice.total) - Number(invoice.amount_paid)) * 100) / 100 : 0),
    [invoice],
  );

  const openPayment = () => {
    setPaymentAmount(balance > 0 ? String(balance) : "");
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentMethod("bank_transfer");
    setPaymentReference("");
    setPaymentEvidence("");
    setPaymentNotes("");
    setPaymentKey(
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `pay-${Date.now()}`,
    );
    setShowPayment(true);
  };

  const recordPayment = async () => {
    if (!id) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Enter a payment amount greater than zero");
      return;
    }
    if (!paymentDate) {
      toast.error("Choose the date the payment was made");
      return;
    }
    setBusy("payment");
    try {
      const paidAt = `${paymentDate}T12:00:00.000Z`;
      const isHistorical = paymentDate < new Date().toISOString().slice(0, 10);
      const res = await fetch(`/api/super-admin/billing/invoices/${id}/payments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          amount,
          paid_at: paidAt,
          method: paymentMethod,
          reference: paymentReference || null,
          evidence_url: paymentEvidence || null,
          notes: paymentNotes || null,
          payment_source: isHistorical ? "historical" : "manual",
          idempotency_key: paymentKey,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not record the payment");
        return;
      }
      toast.success(`Payment recorded — receipt ${body.payment?.receipt_number ?? ""}`);
      setShowPayment(false);
      await load();
      const paymentId = body.payment?.id as string | undefined;
      if (paymentId) {
        window.open(
          `/api/super-admin/billing/invoices/${id}/payments/${paymentId}/receipt`,
          "_blank",
        );
      }
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  const issue = async () => {
    if (!id) return;
    setBusy("issue");
    try {
      const res = await fetch(`/api/super-admin/billing/invoices/${id}/issue`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not issue the invoice");
        return;
      }
      toast.success("Invoice issued");
      await load();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  const confirmVoid = async () => {
    if (!id || !voidTarget) return;
    if (voidReason.trim().length < 5) {
      toast.error("Give a short reason for the void");
      return;
    }
    setBusy("void");
    try {
      const res =
        voidTarget === "invoice"
          ? await fetch(`/api/super-admin/billing/invoices/${id}/void`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ reason: voidReason.trim() }),
            })
          : await fetch(
              `/api/super-admin/billing/invoices/${id}/payments/${voidTarget}/void`,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ reason: voidReason.trim() }),
              },
            );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not void");
        return;
      }
      toast.success("Voided and audited");
      setVoidTarget(null);
      setVoidReason("");
      await load();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  const checkChanges = async () => {
    if (!id) return;
    setBusy("recalc");
    try {
      const res = await fetch(`/api/super-admin/billing/invoices/${id}/recalculate-preview`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not check for changes");
        return;
      }
      setRecalc(body as Recalc);
      setAdjustReason("Recalculation difference");
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  const applyCorrection = async () => {
    if (!id || !recalc || !bundle) return;
    setBusy("correction");
    try {
      if (recalc.plan.action === "reissue") {
        const adjustments = bundle.lines
          .filter((line) => line.line_type === "adjustment")
          .map((line) => ({
            label: line.label,
            amount: Number(line.amount),
            reason: line.reason ?? "Adjustment on the issued invoice",
          }));
        const res = await fetch(`/api/super-admin/billing/invoices/${id}/reissue`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            student_count: bundle.invoice.student_count,
            adjustments,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(body.error || "Could not reissue the invoice");
          return;
        }
        toast.success("Invoice reissued");
        router.push(`/super-admin/billing/invoices/${body.invoice?.id ?? id}`);
        return;
      }

      if (recalc.plan.action === "adjustment") {
        const plan = recalc.plan;
        if (adjustReason.trim().length < 5) {
          toast.error("Give a short reason for the correction");
          return;
        }
        const res = await fetch(`/api/super-admin/billing/invoices/${id}/adjust`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            kind: plan.kind,
            label: plan.kind === "adjustment" ? "Additional charge" : "Credit note",
            amount: plan.amount,
            reason: adjustReason.trim(),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error(body.error || "Could not create the correction");
          return;
        }
        toast.success(plan.kind === "adjustment" ? "Adjustment invoice created" : "Credit note created");
        router.push(`/super-admin/billing/invoices/${body.invoice?.id ?? id}`);
        return;
      }

      toast.success("The issued invoice already matches the current calculation");
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <p className="text-small text-text-muted py-8">Loading invoice…</p>;
  if (error || !invoice || !bundle) {
    return (
      <div className="space-y-3">
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error ?? "Invoice not found."}
        </div>
        <Button variant="secondary" onClick={() => router.push("/super-admin/billing/invoices")}>
          Back to invoices
        </Button>
      </div>
    );
  }

  const waNumber = (settings?.whatsapp || schoolPhone || "").replace(/\D/g, "");
  const waText = encodeURIComponent(
    `${invoice.kind === "credit_note" ? "Credit note" : "Invoice"} ${invoice.invoice_number ?? ""} for ${schoolName} (${invoice.period_label}). Total ${formatMoney(invoice.total, invoice.currency)}, paid ${formatMoney(invoice.amount_paid, invoice.currency)}, balance ${formatMoney(balance, invoice.currency)}.`,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => router.push("/super-admin/billing/invoices")}
            className="text-caption text-text-muted hover:text-primary"
          >
            ← Invoices
          </button>
          <h1 className="text-h1 font-bold text-text-primary mt-1">
            {invoice.kind === "credit_note"
              ? "Credit note"
              : invoice.kind === "adjustment"
                ? "Adjustment invoice"
                : "Invoice"}{" "}
            {invoice.invoice_number ?? "(draft)"}
          </h1>
          <p className="text-small text-text-muted mt-1">
            {schoolName} · {invoice.period_label}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <Badge variant={STATUS_VARIANT[invoice.status] ?? "default"}>{invoice.status}</Badge>
            {invoice.status === "issued" && (
              <Badge variant={invoice.payment_status === "paid" ? "success" : "default"}>
                {invoice.payment_status.replace("_", " ")}
              </Badge>
            )}
            {invoice.parent_invoice_id && (
              <Badge variant="default">correction of {invoice.parent_invoice_id.slice(0, 8)}</Badge>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/super-admin/billing/invoices/${invoice.id}/pdf`}
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="secondary">Download PDF</Button>
          </a>
          {waNumber && (
            <a href={`https://wa.me/${waNumber}?text=${waText}`} target="_blank" rel="noreferrer">
              <Button variant="secondary">Share on WhatsApp</Button>
            </a>
          )}
          {invoice.status === "draft" && (
            <Button variant="primary" loading={busy === "issue"} onClick={() => void issue()}>
              Issue invoice
            </Button>
          )}
          {invoice.status === "issued" && invoice.kind === "invoice" && balance > 0 && (
            <Button variant="primary" onClick={openPayment}>
              Record payment
            </Button>
          )}
          {invoice.status === "issued" && (
            <Button variant="secondary" loading={busy === "recalc"} onClick={() => void checkChanges()}>
              Check for changes
            </Button>
          )}
          {invoice.status === "issued" && (
            <Button variant="warning" onClick={() => setVoidTarget("invoice")}>
              Void
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 desktop:grid-cols-4 gap-3">
        {[
          { label: "Total", value: invoice.total, tone: "text-text-primary" },
          { label: "Paid", value: invoice.amount_paid, tone: "text-success" },
          { label: "Balance", value: balance, tone: balance > 0 ? "text-error" : "text-text-primary" },
          { label: "Students", value: invoice.student_count, money: false, tone: "text-text-primary" },
        ].map((item) => (
          <Card key={item.label} variant="default" className="p-4">
            <p className={`text-h2 font-bold ${item.tone}`}>
              {item.money === false ? item.value : formatMoney(item.value, invoice.currency)}
            </p>
            <p className="text-caption text-text-muted mt-0.5">{item.label}</p>
          </Card>
        ))}
      </div>

      {invoice.student_count_manual && (
        <div className="rounded-lg border border-warning bg-warning-bg px-4 py-3 text-small text-text-primary">
          Student count adjusted to {invoice.student_count}. Reason:{" "}
          {invoice.student_count_reason || "—"}
        </div>
      )}

      <Card variant="default" className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-small">
            <thead>
              <tr className="text-left text-caption text-text-muted border-b border-border bg-bg">
                <th className="py-3 px-3 font-medium">Item</th>
                <th className="py-3 px-3 font-medium text-right">Qty</th>
                <th className="py-3 px-3 font-medium text-right">Rate</th>
                <th className="py-3 px-3 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {bundle.lines.map((line) => (
                <tr key={line.id} className="border-b border-border/60 last:border-0">
                  <td className="py-3 px-3">
                    {line.label}
                    {line.line_type === "adjustment" && line.reason ? (
                      <span className="block text-caption text-text-muted">{line.reason}</span>
                    ) : null}
                  </td>
                  <td className="py-3 px-3 text-right">{line.quantity}</td>
                  <td className="py-3 px-3 text-right font-mono">
                    {formatMoney(line.unit_amount, invoice.currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono">
                    {formatMoney(line.amount, invoice.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-border p-3 flex justify-end">
          <div className="w-full tablet:w-72 space-y-1 text-small">
            <div className="flex justify-between">
              <span className="text-text-muted">Subtotal</span>
              <span className="font-mono">{formatMoney(invoice.subtotal, invoice.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">Adjustments</span>
              <span className="font-mono">{formatMoney(invoice.adjustments_total, invoice.currency)}</span>
            </div>
            <div className="flex justify-between text-h3 font-bold">
              <span>Total</span>
              <span className="font-mono">{formatMoney(invoice.total, invoice.currency)}</span>
            </div>
          </div>
        </div>
      </Card>

      <Card variant="default" className="p-4 space-y-3">
        <h2 className="text-h3 font-bold text-text-primary">Payments</h2>
        {bundle.payments.length === 0 ? (
          <p className="text-small text-text-muted">No payments recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="text-left text-caption text-text-muted border-b border-border">
                  <th className="py-2 pr-3 font-medium">Receipt</th>
                  <th className="py-2 pr-3 font-medium">Date paid</th>
                  <th className="py-2 pr-3 font-medium">Method</th>
                  <th className="py-2 pr-3 font-medium">Reference</th>
                  <th className="py-2 pr-3 font-medium text-right">Amount</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {bundle.payments.map((payment) => (
                  <tr key={payment.id} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-3">
                      <a
                        href={`/api/super-admin/billing/invoices/${invoice.id}/payments/${payment.id}/receipt`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary hover:underline font-medium"
                      >
                        {payment.receipt_number}
                      </a>
                    </td>
                    <td className="py-2 pr-3">{new Date(payment.paid_at).toLocaleDateString()}</td>
                    <td className="py-2 pr-3">{payment.method.replace("_", " ")}</td>
                    <td className="py-2 pr-3 text-text-muted">{payment.reference ?? "—"}</td>
                    <td className="py-2 pr-3 text-right font-mono">
                      {formatMoney(payment.amount, invoice.currency)}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge variant={payment.voided_at ? "default" : "success"}>
                        {payment.voided_at ? "void" : payment.payment_source}
                      </Badge>
                    </td>
                    <td className="py-2 text-right">
                      {!payment.voided_at && (
                        <Button size="sm" variant="ghost" onClick={() => setVoidTarget(payment.id)}>
                          Void
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card variant="default" className="p-4 space-y-1">
        <h2 className="text-h3 font-bold text-text-primary">Payment details</h2>
        <p className="text-small text-text-muted">
          {settings?.account_name || "Account name not set"}
          {settings?.bank_name ? ` · ${settings.bank_name}` : ""}
          {settings?.account_number ? ` · ${settings.account_number}` : ""}
        </p>
        {invoice.notes && <p className="text-small text-text-primary mt-2">{invoice.notes}</p>}
        {invoice.void_reason && (
          <p className="text-small text-error mt-2">Voided: {invoice.void_reason}</p>
        )}
      </Card>

      {/* Record payment */}
      <Modal
        isOpen={showPayment}
        onClose={() => setShowPayment(false)}
        title="Record a payment"
        size="md"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button variant="ghost" onClick={() => setShowPayment(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy === "payment"} onClick={() => void recordPayment()}>
              Record payment
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-caption font-semibold text-text-muted">Amount</label>
            <input
              type="number"
              min={0}
              value={paymentAmount}
              onChange={(e) => setPaymentAmount(e.target.value)}
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            />
            <p className="text-caption text-text-muted mt-1">
              Outstanding balance: {formatMoney(balance, invoice.currency)}
            </p>
          </div>
          <div>
            <label className="text-caption font-semibold text-text-muted">Date paid</label>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            />
            <p className="text-caption text-text-muted mt-1">
              A past date records this as a historical payment; the receipt keeps that date.
            </p>
          </div>
          <div>
            <label className="text-caption font-semibold text-text-muted">Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            >
              <option value="bank_transfer">Bank transfer</option>
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
              <option value="card">Card</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="text-caption font-semibold text-text-muted">Reference</label>
            <input
              value={paymentReference}
              onChange={(e) => setPaymentReference(e.target.value)}
              placeholder="Bank reference or teller number"
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            />
          </div>
          <div>
            <label className="text-caption font-semibold text-text-muted">Evidence (optional)</label>
            <input
              value={paymentEvidence}
              onChange={(e) => setPaymentEvidence(e.target.value)}
              placeholder="URL or reference to a receipt image"
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            />
          </div>
          <div>
            <label className="text-caption font-semibold text-text-muted">Notes (optional)</label>
            <input
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
              className="mt-1 w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
            />
          </div>
        </div>
      </Modal>

      {/* Void */}
      <Modal
        isOpen={voidTarget !== null}
        onClose={() => {
          setVoidTarget(null);
          setVoidReason("");
        }}
        title={voidTarget === "invoice" ? "Void this invoice?" : "Void this payment?"}
        size="sm"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <Button
              variant="ghost"
              onClick={() => {
                setVoidTarget(null);
                setVoidReason("");
              }}
            >
              Cancel
            </Button>
            <Button variant="warning" loading={busy === "void"} onClick={() => void confirmVoid()}>
              Void
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <p className="text-small text-text-secondary">
            Nothing is deleted. The record stays and the reason is audited.
          </p>
          <label className="text-caption font-semibold text-text-muted">Reason</label>
          <textarea
            rows={3}
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            className="w-full px-3 py-2 border border-border rounded-lg text-small bg-surface resize-y"
          />
        </div>
      </Modal>

      {/* Recalculation */}
      <Modal
        isOpen={recalc !== null}
        onClose={() => setRecalc(null)}
        title="Recalculation check"
        size="md"
        footer={
          <div className="flex flex-wrap justify-end gap-2 w-full">
            <Button variant="ghost" onClick={() => setRecalc(null)}>
              Close
            </Button>
            {recalc && recalc.plan.action !== "none" && (
              <Button variant="primary" loading={busy === "correction"} onClick={() => void applyCorrection()}>
                {recalc.plan.action === "reissue"
                  ? "Void & reissue"
                  : recalc.plan.kind === "credit_note"
                    ? "Create credit note"
                    : "Create adjustment invoice"}
              </Button>
            )}
          </div>
        }
      >
        {recalc && (
          <div className="space-y-3 text-small">
            <div className="flex justify-between">
              <span className="text-text-muted">Issued total</span>
              <span className="font-mono">{formatMoney(recalc.current_total, invoice.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-text-muted">Current calculation</span>
              <span className="font-mono">{formatMoney(recalc.recalculated_total, invoice.currency)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Difference</span>
              <span className="font-mono">{formatMoney(recalc.delta, invoice.currency)}</span>
            </div>
            <p className="text-caption text-text-muted">
              Active payments: {recalc.active_payment_count}.
            </p>
            {recalc.plan.action === "none" && (
              <p className="text-small text-success">The issued invoice already matches the current calculation.</p>
            )}
            {recalc.plan.action === "reissue" && (
              <p className="text-small text-text-secondary">
                No payment has been recorded, so the safe correction is to void this invoice and issue a
                replacement with the recalculated total.
              </p>
            )}
            {recalc.plan.action === "adjustment" && (
              <div className="space-y-2">
                <p className="text-small text-text-secondary">
                  This invoice already has payments, so it cannot be rewritten. A separate{" "}
                  {recalc.plan.kind === "credit_note" ? "credit note" : "adjustment invoice"} will be
                  created for the difference.
                </p>
                <label className="text-caption font-semibold text-text-muted">Reason</label>
                <input
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] border border-border rounded-lg text-small bg-surface"
                />
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
