"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card } from "@/components/ui";
import { formatMoney } from "@/lib/finance/currency";

type Invoice = {
  id: string;
  school_id: string;
  kind: "invoice" | "credit_note" | "adjustment";
  status: "draft" | "issued" | "void";
  total: number;
  amount_paid: number;
  payment_status: string;
  invoice_number: string | null;
  period_label: string;
  created_at: string;
  schools: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
};

function schoolName(row: Invoice): string {
  const joined = row.schools;
  const one = Array.isArray(joined) ? joined[0] : joined;
  return one?.name ?? "School";
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [currency, setCurrency] = useState("NGN");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"all" | "draft" | "issued" | "void">("all");
  const [search, setSearch] = useState("");
  const [schoolFilter, setSchoolFilter] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch("/api/super-admin/billing/invoices").then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Could not load invoices (HTTP ${res.status})`);
        return (body.invoices ?? []) as Invoice[];
      }),
      fetch("/api/super-admin/billing/settings").then(async (res) => {
        const body = await res.json().catch(() => ({}));
        return res.ok ? body : null;
      }),
    ])
      .then(([rows, settings]) => {
        if (!alive) return;
        setInvoices(rows);
        setSchoolFilter(new URLSearchParams(window.location.search).get("school_id") ?? "");
        if (settings?.currency) setCurrency(settings.currency);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "Could not reach the server.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return invoices.filter((row) => {
      if (schoolFilter && row.school_id !== schoolFilter) return false;
      if (status !== "all" && row.status !== status) return false;
      if (!term) return true;
      return [row.invoice_number ?? "", schoolName(row), row.period_label]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [invoices, status, search, schoolFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 font-bold text-text-primary">Invoices</h1>
          <p className="text-small text-text-muted mt-1">
            Invoices, credit notes and adjustments issued to schools.
          </p>
        </div>
        <Link
          href={
            schoolFilter
              ? `/super-admin/billing/invoices/new?school_id=${schoolFilter}`
              : "/super-admin/billing/invoices/new"
          }
        >
          <Button variant="primary">New invoice</Button>
        </Link>
      </div>

      {schoolFilter && (
        <div className="flex items-center gap-2 text-caption text-text-secondary">
          <Badge variant="info">Filtered to one school</Badge>
          <button
            type="button"
            onClick={() => setSchoolFilter("")}
            className="text-primary hover:underline"
          >
            Show all invoices
          </button>
        </div>
      )}

      <Card variant="default" className="p-3">
        <div className="flex flex-col tablet:flex-row gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice number, school or period"
            className="w-full px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface focus:outline-none focus:border-primary"
          />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            className="w-full tablet:w-48 px-3 py-2.5 min-h-[44px] border border-border rounded-lg text-small bg-surface"
          >
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="issued">Issued</option>
            <option value="void">Void</option>
          </select>
        </div>
      </Card>

      {loading ? (
        <p className="text-small text-text-muted py-8">Loading invoices…</p>
      ) : error ? (
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error}
        </div>
      ) : visible.length === 0 ? (
        <Card variant="default" className="p-8 text-center">
          <p className="text-small text-text-muted">
            {invoices.length === 0
              ? "No invoices yet."
              : "No invoices match the current filter."}
          </p>
        </Card>
      ) : (
        <Card variant="default" className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="text-left text-caption text-text-muted border-b border-border bg-bg">
                  <th className="py-3 px-3 font-medium">Invoice</th>
                  <th className="py-3 px-3 font-medium">School</th>
                  <th className="py-3 px-3 font-medium">Kind</th>
                  <th className="py-3 px-3 font-medium">Period</th>
                  <th className="py-3 px-3 font-medium text-right">Total</th>
                  <th className="py-3 px-3 font-medium text-right">Paid</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-3 font-medium">Created</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 last:border-0 hover:bg-bg/60">
                    <td className="py-3 px-3">
                      <Link href={`/super-admin/billing/invoices/${row.id}`} className="text-primary hover:underline font-medium">
                        {row.invoice_number ?? "Draft"}
                      </Link>
                    </td>
                    <td className="py-3 px-3">{schoolName(row)}</td>
                    <td className="py-3 px-3 text-text-muted">
                      {row.kind === "invoice" ? "Invoice" : row.kind === "credit_note" ? "Credit note" : "Adjustment"}
                    </td>
                    <td className="py-3 px-3 text-text-muted">{row.period_label}</td>
                    <td className="py-3 px-3 text-right font-mono">{formatMoney(row.total, currency)}</td>
                    <td className="py-3 px-3 text-right font-mono">{formatMoney(row.amount_paid, currency)}</td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={row.status === "draft" ? "warning" : row.status === "issued" ? "info" : "default"}>
                          {row.status}
                        </Badge>
                        {row.status === "issued" && (
                          <Badge variant={row.payment_status === "paid" ? "success" : "default"}>
                            {row.payment_status.replace("_", " ")}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-text-muted">
                      {new Date(row.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
