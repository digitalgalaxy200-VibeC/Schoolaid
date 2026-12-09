"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card } from "@/components/ui";
import { formatMoney } from "@/lib/finance/currency";

type Recent = {
  id: string;
  kind: string;
  status: string;
  total: number;
  amount_paid: number;
  payment_status: string;
  due_at: string | null;
  invoice_number: string | null;
  period_label: string;
  created_at: string;
  schools: { name?: string } | { name?: string }[] | null;
};

type Overview = {
  totals: { billed: number; collected: number; outstanding: number; overdue: number };
  counts: { invoices: number; drafts: number; issued: number; voided: number };
  recent: Recent[];
};

function schoolName(row: Recent): string {
  const joined = row.schools;
  const one = Array.isArray(joined) ? joined[0] : joined;
  return one?.name ?? "School";
}

function statusVariant(status: string): "draft" | "info" | "success" | "default" | "warning" {
  if (status === "draft") return "warning";
  if (status === "issued") return "info";
  if (status === "void") return "default";
  return "default";
}

export default function BillingOverviewPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [currency, setCurrency] = useState("NGN");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch("/api/super-admin/billing/overview").then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Could not load the overview (HTTP ${res.status})`);
        return body as Overview;
      }),
      fetch("/api/super-admin/billing/settings").then(async (res) => {
        const body = await res.json().catch(() => ({}));
        return res.ok ? body : null;
      }),
    ])
      .then(([data, settings]) => {
        if (!alive) return;
        setOverview(data);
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

  if (loading) return <p className="text-small text-text-muted py-8">Loading billing…</p>;

  if (error) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/super-admin/billing/settings">
            <Button variant="secondary">Billing settings</Button>
          </Link>
          <Link href="/super-admin/billing/invoices">
            <Button variant="ghost">Invoices</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (!overview) return null;

  const cards = [
    { label: "Total billed", value: overview.totals.billed, tone: "text-text-primary" },
    { label: "Collected", value: overview.totals.collected, tone: "text-success" },
    { label: "Outstanding", value: overview.totals.outstanding, tone: "text-text-primary" },
    { label: "Overdue", value: overview.totals.overdue, tone: "text-error" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 font-bold text-text-primary">Billing overview</h1>
          <p className="text-small text-text-muted mt-1">
            Money schools pay SchoolAid. Platform billing only — never school fees.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/super-admin/billing/invoices/new">
            <Button variant="primary">New invoice</Button>
          </Link>
          <Link href="/super-admin/billing/invoices">
            <Button variant="secondary">All invoices</Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 desktop:grid-cols-4 gap-3">
        {cards.map((card) => (
          <Card key={card.label} variant="default" className="p-4">
            <p className={`text-h1 font-bold ${card.tone}`}>{formatMoney(card.value, currency)}</p>
            <p className="text-caption text-text-muted mt-0.5">{card.label}</p>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-2 desktop:grid-cols-4 gap-3">
        {[
          { label: "Invoices", value: overview.counts.invoices },
          { label: "Drafts", value: overview.counts.drafts },
          { label: "Issued", value: overview.counts.issued },
          { label: "Voided", value: overview.counts.voided },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-border bg-surface px-3 py-2">
            <p className="text-h3 font-bold text-text-primary">{item.value}</p>
            <p className="text-caption text-text-muted">{item.label}</p>
          </div>
        ))}
      </div>

      <Card variant="default" className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-h3 font-bold text-text-primary">Recent invoices</h2>
          <Link href="/super-admin/billing/invoices" className="text-caption text-primary hover:underline">
            View all
          </Link>
        </div>

        {overview.recent.length === 0 ? (
          <p className="text-small text-text-muted">
            No invoices yet.{" "}
            <Link href="/super-admin/billing/invoices/new" className="text-primary hover:underline">
              Create the first one
            </Link>
            .
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-small">
              <thead>
                <tr className="text-left text-caption text-text-muted border-b border-border">
                  <th className="py-2 pr-3 font-medium">Invoice</th>
                  <th className="py-2 pr-3 font-medium">School</th>
                  <th className="py-2 pr-3 font-medium">Period</th>
                  <th className="py-2 pr-3 font-medium text-right">Total</th>
                  <th className="py-2 pr-3 font-medium text-right">Paid</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">Due</th>
                </tr>
              </thead>
              <tbody>
                {overview.recent.map((row) => (
                  <tr key={row.id} className="border-b border-border/60 last:border-0">
                    <td className="py-2 pr-3">
                      <Link href={`/super-admin/billing/invoices/${row.id}`} className="text-primary hover:underline font-medium">
                        {row.invoice_number ?? "Draft"}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">{schoolName(row)}</td>
                    <td className="py-2 pr-3 text-text-muted">{row.period_label}</td>
                    <td className="py-2 pr-3 text-right font-mono">{formatMoney(row.total, currency)}</td>
                    <td className="py-2 pr-3 text-right font-mono">{formatMoney(row.amount_paid, currency)}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={statusVariant(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="py-2 text-text-muted">{row.due_at ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 desktop:grid-cols-3 gap-3">
        <Link href="/super-admin/billing/pricing" className="block">
          <Card variant="default" className="p-4 hover:border-primary transition-colors">
            <p className="text-small font-semibold text-text-primary">Pricing &amp; features</p>
            <p className="text-caption text-text-muted mt-1">
              Change the base rate and each feature price.
            </p>
          </Card>
        </Link>
        <Link href="/super-admin/billing/settings" className="block">
          <Card variant="default" className="p-4 hover:border-primary transition-colors">
            <p className="text-small font-semibold text-text-primary">Billing settings</p>
            <p className="text-caption text-text-muted mt-1">
              Currency, bank details and invoice branding.
            </p>
          </Card>
        </Link>
        <Link href="/super-admin/schools" className="block">
          <Card variant="default" className="p-4 hover:border-primary transition-colors">
            <p className="text-small font-semibold text-text-primary">Schools</p>
            <p className="text-caption text-text-muted mt-1">
              Open a school to see its platform balance.
            </p>
          </Card>
        </Link>
      </div>
    </div>
  );
}
