"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, Badge, ConfirmDialog, Modal, toast } from "@/components/ui";
import { MAX_STATEMENTS, DEFAULT_RATING_LABELS, buildCardRows } from "@/lib/developmental/types";
import type { CardRow, DevelopmentalCardTheme } from "@/lib/developmental/types";
import { DesignPreviewModal } from "@/components/report-card/DesignPreviewModal";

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
  version: number;
  theme?: DevelopmentalCardTheme;
  category_count: number;
  statement_count: number;
  class_count: number;
  class_names: string[];
};

type DraftStatement = { id?: string; text: string; is_active: boolean };
type DraftCategory = { id?: string; name: string; statements: DraftStatement[] };

type PlatformDesign = {
  id: string;
  name: string;
  description: string | null;
  ratings: string[];
  theme?: DevelopmentalCardTheme;
  rating_options?: { id: string; label: string; display_order: number; is_active?: boolean }[];
  categories?: Array<{
    id: string;
    name: string;
    description?: string | null;
    display_order: number;
    is_active: boolean;
    statements: Array<{
      id: string;
      text: string;
      display_order: number;
      is_active: boolean;
    }>;
  }>;
};

type PublishingRow = {
  class_id: string;
  class_name: string;
  template_name: string;
  statements: number;
  students: number;
  rated: number;
  status:
    | "draft"
    | "returned"
    | "pending_approval"
    | "approved"
    | "published"
    | "retracted";
  publication_version: number;
  published_at: string | null;
  submitted_at: string | null;
  return_reason: string | null;
};

type PublishingState = {
  term: { id: string; name: string } | null;
  classes: PublishingRow[];
};

type PublicationVersionRow = {
  publication_version: number;
  status: "active" | "superseded" | "retracted";
  template_name: string;
  template_version: number | null;
  issued_at: string | null;
  issued_by_name: string | null;
  correction_reason: string | null;
  superseded_at: string | null;
  retracted_at: string | null;
  retraction_reason: string | null;
  retracted_by_name: string | null;
  preview_card_id: string;
  students: number;
};

type ResolvedClassRow = {
  classId: string;
  academicLevelName: string | null;
  gradeLevel: string | null;
  format: "academic" | "developmental";
  source: string;
  developmentalTemplateId?: string | null;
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
  const [previewDesign, setPreviewDesign] = useState<PlatformDesign | null>(null);
  const [previewRows, setPreviewRows] = useState<CardRow[]>([]);
  const [publishing, setPublishing] = useState<PublishingState | null>(null);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [resolved, setResolved] = useState<Record<string, ResolvedClassRow>>({});
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [adopting, setAdopting] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [assignTarget, setAssignTarget] = useState<ApiTemplate | null>(null);
  const [assignSelected, setAssignSelected] = useState<string[]>([]);
  const [assignBusy, setAssignBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ApiTemplate | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ApiTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [publishingBusy, setPublishingBusy] = useState<string | null>(null);
  const [reasonDialog, setReasonDialog] = useState<{
    classId: string;
    className: string;
    action: "publish" | "retract" | "return";
    version: number;
  } | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [reasonBusy, setReasonBusy] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{
    classId: string;
    className: string;
  } | null>(null);
  const [historyRows, setHistoryRows] = useState<PublicationVersionRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPreview, setHistoryPreview] = useState<{
    name: string;
    ratings: string[];
    rows: CardRow[];
    theme?: DevelopmentalCardTheme;
  } | null>(null);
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
      toast.success(
        "Default added — the categories and statements are already filled in. Edit them whenever you need.",
      );
      await load();
      if (typeof body.id === "string") await openTemplate(body.id);
    } finally {
      setAdopting(null);
    }
  };

  /** Always a NEW school-owned copy, whether the source is the default or our own. */
  const duplicateDesign = async (sourceId: string) => {
    setDuplicating(sourceId);
    try {
      const res = await fetch("/api/school-admin/developmental/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duplicate_id: sourceId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not duplicate that design");
        return;
      }
      toast.success("Copied — rename it and edit the categories below.");
      await load();
      if (typeof body.id === "string") await openTemplate(body.id);
    } finally {
      setDuplicating(null);
    }
  };

  const toggleTemplateActive = async (template: ApiTemplate) => {
    setToggling(template.id);
    try {
      const res = await fetch(
        `/api/school-admin/developmental/templates/${template.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: !template.is_active }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not update the template");
        return;
      }
      toast.success(
        template.is_active
          ? "Deactivated — classes using it now fall back to the SchoolAid default"
          : "Activated",
      );
      await load();
    } finally {
      setToggling(null);
    }
  };

  const callPublish = async (
    classId: string,
    action: "publish" | "retract",
    reason: string,
  ): Promise<boolean> => {
    setPublishingBusy(classId);
    try {
      const res = await fetch("/api/school-admin/developmental/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          class_id: classId,
          action,
          correction_reason: reason,
          confirm: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not update publishing");
        return false;
      }
      toast.success(
        action === "retract"
          ? `Withdrawn — version ${body.publication_version} kept in history`
          : `Published version ${body.publication_version}`,
      );
      await load();
      return true;
    } finally {
      setPublishingBusy(null);
    }
  };

  const callReview = async (
    classId: string,
    action: "approve" | "return",
    reason: string,
  ): Promise<boolean> => {
    setPublishingBusy(classId);
    try {
      const res = await fetch("/api/school-admin/developmental/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ class_id: classId, action, reason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not review this class");
        return false;
      }
      toast.success(
        action === "approve"
          ? `Approved and published version ${body.publication_version ?? ""}`.trim()
          : "Returned to the class teacher",
      );
      await load();
      return true;
    } finally {
      setPublishingBusy(null);
    }
  };

  const openReasonDialog = (
    row: PublishingRow,
    action: "publish" | "retract" | "return",
  ) => {
    setReasonText("");
    setReasonDialog({
      classId: row.class_id,
      className: row.class_name,
      action,
      version: row.publication_version,
    });
  };

  const submitReason = async () => {
    if (!reasonDialog) return;
    if (reasonText.trim().length < 3) {
      toast.error("Give a reason of at least 3 characters");
      return;
    }
    setReasonBusy(true);
    const ok =
      reasonDialog.action === "return"
        ? await callReview(reasonDialog.classId, "return", reasonText.trim())
        : await callPublish(reasonDialog.classId, reasonDialog.action, reasonText.trim());
    setReasonBusy(false);
    if (ok) setReasonDialog(null);
  };

  const openHistory = async (row: PublishingRow) => {
    if (!publishing?.term) return;
    setHistoryTarget({ classId: row.class_id, className: row.class_name });
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const res = await fetch(
        `/api/school-admin/developmental/publications?class_id=${encodeURIComponent(
          row.class_id,
        )}&term_id=${encodeURIComponent(publishing.term.id)}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not load publication history");
        return;
      }
      setHistoryRows(body.publications ?? []);
    } finally {
      setHistoryLoading(false);
    }
  };

  const previewVersion = async (cardId: string) => {
    const res = await fetch(`/api/school-admin/developmental/publications/${cardId}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.card) {
      toast.error(body.error || "Could not open that version");
      return;
    }
    setHistoryPreview({
      name: `${body.card.template_name} · v${body.card.publication_version}`,
      ratings: body.card.ratings ?? [],
      rows: body.card.rows ?? [],
      theme: body.card.theme,
    });
  };

  const openAssign = (template: ApiTemplate) => {
    const preselected = classes
      .filter((cls) => {
        const row = resolved[cls.id];
        return (
          row?.format === "developmental" &&
          row.developmentalTemplateId === template.id
        );
      })
      .map((cls) => cls.id);
    setAssignSelected(preselected);
    setAssignTarget(template);
  };

  const toggleAssignClass = (id: string) =>
    setAssignSelected((prev) =>
      prev.includes(id) ? prev.filter((classId) => classId !== id) : [...prev, id],
    );

  const saveAssign = async () => {
    if (!assignTarget) return;
    setAssignBusy(true);
    try {
      const res = await fetch("/api/school-admin/developmental/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          template_id: assignTarget.id,
          class_ids: assignSelected,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not assign this template");
        return;
      }
      toast.success(
        `Assigned to ${body.assigned} class${body.assigned === 1 ? "" : "es"}${
          body.cleared ? ` · removed from ${body.cleared}` : ""
        }`,
      );
      setAssignTarget(null);
      await load();
    } finally {
      setAssignBusy(false);
    }
  };

  const previewTemplate = async (id: string) => {
    setError(null);
    const res = await fetch(`/api/school-admin/developmental/templates/${id}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.template) {
      toast.error(body.error || "Could not preview that template");
      return;
    }
    const template = body.template as {
      id: string;
      name: string;
      theme?: DevelopmentalCardTheme;
      ratings: { id: string; label: string; is_active: boolean }[];
      categories: {
        id: string;
        name: string;
        is_active: boolean;
        statements: { id: string; text: string; is_active: boolean }[];
      }[];
    };

    const ratingOptions = template.ratings
      .filter((rating) => rating.is_active !== false)
      .map((rating, index) => ({
        id: rating.id,
        label: rating.label,
        display_order: index,
        is_active: true,
      }));
    const categories = template.categories
      .filter((category) => category.is_active !== false)
      .map((category, index) => ({
        id: category.id,
        name: category.name,
        description: null,
        display_order: index,
        is_active: true,
        statements: category.statements
          .filter((statement) => statement.is_active !== false)
          .map((statement, statementIndex) => ({
            id: statement.id,
            text: statement.text,
            display_order: statementIndex,
            is_active: true,
          })),
      }));

    const design: PlatformDesign = {
      id: template.id,
      name: template.name,
      description: null,
      theme: template.theme,
      ratings: ratingOptions.map((rating) => rating.label),
      rating_options: ratingOptions,
      categories,
    };
    setPreviewDesign(design);
    setPreviewRows(buildPreviewRows(design));
  };

  const removeTemplate = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/school-admin/developmental/templates/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not delete the template");
        return;
      }
      toast.success("Template deleted");
      if (draft?.id === deleteTarget.id) setDraft(null);
      setDeleteTarget(null);
      await load();
    } finally {
      setDeleting(false);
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

  const buildPreviewRows = (design: PlatformDesign): CardRow[] => {
    const ratingOptions = design.rating_options ?? [];
    const values: Record<string, string> = {};
    let index = 0;
    for (const category of design.categories ?? []) {
      for (const statement of category.statements ?? []) {
        const option = ratingOptions.length
          ? ratingOptions[index % ratingOptions.length]
          : null;
        if (option) values[statement.id] = option.id;
        index += 1;
      }
    }
    return buildCardRows(design.categories ?? [], ratingOptions, values);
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
        {templates.length === 0 && (
          <Button onClick={() => setDraft(emptyDraft())} className="w-full tablet:w-auto">
            New template
          </Button>
        )}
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
            <p className="text-small font-semibold text-text-primary">SchoolAid default</p>
            <p className="text-caption text-text-muted">
              The Early Years report card every class falls back to. “Use default” adds it to your
              school with the categories and statements filled in. “Duplicate” makes an independent
              copy you can rename and reshape.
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
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setPreviewDesign(d);
                        setPreviewRows(buildPreviewRows(d));
                      }}
                    >
                      Preview
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={duplicating === d.id}
                      onClick={() => void duplicateDesign(d.id)}
                    >
                      Duplicate
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={adopting === d.id}
                      onClick={() => void addDesign(d.id)}
                    >
                      Use default
                    </Button>
                  </div>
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
                  <p className="text-body font-semibold text-text-primary">
                    {t.name}
                    {t.theme === "colourful" && (
                      <span className="ml-2 rounded-full bg-warning-bg px-2 py-0.5 text-caption font-semibold text-warning">
                        Colourful
                      </span>
                    )}
                  </p>
                  <p className="text-caption text-text-muted">
                    v{t.version} · {t.category_count} categories · {t.statement_count} statements ·{" "}
                    {t.class_count === 0
                      ? "no classes"
                      : `${t.class_count} class${t.class_count === 1 ? "" : "es"}`}
                    {t.is_active ? "" : " · inactive"}
                  </p>
                  {t.class_names.length > 0 && (
                    <p className="text-caption text-text-muted">{t.class_names.join(", ")}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => void previewTemplate(t.id)}>
                    Preview
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => void openTemplate(t.id)}>
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={duplicating === t.id}
                    onClick={() => void duplicateDesign(t.id)}
                  >
                    Duplicate
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openAssign(t)}
                  >
                    Assign classes
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={toggling === t.id}
                    onClick={() =>
                      t.is_active ? setDeactivateTarget(t) : void toggleTemplateActive(t)
                    }
                  >
                    {t.is_active ? "Deactivate" : "Activate"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-error"
                    onClick={() => setDeleteTarget(t)}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card variant="default" className="space-y-3">
        <h2 className="text-h3 font-semibold">Which classes use it</h2>
        <p className="text-small text-text-secondary">
          Choose the classes that use this Early Years card. Every other class uses the standard
          academic card. Section-wide choices are on{" "}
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
          The class teacher submits the assessment. <strong>Approving publishes it</strong> — there is
          no separate publish click. A correction after that creates a new version; the previous
          version is kept in History and is never deleted.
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
                const isPublished = row.status === "published";
                const isRetracted = row.status === "retracted";
                const isPending = row.status === "pending_approval";
                const isApproved = row.status === "approved";
                const isReturned = row.status === "returned";
                const badge =
                  isPublished
                    ? { variant: "success" as const, label: `Active v${row.publication_version}` }
                    : isRetracted
                      ? {
                          variant: "warning" as const,
                          label: `Retracted v${row.publication_version}`,
                        }
                      : isPending
                        ? { variant: "info" as const, label: "Submitted" }
                        : isApproved
                          ? { variant: "success" as const, label: "Approved" }
                          : isReturned
                            ? { variant: "warning" as const, label: "Returned" }
                            : { variant: "default" as const, label: "Waiting for teacher" };
                return (
                  <li
                    key={row.class_id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-body font-semibold text-text-primary">
                        {row.class_name}
                      </p>
                      <p className="text-caption text-text-muted">
                        {row.template_name} · {row.students} students · {row.rated}/{total} ticks
                        {row.publication_version > 0 ? ` · v${row.publication_version}` : ""}
                        {isPublished && row.published_at
                          ? ` · issued ${new Date(row.published_at).toLocaleDateString()}`
                          : ""}
                        {isPending && row.submitted_at
                          ? ` · submitted ${new Date(row.submitted_at).toLocaleDateString()}`
                          : ""}
                      </p>
                      {isReturned && row.return_reason && (
                        <p className="text-caption text-warning">
                          Returned: {row.return_reason}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={badge.variant}>{badge.label}</Badge>

                      {isPending && (
                        <>
                          <Button
                            size="sm"
                            loading={publishingBusy === row.class_id}
                            onClick={() => void callReview(row.class_id, "approve", "")}
                          >
                            Approve &amp; publish
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-error"
                            onClick={() => openReasonDialog(row, "return")}
                          >
                            Return
                          </Button>
                        </>
                      )}

                      {isApproved && (
                        <Button
                          size="sm"
                          loading={publishingBusy === row.class_id}
                          onClick={() => void callPublish(row.class_id, "publish", "")}
                        >
                          {row.publication_version > 0 ? "Publish reissue" : "Publish"}
                        </Button>
                      )}

                      {isPublished && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openReasonDialog(row, "publish")}
                          >
                            Publish correction
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-error"
                            onClick={() => openReasonDialog(row, "retract")}
                          >
                            Retract
                          </Button>
                        </>
                      )}

                      {isRetracted && (
                        <span className="text-caption text-text-muted">
                          Waiting for the teacher to resubmit
                        </span>
                      )}

                      {row.publication_version > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void openHistory(row)}
                        >
                          History
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      <DesignPreviewModal
        open={!!previewDesign}
        onClose={() => setPreviewDesign(null)}
        kind="developmental"
        name={previewDesign?.name ?? "Early Years Developmental Assessment"}
        ratings={previewDesign?.ratings}
        rows={previewRows}
        theme={previewDesign?.theme}
      />

      <Modal
        isOpen={!!reasonDialog}
        onClose={() => {
          if (!reasonBusy) setReasonDialog(null);
        }}
        title={
          reasonDialog?.action === "return"
            ? "Return to the teacher?"
            : reasonDialog?.action === "retract"
              ? "Withdraw this report card?"
              : (reasonDialog?.version ?? 0) > 0
                ? "Publish a new version?"
                : "Publish this report card?"
        }
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setReasonDialog(null)}
              disabled={reasonBusy}
            >
              Cancel
            </Button>
            <Button onClick={() => void submitReason()} loading={reasonBusy}>
              {reasonDialog?.action === "return"
                ? "Return"
                : reasonDialog?.action === "retract"
                  ? "Withdraw"
                  : "Publish version"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-small text-text-secondary">
            {reasonDialog?.action === "return"
              ? "The class teacher can edit again and resubmit. They will see your reason."
              : reasonDialog?.action === "retract"
                ? `Version ${reasonDialog.version} stays in your history but disappears from parents.`
                : (reasonDialog?.version ?? 0) > 0
                  ? `This issues a new version and makes it the card parents see. Version ${reasonDialog?.version} is kept as superseded.`
                  : "This issues version 1 and makes it available to parents."}
          </p>
          {reasonDialog?.action === "return" ||
          reasonDialog?.action === "retract" ||
          (reasonDialog?.version ?? 0) > 0 ? (
            <label className="block text-small font-medium text-text-secondary">
              Reason
              <textarea
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                rows={3}
                placeholder={
                  reasonDialog?.action === "return"
                    ? "What should the teacher correct?"
                    : reasonDialog?.action === "retract"
                      ? "Why is this card being withdrawn?"
                      : "What changed?"
                }
                className="mt-1 w-full px-3 py-2 border border-border rounded-lg bg-surface text-small"
              />
              <span className="mt-1 block text-caption text-text-muted">
                At least 3 characters.
              </span>
            </label>
          ) : null}
        </div>
      </Modal>

      <Modal
        isOpen={!!historyTarget}
        onClose={() => setHistoryTarget(null)}
        title={`Publication history — ${historyTarget?.className ?? ""}`}
        size="lg"
      >
        {historyLoading ? (
          <p className="text-small text-text-muted">Loading…</p>
        ) : historyRows.length === 0 ? (
          <p className="text-small text-text-muted">No publications yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {historyRows.map((version) => (
              <li key={version.publication_version} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-body font-semibold text-text-primary">
                    v{version.publication_version}
                  </span>
                  <Badge variant={version.status === "active" ? "success" : "default"}>
                    {version.status}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void previewVersion(version.preview_card_id)}
                  >
                    View
                  </Button>
                </div>
                <p className="text-caption text-text-muted">
                  {version.template_name}
                  {version.template_version ? ` · template v${version.template_version}` : ""}
                  {" · "}
                  {version.students} student{version.students === 1 ? "" : "s"}
                  {version.issued_at
                    ? ` · issued ${new Date(version.issued_at).toLocaleString()}`
                    : ""}
                  {version.issued_by_name ? ` by ${version.issued_by_name}` : ""}
                </p>
                {version.correction_reason && (
                  <p className="text-caption text-text-secondary">
                    Reason: {version.correction_reason}
                  </p>
                )}
                {version.status === "retracted" && (
                  <p className="text-caption text-error">
                    Retracted
                    {version.retracted_at
                      ? ` ${new Date(version.retracted_at).toLocaleString()}`
                      : ""}
                    {version.retracted_by_name ? ` by ${version.retracted_by_name}` : ""}
                    {version.retraction_reason ? ` — ${version.retraction_reason}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <DesignPreviewModal
        open={!!historyPreview}
        onClose={() => setHistoryPreview(null)}
        kind="developmental"
        name={historyPreview?.name ?? "Published card"}
        ratings={historyPreview?.ratings}
        rows={historyPreview?.rows ?? []}
        theme={historyPreview?.theme}
      />

      <Modal
        isOpen={!!assignTarget}
        onClose={() => {
          if (!assignBusy) setAssignTarget(null);
        }}
        title={`Assign “${assignTarget?.name ?? ""}” to classes`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAssignTarget(null)} disabled={assignBusy}>
              Cancel
            </Button>
            <Button onClick={() => void saveAssign()} loading={assignBusy}>
              Save
            </Button>
          </>
        }
      >
        <p className="text-small text-text-secondary mb-3">
          Tick every class that should use this template. A class you untick stops using it and
          falls back to its section or school default.
        </p>
        <ul className="divide-y divide-border max-h-[50vh] overflow-y-auto">
          {classes.map((cls) => {
            const checked = assignSelected.includes(cls.id);
            const current = resolved[cls.id];
            return (
              <li key={cls.id}>
                <label className="flex items-center gap-3 py-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleAssignClass(cls.id)}
                    className="w-4 h-4"
                  />
                  <span className="flex-1 text-small text-text-primary">{cls.name}</span>
                  {current?.format === "developmental" &&
                    current.developmentalTemplateId &&
                    current.developmentalTemplateId !== assignTarget?.id && (
                      <span className="text-caption text-text-muted">another template</span>
                    )}
                </label>
              </li>
            );
          })}
          {classes.length === 0 && (
            <li className="py-4 text-small text-text-muted">No classes yet.</li>
          )}
        </ul>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete template?"
        message={
          deleteTarget
            ? `"${deleteTarget.name}" will be removed. This cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        onConfirm={() => void removeTemplate()}
        onCancel={() => setDeleteTarget(null)}
        loading={deleting}
      />

      <ConfirmDialog
        open={!!deactivateTarget}
        title="Deactivate template?"
        message={
          deactivateTarget
            ? deactivateTarget.class_count > 0
              ? `"${deactivateTarget.name}" will stop being assignable, and these classes will switch to the SchoolAid default: ${deactivateTarget.class_names.join(", ")}. Its content and recorded ratings are kept, and published cards are unchanged.`
              : `"${deactivateTarget.name}" will stop being assignable. No class is using it. Its content and recorded ratings are kept.`
            : ""
        }
        confirmLabel="Deactivate"
        onConfirm={() => {
          const target = deactivateTarget;
          setDeactivateTarget(null);
          if (target) void toggleTemplateActive(target);
        }}
        onCancel={() => setDeactivateTarget(null)}
        loading={!!deactivateTarget && toggling === deactivateTarget.id}
      />
    </div>
  );
}
