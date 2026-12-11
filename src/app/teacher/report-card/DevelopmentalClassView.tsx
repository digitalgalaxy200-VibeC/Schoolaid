"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, Modal, toast } from "@/components/ui";
import { DevelopmentalCard, type DevelopmentalCardData } from "@/components/developmental/DevelopmentalCard";
import { buildCardRows, type Category, type RatingOption } from "@/lib/developmental/types";

/**
 * The Early Years class page, shaped like the academic report-card page.
 *
 * Same shell as other classes: progress, a student list, Preview and Open. The
 * difference is what "Open" shows — the template's indicators with a rating
 * dropdown each, plus attendance and the teacher's remark.
 *
 * Ticks save to `developmental_ratings`; attendance and the remark save through
 * the existing report-card save route. Publishing stays with the School Admin,
 * and a published card is not changed by edits here until they republish.
 */

type StudentRow = {
  student_id: string;
  admission_no: string | null;
  photo_url: string | null;
  gender: string | null;
  name: string;
  ratings: Record<string, string>;
  completion: { rated: number; total: number; percent: number | null };
};

type Sheet = {
  class: { id: string; name: string };
  term: { id: string; name: string };
  /** Printed in the VACATION / RESUMPTION boxes, from Report Cards → Settings. */
  vacation?: string | null;
  resumption?: string | null;
  template: {
    id: string;
    name: string;
    theme?: "classic" | "colourful";
    categories: Category[];
    ratings: RatingOption[];
  };
  students: StudentRow[];
  attendance: Array<{
    student_id: string;
    days_school_opened: number | null;
    days_present: number | null;
    days_absent: number | null;
  }>;
  remarks: Array<{ student_id: string; comment: string | null }>;
  submission: {
    status: string;
    publication_version: number;
    submitted_at?: string | null;
    return_reason?: string | null;
  } | null;
};

type Props = {
  classId: string;
  className: string;
  termLabel: string;
  school: {
    name: string;
    logo_url: string | null;
    address: string | null;
    email?: string | null;
    phone?: string | null;
    motto?: string | null;
  } | null;
  onBack: () => void;
};

type AttendanceDraft = { opened: string; present: string };

export function DevelopmentalClassView({ classId, className, termLabel, school, onBack }: Props) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, Record<string, string>>>({});
  const [attendance, setAttendance] = useState<Record<string, AttendanceDraft>>({});
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/developmental/${classId}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || "Could not load this class.");
        setSheet(null);
        return;
      }
      const data = body as Sheet;
      setSheet(data);
      setValues(
        Object.fromEntries(data.students.map((student) => [student.student_id, student.ratings])),
      );
      setAttendance(
        Object.fromEntries(
          (data.attendance ?? []).map((row) => [
            row.student_id,
            {
              opened: row.days_school_opened == null ? "" : String(row.days_school_opened),
              present: row.days_present == null ? "" : String(row.days_present),
            },
          ]),
        ),
      );
      setRemarks(
        Object.fromEntries(
          (data.remarks ?? []).map((row) => [row.student_id, row.comment ?? ""]),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalStatements = useMemo(
    () =>
      (sheet?.template.categories ?? []).reduce(
        (total, category) => total + category.statements.length,
        0,
      ),
    [sheet],
  );

  const ratedTotal = useMemo(() => {
    if (!sheet) return 0;
    return sheet.students.reduce(
      (total, student) =>
        total +
        Object.values(values[student.student_id] ?? {}).filter((value) => Boolean(value)).length,
      0,
    );
  }, [sheet, values]);

  const attendanceDone = useMemo(() => {
    if (!sheet) return 0;
    return sheet.students.filter((student) => {
      const row = attendance[student.student_id];
      return row && row.opened !== "" && row.present !== "";
    }).length;
  }, [sheet, attendance]);

  const remarksDone = useMemo(() => {
    if (!sheet) return 0;
    return sheet.students.filter((student) => (remarks[student.student_id] ?? "").trim()).length;
  }, [sheet, remarks]);

  const setRating = (studentId: string, statementId: string, optionId: string) => {
    setValues((current) => ({
      ...current,
      [studentId]: { ...(current[studentId] ?? {}), [statementId]: optionId },
    }));
  };

  const saveStudent = async (studentId: string) => {
    if (!sheet) return;
    const row = attendance[studentId];
    if (row && row.opened !== "" && row.present !== "") {
      const opened = Number(row.opened);
      const present = Number(row.present);
      if (
        !Number.isFinite(opened) ||
        !Number.isFinite(present) ||
        opened < 0 ||
        present < 0 ||
        present > opened
      ) {
        toast.error("Days present must be between 0 and days school opened");
        return;
      }
    }

    setSaving(studentId);
    try {
      const studentValues = values[studentId] ?? {};
      // A page loaded before a template change can still hold the old template's
      // statement ids in its values map. Send only what the current template
      // actually contains, so a stale entry cannot reject the whole save.
      const currentStatementIds = new Set(
        sheet.template.categories
          .flatMap((category) =>
            category.statements.map((statement) => statement.id).filter(Boolean),
          ) as string[],
      );
      const ratingsRes = await fetch(`/api/teacher/developmental/${classId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: studentId,
          term_id: sheet.term.id,
          values: Object.entries(studentValues)
            .filter(([statement_id, optionId]) => Boolean(optionId) && currentStatementIds.has(statement_id))
            .map(([statement_id, rating_option_id]) => ({
              statement_id,
              rating_option_id,
            })),
        }),
      });
      if (!ratingsRes.ok) {
        const body = await ratingsRes.json().catch(() => ({}));
        toast.error(body.error || "Could not save the ratings");
        return;
      }

      const attendancePayload =
        row && row.opened !== "" && row.present !== ""
          ? [
              {
                student_id: studentId,
                days_school_opened: row.opened,
                days_present: row.present,
              },
            ]
          : [];

      const detailsRes = await fetch("/api/teacher/report-card/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          class_id: classId,
          attendance: attendancePayload,
          comments: [{ student_id: studentId, comment: remarks[studentId] ?? "" }],
        }),
      });
      if (!detailsRes.ok) {
        const body = await detailsRes.json().catch(() => ({}));
        toast.error(body.error || "Ratings saved, but attendance/remark failed");
        return;
      }

      toast.success("Saved");
      setOpenId(null);
      await load();
    } finally {
      setSaving(null);
    }
  };

  const previewStudent = sheet?.students.find((student) => student.student_id === previewId) ?? null;

  const submitForApproval = async () => {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/teacher/developmental/${classId}/submit`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not submit this class");
        return;
      }
      toast.success("Submitted for approval");
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  const cardData: DevelopmentalCardData | null = useMemo(() => {
    if (!sheet || !previewStudent) return null;
    const studentValues = values[previewStudent.student_id] ?? {};
    const row = attendance[previewStudent.student_id];
    const opened = row && row.opened !== "" ? Number(row.opened) : null;
    const present = row && row.present !== "" ? Number(row.present) : null;
    const [session, term] = termLabel.split(" — ");
    return {
      school: {
        name: school?.name || sheet.class.name,
        logo_url: school?.logo_url ?? null,
        motto: school?.motto ?? null,
        address: school?.address ?? null,
        phone: school?.phone ?? null,
        email: school?.email ?? null,
      },
      student: {
        name: previewStudent.name,
        class_name: className,
        term: term || sheet.term.name,
        session: session || "",
        photo_url: previewStudent.photo_url,
        admission_no: previewStudent.admission_no,
        gender: previewStudent.gender,
      },
      attendance: { daysOpened: opened, daysPresent: present, daysAbsent: null },
      vacation: sheet.vacation ?? null,
      resumption: sheet.resumption ?? null,
      teacherRemark: (remarks[previewStudent.student_id] ?? "").trim() || null,
      principalRemark: null,
      templateName: sheet.template.name,
      theme: sheet.template.theme,
      ratings: sheet.template.ratings.map((rating) => rating.label),
      rows: buildCardRows(sheet.template.categories, sheet.template.ratings, studentValues),
    };
  }, [sheet, previewStudent, values, attendance, remarks, termLabel, className, school]);

  if (loading && !sheet) {
    return <p className="p-4 tablet:p-8 text-small text-text-muted">Loading…</p>;
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={onBack}>← Classes</Button>
        <Card variant="default" className="border-error bg-error-bg">
          <p className="text-small text-error">{error}</p>
        </Card>
      </div>
    );
  }

  if (!sheet) return null;

  const editing = sheet.students.find((student) => student.student_id === openId) ?? null;
  const status = sheet.submission?.status ?? "draft";
  const version = sheet.submission?.publication_version ?? 0;
  const totalStudents = sheet.students.length;
  const locked =
    status === "pending_approval" || status === "approved" || status === "published";
  const canSubmit = status === "draft" || status === "returned" || status === "retracted";
  const statusMeta =
    status === "pending_approval"
      ? { variant: "info" as const, label: "Submitted" }
      : status === "approved"
        ? { variant: "success" as const, label: "Approved" }
        : status === "returned"
          ? { variant: "warning" as const, label: "Returned" }
          : status === "published"
            ? { variant: "success" as const, label: `Published v${version}` }
            : status === "retracted"
              ? { variant: "warning" as const, label: `Retracted v${version}` }
              : { variant: "draft" as const, label: "Draft" };

  const pct = (done: number, total: number) =>
    total === 0 ? 0 : Math.round((done / total) * 100);

  if (editing) {
    const studentValues = values[editing.student_id] ?? {};
    const row = attendance[editing.student_id] ?? { opened: "", present: "" };
    return (
      <div className="space-y-4">
        <div>
          <button
            type="button"
            onClick={() => setOpenId(null)}
            className="text-caption text-primary hover:underline"
          >
            ← Back to {className}
          </button>
          <h1 className="text-h2 font-bold mt-1">{editing.name}</h1>
          <p className="text-small text-text-muted">
            {sheet.template.name} · {termLabel}
          </p>
        </div>

        {sheet.template.categories.map((category) => (
          <Card key={category.id} variant="default" className="space-y-3">
            <h2 className="text-h3 font-semibold text-text-primary">{category.name}</h2>
            {category.statements.map((statement) => (
              <div
                key={statement.id}
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <p className="text-small text-text-secondary flex-1 min-w-[200px]">
                  {statement.text}
                </p>
                <select
                  value={studentValues[statement.id as string] ?? ""}
                  disabled={locked}
                  onChange={(e) =>
                    setRating(editing.student_id, statement.id as string, e.target.value)
                  }
                  className="w-full tablet:w-56 px-3 h-11 border border-border rounded-lg bg-surface text-small"
                >
                  <option value="">—</option>
                  {sheet.template.ratings.map((option) => (
                    <option key={option.id} value={option.id as string}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </Card>
        ))}

        <Card variant="default" className="space-y-3">
          <h2 className="text-h3 font-semibold text-text-primary">Attendance</h2>
          <div className="grid grid-cols-1 tablet:grid-cols-3 gap-3">
            <label className="text-small font-medium text-text-secondary">
              Days school opened
              <input
                type="number"
                min={0}
                disabled={locked}
                value={row.opened}
                onChange={(e) =>
                  setAttendance((current) => ({
                    ...current,
                    [editing.student_id]: { ...row, opened: e.target.value },
                  }))
                }
                className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
              />
            </label>
            <label className="text-small font-medium text-text-secondary">
              Days present
              <input
                type="number"
                min={0}
                disabled={locked}
                value={row.present}
                onChange={(e) =>
                  setAttendance((current) => ({
                    ...current,
                    [editing.student_id]: { ...row, present: e.target.value },
                  }))
                }
                className="mt-1 w-full px-3 h-11 border border-border rounded-lg bg-surface text-small"
              />
            </label>
            <div className="text-small font-medium text-text-secondary">
              Days absent
              <p className="mt-3 text-body font-semibold text-text-primary">
                {row.opened !== "" && row.present !== ""
                  ? Math.max(0, Number(row.opened) - Number(row.present))
                  : "—"}
              </p>
            </div>
          </div>
        </Card>

        <Card variant="default" className="space-y-2">
          <label className="text-small font-semibold text-text-primary">
            Teacher's remark
            <textarea
              rows={3}
              disabled={locked}
              value={remarks[editing.student_id] ?? ""}
              onChange={(e) =>
                setRemarks((current) => ({ ...current, [editing.student_id]: e.target.value }))
              }
              placeholder="A short comment on this child's development"
              className="mt-1 w-full px-3 py-2 border border-border rounded-lg bg-surface text-small font-normal"
            />
          </label>
        </Card>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setPreviewId(editing.student_id)}>
            Preview
          </Button>
          {!locked && (
            <Button
              onClick={() => void saveStudent(editing.student_id)}
              loading={saving === editing.student_id}
            >
              Save
            </Button>
          )}
        </div>

        <Modal
          isOpen={!!previewId}
          onClose={() => setPreviewId(null)}
          title="Report Card Preview"
          size="lg"
        >
          <div className="bg-gray-100 overflow-x-auto py-8 flex justify-center border border-border rounded-sm">
            {cardData ? <DevelopmentalCard data={cardData} /> : null}
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="text-caption text-primary hover:underline"
          >
            ← Classes
          </button>
          <h1 className="text-h2 font-bold mt-1">{className} — Report Cards</h1>
          <p className="text-small text-text-muted">
            {termLabel} · Total Students: {totalStudents}
          </p>
          <p className="text-caption text-text-muted mt-1">{sheet.template.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          {canSubmit && (
            <Button size="sm" onClick={() => void submitForApproval()} loading={submitting}>
              Submit for approval
            </Button>
          )}
        </div>
      </div>

      {status === "pending_approval" && (
        <p className="text-small text-info">
          Submitted — waiting for the School Admin to approve. Editing is locked until it is
          returned or published.
        </p>
      )}
      {status === "approved" && (
        <p className="text-small text-success">
          Approved — the School Admin can now publish this class to parents.
        </p>
      )}
      {status === "returned" && (
        <Card variant="default" className="border-warning bg-warning-bg">
          <p className="text-small text-warning font-semibold">Returned for correction</p>
          {sheet.submission?.return_reason && (
            <p className="text-small text-text-secondary mt-1">
              {sheet.submission.return_reason}
            </p>
          )}
          <p className="text-caption text-text-muted mt-1">
            Edit the class, then submit it again.
          </p>
        </Card>
      )}
      {status === "published" && (
        <p className="text-caption text-text-muted">
          Parents see version {version}. Edits here are saved but appear only when the School Admin
          publishes a new version.
        </p>
      )}

      <Card variant="default" className="space-y-3">
        {[
          { label: "Developmental indicators", done: ratedTotal, total: totalStudents * totalStatements },
          { label: "Attendance", done: attendanceDone, total: totalStudents },
          { label: "Teacher's remarks", done: remarksDone, total: totalStudents },
        ].map((bar) => {
          const value = pct(bar.done, bar.total);
          return (
            <div key={bar.label}>
              <div className="flex justify-between text-caption text-text-muted mb-0.5">
                <span>{bar.label}</span>
                <span>{value}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-border overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${value}%` }} />
              </div>
            </div>
          );
        })}
      </Card>

      <div className="flex gap-2">
        <Button size="sm">Students</Button>
      </div>

      <Card variant="default" className="p-0 overflow-hidden">
        <table className="w-full text-small">
          <thead>
            <tr className="bg-bg text-text-muted text-caption uppercase tracking-wide">
              <th className="text-left px-4 py-3">S/N</th>
              <th className="text-left px-4 py-3">Student name</th>
              <th className="text-left px-4 py-3">Admission no.</th>
              <th className="text-right px-4 py-3">Rated</th>
              <th className="text-right px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sheet.students.map((student, index) => {
              const rated = Object.values(values[student.student_id] ?? {}).filter((value) =>
                Boolean(value),
              ).length;
              const percent = pct(rated, totalStatements);
              return (
                <tr key={student.student_id}>
                  <td className="px-4 py-3 text-text-muted">{index + 1}</td>
                  <td className="px-4 py-3 font-medium text-text-primary">{student.name}</td>
                  <td className="px-4 py-3 text-text-muted">{student.admission_no || "—"}</td>
                  <td className="px-4 py-3 text-right">{percent}%</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => setPreviewId(student.student_id)}
                      >
                        Preview
                      </button>
                      {!locked && (
                        <button
                          type="button"
                          className="text-primary hover:underline"
                          onClick={() => setOpenId(student.student_id)}
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {sheet.students.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-text-muted">
                  No students in this class.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Modal
        isOpen={!!previewId}
        onClose={() => setPreviewId(null)}
        title="Report Card Preview"
        size="lg"
      >
        <div className="bg-gray-100 overflow-x-auto py-8 flex justify-center border border-border rounded-sm">
          {cardData ? <DevelopmentalCard data={cardData} /> : null}
        </div>
      </Modal>
    </div>
  );
}
