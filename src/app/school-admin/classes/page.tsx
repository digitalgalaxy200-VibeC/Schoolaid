"use client";
import { useEffect, useState } from "react";
import { Button, Input, Card, toast } from "@/components/ui";
import { Modal } from "@/components/ui/Modal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { SpreadsheetImporter } from "@/components/ui/SpreadsheetImporter";
import { ClassAssignmentsModal } from "./ClassAssignmentsModal";

const GRADE_LEVELS = ["Play school", "Nursery", "Primary", "Secondary"];

export default function ClassesPage() {
  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState(false);
  const [activeClass, setActiveClass] = useState<any>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [grade, setGrade] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [msg, setMsg] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const load = () =>
    fetch("/api/school-admin/classes")
      .then((r) => r.json())
      .then((d) => setItems(Array.isArray(d) ? d : []))
      .catch(() => {
        setItems([]);
        toast.error("Failed to load classes", "Please check your connection and try again.");
      });
  useEffect(() => {
    load();
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    if (editId) {
      const r = await fetch(`/api/school-admin/classes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editId, name, grade_level: grade }),
      });
      setIsSubmitting(false);
      if (r.ok) {
        setMsg({ type: "success", text: "Updated" });
        reset();
        load();
      } else {
        const d = await r.json().catch(() => ({}));
        toast.error("Could not update class", d.error || `Server error (${r.status}). Please try again.`);
      }
    } else {
      const r = await fetch("/api/school-admin/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, grade_level: grade }),
      });
      setIsSubmitting(false);
      if (r.ok) {
        setMsg({ type: "success", text: "Created" });
        reset();
        load();
      } else {
        const d = await r.json().catch(() => ({}));
        toast.error("Could not create class", d.error || `Server error (${r.status}). Please try again.`);
      }
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const r = await fetch(`/api/school-admin/classes?id=${encodeURIComponent(toDelete.id)}`, { method: "DELETE" });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        setMsg({ type: "success", text: `${toDelete.name} deleted` });
        load();
      } else {
        toast.error("Could not delete class", d.error || `Server error (${r.status}). Please try again.`);
      }
    } catch {
      toast.error("Could not delete class", "Please check your connection and try again.");
    } finally {
      setDeleting(false);
      setToDelete(null);
    }
  };

  const [importing, setImporting] = useState(false);

  const handleImport = async (data: any[]) => {
    setImporting(true);
    let created = 0;
    const errors: string[] = [];

    for (const r of data) {
      try {
        const res = await fetch("/api/school-admin/classes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: r.name,
            grade_level: r.grade_level || "",
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok) {
          created++;
        } else if (res.status === 409) {
          errors.push(`Skipped (duplicate): ${r.name}`);
        } else {
          errors.push(`Failed for ${r.name}: ${d.error || `error ${res.status}`}`);
        }
      } catch {
        errors.push(`Network error for ${r.name}`);
      }
    }
    setImporting(false);
    load();
    const summary = `${created} classes created${
      errors.length > 0 ? `, ${errors.length} skipped/failed` : ""
    }`;
    if (created > 0) setMsg({ type: "success", text: summary });
    if (errors.length > 0) toast.error(`${errors.length} class(es) not imported`, errors.slice(0, 3).join(" · "));
  };

  const startEdit = (c: any) => {
    setEditId(c.id);
    setName(c.name);
    setGrade(c.grade_level || "");
    setShow(true);
  };
  const reset = () => {
    setShow(false);
    setEditId(null);
    setName("");
    setGrade("");
  };

  const filtered = items.filter(i => !search || (i.name||"").toLowerCase().includes(search.toLowerCase()) || (i.grade_level||"").toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <h1 className="text-h1 font-bold">Classes</h1>
        <Button onClick={()=>{reset();setShow(true);}}>Add Class</Button>
      </div>
      <Input placeholder="Search classes..." value={search} onChange={e=>setSearch(e.target.value)} />
      {msg && (
        <div
          className={`px-4 py-3 rounded-sm text-small font-medium ${msg.type === "success" ? "bg-success-bg text-success border border-success" : "bg-error-bg text-error border border-error"}`}
        >
          {msg.text}
        </div>
      )}
      <Modal
        isOpen={show}
        onClose={reset}
        title={editId ? "Edit Class" : "Add Class"}
      >
        <form onSubmit={submit} className="space-y-4">
          <Input
            label="Class Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="JSS 1"
            required
          />
          <div>
            <label className="block text-small font-semibold text-text-secondary mb-2">
              Grade Level
            </label>
            <select
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              className="w-full px-4 h-[44px] bg-surface border border-border rounded-lg text-body focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-colors"
            >
              <option value="">Select grade level</option>
              {GRADE_LEVELS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-3 pt-4">
            <Button type="submit" loading={isSubmitting}>
              {editId ? "Update" : "Create"}
            </Button>
            <Button variant="ghost" onClick={reset} disabled={isSubmitting}>
              Cancel
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk create */}
      <Card variant="default" className="shadow-sm">
        <details className="cursor-pointer">
          <summary className="text-small font-semibold text-text-secondary p-3">
            Bulk Add Classes (paste list)
          </summary>
          <div className="p-3">
            <SpreadsheetImporter
              expectedColumns={[
                { key: "name", label: "Class Name", required: true },
                { key: "grade_level", label: "Grade Level", required: false },
              ]}
              onImport={handleImport}
              isImporting={importing}
            />
          </div>
        </details>
      </Card>

      <Card variant="default" className="shadow-sm">
        <div className="grid gap-2">
          {filtered.map((c) => (
            <div key={c.id} className="flex justify-between items-center p-3 bg-bg rounded-sm">
              <div>
                <p className="font-semibold">{c.name}</p>
                <p className="text-caption text-text-muted">
                  {c.grade_level||"—"}{c.primary_teacher ? ` · ${c.primary_teacher}` : ""}
                  {typeof c.student_count === "number" ? ` · ${c.student_count} ${c.student_count === 1 ? "student" : "students"}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={()=>setActiveClass(c)}>Manage Staff</Button>
                <Button variant="ghost" size="sm" onClick={()=>startEdit(c)}>Edit</Button>
                {c.student_count === 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-error"
                    onClick={() => setToDelete({ id: c.id, name: c.name })}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <p className="text-small text-text-muted py-4 text-center">
              No classes yet.
            </p>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={toDelete !== null}
        title={`Delete ${toDelete?.name ?? "class"}?`}
        message="This class has no students. Deleting it also removes its subjects, staff assignments and report card settings. This cannot be undone. If the class still has scores, results, bills or other records, it will not be deleted and you'll be told why."
        confirmLabel="Delete class"
        variant="danger"
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => { if (!deleting) setToDelete(null); }}
      />

      {activeClass && activeClass.id && (
        <ClassAssignmentsModal
          classId={activeClass.id}
          className={activeClass.name}
          onClose={() => setActiveClass(null)}
        />
      )}
    </div>
  );
}
