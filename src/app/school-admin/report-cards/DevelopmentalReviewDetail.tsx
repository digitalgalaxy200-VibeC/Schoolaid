"use client";

import { useMemo, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Modal, toast } from "@/components/ui";
import { DevelopmentalCard, type DevelopmentalCardData } from "@/components/developmental/DevelopmentalCard";
import { buildCardRows, type Category, type RatingOption } from "@/lib/developmental/types";
import { generateDevelopmentalRemark } from "@/lib/developmental/remark";
import { formatDateTime } from "@/lib/dates";
import { displayStatus, type Progress } from "@/lib/report-card-progress";
import { ProgressMeter } from "./ProgressMeter";

type Student = {
  id: string;
  admission_no: string;
  name: string;
  photo_url: string | null;
  gender?: string | null;
};

type Detail = {
  kind: "developmental";
  class: { id: string; name: string; grade: string };
  activeTerm: { id: string; name: string; session_name: string };
  /** Printed in the VACATION / RESUMPTION boxes, from Report Cards → Settings. */
  vacation?: string | null;
  resumption?: string | null;
  students: Student[];
  template: { id: string; name: string; theme?: "classic" | "colourful"; categories: Category[]; ratings: RatingOption[] };
  ratings: { student_id: string; statement_id: string; rating_option_id: string }[];
  /** Same calculation as the class list, done on the server. */
  progress?: Progress;
  attendance: {
    student_id: string;
    days_school_opened: number | null;
    days_present: number | null;
    days_absent: number | null;
  }[];
  comments: { student_id: string; comment: string | null }[];
  adminComments?: { student_id: string; comment: string | null }[];
  submission: {
    status: string;
    publication_version?: number;
    submitted_at?: string | null;
    reviewed_at?: string | null;
    return_reason?: string | null;
    published_at?: string | null;
  };
  school: {
    name: string;
    logo_url: string | null;
    address: string | null;
    phone?: string | null;
    email?: string | null;
    motto?: string | null;
  } | null;
};

const STATUS: Record<string, { variant: "draft" | "warning" | "success" | "info" | "error"; label: string }> = {
  not_started: { variant: "draft", label: "Not Started" },
  draft: { variant: "warning", label: "In Progress" },
  pending_approval: { variant: "info", label: "Submitted — Pending Review" },
  approved: { variant: "success", label: "Approved — Not Published" },
  published: { variant: "success", label: "Published" },
  retracted: { variant: "error", label: "Retracted" },
  returned: { variant: "error", label: "Returned for Correction" },
};

export function DevelopmentalReviewDetail({
  detail,
  onDone,
}: {
  detail: Detail;
  onDone: () => void;
}) {
  const { class: cls, activeTerm, students, template, ratings, attendance, comments, submission, school, vacation, resumption } = detail;

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [remarkDraft, setRemarkDraft] = useState("");
  const [principalRemarks, setPrincipalRemarks] = useState<Record<string, string>>(() =>
    Object.fromEntries((detail.adminComments ?? []).map((row) => [row.student_id, row.comment ?? ""])),
  );
  const [savingRemark, setSavingRemark] = useState<string | null>(null);
  const [reasonMode, setReasonMode] = useState<"return" | "correction" | "retract" | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);

  const totalStatements = useMemo(
    () => template.categories.reduce((sum, c) => sum + c.statements.length, 0),
    [template],
  );

  const ratingsByStudent = useMemo(() => {
    const map = new Map<string, Record<string, string>>();
    for (const row of ratings) {
      const values = map.get(row.student_id) ?? {};
      values[row.statement_id] = row.rating_option_id;
      map.set(row.student_id, values);
    }
    return map;
  }, [ratings]);

  const attendanceByStudent = useMemo(
    () => new Map(attendance.map((a) => [a.student_id, a])),
    [attendance],
  );
  const commentByStudent = useMemo(
    () => new Map(comments.map((c) => [c.student_id, c.comment ?? ""])),
    [comments],
  );

  const status = submission.status || "draft";
  const badge = STATUS[detail.progress ? displayStatus(status, detail.progress) : status] ?? STATUS.draft;
  const isPending = status === "pending_approval";
  const isApproved = status === "approved";
  const isPublished = status === "published";
  const isReturned = status === "returned";

  const student = students.find((s) => s.id === previewId) ?? null;

  const openPreview = (studentId: string) => {
    setPreviewId(studentId);
    setRemarkDraft(principalRemarks[studentId] ?? "");
  };

  const savePrincipalRemark = async (studentId: string) => {
    setSavingRemark(studentId);
    try {
      const res = await fetch("/api/school-admin/admin-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: studentId,
          term_id: activeTerm.id,
          comment: remarkDraft,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not save the principal's remark");
        return;
      }
      setPrincipalRemarks((current) => ({ ...current, [studentId]: remarkDraft }));
      toast.success(
        remarkDraft.trim()
          ? "Principal's remark saved"
          : "Saved — the generated remark will be used",
      );
    } finally {
      setSavingRemark(null);
    }
  };

  /**
   * Writes the remark from the child's own ticks, attendance and (when it exists)
   * the previous assessment. The AI is asked first; if it is switched off or
   * fails, the server saves the deterministic wording and says which was used, so
   * the screen never pretends an AI answer arrived when it did not.
   */
  const generateRemarkWithAi = async (studentId: string) => {
    setSavingRemark(studentId);
    try {
      const res = await fetch("/api/school-admin/developmental/ai-remark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ student_id: studentId, term_id: activeTerm.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not generate the remark");
        return;
      }
      const comment = (body.comment as string) || "";
      setRemarkDraft(comment);
      setPrincipalRemarks((current) => ({ ...current, [studentId]: comment }));
      if (body.source === "ai") {
        toast.success("AI remark written — review it before saving");
      } else {
        toast.warning(
          "Written from the child's ticks",
          (body.aiError as string) || "AI is not available, so the standard wording was used.",
        );
      }
    } finally {
      setSavingRemark(null);
    }
  };

  const resetPrincipalRemark = async (studentId: string) => {
    setSavingRemark(studentId);
    try {
      const res = await fetch(
        `/api/school-admin/admin-comment?student_id=${studentId}&term_id=${activeTerm.id}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || "Could not reset the remark");
        return;
      }
      setPrincipalRemarks((current) => ({ ...current, [studentId]: "" }));
      setRemarkDraft("");
      toast.success("Reset — the generated remark will be used");
    } finally {
      setSavingRemark(null);
    }
  };

  const cardData: DevelopmentalCardData | null = useMemo(() => {
    if (!student) return null;
    const values = ratingsByStudent.get(student.id) ?? {};
    const att = attendanceByStudent.get(student.id);
    const remark = (commentByStudent.get(student.id) ?? "").trim() || null;
    const attendanceInput = att
      ? { daysOpened: att.days_school_opened, daysPresent: att.days_present }
      : null;
    const manualRemark = (remarkDraft ?? "").trim();
    const generated = generateDevelopmentalRemark({
      categories: template.categories,
      ratings: template.ratings,
      values,
      attendance: attendanceInput,
      childName: student.name,
    });
    return {
      school: {
        name: school?.name || "School",
        logo_url: school?.logo_url ?? null,
        motto: school?.motto ?? null,
        address: school?.address ?? null,
        phone: school?.phone ?? null,
        email: school?.email ?? null,
      },
      student: {
        name: student.name,
        class_name: cls.name,
        term: activeTerm.name,
        session: activeTerm.session_name,
        photo_url: student.photo_url,
        admission_no: student.admission_no,
        gender: student.gender ?? null,
      },
      attendance: {
        daysOpened: att?.days_school_opened ?? null,
        daysPresent: att?.days_present ?? null,
        daysAbsent: att?.days_absent ?? null,
      },
      vacation: vacation ?? null,
      resumption: resumption ?? null,
      teacherRemark: remark,
      principalRemark: manualRemark || generated,
      templateName: template.name,
      theme: template.theme,
      ratings: template.ratings.map((r) => r.label),
      rows: buildCardRows(template.categories, template.ratings, values),
    };
  }, [student, ratingsByStudent, attendanceByStudent, commentByStudent, school, cls.name, activeTerm, template, remarkDraft]);

  const callReview = async (action: "approve" | "return", reason: string) => {
    const res = await fetch("/api/school-admin/developmental/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ class_id: cls.id, term_id: activeTerm.id, action, reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || "Could not update the submission");
      return false;
    }
    toast.success(
      action === "approve"
        ? `Approved and published version ${body.publication_version ?? ""}`.trim()
        : "Returned to the class teacher",
    );
    onDone();
    return true;
  };

  const callPublish = async (
    action: "publish" | "retract",
    reason: string,
  ) => {
    const res = await fetch("/api/school-admin/developmental/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        class_id: cls.id,
        term_id: activeTerm.id,
        action,
        correction_reason: reason,
        confirm: true,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(body.error || "Could not publish this class");
      return false;
    }
    toast.success(
      action === "retract"
        ? "Withdrawn from parents — kept in history"
        : `Published version ${body.publication_version}`,
    );
    onDone();
    return true;
  };

  const submitReason = async () => {
    if (!reasonMode) return;
    if (reasonText.trim().length < 3) {
      toast.error("Give a reason of at least 3 characters");
      return;
    }
    setBusy(true);
    const reason = reasonText.trim();
    const ok =
      reasonMode === "return"
        ? await callReview("return", reason)
        : await callPublish(reasonMode === "retract" ? "retract" : "publish", reason);
    setBusy(false);
    if (ok) {
      setReasonMode(null);
      setReasonText("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button onClick={onDone} className="text-caption text-primary hover:underline">
            ← Report Cards
          </button>
          <h1 className="text-h2 font-bold mt-1">{cls.name} — Report Cards</h1>
          <p className="text-small text-text-muted">
            {activeTerm.session_name} — {activeTerm.name} · {students.length} students ·{" "}
            {template.name}
          </p>
          <p className="text-caption text-text-muted mt-1">
            Early Years · {totalStatements} indicators · {template.ratings.length} rating options
          </p>
          {submission.submitted_at && (
            <p className="text-caption text-text-muted">
              Submitted {formatDateTime(submission.submitted_at)}
            </p>
          )}
          <ProgressMeter progress={detail.progress} unit="indicators" className="mt-2 max-w-md" />
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      {isReturned && submission.return_reason && (
        <Card variant="default" className="border-error bg-error-bg">
          <p className="text-small font-semibold text-error">Returned for correction</p>
          <p className="text-small text-text-secondary mt-1">{submission.return_reason}</p>
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        {isPending && (
          <Button
            onClick={async () => {
              setBusy(true);
              await callReview("approve", "");
              setBusy(false);
            }}
            loading={busy}
          >
            Approve &amp; publish
          </Button>
        )}
        {isApproved && (
          <Button onClick={() => setConfirmPublish(true)} loading={busy}>
            {(submission.publication_version ?? 0) > 0 ? "Publish reissue" : "Publish"}
          </Button>
        )}
        {/* Approval is not a one-way door: the admin can still send the class
            back until the card is actually issued. */}
        {(isPending || isApproved) && (
          <Button variant="ghost" className="text-error" onClick={() => setReasonMode("return")}>
            Return
          </Button>
        )}
        {isPublished && (
          <>
            <Button variant="secondary" onClick={() => setReasonMode("correction")}>
              Publish correction
            </Button>
            <Button variant="ghost" className="text-error" onClick={() => setReasonMode("retract")}>
              Retract
            </Button>
          </>
        )}
      </div>

      {isPublished && (
        <p className="text-caption text-text-muted -mt-1">
          A published card is closed to the teacher. To correct a mistake, retract it — that
          reopens the class for editing — then approve it again when it is ready.
        </p>
      )}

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
            {students.map((s, index) => {
              const rated = Object.values(ratingsByStudent.get(s.id) ?? {}).filter(Boolean).length;
              const percent = totalStatements === 0 ? 0 : Math.round((rated / totalStatements) * 100);
              return (
                <tr key={s.id}>
                  <td className="px-4 py-3 text-text-muted">{index + 1}</td>
                  <td className="px-4 py-3 font-medium text-text-primary">{s.name}</td>
                  <td className="px-4 py-3 text-text-muted">{s.admission_no || "—"}</td>
                  <td className="px-4 py-3 text-right">{percent}%</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      className="text-primary hover:underline"
                      onClick={() => openPreview(s.id)}
                    >
                      Preview
                    </button>
                  </td>
                </tr>
              );
            })}
            {students.length === 0 && (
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
        {student && (
          <Card variant="default" className="mb-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-small font-bold">Principal&apos;s remark</h3>
              <span className="text-caption text-text-muted">
                {principalRemarks[student.id]
                  ? "Saved — this remark will be printed"
                  : "Generated from the ticks when you approve"}
              </span>
            </div>
            <textarea
              rows={3}
              value={remarkDraft}
              onChange={(e) => setRemarkDraft(e.target.value)}
              placeholder="Leave empty to use the generated remark from the child's ticks and attendance."
              className="w-full px-3 py-2 border border-border rounded-lg bg-surface text-small"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void generateRemarkWithAi(student.id)}
                loading={savingRemark === student.id}
              >
                ✨ Generate with AI
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void resetPrincipalRemark(student.id)}
                loading={savingRemark === student.id}
              >
                Reset to generated
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void savePrincipalRemark(student.id)}
                loading={savingRemark === student.id}
              >
                Save remark
              </Button>
            </div>
          </Card>
        )}
        <div className="bg-gray-100 overflow-x-auto py-8 flex justify-center border border-border rounded-sm">
          {cardData ? <DevelopmentalCard data={cardData} /> : null}
        </div>
      </Modal>

      <Modal
        isOpen={!!reasonMode}
        onClose={() => {
          if (!busy) setReasonMode(null);
        }}
        title={
          reasonMode === "return"
            ? "Return to the class teacher?"
            : reasonMode === "retract"
              ? "Withdraw this report card?"
              : "Publish a correction?"
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setReasonMode(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void submitReason()} loading={busy}>
              {reasonMode === "return" ? "Return" : reasonMode === "retract" ? "Withdraw" : "Publish"}
            </Button>
          </>
        }
      >
        <label className="block text-small font-medium text-text-secondary">
          Reason
          <textarea
            rows={3}
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            placeholder={
              reasonMode === "return"
                ? "What should the teacher correct?"
                : reasonMode === "retract"
                  ? "Why is this card being withdrawn?"
                  : "What changed?"
            }
            className="mt-1 w-full px-3 py-2 border border-border rounded-lg bg-surface text-small"
          />
          <span className="mt-1 block text-caption text-text-muted">At least 3 characters.</span>
        </label>
      </Modal>

      <ConfirmDialog
        open={confirmPublish}
        title="Publish this class?"
        message="Students and parents will be able to download the card. Later edits do not change this version."
        confirmLabel="Publish"
        variant="primary"
        loading={busy}
        onConfirm={() => {
          setBusy(true);
          void callPublish("publish", "").finally(() => {
            setBusy(false);
            setConfirmPublish(false);
          });
        }}
        onCancel={() => setConfirmPublish(false)}
      />
    </div>
  );
}
