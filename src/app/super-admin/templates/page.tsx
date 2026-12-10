"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, Badge, Button, Modal, ConfirmDialog, toast } from "@/components/ui";
import { ReportCardUI } from "@/components/report-card/ReportCardUI";
import { DevelopmentalCard } from "@/components/developmental/DevelopmentalCard";
import {
  ACADEMIC_PREVIEW,
  developmentalPreviewData,
} from "@/components/report-card/preview-data";
import { DEFAULT_RATING_LABELS, MAX_RATING_OPTIONS, buildCardRows } from "@/lib/developmental/types";
import type { CardRow, DevelopmentalCardTheme } from "@/lib/developmental/types";
import type { ReportCardDesign } from "@/lib/types/report-card";
import { DesignPreviewModal } from "@/components/report-card/DesignPreviewModal";

type Template = {
  id: string; name: string; description: string | null;
  status: "draft" | "published" | "archived"; version: number;
  colors: { primary?: string | null; accent?: string | null; text?: string | null } | null;
  created_at: string; sections: [{ count: number }];
};

type PlatformDesign = {
  id: string; name: string; description: string | null;
  is_active: boolean; ratings: string[];
  theme?: DevelopmentalCardTheme;
  rating_options?: { id: string; label: string; display_order: number; is_active?: boolean }[];
  categories?: Array<{
    id: string;
    name: string;
    description?: string | null;
    display_order: number;
    is_active: boolean;
    statements: Array<{ id: string; text: string; display_order: number; is_active: boolean }>;
  }>;
};

export default function TemplateLibraryPage() {
  const router = useRouter();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [designs, setDesigns] = useState<PlatformDesign[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [preview, setPreview] = useState<{
    kind: "academic" | "developmental";
    name: string;
    design?: ReportCardDesign | null;
    ratings?: string[];
    rows?: CardRow[];
    theme?: DevelopmentalCardTheme;
  } | null>(null);

  const [editDesign, setEditDesign] = useState<PlatformDesign | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    description: "",
    ratings: [] as string[],
    theme: "classic" as DevelopmentalCardTheme,
  });
  const [savingDesign, setSavingDesign] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<
    { kind: "academic" | "developmental"; id: string; name: string } | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([
      fetch("/api/super-admin/templates")
        .then((r) => r.json())
        .catch(() => []),
      fetch("/api/super-admin/developmental/designs")
        .then((r) => r.json())
        .catch(() => ({})),
    ])
      .then(([academic, developmental]) => {
        setTemplates(Array.isArray(academic) ? academic : []);
        setDesigns(Array.isArray(developmental?.designs) ? developmental.designs : []);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const openEditDesign = (design: PlatformDesign) => {
    setEditDesign(design);
    setEditForm({
      name: design.name,
      description: design.description ?? "",
      ratings: design.ratings.length ? [...design.ratings] : [...DEFAULT_RATING_LABELS],
      theme: design.theme ?? "classic",
    });
  };

  const saveDesign = async () => {
    if (!editDesign) return;
    setSavingDesign(true);
    try {
      const res = await fetch(`/api/super-admin/developmental/designs/${editDesign.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not save the design");
        return;
      }
      toast.success("Design updated");
      setEditDesign(null);
      load();
    } finally {
      setSavingDesign(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const url =
        deleteTarget.kind === "academic"
          ? `/api/super-admin/templates/${deleteTarget.id}`
          : `/api/super-admin/developmental/designs/${deleteTarget.id}`;
      const res = await fetch(url, { method: "DELETE" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not delete the design");
        return;
      }
      toast.success("Deleted. It is removed for good after 60 days.");
      setDeleteTarget(null);
      load();
    } finally {
      setDeleting(false);
    }
  };

  const buildDesignRows = (design: PlatformDesign): CardRow[] => {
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

  const createTemplate = async () => {
    setCreating(true);
    const res = await fetch("/api/super-admin/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "New Template",
        description: "",
        sections: [
          { section_key: "header", label: "School Header", display_order: 0 },
          { section_key: "student_info", label: "Student Information", display_order: 1 },
          { section_key: "attendance", label: "Attendance", display_order: 2 },
          { section_key: "academic", label: "Academic Performance", display_order: 3 },
          { section_key: "grading_key", label: "Grading System", display_order: 4 },
          { section_key: "teacher_comment", label: "Teacher's Comment", display_order: 5 },
          { section_key: "principal_comment", label: "Principal's Remark", display_order: 6 },
          { section_key: "footer", label: "Footer", display_order: 7 },
        ],
      }),
    });
    if (res.ok) { const t = await res.json(); router.push(`/super-admin/templates/${t.id}`); }
    setCreating(false);
  };

  const statusVariant = (s: string) => {
    if (s === "published") return "success" as const;
    if (s === "draft") return "warning" as const;
    return "default" as const;
  };

  if (loading) return <p className="text-text-muted text-small py-8 text-center">Loading…</p>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-h1 font-bold">Report Card Design Library</h1>
          <p className="text-small text-text-muted">Design and manage report card templates. Schools pick from published designs.</p>
        </div>
        <Button onClick={createTemplate} loading={creating}>+ New Design</Button>
      </div>

      {designs.length > 0 && (
        <div className="space-y-3">
          <div>
            <h2 className="text-h2 font-bold">Developmental designs</h2>
            <p className="text-small text-text-muted">
              Platform starters for classes assessed by observation. A school adds one
              and writes its own categories and statements — the starter stays on the
              shelf for every school.
            </p>
          </div>
          <div className="grid grid-cols-1 desktop:grid-cols-2 gap-6">
            {designs.map((d) => (
              <Card key={d.id} variant="default" className="overflow-hidden hover:shadow-lg transition-shadow">
                <div className="bg-gray-100 border-b border-border overflow-hidden" style={{ height: "260px" }}>
                  <div
                    className="origin-top-left"
                    style={{ transform: "scale(0.28)", width: "357%", height: "357%" }}
                  >
                    <DevelopmentalCard data={developmentalPreviewData(d.name, d.ratings, undefined, d.theme)} />
                  </div>
                </div>

                <div className="p-4">
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="text-h3 font-bold">{d.name}</h3>
                    <div className="flex items-center gap-1.5">
                      {d.theme === "colourful" && <Badge variant="warning">Colourful</Badge>}
                      <Badge variant="info">Platform</Badge>
                    </div>
                  </div>
                  {d.description && (
                    <p className="text-small text-text-muted mb-2">{d.description}</p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {(d.ratings.length ? d.ratings : DEFAULT_RATING_LABELS).map((label) => (
                      <span
                        key={label}
                        className="rounded-full bg-border px-2 py-0.5 text-caption font-semibold text-text-secondary"
                      >
                        {label}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-end gap-2 mt-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setPreview({
                          kind: "developmental",
                          name: d.name,
                          ratings: d.ratings,
                          rows: buildDesignRows(d),
                          theme: d.theme,
                        })
                      }
                    >
                      Preview
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => openEditDesign(d)}>
                      Edit Design
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-error"
                      onClick={() =>
                        setDeleteTarget({ kind: "developmental", id: d.id, name: d.name })
                      }
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {templates.length === 0 ? (
        <Card variant="default" className="text-center py-16">
          <div className="text-5xl mb-4">📄</div>
          <p className="text-h3 font-bold mb-2">No Academic Designs Yet</p>
          <p className="text-small text-text-muted mb-4">Create a report card design to build the platform&apos;s template library.</p>
          <Button onClick={createTemplate} loading={creating}>Create First Template</Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 desktop:grid-cols-2 gap-6">
          {templates.map((t) => (
            <Card key={t.id} variant="default" className="overflow-hidden hover:shadow-lg transition-shadow">
              {/* Visual Preview */}
              <div
                className="bg-gray-100 border-b border-border overflow-hidden cursor-pointer"
                style={{ height: "260px" }}
                onClick={() => router.push(`/super-admin/templates/${t.id}`)}
              >
                <div
                  className="origin-top-left"
                  style={{ transform: "scale(0.28)", width: "357%", height: "357%" }}
                >
                  dont ever <ReportCardUI
                    data={{
                      ...ACADEMIC_PREVIEW,
                      design: {
                        template_id: t.id,
                        name: t.name,
                        colors: {
                          primary: t.colors?.primary || "#2748A9",
                          accent: t.colors?.accent || "#E78C20",
                          text: t.colors?.text || "#1A1A1A",
                        },
                        sections: [],
                      },
                    }}
                  />
                </div>
              </div>

              {/* Info */}
              <div className="p-4">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="text-h3 font-bold">{t.name}</h3>
                  <Badge variant={statusVariant(t.status)}>{t.status}</Badge>
                </div>
                {t.description && <p className="text-small text-text-muted mb-2">{t.description}</p>}
                <div className="flex items-center justify-between text-caption text-text-muted">
                  <div className="flex gap-3">
                    <span>v{t.version}</span>
                    <span>{t.sections?.[0]?.count ?? 0} sections</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreview({
                          kind: "academic",
                          name: t.name,
                          design: {
                            template_id: t.id,
                            name: t.name,
                            colors: {
                              primary: t.colors?.primary || "#2748A9",
                              accent: t.colors?.accent || "#E78C20",
                              text: t.colors?.text || "#1A1A1A",
                            },
                            sections: [],
                          },
                        });
                      }}
                    >
                      Preview
                    </Button>
                    <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); router.push(`/super-admin/templates/${t.id}`); }}>
                      Edit Design
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-error"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget({ kind: "academic", id: t.id, name: t.name });
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        isOpen={!!editDesign}
        onClose={() => setEditDesign(null)}
        title="Edit developmental design"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditDesign(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => void saveDesign()}
              loading={savingDesign}
              disabled={!editForm.name.trim()}
            >
              Save design
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block text-small font-medium text-text-secondary">
            Name
            <input
              value={editForm.name}
              onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
              className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface"
            />
          </label>

          <label className="block text-small font-medium text-text-secondary">
            Description
            <input
              value={editForm.description}
              onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
              className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface"
            />
          </label>

          <label className="block text-small font-medium text-text-secondary">
            Card design
            <select
              value={editForm.theme}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, theme: e.target.value as DevelopmentalCardTheme }))
              }
              className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface"
            >
              <option value="classic">Classic — original blue card</option>
              <option value="colourful">Colourful Early Years — colour and icon per area</option>
            </select>
          </label>

          <div className="space-y-2">
            <p className="text-small font-semibold text-text-primary">Rating columns</p>
            <div className="grid grid-cols-2 gap-2">
              {editForm.ratings.map((label, index) => (
                <input
                  key={index}
                  value={label}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      ratings: f.ratings.map((r, i) => (i === index ? e.target.value : r)),
                    }))
                  }
                  className="px-3 h-11 border border-border rounded-lg bg-surface text-small"
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={editForm.ratings.length >= MAX_RATING_OPTIONS}
                onClick={() =>
                  setEditForm((f) => ({ ...f, ratings: [...f.ratings, ""] }))
                }
              >
                + Column
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={editForm.ratings.length <= 2}
                onClick={() =>
                  setEditForm((f) => ({ ...f, ratings: f.ratings.slice(0, -1) }))
                }
              >
                Remove last
              </Button>
            </div>
          </div>

          <p className="text-caption text-text-muted">
            Categories and statements are written by each school after it adds this
            design, so they are not edited here.
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete design?"
        message={
          deleteTarget
            ? `"${deleteTarget.name}" will leave the library now and be permanently deleted after 60 days.`
            : ""
        }
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
        loading={deleting}
      />

      <DesignPreviewModal
        open={!!preview}
        onClose={() => setPreview(null)}
        kind={preview?.kind ?? "academic"}
        name={preview?.name ?? "Design"}
        design={preview?.design ?? null}
        ratings={preview?.ratings}
        rows={preview?.rows}
        theme={preview?.theme}
      />
    </div>
  );
}
