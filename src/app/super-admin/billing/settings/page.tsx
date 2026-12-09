"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, toast } from "@/components/ui";

type Settings = {
  currency: "NGN" | "XOF";
  account_name: string;
  bank_name: string;
  account_number: string;
  phone: string;
  whatsapp: string;
  website: string;
  invoice_prefix: string;
  invoice_footer: string;
  logo_url: string;
};

const EMPTY: Settings = {
  currency: "NGN",
  account_name: "",
  bank_name: "",
  account_number: "",
  phone: "",
  whatsapp: "",
  website: "",
  invoice_prefix: "SA",
  invoice_footer: "",
  logo_url: "",
};

type Field = {
  key: keyof Settings;
  label: string;
  hint?: string;
  placeholder?: string;
  type?: "text" | "tel" | "url";
  multiline?: boolean;
  full?: boolean;
};

const FIELDS: Field[] = [
  { key: "account_name", label: "Account name", placeholder: "SchoolAid Technologies" },
  { key: "bank_name", label: "Bank name", placeholder: "Example Bank" },
  { key: "account_number", label: "Account number", placeholder: "0123456789" },
  { key: "phone", label: "Phone", type: "tel", placeholder: "+234…" },
  { key: "whatsapp", label: "WhatsApp", type: "tel", placeholder: "+234…", hint: "Used for the share button on invoices." },
  { key: "website", label: "Website", type: "url", placeholder: "https://schoolaid.app" },
  { key: "invoice_prefix", label: "Invoice prefix", placeholder: "SA", hint: "e.g. SA-2026-0001" },
  { key: "logo_url", label: "Logo URL", type: "url", placeholder: "https://…/logo.png", full: true },
  { key: "invoice_footer", label: "Invoice footer", multiline: true, placeholder: "Thank you for your business.", full: true },
];

const inputCls =
  "mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-small text-text-primary focus:outline-none focus:ring-2 focus:ring-primary";

export default function BillingSettingsPage() {
  const [settings, setSettings] = useState<Settings>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/super-admin/billing/settings")
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Could not load settings (HTTP ${res.status})`);
        return body as Partial<Settings> | null;
      })
      .then((body) => {
        if (!alive || !body) return;
        setSettings((prev) => ({ ...prev, ...body }));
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

  function update(key: keyof Settings, value: string) {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/super-admin/billing/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not save billing settings.");

      setSettings((prev) => ({ ...prev, ...body }));
      setDirty(false);
      toast.success("Billing settings saved");
    } catch (err) {
      toast.error("Could not save settings", err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p className="text-small text-text-muted py-8">Loading billing settings…</p>;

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
          <h1 className="text-h1 font-bold text-text-primary">Billing settings</h1>
          <p className="text-small text-text-muted mt-1">
            Currency, payment details and invoice branding for platform invoices.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/super-admin/billing">
            <Button variant="ghost">Back</Button>
          </Link>
          <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>
            Save settings
          </Button>
        </div>
      </div>

      <Card variant="default" className="space-y-4">
        <div>
          <h2 className="text-h3 font-bold text-text-primary">Currency</h2>
          <p className="text-caption text-text-muted mt-0.5">
            Platform billing currency. Locked onto each invoice when issued.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 max-w-md">
          {(["NGN", "XOF"] as const).map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => update("currency", code)}
              className={`rounded-md border px-3 py-2 text-small font-semibold transition-colors ${
                settings.currency === code
                  ? "border-primary bg-primary-light text-primary"
                  : "border-border bg-bg text-text-secondary hover:border-primary"
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </Card>

      <Card variant="default" className="space-y-4">
        <div>
          <h2 className="text-h3 font-bold text-text-primary">Payment details</h2>
          <p className="text-caption text-text-muted mt-0.5">
            Shown on invoices and receipts so schools know where to pay.
          </p>
        </div>

        <div className="grid grid-cols-1 tablet:grid-cols-2 gap-4">
          {FIELDS.map((field) => (
            <label key={field.key} className={`block ${field.full ? "tablet:col-span-2" : ""}`}>
              <span className="text-caption font-semibold text-text-secondary">{field.label}</span>
              {field.multiline ? (
                <textarea
                  rows={3}
                  value={settings[field.key]}
                  placeholder={field.placeholder}
                  onChange={(e) => update(field.key, e.target.value)}
                  className={inputCls}
                />
              ) : (
                <input
                  type={field.type ?? "text"}
                  value={settings[field.key]}
                  placeholder={field.placeholder}
                  onChange={(e) => update(field.key, e.target.value)}
                  className={inputCls}
                />
              )}
              {field.hint && <span className="text-caption text-text-muted">{field.hint}</span>}
            </label>
          ))}
        </div>
      </Card>

      <Card variant="default" className="space-y-2">
        <h2 className="text-h3 font-bold text-text-primary">Invoice footer preview</h2>
        <div className="rounded-md border border-border bg-bg p-3 text-small">
          <p className="font-semibold text-text-primary">{settings.account_name || "Account name"}</p>
          <p className="text-text-secondary">
            {settings.bank_name || "Bank name"} · {settings.account_number || "account number"}
          </p>
          <p className="text-text-muted mt-2 whitespace-pre-line">
            {settings.invoice_footer || "Invoice footer text appears here."}
          </p>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>
          Save settings
        </Button>
      </div>
    </div>
  );
}
