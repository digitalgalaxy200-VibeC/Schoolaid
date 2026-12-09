"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, Button, Badge, ConfirmDialog, Table, Modal, toast } from "@/components/ui";
import { ManageAttemptsModal } from "./ManageAttemptsModal";
import { CbtInstructions } from "@/components/cbt/CbtInstructions";

/**
 * CBT marking and results (Phase 20 UI).
 *
 * This screen closes the loop. Until it exists, a theory answer stays
 * `submitted` forever: objective answers are marked deterministically at submit
 * time, but a written answer waits for a person, and the attempt cannot become
 * the official result until every one of them has an award.
 *
 * TWO RULES THIS SCREEN REFLECTS RATHER THAN DECIDES
 *
 * 1. A REASON IS REQUIRED FOR EVERY MARK. The API refuses an award without one,
 *    and this screen collects a note for the marking pass and sends it with each
 *    award. "25 marks appeared on this paper" with no record of who wrote them is
 *    exactly what the audit trail exists to prevent.
 *
 * 2. PUBLISHING IS NOT AUTOMATIC AND IS NEVER BLIND. A submitted CBT result
 *    stays a CBT result until a teacher publishes it; the batch publish is
 *    previewed first (the same request the server runs, with `dryRun`), and a
 *    single reviewed result is published from its own row. A score on a child's
 *    report card is not something to discover afterwards — and the preview is
 *    also where a clash with a manually entered score shows up, before anything
 *    is written.
 *
 * The counts on this page (who still needs marking, who has an official result)
 * come from the server, not from counting rows here.
 */

type WorklistAttempt = {
  id: string;
  attempt_number: number;
  status: string;
  submitted_at: string | null;
  /** The deterministic objective half — available as soon as it is submitted. */
  objective_score: number | null;
  /** The teacher-marked half; null until a person has awarded it. */
  subjective_score: number | null;
  total_score: number | null;
  max_score: number | null;
  percentage: number | null;
  is_official: boolean;
  pending_theory: number;
};

type WorklistStudent = {
  student_id: string;
  name: string;
  attempted: boolean;
  official_attempt_id: string | null;
  pending_theory: number;
  /** The student's mark in the Marks system, once a teacher publishes it. */
  published: { score: number; published_at: string | null; attempt_id: string | null } | null;
  attempts: WorklistAttempt[];
};

type Worklist = {
  assessment: {
    id: string;
    title: string;
    class_id: string;
    subject_id: string | null;
    term_id: string | null;
    component_id: string | null;
    status: string;
    max_attempts: number;
  };
  students: WorklistStudent[];
  summary: {
    class_size: number;
    attempted: number;
    needing_marking: number;
    official_set: number;
  };
};

type AttemptDetail = {
  attempt: { id: string; attempt_number: number; status: string };
  questions: {
    id: string;
    display_order: number;
    question_type: "mcq" | "true_false" | "theory";
    question_text: string;
    model_answer: string | null;
    marking_rubric: string | null;
    marks: number;
  }[];
  answers: {
    attempt_question_id: string;
    selected_option_id: string | null;
    answer_text: string | null;
    awarded_marks: number | null;
  }[];
  /** Staff only; null for a student or an attempt that is not marked yet. */
  result: {
    total_score: number | string;
    max_score: number | string;
    percentage: number | string | null;
    is_official: boolean;
  } | null;
};

const STATUS_VARIANT: Record<string, "default" | "info" | "success" | "warning"> = {
  in_progress: "info",
  submitted: "warning",
  marked: "success",
  invalidated: "default",
};

export default function MarkingPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const assessmentId = params?.id;

  const [worklist, setWorklist] = useState<Worklist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [openStudent, setOpenStudent] = useState<WorklistStudent | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AttemptDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [note, setNote] = useState("");
  const [awards, setAwards] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<string | null>(null);

  // Correcting the FINAL total: its own small dialog, opened from a student's
  // Actions menu. This changes the result, not an answer, and is audited.
  const [correctTarget, setCorrectTarget] = useState<{
    student: WorklistStudent;
    attempt: WorklistAttempt;
  } | null>(null);
  const [correctValue, setCorrectValue] = useState("");
  const [correctReason, setCorrectReason] = useState("");
  const [savingCorrect, setSavingCorrect] = useState(false);
  // One Actions menu per student instead of a row tap: most users are on a
  // phone, where a whole row is not an obvious (or easy) target.
  const [actionsFor, setActionsFor] = useState<WorklistStudent | null>(null);

  const [preview, setPreview] = useState<{
    would_write: number;
    conflicts: { studentId: string; reason: string }[];
    official_results: number;
    /** Marked results publishing would settle as official first. */
    would_promote?: number;
  } | null>(null);
  const [pushing, setPushing] = useState(false);
  // Publishing ONE reviewed result is the normal act; the dialog states exactly
  // which result it will make official before anything is written.
  const [confirmPublishStudent, setConfirmPublishStudent] = useState<WorklistStudent | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);

  // Individual retakes: per-student extra attempts without touching the class
  // limit. See `ManageAttemptsModal`.
  const [manageOpen, setManageOpen] = useState(false);

  const load = useCallback(async () => {
    if (!assessmentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/marking`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || `Could not load the marking list (HTTP ${res.status})`);
        return;
      }
      setWorklist(body);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  // Arriving from the assessments list's "Send scores to Marks" action should
  // land on the send card, not at the top of the page.
  useEffect(() => {
    if (!worklist || typeof window === "undefined") return;
    if (window.location.hash !== "#send-to-marks") return;
    document
      .getElementById("send-to-marks")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [worklist]);

  const openAttempt = async (student: WorklistStudent, attempt: WorklistAttempt) => {
    setOpenStudent(student);
    setAttemptId(attempt.id);
    setDetail(null);
    setNote("");
    setAwards({});
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/cbt/attempts/${attempt.id}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not load that attempt");
        return;
      }
      const payload = body as AttemptDetail;
      setDetail(payload);

      // Pre-fill any award already recorded, so re-opening does not look like the
      // teacher's earlier marking was lost.
      const existing: Record<string, string> = {};
      for (const a of payload.answers ?? []) {
        if (a.awarded_marks !== null && a.awarded_marks !== undefined) {
          existing[a.attempt_question_id] = String(a.awarded_marks);
        }
      }
      setAwards(existing);
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setDetailLoading(false);
    }
  };

  const closePanel = () => {
    setOpenStudent(null);
    setAttemptId(null);
    setDetail(null);
  };

  const award = async (attemptQuestionId: string) => {
    if (!attemptId) return;
    const raw = awards[attemptQuestionId];
    if (raw === undefined || raw === "") {
      toast.error("Enter the marks to award");
      return;
    }
    if (note.trim() === "") {
      toast.error("Add a reason — every mark needs one on record");
      return;
    }

    setSavingId(attemptQuestionId);
    try {
      const res = await fetch(`/api/cbt/attempts/${attemptId}/mark`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          attempt_question_id: attemptQuestionId,
          awarded_marks: Number(raw),
          reason: note.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not record the mark");
        return;
      }
      const officiallySet = body.official_attempt_id === attemptId;
      toast.success(
        body.fully_marked
          ? `Saved — this attempt is now fully marked (${body.total_score} marks)${
              officiallySet ? " and it counts as the official result" : ""
            }`
          : `Saved — ${body.total_score} marks so far, more answers still to mark`,
      );
      await load();
      // Refresh the attempt so the next award is against current data.
      const student = openStudent;
      if (student) {
        const updated = worklist?.students.find((s) => s.student_id === student.student_id);
        const attempt = [...(updated?.attempts ?? [])].find((a) => a.id === attemptId);
        if (attempt && updated) await openAttempt(updated, attempt);
      }
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setSavingId(null);
    }
  };

  const makeOfficial = async (student: WorklistStudent, attempt: WorklistAttempt) => {
    if (note.trim() === "") {
      toast.error("Add a reason explaining why this attempt stands");
      return;
    }
    setOverriding(attempt.id);
    try {
      const res = await fetch(`/api/cbt/attempts/${attempt.id}/official`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: note.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not set the official attempt");
        return;
      }
      toast.success(`Take ${attempt.attempt_number} now counts for ${student.name}`);
      await load();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setOverriding(null);
    }
  };

  const runPreview = async () => {
    if (!assessmentId) return;
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/results`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not build the preview");
        return;
      }
      setPreview(body);
    } catch {
      toast.error("Could not reach the server.");
    }
  };

  const push = async () => {
    if (!assessmentId) return;
    setPushing(true);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/results`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not send the scores to Marks");
        return;
      }
      toast.success(`${body.written} score(s) sent to Marks`);
      setPreview(null);
      await load();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setPushing(false);
    }
  };

  /**
   * Makes ONE reviewed result the student's official mark in the Marks system.
   * The server re-checks the lock, the attempt's official status and any manual
   * mark, so this button cannot bypass a rule by being clicked.
   */
  const publishStudent = async (student: WorklistStudent) => {
    if (!assessmentId) return;
    setPublishingId(student.student_id);
    setConfirmPublishStudent(null);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/results`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ student_id: student.student_id }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not send this score to Marks");
        return;
      }
      toast.success(`${student.name}'s result is now in Marks`);
      await load();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setPublishingId(null);
    }
  };

  /**
   * Opens the small "correct the final score" dialog for one attempt.
   */
  const openCorrection = (student: WorklistStudent, attempt: WorklistAttempt) => {
    setActionsFor(null);
    setCorrectTarget({ student, attempt });
    setCorrectValue(attempt.total_score === null ? "" : String(attempt.total_score));
    setCorrectReason("");
  };

  /**
   * Saves a corrected final total. The server validates it against the paper's
   * maximum, refuses while the report card is locked, and records the reason.
   */
  const saveCorrection = async () => {
    if (!correctTarget) return;
    const { attempt } = correctTarget;
    const raw = correctValue.trim();
    if (raw === "") {
      toast.error("Enter the corrected total");
      return;
    }
    const value = Number(raw);
    const max = attempt.max_score === null ? 0 : Number(attempt.max_score);
    if (!Number.isFinite(value) || value < 0) {
      toast.error("Enter a valid total");
      return;
    }
    if (max > 0 && value > max) {
      toast.error(`The total cannot exceed the assessment's ${max} marks`);
      return;
    }
    // Any non-empty reason is accepted; the server records it verbatim. The old
    // 5-character rule rejected perfectly good reasons like "+5".
    if (correctReason.trim() === "") {
      toast.error("Add a reason — it is recorded with the correction");
      return;
    }

    setSavingCorrect(true);
    try {
      const res = await fetch(`/api/cbt/attempts/${attempt.id}/correct-score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ new_score: value, reason: correctReason.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not correct the score");
        return;
      }

      toast.success(
        "Score corrected",
        body.pushed_to_report_card
          ? `${body.total_score}/${body.max_score} recorded. Send it to Marks again to update the report card.`
          : `${body.total_score}/${body.max_score} recorded.`,
      );
      setCorrectTarget(null);
      setCorrectValue("");
      setCorrectReason("");
      await load();
      // Keep an open paper panel in step with the new total.
      if (attemptId === attempt.id) {
        const fresh = await fetch(`/api/cbt/attempts/${attempt.id}`);
        const freshBody = await fresh.json().catch(() => ({}));
        if (fresh.ok) setDetail(freshBody as AttemptDetail);
      }
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setSavingCorrect(false);
    }
  };

  const theoryQuestions = (detail?.questions ?? []).filter((q) => q.question_type === "theory");
  const answerFor = (id: string) => detail?.answers.find((a) => a.attempt_question_id === id);

  // The STANDING numbers for a student: the official attempt when one exists,
  // else the latest. An attempt still being taken has no result to show yet.
  const standingAttempt = (s: WorklistStudent): WorklistAttempt | null =>
    s.attempts.find((a) => a.is_official) ?? s.attempts[s.attempts.length - 1] ?? null;

  const columns = [
    {
      key: "name",
      header: "Student",
      render: (s: WorklistStudent) => (
        <span className="text-text-primary font-medium">{s.name}</span>
      ),
    },
    {
      key: "attempts",
      header: "Attempts",
      render: (s: WorklistStudent) =>
        s.attempted ? (
          <div className="flex flex-wrap gap-1">
            {s.attempts.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => void openAttempt(s, a)}
                className={`px-2 py-1 rounded-md text-caption border transition-colors ${
                  a.is_official
                    ? "border-success bg-success-bg text-success"
                    : "border-border bg-surface text-text-secondary hover:bg-clay"
                }`}
              >
                Take {a.attempt_number}
                {a.total_score !== null ? ` · ${a.total_score}` : ""}
                {a.is_official ? " ★" : ""}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-caption text-text-disabled">did not sit</span>
        ),
    },
    {
      key: "objective",
      header: "Objective",
      className: "w-24",
      render: (s: WorklistStudent) => {
        const a = standingAttempt(s);
        if (!a || a.objective_score === null) {
          return <span className="text-caption text-text-disabled">—</span>;
        }
        return <span className="text-body font-mono text-text-primary">{a.objective_score}</span>;
      },
    },
    {
      key: "theory",
      header: "Theory",
      className: "w-28",
      render: (s: WorklistStudent) => {
        const a = standingAttempt(s);
        if (!a) return <span className="text-caption text-text-disabled">—</span>;
        // Pending is a first-class state: an objective-only total is NOT the
        // paper's score, and showing a number here would read as one.
        if (a.pending_theory > 0) return <Badge variant="warning">Pending</Badge>;
        if (a.subjective_score === null) {
          return <span className="text-caption text-text-disabled">—</span>;
        }
        return <span className="text-body font-mono text-text-primary">{a.subjective_score}</span>;
      },
    },
    {
      key: "total",
      header: "Total",
      className: "w-28",
      render: (s: WorklistStudent) => {
        const a = standingAttempt(s);
        if (!a || a.total_score === null) {
          return <span className="text-caption text-text-disabled">—</span>;
        }
        if (a.pending_theory > 0) {
          return <span className="text-caption text-text-disabled">awaiting marking</span>;
        }
        return (
          <span className="text-body font-mono text-text-primary">
            {a.total_score}/{a.max_score}
          </span>
        );
      },
    },
    {
      key: "status",
      header: "Status",
      className: "w-44",
      render: (s: WorklistStudent) => {
        const a = standingAttempt(s);
        if (!a) return <span className="text-caption text-text-disabled">Not sat</span>;
        if (a.status === "in_progress") return <Badge variant="info">In progress</Badge>;
        if (a.pending_theory > 0) return <Badge variant="warning">Awaiting marking</Badge>;

        // Marking is done — the remaining question is whether this reviewed
        // result is the official mark, or still only a CBT result.
        if (s.published) {
          return (
            <span className="inline-flex items-center gap-2">
              <Badge variant="success">In Marks</Badge>
              <span className="text-caption font-mono text-text-secondary">
                {s.published.score}
              </span>
            </span>
          );
        }
        if (a.status === "marked") return <Badge variant="info">Provisional</Badge>;
        return <Badge variant={STATUS_VARIANT[a.status] ?? "default"}>{a.status}</Badge>;
      },
    },
    {
      key: "action",
      header: "",
      className: "w-32",
      render: (s: WorklistStudent) => (
        <Button
          size="sm"
          variant="secondary"
          className="min-h-[40px]"
          onClick={() => setActionsFor(s)}
        >
          Actions
        </Button>
      ),
    },
  ];

  if (loading) {
    return (
      <div className="p-4 tablet:p-8">
        <p className="text-body text-text-secondary">Loading…</p>
      </div>
    );
  }

  if (error || !worklist) {
    return (
      <div className="p-4 tablet:p-8 space-y-4">
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-body text-error">
          {error ?? "Assessment not found."}
        </div>
        <Button
          variant="secondary"
          className="w-full tablet:w-auto"
          onClick={() => router.push("/teacher/cbt/assessments")}
        >
          Back to assessments
        </Button>
      </div>
    );
  }

  const s = worklist.summary;

  return (
    <div className="p-4 tablet:p-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => router.push(`/teacher/cbt/assessments/${assessmentId}`)}
            className="text-caption text-text-secondary hover:text-primary transition-colors"
          >
            ← Back to the assessment
          </button>
          <h1 className="text-h1 font-bold text-text-primary mt-1">
            Marking — {worklist.assessment.title}
          </h1>
        </div>
        <div className="flex w-full flex-col gap-2 tablet:w-auto tablet:flex-row tablet:items-center">
          <CbtInstructions className="w-full tablet:w-auto" />
          <Button
            variant="secondary"
            onClick={() => setManageOpen(true)}
            className="w-full tablet:w-auto min-h-[44px]"
          >
            Manage Student Attempts
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 tablet:grid-cols-4 gap-3">
        {[
          { label: "In the class", value: s.class_size },
          { label: "Sat the test", value: s.attempted },
          { label: "Still to mark", value: s.needing_marking },
          { label: "Result standing", value: s.official_set },
        ].map((stat) => (
          <Card key={stat.label} variant="default">
            <p className="text-h2 font-bold text-primary">{stat.value}</p>
            <p className="text-caption text-text-secondary">{stat.label}</p>
          </Card>
        ))}
      </div>

      <Card variant="default" className="space-y-4">
        <h2 className="text-h2 font-semibold text-text-primary">Who sat it</h2>
        <Table
          columns={columns}
          data={worklist.students}
          keyExtractor={(x) => x.student_id}
          emptyMessage="No students in this class."
          mobileCard={(s) => {
            const a = standingAttempt(s);
            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="text-body-lg font-semibold text-text-primary">{s.name}</p>
                  {!a ? (
                    <span className="text-caption text-text-disabled">Not sat</span>
                  ) : a.status === "in_progress" ? (
                    <Badge variant="info">In progress</Badge>
                  ) : a.pending_theory > 0 ? (
                    <Badge variant="warning">Awaiting marking</Badge>
                  ) : a.status === "marked" ? (
                    s.published ? (
                      <span className="inline-flex items-center gap-2">
                        <Badge variant="success">In Marks</Badge>
                        <span className="text-caption font-mono text-text-secondary">
                          {s.published.score}
                        </span>
                      </span>
                    ) : (
                      <Badge variant="info">Provisional</Badge>
                    )
                  ) : (
                    <Badge variant={STATUS_VARIANT[a.status] ?? "default"}>{a.status}</Badge>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-caption text-text-secondary">Objective</p>
                    {!a || a.objective_score === null ? (
                      <span className="text-caption text-text-disabled">—</span>
                    ) : (
                      <span className="text-body font-mono text-text-primary">
                        {a.objective_score}
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-caption text-text-secondary">Theory</p>
                    {!a ? (
                      <span className="text-caption text-text-disabled">—</span>
                    ) : a.pending_theory > 0 ? (
                      <Badge variant="warning">Pending</Badge>
                    ) : a.subjective_score === null ? (
                      <span className="text-caption text-text-disabled">—</span>
                    ) : (
                      <span className="text-body font-mono text-text-primary">
                        {a.subjective_score}
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-caption text-text-secondary">Total</p>
                    {!a || a.total_score === null ? (
                      <span className="text-caption text-text-disabled">—</span>
                    ) : a.pending_theory > 0 ? (
                      <span className="text-caption text-text-disabled">awaiting marking</span>
                    ) : (
                      <span className="text-body font-mono text-text-primary">
                        {a.total_score}/{a.max_score}
                      </span>
                    )}
                  </div>
                </div>

                {s.attempted ? (
                  <div className="space-y-2">
                    <p className="text-caption text-text-secondary">Attempts — tap to open</p>
                    {s.attempts.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => void openAttempt(s, att)}
                        className={`flex w-full min-h-[44px] items-center justify-center gap-1 rounded-lg border px-3 py-2 text-small transition-colors active:bg-clay ${
                          att.is_official
                            ? "border-success bg-success-bg text-success"
                            : "border-border bg-surface text-text-secondary"
                        }`}
                      >
                        Take {att.attempt_number}
                        {att.total_score !== null ? ` · ${att.total_score}` : ""}
                        {att.is_official ? " ★" : ""}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-caption text-text-disabled">did not sit</p>
                )}

                <Button
                  variant="secondary"
                  className="w-full min-h-[44px]"
                  onClick={() => setActionsFor(s)}
                >
                  Actions
                </Button>
              </div>
            );
          }}
        />
      </Card>

      <div id="send-to-marks" className="scroll-mt-24">
      <Card variant="default" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-h2 font-semibold text-text-primary">Send scores to Marks</h2>
            <p className="text-caption text-text-secondary mt-1">
              Writes each finished score into this assessment&apos;s column in Marks, where it appears on
              the report card. This is separate from <strong>publishing the assessment</strong>, which
              only releases the questions to students. Preview first — nothing is written until you
              send.
            </p>
          </div>
          <div className="flex flex-col gap-2 tablet:flex-row">
            <Button
              variant="secondary"
              className="w-full tablet:w-auto"
              onClick={() => void runPreview()}
            >
              Preview
            </Button>
            <Button
              variant="primary"
              loading={pushing}
              className="w-full tablet:w-auto"
              onClick={() => void push()}
              disabled={!preview || preview.would_write === 0}
            >
              {preview && preview.would_write > 0
                ? `Send ${preview.would_write} to Marks`
                : "Send all to Marks"}
            </Button>
          </div>
        </div>

        {preview && (
          <div className="rounded-lg border border-border bg-clay px-4 py-3 space-y-2">
            <p className="text-body text-text-primary">
              {preview.official_results} result(s) ready
              {preview.would_promote
                ? `, ${preview.would_promote} of them to be made official first`
                : ""}
              .{" "}
              {preview.would_write === 0
                ? "Nothing would be sent."
                : `${preview.would_write} score(s) would be sent to Marks.`}
            </p>
            {preview.conflicts.length > 0 && (
              <ul className="list-disc pl-5 text-caption text-error">
                {preview.conflicts.map((c, i) => (
                  <li key={i}>
                    {worklist.students.find((x) => x.student_id === c.studentId)?.name ?? c.studentId}:{" "}
                    {c.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
      </div>

      <Modal
        isOpen={openStudent !== null}
        onClose={closePanel}
        title={
          openStudent
            ? `${openStudent.name}${detail ? ` — Take ${detail.attempt.attempt_number}` : ""}`
            : ""
        }
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closePanel}>
              Close
            </Button>
          </div>
        }
      >
        {detailLoading && <p className="text-body text-text-secondary">Loading the assessment…</p>}

        {!detailLoading && detail && (
          <div className="space-y-4">
            {theoryQuestions.length > 0 && (
            <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
              <div>
                <label className="text-caption font-semibold text-text-secondary">
                  Reason for these marks
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="First marking pass"
                  className="w-full mt-1 px-3 py-2 border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                />
                <p className="text-caption text-text-secondary mt-1">
                  Recorded against every mark you save.
                </p>
              </div>
              <div className="flex items-end">
                {attemptId && detail.attempt.status === "marked" && (
                  <Button
                    variant="secondary"
                    loading={overriding === attemptId}
                    onClick={() => {
                      const student = openStudent;
                      const attempt = student?.attempts.find((a) => a.id === attemptId);
                      if (student && attempt) void makeOfficial(student, attempt);
                    }}
                  >
                    Make this attempt count
                  </Button>
                )}
              </div>
            </div>
            )}

            {theoryQuestions.length === 0 ? (
              <p className="text-body text-text-secondary">
                This assessment has no written questions, so there is nothing to type here — the objective
                answers were marked when it was submitted. Use{" "}
                <span className="font-semibold text-text-primary">Actions</span> on the student&apos;s
                row to correct the final score, make an attempt count, or publish.
              </p>
            ) : (
              <div className="space-y-4">
                {theoryQuestions.map((q) => {
                  const a = answerFor(q.id);
                  return (
                    <div key={q.id} className="rounded-lg border border-border px-3 py-3 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-body text-text-primary whitespace-pre-wrap">
                          {q.question_text}
                        </p>
                        <Badge variant="default">{q.marks} mark(s)</Badge>
                      </div>

                      <div className="rounded-md bg-clay px-3 py-2">
                        <p className="text-caption text-text-secondary">Student answer</p>
                        <p className="text-body text-text-primary whitespace-pre-wrap mt-1">
                          {a?.answer_text?.trim() ? a.answer_text : "(left blank)"}
                        </p>
                      </div>

                      {q.marking_rubric && (
                        <p className="text-caption text-text-secondary">
                          Rubric: {q.marking_rubric}
                        </p>
                      )}
                      {q.model_answer && (
                        <p className="text-caption text-text-secondary">
                          Model answer: {q.model_answer}
                        </p>
                      )}

                      <div className="flex flex-col gap-2 tablet:flex-row tablet:items-end">
                        <div className="w-full tablet:w-28">
                          <label className="text-caption font-semibold text-text-secondary">
                            Award
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={q.marks}
                            step={0.5}
                            value={awards[q.id] ?? ""}
                            onChange={(e) =>
                              setAwards((prev) => ({ ...prev, [q.id]: e.target.value }))
                            }
                            className="w-full mt-1 px-3 py-2 border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                          />
                        </div>
                        <Button
                          variant="secondary"
                          className="w-full tablet:w-auto"
                          loading={savingId === q.id}
                          onClick={() => void award(q.id)}
                        >
                          Save mark
                        </Button>
                        {a?.awarded_marks !== null && a?.awarded_marks !== undefined && (
                          <span className="text-caption text-text-secondary tablet:pb-2">
                            recorded: {a.awarded_marks}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Publishing one reviewed result — the act this whole screen exists for. */}
      <ConfirmDialog
        open={confirmPublishStudent !== null}
        title={
          confirmPublishStudent?.published ? "Resend this score to Marks?" : "Send this score to Marks?"
        }
        message={
          confirmPublishStudent
            ? (() => {
                const a = standingAttempt(confirmPublishStudent);
                const score =
                  a && a.total_score !== null ? `${a.total_score}/${a.max_score}` : "the reviewed result";
                return (
                  `${confirmPublishStudent.name}: ${score} will be sent to this subject's column in ` +
                  "Marks and appear on the report card. " +
                  (confirmPublishStudent.published
                    ? `This replaces the score of ${confirmPublishStudent.published.score} already in Marks, and the change is logged.`
                    : "Nothing is written until you confirm.")
                );
              })()
            : ""
        }
        confirmLabel={confirmPublishStudent?.published ? "Resend" : "Send"}
        cancelLabel="Cancel"
        variant="warning"
        loading={publishingId !== null}
        onConfirm={() => {
          if (confirmPublishStudent) void publishStudent(confirmPublishStudent);
        }}
        onCancel={() => setConfirmPublishStudent(null)}
      />

      {/* One Actions menu per student — the phone-friendly way in. */}
      <Modal
        isOpen={actionsFor !== null}
        onClose={() => setActionsFor(null)}
        title={actionsFor ? actionsFor.name : "Actions"}
        size="md"
        footer={
          <div className="flex justify-end">
            <Button variant="ghost" onClick={() => setActionsFor(null)}>
              Close
            </Button>
          </div>
        }
      >
        {actionsFor &&
          (() => {
            const s = actionsFor;
            const a = standingAttempt(s);
            const marked = Boolean(a && a.status === "marked" && a.pending_theory === 0);
            return (
              <div className="space-y-2">
                {a && (
                  <Button
                    variant="secondary"
                    className="w-full min-h-[46px] justify-start"
                    onClick={() => {
                      setActionsFor(null);
                      void openAttempt(s, a);
                    }}
                  >
                    Open answers{marked ? "" : " to mark"}
                  </Button>
                )}

                {marked && a && (
                  <Button
                    variant="secondary"
                    className="w-full min-h-[46px] justify-start"
                    onClick={() => openCorrection(s, a)}
                  >
                    Correct final score
                  </Button>
                )}

                {marked && s.official_attempt_id && (
                  <Button
                    variant="primary"
                    className="w-full min-h-[46px] justify-start"
                    onClick={() => {
                      setActionsFor(null);
                      setConfirmPublishStudent(s);
                    }}
                  >
                    {s.published ? "Resend to Marks" : "Send to Marks"}
                  </Button>
                )}

                <Button
                  variant="secondary"
                  className="w-full min-h-[46px] justify-start"
                  onClick={() => {
                    setActionsFor(null);
                    setManageOpen(true);
                  }}
                >
                  Manage attempts (give a retake)
                </Button>
              </div>
            );
          })()}
      </Modal>

      {/* Correcting the final total — its own small dialog. */}
      <Modal
        isOpen={correctTarget !== null}
        onClose={() => {
          if (!savingCorrect) setCorrectTarget(null);
        }}
        title={correctTarget ? `Correct final score — ${correctTarget.student.name}` : ""}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={savingCorrect}
              onClick={() => setCorrectTarget(null)}
            >
              Cancel
            </Button>
            <Button variant="primary" loading={savingCorrect} onClick={() => void saveCorrection()}>
              Save
            </Button>
          </div>
        }
      >
        {correctTarget && (
          <div className="space-y-4">
            <p className="text-small text-text-secondary">
              Current total:{" "}
              <span className="font-mono text-text-primary">
                {correctTarget.attempt.total_score}/{correctTarget.attempt.max_score}
              </span>
              . The answers stay as they are — only the total changes, and the reason is recorded.
            </p>
            <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
              <div>
                <label className="text-caption font-semibold text-text-secondary">New total</label>
                <input
                  type="number"
                  min={0}
                  max={correctTarget.attempt.max_score ?? undefined}
                  step={0.5}
                  value={correctValue}
                  onChange={(e) => setCorrectValue(e.target.value)}
                  className="w-full mt-1 px-3 py-2 border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                />
              </div>
              <div>
                <label className="text-caption font-semibold text-text-secondary">Reason</label>
                <input
                  type="text"
                  value={correctReason}
                  onChange={(e) => setCorrectReason(e.target.value)}
                  placeholder="e.g. +5 moderation"
                  className="w-full mt-1 px-3 py-2 border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                />
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ManageAttemptsModal
        assessmentId={assessmentId ?? ""}
        isOpen={manageOpen}
        onClose={() => setManageOpen(false)}
        onChanged={() => void load()}
      />
    </div>
  );
}
