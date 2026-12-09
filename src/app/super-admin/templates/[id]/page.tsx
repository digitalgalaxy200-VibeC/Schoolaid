"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, Badge, Button, ConfirmDialog, toast } from "@/components/ui";
import { ReportCardUI } from "@/components/report-card/ReportCardUI";
import { openReportCardPdfFromData } from "@/components/students/openReportCardPdf";
import { ReportCardData } from "@/lib/types/report-card";

const ALL_SECTIONS = [
  { key: "header", label: "School Header" },
  { key: "student_info", label: "Student Information" },
  { key: "attendance", label: "Attendance" },
  { key: "academic", label: "Academic Performance" },
  { key: "grading_key", label: "Grading System" },
  { key: "psychomotor", label: "Psychomotor Skills" },
  { key: "affective", label: "Affective Traits" },
  { key: "cognitive", label: "Communication & Cognitive" },
  { key: "physical", label: "Physical Development" },
  { key: "teacher_comment", label: "Teacher's Comment" },
  { key: "principal_comment", label: "Principal's Remark" },
  { key: "promotion", label: "Promotion Status" },
  { key: "signatures", label: "Signatures" },
  { key: "qr_code", label: "QR Verification" },
  { key: "footer", label: "Footer" },
];

const DUMMY_DATA: ReportCardData = {
  school: { name: "Sample Academy", logo_url: null, address: "123 Learning Lane, Lagos", phone: "+234 800 000 0000", email: "info@sample.edu", motto: "Excellence in Learning" },
  student: { name: "John Doe", admission_no: "ADM-2026-001", photo_url: null, gender: "Male", dob: "2015-03-12" },
  classInfo: { className: "Basic 4", position: 3, totalStudents: 25 },
  termInfo: { session: "2025/2026", term: "Second Term" },
  academic: {
    assessmentComponents: [
      { id: "c1", name: "Test 1", max_score: 20, order: 1 },
      { id: "c2", name: "Test 2", max_score: 20, order: 2 },
      { id: "c3", name: "Exam", max_score: 60, order: 3 },
    ],
    subjects: [
      { id: "1", name: "Mathematics", total_score: 85, grade: "A", remark: "Excellent", component_scores: { c1: 18, c2: 17, c3: 50 } },
      { id: "2", name: "English Language", total_score: 72, grade: "B", remark: "Very Good", component_scores: { c1: 15, c2: 14, c3: 43 } },
      { id: "3", name: "Basic Science", total_score: 68, grade: "B", remark: "Good", component_scores: { c1: 14, c2: 13, c3: 41 } },
      { id: "4", name: "Social Studies", total_score: 90, grade: "A", remark: "Excellent", component_scores: { c1: 19, c2: 18, c3: 53 } },
    ],
    grandTotal: 315, average: 78.75, overallGrade: "B", maxPossibleTotal: 400,
  },
  attendance: { daysOpened: 65, daysPresent: 62, daysAbsent: 3 },
  traits: {
    psychomotor: [{ name: "Handwriting", score: "4" }, { name: "Drawing", score: "3" }, { name: "Sports", score: "5" }],
    affective: [{ name: "Punctuality", score: "5" }, { name: "Neatness", score: "4" }, { name: "Honesty", score: "5" }],
  },
  remarks: { teacher: "A dedicated student who shows great enthusiasm for learning.", admin: "Keep up the excellent work!" },
  gradingScales: [
    { grade: "A", minimum_score: 70, maximum_score: 100, remark: "Excellent" },
    { grade: "B", minimum_score: 60, maximum_score: 69, remark: "Very Good" },
    { grade: "C", minimum_score: 50, maximum_score: 59, remark: "Good" },
    { grade: "D", minimum_score: 40, maximum_score: 49, remark: "Fair" },
    { grade: "F", minimum_score: 0, maximum_score: 39, remark: "Fail" },
  ],
  settings: { show_position: true, show_average: true, show_attendance: true, show_psychomotor: true, show_affective: true, show_teacher_remark: true, show_admin_remark: true, show_grading_key: true, show_photo: true, show_gender: true, show_dob: true, show_component_scores: true },
};

type Section = { id?: string; section_key: string; label: string; display_order: number; config: Record<string, unknown>; is_enabled: boolean };

export default function TemplateEditorPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("draft");
  const [version, setVersion] = useState(1);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [rightPanel, setRightPanel] = useState<"preview" | "sections">("preview");
  const [confirm, setConfirm] = useState<{ type: "publish" | "unpublish" } | null>(null);

  useEffect(() => {
    fetch(`/api/super-admin/templates/${id}`)
      .then((r) => r.json())
      .then((d) => {
        setName(d.name || ""); setDescription(d.description || "");
        setStatus(d.status || "draft"); setVersion(d.version || 1);
        setSections(d.sections || []);
      }).finally(() => setLoading(false));
  }, [id]);

  const save = async () => {
    setSaving(true);
    const res = await fetch(`/api/super-admin/templates/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, sections }),
    });
    setMsg({ type: res.ok ? "success" : "error", text: res.ok ? "Saved" : (await res.json()).error || "Save failed" });
    if (!res.ok) { setSaving(false); return; }
    setTimeout(() => setMsg(null), 2000);
    setSaving(false);
  };

  const publish = async () => {
    setConfirm({ type: "publish" });
  };

  const doPublish = async () => {
    setConfirm(null);
    setSaving(true);
    const res = await fetch(`/api/super-admin/templates/${id}/publish`, { method: "POST" });
    if (res.ok) { const d = await res.json(); setStatus("published"); setVersion(d.version); setMsg({ type: "success", text: `Published as v${d.version} — now available to schools` }); }
    else { const d = await res.json(); setMsg({ type: "error", text: d.error || "Publish failed" }); }
    setTimeout(() => setMsg(null), 4000); setSaving(false);
  };

  const unpublish = async () => {
    setConfirm({ type: "unpublish" });
  };

  const doUnpublish = async () => {
    setConfirm(null);
    setSaving(true);
    const res = await fetch(`/api/super-admin/templates/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "draft" }),
    });
    if (res.ok) { setStatus("draft"); setMsg({ type: "success", text: "Moved back to Draft" }); }
    else { const d = await res.json(); setMsg({ type: "error", text: d.error || "Failed" }); }
    setTimeout(() => setMsg(null), 3000); setSaving(false);
  };

  const cloneTemplate = async () => {
    setSaving(true);
    const res = await fetch(`/api/super-admin/templates/${id}/clone`, { method: "POST" });
    if (res.ok) { const clone = await res.json(); router.push(`/super-admin/templates/${clone.id}`); }
    setSaving(false);
  };

  const addSection = (key: string) => {
    if (sections.find((s) => s.section_key === key)) return;
    setSections([...sections, { section_key: key, label: ALL_SECTIONS.find((s) => s.key === key)?.label || key, display_order: sections.length, config: {}, is_enabled: true }]);
  };
  const removeSection = (key: string) => setSections(sections.filter((s) => s.section_key !== key));
  const moveSection = (key: string, dir: -1 | 1) => {
    const idx = sections.findIndex((s) => s.section_key === key);
    if (idx < 0) return;
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= sections.length) return;
    const next = [...sections];
    [next[idx], next[newIdx]] = [next[newIdx], next[idx]];
    setSections(next.map((s, i) => ({ ...s, display_order: i })));
  };
  const updateLabel = (key: string, label: string) => setSections(sections.map((s) => (s.section_key === key ? { ...s, label } : s)));

  const usedKeys = new Set(sections.map((s) => s.section_key));
  const availableSections = ALL_SECTIONS.filter((s) => !usedKeys.has(s.key));

  // The live preview reflects the sections editor. Empty means "no sections
  // configured", which keeps the built-in full card rather than an empty one.
  const previewData = useMemo<ReportCardData>(() => {
    if (sections.length === 0) return { ...DUMMY_DATA, design: null };
    return {
      ...DUMMY_DATA,
      design: {
        template_id: id,
        name: name || "Untitled",
        colors: { primary: "#2748A9", accent: "#E78C20", text: "#1A1A1A" },
        sections: sections
          .slice()
          .sort((a, b) => a.display_order - b.display_order)
          .map((s) => ({ key: s.section_key, label: s.label, enabled: s.is_enabled })),
      },
    };
  }, [id, name, sections]);

  if (loading) return <p className="text-text-muted text-small py-8 text-center">Loading…</p>;

  return (
    <div className="space-y-4">
      {/* Draft workflow banner */}
      {status === "draft" && (
        <div className="bg-warning-bg border border-warning rounded-sm px-4 py-3 flex items-start gap-3">
          <span className="text-xl">📝</span>
          <div className="flex-1">
            <p className="text-small font-bold text-warning">Draft — Only visible to Super Admin</p>
            <p className="text-caption text-text-secondary mt-0.5">
              This template is in your workspace. Preview it, test with sample data, and publish when ready. Schools will only see it after publishing.
            </p>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <button onClick={() => router.push("/super-admin/templates")} className="text-caption text-primary hover:underline">← Design Library</button>
          <h1 className="text-h2 font-bold">{name || "Untitled"}</h1>
          <div className="flex items-center gap-2 mt-1">
            <Badge variant={status === "published" ? "success" : "warning"}>{status}</Badge>
            <span className="text-caption text-text-muted">v{version} · {sections.length} sections</span>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={cloneTemplate} loading={saving}>Clone</Button>
          {status === "draft" ? (
            <Button size="sm" onClick={publish} loading={saving}>✅ Publish</Button>
          ) : (
            <Button variant="warning" size="sm" onClick={unpublish} loading={saving}>↩ Unpublish</Button>
          )}
          <Button size="sm" onClick={save} loading={saving}>Save</Button>
        </div>
      </div>

      {msg && (
        <div className={`px-4 py-2 rounded-sm text-small font-medium ${msg.type === "success" ? "bg-success-bg text-success" : "bg-error-bg text-error"}`}>{msg.text}</div>
      )}

      {/* Right panel toggle */}
      <div className="flex gap-2">
        <button onClick={() => setRightPanel("preview")} className={`px-4 py-2 rounded-sm text-small font-semibold ${rightPanel === "preview" ? "bg-primary text-text-inverse" : "bg-surface text-text-secondary border border-border"}`}>📄 Live Preview</button>
        <button onClick={() => setRightPanel("sections")} className={`px-4 py-2 rounded-sm text-small font-semibold ${rightPanel === "sections" ? "bg-primary text-text-inverse" : "bg-surface text-text-secondary border border-border"}`}>➕ Add Sections</button>
      </div>

      <div className="grid grid-cols-1 tablet:grid-cols-3 gap-6">
        {/* Left: Sections Editor */}
        <div className="tablet:col-span-2 space-y-4">
          <Card variant="default">
            <label className="block text-caption text-text-muted mb-1">Template Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-border rounded-sm px-3 py-2 text-small bg-surface mb-3" />
            <label className="block text-caption text-text-muted mb-1">Description</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="w-full border border-border rounded-sm px-3 py-2 text-small bg-surface resize-y" />
          </Card>

          <Card variant="default">
            <h3 className="text-h3 font-bold mb-3">Sections ({sections.length})</h3>
            {sections.length === 0 ? (
              <p className="text-small text-text-muted">No sections yet. Switch to &quot;Add Sections&quot; tab to add some.</p>
            ) : (
              <div className="space-y-2">
                {sections.sort((a, b) => a.display_order - b.display_order).map((s, i) => (
                  <div key={s.section_key} className="flex items-center gap-2 border border-border rounded-sm p-3 bg-surface">
                    <div className="flex flex-col gap-1">
                      <button onClick={() => moveSection(s.section_key, -1)} disabled={i === 0} className="text-caption text-text-muted hover:text-primary disabled:opacity-30">▲</button>
                      <button onClick={() => moveSection(s.section_key, 1)} disabled={i === sections.length - 1} className="text-caption text-text-muted hover:text-primary disabled:opacity-30">▼</button>
                    </div>
                    <div className="flex-1">
                      <input value={s.label} onChange={(e) => updateLabel(s.section_key, e.target.value)} className="w-full border border-border rounded-sm px-2 py-1 text-small bg-transparent" />
                      <span className="text-caption text-text-muted">{s.section_key}</span>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => removeSection(s.section_key)}>✕</Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Right Panel */}
        <div className="space-y-4">
          {rightPanel === "preview" ? (
            <Card variant="default" className="p-0 overflow-hidden sticky top-4">
              <div className="p-3 border-b border-border bg-bg flex items-center justify-between">
                <div>
                  <h3 className="text-small font-bold">Live Preview</h3>
                  <p className="text-caption text-text-muted">Sample data — matches final PDF</p>
                </div>
                <div className="flex items-center gap-2">
                  {status === "draft" && <Badge variant="warning">Draft</Badge>}
                  {/* The same ReportCardUI, rendered to A4 by html2pdf — not a
                      screenshot, so what opens is exactly what schools receive. */}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await openReportCardPdfFromData(previewData);
                      } catch (error) {
                        toast.error(
                          error instanceof Error ? error.message : "Could not open the PDF",
                        );
                      }
                    }}
                  >
                    Open as PDF
                  </Button>
                </div>
              </div>
              <div className="bg-gray-100 overflow-auto" style={{ maxHeight: "65vh" }}>
                <div style={{ transform: "scale(0.42)", transformOrigin: "top left", width: "238%", height: "238%" }}>
                  <ReportCardUI data={previewData} />
                </div>
              </div>
            </Card>
          ) : (
            <Card variant="default">
              <h3 className="text-small font-bold mb-2">Add Section</h3>
              {availableSections.length === 0 ? (
                <p className="text-caption text-text-muted">All sections added.</p>
              ) : (
                <div className="space-y-1">
                  {availableSections.map((s) => (
                    <button key={s.key} onClick={() => addSection(s.key)} className="w-full text-left px-3 py-2 text-small hover:bg-bg rounded-sm transition-colors">
                      + {s.label}
                    </button>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      {/* Confirm Dialogs */}
      <ConfirmDialog
        open={confirm?.type === "publish"}
        title="Publish Template"
        message="Once published, this template will be available for schools to use. A version snapshot will be created."
        confirmLabel="Publish"
        variant="primary"
        onConfirm={doPublish}
        onCancel={() => setConfirm(null)}
        loading={saving}
      />
      <ConfirmDialog
        open={confirm?.type === "unpublish"}
        title="Move to Draft"
        message="Schools will no longer see this version for new assignments. Existing schools keep their current version."
        confirmLabel="Move to Draft"
        variant="warning"
        onConfirm={doUnpublish}
        onCancel={() => setConfirm(null)}
        loading={saving}
      />
    </div>
  );
}
