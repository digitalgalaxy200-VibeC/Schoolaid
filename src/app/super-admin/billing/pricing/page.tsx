"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, toast } from "@/components/ui";
import { formatMoney } from "@/lib/finance/currency";

type BillingMode = "per_student" | "fixed";

type PriceRow = {
  feature_key: string;
  label: string;
  description: string | null;
  billing_mode: BillingMode;
  amount: number;
  is_active: boolean;
};

type DraftRow = PriceRow & { amount_input: string; label_input: string };

function toDraft(rows: PriceRow[]): DraftRow[] {
  return rows.map((row) => ({
    ...row,
    amount: Number(row.amount),
    label_input: row.label,
    amount_input: String(Number(row.amount)),
  }));
}

export default function PricingPage() {
  const [currency, setCurrency] = useState("NGN");
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/super-admin/billing/pricing")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Could not load pricing (HTTP ${res.status})`);
        return body as { currency?: string; prices: PriceRow[] };
      })
      .then((body) => {
        if (!alive) return;
        if (body.currency) setCurrency(body.currency);
        setRows(toDraft(body.prices ?? []));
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

  function update(index: number, patch: Partial<DraftRow>) {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      const payload = rows.map((row) => ({
        feature_key: row.feature_key,
        label: row.label_input.trim() || row.label,
        description: row.description,
        billing_mode: row.billing_mode,
        amount: Number(row.amount_input || 0),
        is_active: row.is_active,
      }));

      if (payload.some((row) => !Number.isFinite(row.amount) || row.amount < 0)) {
        toast.error("Invalid amount", "Prices must be zero or a positive number.");
        return;
      }

      const res = await fetch("/api/super-admin/billing/pricing", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prices: payload }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not save pricing.");

      setRows(toDraft((body.prices as PriceRow[]) ?? []));
      setDirty(false);
      toast.success("Pricing saved", "New rates apply to future invoices only.");
    } catch (err) {
      toast.error("Could not save pricing", err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-small text-text-muted py-8">Loading pricing…</p>;

  if (error) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error}
        </div>
        <Link href="/super-admin/billing">
          <Button variant="secondary">Back to billing</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 font-bold text-text-primary">Pricing &amp; features</h1>
          <p className="text-small text-text-muted mt-1">
            Base rate and per-feature pricing for platform invoices. Changes apply to future
            invoices only — issued invoices keep their frozen amounts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/super-admin/billing">
            <Button variant="ghost">Back</Button>
          </Link>
          <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>
            Save pricing
          </Button>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-surface px-4 py-3 text-small text-text-secondary">
        Only features that are <strong className="text-text-primary">enabled</strong> for a school
        are billed. Zero-priced features contribute zero. The{" "}
        <strong className="text-text-primary">platform access</strong> row is the base charge and is
        always included.
      </div>

      <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3">
        {rows.map((row, index) => {
          const isBase = row.feature_key === "platform_access";
          const amount = Number(row.amount_input || 0);
          return (
            <Card
              key={row.feature_key}
              variant="default"
              className={`space-y-3 ${isBase ? "border-primary" : ""}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-small font-semibold text-text-primary truncate">
                      {row.label_input || row.label}
                    </p>
                    {isBase && <Badge variant="info">Base</Badge>}
                    {!row.is_active && <Badge variant="default">Off</Badge>}
                  </div>
                  <p className="text-caption text-text-muted font-mono">{row.feature_key}</p>
                </div>
                <label className="flex items-center gap-2 text-caption text-text-secondary">
                  <input
                    type="checkbox"
                    checked={row.is_active}
                    onChange={(e) => update(index, { is_active: e.target.checked })}
                    className="h-4 w-4 accent-[var(--color-primary)]"
                  />
                  Active
                </label>
              </div>

              <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-caption text-text-muted">Display label</span>
                  <input
                    type="text"
                    value={row.label_input}
                    onChange={(e) => update(index, { label_input: e.target.value })}
                    className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-small text-text-primary"
                  />
                </label>
                <label className="block">
                  <span className="text-caption text-text-muted">Billing mode</span>
                  <select
                    value={row.billing_mode}
                    onChange={(e) =>
                      update(index, { billing_mode: e.target.value as BillingMode })
                    }
                    className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-small text-text-primary"
                  >
                    <option value="per_student">Per student</option>
                    <option value="fixed">Fixed</option>
                  </select>
                </label>
                <label className="block tablet:col-span-2">
                  <span className="text-caption text-text-muted">
                    {row.billing_mode === "per_student" ? "Amount per student" : "Fixed amount"}
                  </span>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={row.amount_input}
                      onChange={(e) => update(index, { amount_input: e.target.value })}
                      className="w-full rounded-md border border-border bg-bg px-3 py-2 text-small text-text-primary font-mono"
                    />
                    <span className="text-small text-text-muted whitespace-nowrap">
                      {formatMoney(amount, currency)}
                      {row.billing_mode === "per_student" ? "/student" : ""}
                    </span>
                  </div>
                </label>
              </div>
            </Card>
          );
        })}
      </div>

      {rows.length === 0 && (
        <p className="text-small text-text-muted">
          No price rows found. Apply migration 088 to seed the default catalogue.
        </p>
      )}

      <div className="flex justify-end">
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>
          Save pricing
        </Button>
      </div>
    </div>
  );
}
