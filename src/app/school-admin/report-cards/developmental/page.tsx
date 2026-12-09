"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, Badge, toast } from "@/components/ui";
import { MAX_STATEMENTS, DEFAULT_RATING_LABELS } from "@/lib/developmental/types";

/**
 * Developmental report card configuration.
 *
 * Two jobs on one screen, because they are one decision: define the template, then
 * say which classes use it. A template is owned by this school and may be assigned
 * to many classes; a class with no template keeps the academic card.
 *
 * The twelve-statement limit is shown as a live counter ("9 of 12") rather than a
 * validation error, so an administrator sees the wall before walking into it.
 */

type ApiTemplate = {
  id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  category_count: number;
  statement_count: number;
};

type DraftStatement = { id?: string; text: string; is_active: boolean };
type DraftCategory = { id?: string; name: string; statements: DraftStatement[] };

type PlatformDesign = {
  id: string;
  name: string;
  description: string | null;
  ratings: string[];
};

type PublishingRow = {
  class_id: string;
  class_name: string;
  template_name: string;
  statements: number;
  students: number;
  rated: number;
  status: "draft" | "published";
  published_at: string | null;
};

type PublishingState = {
  term: { id: string; name: string } | null;
  classes: PublishingRow[];
};

type ResolvedClassRow = {
  classId: string;
  academicLevelName: string | null;
  gradeLevel: string | null;
  format: "academic" | "developmental";
  source: string;
};

type Draft = {
  id?: string;
  name: string;
  description: string;
  is_active: boolean;
  ratings: { id?: string; label: string }[];
  categories: DraftCategory[];
};

const emptyDraft = (): Draft => ({
  name: "",
  description: "",
  is_active: true,
  ratings: DEFAULT_RATING_LABELS.map((label) => ({ label })),
  categories: [{ name: "", statements: [{ text: "", is_active: true }] }],
});

const countActive = (draft: Draft) =>
  draft.categories.reduce((total, c) => total + c.statements.filter((s) => s.is_active).length, 0);

export default function DevelopmentalTemplatesPage() {
  const [templates, setTemplates] = useState<ApiTemplate[]>([]);
  const [designs, setDesigns] = useState<PlatformDesign[]>([]);
  const [publishing, setPublishing] = useState<PublishingState | null>(null);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [resolved, setResolved] = useState<Record<string, ResolvedClassRow>>({});
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [adopting, setAdopting] = useState<string | null>(null);
  const [publishingBusy, setPublishingBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [templatesRes, assignmentsRes, designsRes, publishRes] = await Promise.all([
        fetch("/api/school-admin/developmental/templates"),
        fetch("/api/school-admin/developmental/assignments"),
        fetch("/api/school-admin/developmental/designs"),
        fetch("/api/school-admin/developmental/publish"),
      ]);
      const templatesBody = await templatesRes.json().catch(() => ({}));
      const assignmentsBody = await assignmentsRes.json().catch(() => ({}));
      const designsBody = await designsRes.json().catch(() => ({}));
      const publishBody = await publishRes.json().catch(() => ({}));
      setTemplates(templatesBody.templates ?? []);
      setDesigns(designsBody.designs ?? []);
      setPublishing(
        publishBody && Array.isArray(publishBody.classes)
          ? { term: publishBody.term ?? null, classes: publishBody.classes }
          : null,
      );
      setClasses(assignmentsBody.classes ?? []);
      const map: Record<string, string> = {};
      for (const row of assignmentsBody.assignments ?? []) map[row.class_id] = row.template_id;
      setAssignments(map);

      const resolvedMap: Record<string, ResolvedClassRow> = {};
      for (const row of assignmentsBody.resolved ?? []) resolvedMap[row.classId] = row;
      setResolved(resolvedMap);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openTemplate = async (id: string) => {
    setError(null);
    const res = await fetch(`/api/school-admin/developmental/templates/${id}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.template) {
      toast.error(body.error || "Could not open that template");
      return;
    }
    const template = body.template as {
      id: string;
      name: string;
      description: string | null;
      is_active: boolean;
      ratings: { id: string; label: string; is_active: boolean }[];
      categories: {
        id: string;
        name: string;
        is_active: boolean;
        statements: { id: string; text: string; is_active: boolean }[];
      }[];
    };
    setDraft({
      id: template.id,
      name: template.name,
      description: template.description ?? "",
      is_active: template.is_active,
      ratings: template.ratings
        .filter((r) => r.is_active !== false)
        .map((r) => ({ id: r.id, label: r.label })),
      categories: template.categories
        .filter((c) => c.is_active !== false)
        .map((c) => ({
          id: c.id,
          name: c.name,
          statements: c.statements
            .filter((s) => s.is_active !== false)
            .map((s) => ({ id: s.id, text: s.text, is_active: true })),
        })),
    });
  };

  const activeCount = useMemo(() => (draft ? countActive(draft) : 0), [draft]);

  const mutate = (fn: (d: Draft) => Draft) => setDraft((d) => (d ? fn(d) : d));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: draft.name,
        description: draft.description,
        is_active: draft.is_active,
        ratings: draft.ratings.map((r) => ({ id: r.id, label: r.label })),
        categories: draft.categories.map((c) => ({
          id: c.id,
          name: c.name,
          is_active: true,
          statements: c.statements.map((s) => ({
            id: s.id,
            text: s.text,
            is_active: s.is_active,
          })),
        })),
      };
      const res = await fetch(
        draft.id
          ? `/api/school-admin/developmental/templates/${draft.id}`
          : "/api/school-admin/developmental/templates",
        {
          method: draft.id ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || "Could not save the template");
        return;
      }
      toast.success(draft.id ? "Template saved" : "Template created");
      setDraft(null);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const addDesign = async (designId: string) => {
    setAdopting(designId);
    try {
      const res = await fetch("/api/school-admin/developmental/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_platform_id: designId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not add that design");
        return;
      }
      toast.success("Design added — now add your categories and statements");
      await load();
    } finally {
      setAdopting(null);
    }
  };

  const publishClass = async (classId: string, action: "publish" | "unpublish") => {
    setPublishingBusy(classId);
    try {
      const res = await fetch("/api/school-admin/developmental/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ class_id: classId, action }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not update publishing");
        return;
      }
      toast.success(
        action === "publish"
          ? "Published — students can now download their card"
          : "Withdrawn from students",
      );
      await load();
    } finally {
      setPublishingBusy(null);
    }
  };

  const assign = async (classId: string, templateId: string) => {
    const res = await fetch("/api/school-admin/developmental/assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ class_id: classId, template_id: templateId || null }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || "Could not assign");
      return;
    }
    toast.success(
      templateId ? "Assigned" : "Class assignment cleared — using the section/default design",
    );
    await load();
  };

  const describeResolved = (row: ResolvedClassRow | undefined): string | null => {
    if (!row) return null;
    if (row.format === "developmental") {
      if (row.source === "section" && row.academicLevelName) {
        return `Developmental · inherited from ${row.academicLevelName}`;
      }
      if (row.source === "class" || row.source === "legacy_developmental") {
        return "Developmental · explicit class assignment";
      }
      return "Developmental";
    }
    if (row.source === "section" && row.academicLevelName) {
      return `Academic · inherited from ${row.academicLevelName}`;
    }
    if (row.source === "school") return "Academic · school default";
    if (row.source === "legacy_academic") {
      return row.gradeLevel
        ? `Academic · ${row.gradeLevel} (grade level)`
        : "Academic · grade level default";
    }
    return "Standard academic card";
  };

  return (
    <div className="p-4 tablet:p-8 space-y-6">
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <div>
          <Link href="/school-admin/report-cards" className="text-caption text-primary hover:underline">
            ← Report cards
          </Link>
          <h1 className="text-h1 font-bold text-text-primary mt-1">Developmental report card</h1>
          <p className="text-body text-text-secondary mt-1">
            For classes assessed by observation instead of subjects and scores. One A4 page, up to{" "}
            {MAX_STATEMENTS} statements.
          </p>
        </div>
        <Button onClick={() => setDraft(emptyDraft())} className="w-full tablet:w-auto">
          New template
        </Button>
      </div>

      {draft && (
        <Card variant="default" className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-h3 font-semibold">
              {draft.id ? "Edit template" : "New template"}
            </h2>
            <span
              className={`text-caption font-semibold ${
                activeCount > MAX_STATEMENTS ? "text-error" : "text-text-secondary"
              }`}
            >
              {activeCount} of {MAX_STATEMENTS} statements
            </span>
          </div>

          <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
            <label className="text-small font-medium text-text-secondary">
              Name
              <input
                value={draft.name}
                onChange={(e) => mutate((d) => ({ ...d, name: e.target.value }))}
                placeholder="Early Years Developmental Assessment"
                className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface"
              />
            </label>
            <label className="text-small font-medium text-text-secondary">
              Description
              <input
                value={draft.description}
                onChange={(e) => mutate((d) => ({ ...d, description: e.target.value }))}
                placeholder="Used for Playgroup to Nursery 2"
                className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface"
              />
            </label>
          </div>

          <div>
            <p className="text-small font-semibold text-text-primary mb-2">Rating columns</p>
            <div className="grid grid-cols-2 tablet:grid-cols-4 gap-2">
              {draft.ratings.map((rating, index) => (
                <input
                  key={rating.id ?? `new-${index}`}
                  value={rating.label}
                  onChange={(e) =>
                    mutate((d) => ({
                      ...d,
                      ratings: d.ratings.map((r, i) =>
                        i === index ? { ...r, label: e.target.value } : r,
                      ),
                    }))
                  }
                  className="px-3 h-11 border border-border rounded-lg bg-surface text-small"
                />
              ))}
            </div>
          </div>

          <div className="space-y-4">
            {draft.categories.map((category, categoryIndex) => (
              <div key={category.id ?? `cat-${categoryIndex}`} className="rounded-lg border border-border p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    value={category.name}
                    onChange={(e) =>
                      mutate((d) => ({
                        ...d,
                        categories: d.categories.map((c, i) =>
                          i === categoryIndex ? { ...c, name: e.target.value } : c,
                        ),
                      }))
                    }
                    placeholder="Category — e.g. Mathematical Skills"
                    className="flex-1 px-3 h-11 border border-border rounded-lg bg-surface text-small font-medium"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      mutate((d) => ({
                        ...d,
                        categories: d.categories.filter((_, i) => i !== categoryIndex),
                      }))
                    }
                  >
                    Remove
                  </Button>
                </div>

                {category.statements.map((statement, statementIndex) => (
                  <div key={statement.id ?? `st-${statementIndex}`} className="flex items-center gap-2 pl-2">
                    <input
                      value={statement.text}
                      onChange={(e) =>
                        mutate((d) => ({
                          ...d,
                          categories: d.categories.map((c, i) =>
                            i === categoryIndex
                              ? {
                                  ...c,
                                  statements: c.statements.map((s, j) =>
                                    j === statementIndex ? { ...s, text: e.target.value } : s,
                                  ),
                                }
                              : c,
                          ),
                        }))
                      }
                      placeholder="Statement — e.g. Can count up to five"
                      className="flex-1 px-3 h-10 border border-border rounded-lg bg-surface text-small"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        mutate((d) => ({
                          ...d,
                          categories: d.categories.map((c, i) =>
                            i === categoryIndex
                              ? { ...c, statements: c.statements.filter((_, j) => j !== statementIndex) }
                              : c,
                          ),
                        }))
                      }
                    >
                      ✕
                    </Button>
                  </div>
                ))}

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={countActive(draft) >= MAX_STATEMENTS}
                  onClick={() =>
                    mutate((d) => ({
                      ...d,
                      categories: d.categories.map((c, i) =>
                        i === categoryIndex
                          ? { ...c, statements: [...c.statements, { text: "", is_active: true }] }
                          : c,
                      ),
                    }))
                  }
                >
                  + Statement
                </Button>
              </div>
            ))}

            <Button
              variant="secondary"
              onClick={() =>
                mutate((d) => ({
                  ...d,
                  categories: [...d.categories, { name: "", statements: [{ text: "", is_active: true }] }],
                }))
              }
            >
              + Category
            </Button>
          </div>

          {error && (
            <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-2 tablet:flex-row tablet:justify-end">
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => void save()}
              loading={saving}
              disabled={activeCount > MAX_STATEMENTS || activeCount === 0}
            >
              Save template
            </Button>
          </div>
        </Card>
      )}

      <Card variant="default" className="space-y-3">
        <h2 className="text-h3 font-semibold">Templates</h2>

        {designs.length > 0 && (
          <div className="rounded-lg border border-border bg-surface p-3 space-y-2">
            <p className="text-small font-semibold text-text-primary">Start from a design</p>
            <p className="text-caption text-text-muted">
              Adds a copy you can edit. The shared design itself stays unchanged.
            </p>
            <ul className="divide-y divide-border">
              {designs.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-small font-semibold text-text-primary">{d.name}</p>
                    <p className="text-caption text-text-muted">
                      {(d.ratings.length ? d.ratings : DEFAULT_RATING_LABELS).join(" · ")}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={adopting === d.id}
                    onClick={() => void addDesign(d.id)}
                  >
                    Add design
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {loading ? (
          <p className="text-small text-text-secondary">Loading…</p>
        ) : templates.length === 0 ? (
          <p className="text-small text-text-secondary">
            No templates yet. Create one to give a class a developmental report card.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {templates.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-body font-semibold text-text-primary">{t.name}</p>
                  <p className="text-caption text-text-muted">
                    {t.category_count} categories · {t.statement_count} statements
                    {t.is_active ? "" : " · inactive"}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => void openTemplate(t.id)}>
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card variant="default" className="space-y-3">
        <h2 className="text-h3 font-semibold">Which classes use it</h2>
        <p className="text-small text-text-secondary">
          A class with nothing selected uses its section&apos;s design, or the standard academic
          card. Section designs are set under{" "}
          <Link href="/school-admin/report-cards/designs" className="text-primary hover:underline">
            Report card designs
          </Link>
          .
        </p>
        <ul className="divide-y divide-border">
          {classes.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <span className="block text-body text-text-primary">{c.name}</span>
                {describeResolved(resolved[c.id]) && (
                  <span className="block text-caption text-text-muted">
                    {describeResolved(resolved[c.id])}
                  </span>
                )}
              </div>
              <select
                value={assignments[c.id] ?? ""}
                onChange={(e) => void assign(c.id, e.target.value)}
                className="px-3 h-11 border border-border rounded-lg bg-surface text-small"
              >
                <option value="">Use section / academic default</option>
                {templates
                  .filter((t) => t.is_active)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </li>
          ))}
        </ul>
      </Card>

      <Card variant="default" className="space-y-3">
        <h2 className="text-h3 font-semibold">Publishing to students</h2>
        <p className="text-small text-text-secondary">
          A published card appears in the student portal, ready to download. Publishing
          freezes the card, so editing a template later does not change one already issued.
          If ticks change after publishing, publish again to update students.
        </p>

        {!publishing?.term ? (
          <p className="text-small text-text-secondary">There is no active term.</p>
        ) : publishing.classes.length === 0 ? (
          <p className="text-small text-text-secondary">
            No class uses a developmental card yet. Assign one above first.
          </p>
        ) : (
          <>
            <p className="text-caption text-text-muted">Current term: {publishing.term.name}</p>
            <ul className="divide-y divide-border">
              {publishing.classes.map((row) => {
                const total = row.statements * row.students;
                const published = row.status === "published";
                return (
                  <li
                    key={row.class_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-body font-semibold text-text-primary">
                        {row.class_name}
                      </p>
                      <p className="text-caption text-text-muted">
                        {row.template_name} · {row.students} students · {row.rated}/{total} ticks
                        {published && row.published_at
                          ? ` · published ${new Date(row.published_at).toLocaleDateString()}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={published ? "success" : "default"}>
                        {published ? "Published" : "Not published"}
                      </Badge>
                      <Button
                        variant={published ? "secondary" : "primary"}
                        size="sm"
                        loading={publishingBusy === row.class_id}
                        onClick={() =>
                          void publishClass(row.class_id, published ? "unpublish" : "publish")
                        }
                      >
                        {published ? "Withdraw" : "Publish"}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
