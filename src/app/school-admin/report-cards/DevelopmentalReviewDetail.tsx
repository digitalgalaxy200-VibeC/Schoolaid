"use client";

import { useMemo, useState } from "react";
import { Badge, Button, Card, ConfirmDialog, Modal, toast } from "@/components/ui";
import { DevelopmentalCard, type DevelopmentalCardData } from "@/components/developmental/DevelopmentalCard";
import { buildCardRows, type Category, type RatingOption } from "@/lib/developmental/types";
import { formatDateTime } from "@/lib/dates";

type Student = {
  id: string;
  admission_no: string;
  name: string;
  photo_url: string | null;
};

type Detail = {
  kind: "developmental";
  class: { id: string; name: string; grade: string };
  activeTerm: { id: string; name: string; session_name: string };
  students: Student[];
  template: { id: string; name: string; categories: Category[]; ratings: RatingOption[] };
  ratings: { student_id: string; statement_id: string; rating_option_id: string }[];
  attendance: {
    student_id: string;
    days_school_opened: number | null;
    days_present: number | null;
    days_absent: number | null;
  }[];
  comments: { student_id: string; comment: string | null }[];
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
  const { class: cls, activeTerm, students, template, ratings, attendance, comments, submission, school } = detail;

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [reasonMode, setReasonMode] = useState<"return" | "correction" | "retract" | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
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
  const badge = STATUS[status] ?? STATUS.draft;
  const isPending = status === "pending_approval";
  const isApproved = status === "approved";
  const isPublished = status === "published";
  const isReturned = status === "returned";

  const student = students.find((s) => s.id === previewId) ?? null;

  const cardData: DevelopmentalCardData | null = useMemo(() => {
    if (!student) return null;
    const values = ratingsByStudent.get(student.id) ?? {};
    const att = attendanceByStudent.get(student.id);
    const remark = (commentByStudent.get(student.id) ?? "").trim() || null;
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
        gender: null,
      },
      attendance: {
        daysOpened: att?.days_school_opened ?? null,
        daysPresent: att?.days_present ?? null,
        daysAbsent: att?.days_absent ?? null,
      },
      vacation: null,
      resumption: null,
      teacherRemark: remark,
      principalRemark: null,
      templateName: template.name,
      ratings: template.ratings.map((r) => r.label),
      rows: buildCardRows(template.categories, template.ratings, values),
    };
  }, [student, ratingsByStudent, attendanceByStudent, commentByStudent, school, cls.name, activeTerm, template]);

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
    toast.success(action === "approve" ? "Approved" : "Returned to the class teacher");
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
          <>
            <Button onClick={() => setConfirmApprove(true)} loading={busy}>
              Approve
            </Button>
            <Button variant="ghost" className="text-error" onClick={() => setReasonMode("return")}>
              Return
            </Button>
          </>
        )}
        {isApproved && (
          <Button onClick={() => setConfirmPublish(true)} loading={busy}>
            {(submission.publication_version ?? 0) > 0 ? "Publish reissue" : "Publish"}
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
                      onClick={() => setPreviewId(s.id)}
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
        open={confirmApprove}
        title="Approve this class?"
        message="The teacher's work is accepted and the class can be published to parents."
        confirmLabel="Approve"
        variant="primary"
        loading={busy}
        onConfirm={() => {
          setBusy(true);
          void callReview("approve", "").finally(() => {
            setBusy(false);
            setConfirmApprove(false);
          });
        }}
        onCancel={() => setConfirmApprove(false)}
      />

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
