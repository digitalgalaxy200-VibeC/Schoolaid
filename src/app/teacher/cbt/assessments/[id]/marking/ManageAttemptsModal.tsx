"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal, toast } from "@/components/ui";

/**
 * Manage Student Attempts (CBT Stage 1).
 *
 * The paper's `max_attempts` applies to the whole class. This panel is the one
 * place where a teacher adds attempts for ONE student, without touching the
 * class's limit and without reopening the paper for everyone.
 *
 * Everything here is additive at the database level: a grant never edits an
 * attempt, a result or a mark. A mistaken grant is reversed with a reason and
 * stays in the history.
 *
 * Mobile-first: every action is a visible, touch-sized button — nothing is
 * hidden behind hover.
 */

type OverviewAttempt = {
  id: string;
  attempt_number: number;
  status: string;
  submitted_at: string | null;
  total_score: number | null;
  max_score: number | null;
  percentage: number | null;
  is_official: boolean;
};

type OverviewGrant = {
  id: string;
  additional_attempts: number;
  reversed_attempts: number;
  reason: string | null;
  granted_by: string | null;
  created_at: string;
  reversed_at: string | null;
  reversal_reason: string | null;
};

type OverviewStudent = {
  student_id: string;
  name: string;
  attempts_used: number;
  max_attempts: number;
  granted: number;
  allowance: number;
  remaining: number;
  status: "not_started" | "in_progress" | "attempts_remaining" | "completed";
  attempts: OverviewAttempt[];
  grants: OverviewGrant[];
};

type Overview = {
  assessment: {
    id: string;
    title: string;
    class_id: string;
    status: string;
    max_attempts: number;
  };
  students: OverviewStudent[];
  summary: {
    class_size: number;
    students_with_grants: number;
    total_granted_attempts: number;
  };
};

const STATUS_BADGE: Record<
  OverviewStudent["status"],
  { label: string; variant: "default" | "info" | "success" | "warning" }
> = {
  not_started: { label: "Not started", variant: "default" },
  in_progress: { label: "Attempt in progress", variant: "info" },
  attempts_remaining: { label: "Attempts left", variant: "success" },
  completed: { label: "Used every attempt", variant: "warning" },
};

function formatDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
}

export function ManageAttemptsModal({
  assessmentId,
  isOpen,
  onClose,
  onChanged,
}: {
  assessmentId: string;
  isOpen: boolean;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [grantCounts, setGrantCounts] = useState<Record<string, string>>({});
  const [grantReasons, setGrantReasons] = useState<Record<string, string>>({});
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);

  const [correctingGrantId, setCorrectingGrantId] = useState<string | null>(null);
  const [correctCount, setCorrectCount] = useState("1");
  const [correctReason, setCorrectReason] = useState("");
  const [savingGrantId, setSavingGrantId] = useState<string | null>(null);

  const [activating, setActivating] = useState(false);

  const load = useCallback(async () => {
    if (!assessmentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/attempts/overview`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || `Could not load student attempts (HTTP ${res.status})`);
        return;
      }
      setOverview(body as Overview);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    if (!isOpen) return;
    // Deferred one microtask so the effect does not synchronously set state
    // (`load` flips the loading flag first). Same pattern as the marking page.
    void Promise.resolve().then(load);
  }, [isOpen, load]);

  const grant = async (student: OverviewStudent) => {
    const raw = grantCounts[student.student_id] ?? "1";
    const amount = Number(raw);
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
      toast.error("Enter between 1 and 50 additional attempts");
      return;
    }

    setSavingStudentId(student.student_id);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/attempts/grants`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          student_id: student.student_id,
          additional_attempts: amount,
          reason: (grantReasons[student.student_id] ?? "").trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not grant the retake");
        return;
      }
      toast.success(
        `${student.name} can now use ${body.allowance} attempt(s) on this assessment`,
      );
      setGrantCounts((c) => ({ ...c, [student.student_id]: "1" }));
      setGrantReasons((r) => ({ ...r, [student.student_id]: "" }));
      await load();
      onChanged?.();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setSavingStudentId(null);
    }
  };

  const correct = async (student: OverviewStudent, grantId: string) => {
    const amount = Number(correctCount);
    if (!Number.isInteger(amount) || amount < 1) {
      toast.error("Enter how many unused attempts to reverse");
      return;
    }
    if (correctReason.trim().length < 5) {
      toast.error("Add a short reason — every correction needs one on record");
      return;
    }

    setSavingGrantId(grantId);
    try {
      const res = await fetch(
        `/api/cbt/assessments/${assessmentId}/attempts/grants/${grantId}/correct`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reverse_attempts: amount, reason: correctReason.trim() }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not correct that grant");
        return;
      }
      toast.success(`Corrected — ${student.name} now has ${body.allowance} attempt(s)`);
      setCorrectingGrantId(null);
      setCorrectCount("1");
      setCorrectReason("");
      await load();
      onChanged?.();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setSavingGrantId(null);
    }
  };

  /**
   * A grant while the paper is unavailable is saved and permanent — but the
   * student cannot start until the paper is available again. Decision 3 is that
   * the paper is reopened for the class, never bypassed per student.
   */
  const makeAvailable = async () => {
    setActivating(true);
    try {
      const res = await fetch(`/api/cbt/assessments/${assessmentId}/publish`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const problems = Array.isArray(body.problems) ? body.problems.join("; ") : null;
        toast.error(problems || body.error || "Could not make the assessment available");
        return;
      }
      toast.success("This assessment is available to students again");
      await load();
      onChanged?.();
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setActivating(false);
    }
  };

  const unpublished = overview !== null && overview.assessment.status !== "published";

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={overview ? `Manage attempts — ${overview.assessment.title}` : "Manage attempts"}
      size="lg"
      footer={
        <div className="flex w-full justify-end">
          <Button variant="ghost" onClick={onClose} className="w-full tablet:w-auto min-h-[44px]">
            Close
          </Button>
        </div>
      }
    >
      {loading && <p className="text-body text-text-secondary">Loading students…</p>}

      {!loading && error && (
        <div className="space-y-3">
          <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-body text-error">
            {error}
          </div>
          <Button variant="secondary" onClick={() => void load()} className="w-full tablet:w-auto">
            Try again
          </Button>
        </div>
      )}

      {!loading && !error && overview && (
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-clay px-4 py-3 space-y-1">
            <p className="text-body text-text-primary">
              Everyone in this class gets{" "}
              <span className="font-semibold">{overview.assessment.max_attempts}</span>{" "}
              attempt(s). A grant below adds extra attempts for that student only.
            </p>
            <p className="text-caption text-text-secondary">
              {overview.summary.class_size} student(s) ·{" "}
              {overview.summary.students_with_grants} with retakes ·{" "}
              {overview.summary.total_granted_attempts} extra attempt(s) granted
            </p>
          </div>

          {unpublished && (
            <div className="rounded-lg border border-warning bg-warning-bg px-4 py-3 space-y-3">
              <p className="text-body text-text-primary">
                This assessment is <span className="font-semibold">not available</span> to students
                right now. Any grant below is saved, but the student cannot start until the
                assessment is available again — and reopening applies to the whole class.
              </p>
              <Button
                variant="primary"
                loading={activating}
                onClick={() => void makeAvailable()}
                className="w-full tablet:w-auto min-h-[44px]"
              >
                Make available to students again
              </Button>
            </div>
          )}

          <div className="space-y-3">
            {overview.students.map((student) => {
              const badge = STATUS_BADGE[student.status];
              const expanded = expandedId === student.student_id;
              return (
                <div
                  key={student.student_id}
                  className="rounded-lg border border-border bg-surface overflow-hidden"
                >
                  <div className="px-4 py-3 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-body font-semibold text-text-primary truncate">
                          {student.name}
                        </p>
                        <p className="text-caption text-text-secondary">
                          Used {student.attempts_used} of {student.allowance}
                          {student.granted > 0
                            ? ` (${student.max_attempts} + ${student.granted} granted)`
                            : ""}
                        </p>
                      </div>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>

                    <Button
                      variant="secondary"
                      onClick={() => setExpandedId(expanded ? null : student.student_id)}
                      className="w-full min-h-[44px]"
                    >
                      {expanded ? "Hide details" : "Manage attempts & history"}
                    </Button>
                  </div>

                  {expanded && (
                    <div className="border-t border-border bg-clay px-4 py-4 space-y-4">
                      {/* Attempt history */}
                      <div className="space-y-2">
                        <p className="text-caption font-semibold text-text-primary">
                          Attempt history
                        </p>
                        {student.attempts.length === 0 ? (
                          <p className="text-caption text-text-disabled">
                            No attempts yet.
                          </p>
                        ) : (
                          <ul className="space-y-1">
                            {student.attempts.map((a) => (
                              <li
                                key={a.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2"
                              >
                                <span className="text-small text-text-primary">
                                  Take {a.attempt_number}
                                  {a.is_official ? " ★" : ""}
                                </span>
                                <span className="text-caption text-text-secondary">
                                  {a.status === "invalidated" ? "invalidated" : a.status}
                                  {a.total_score !== null
                                    ? ` · ${a.total_score}${a.max_score !== null ? `/${a.max_score}` : ""}`
                                    : ""}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Grant history */}
                      <div className="space-y-2">
                        <p className="text-caption font-semibold text-text-primary">
                          Retakes granted
                        </p>
                        {student.grants.length === 0 ? (
                          <p className="text-caption text-text-disabled">
                            No retakes granted.
                          </p>
                        ) : (
                          <ul className="space-y-2">
                            {student.grants.map((g) => {
                              const remaining =
                                Math.max(0, g.additional_attempts) - Math.max(0, g.reversed_attempts);
                              return (
                                <li
                                  key={g.id}
                                  className="rounded-md bg-surface px-3 py-2 space-y-1"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-small text-text-primary">
                                      +{g.additional_attempts} attempt(s)
                                    </span>
                                    <span className="text-caption text-text-secondary">
                                      {formatDate(g.created_at)}
                                    </span>
                                  </div>
                                  {g.reason && (
                                    <p className="text-caption text-text-secondary">
                                      Reason: {g.reason}
                                    </p>
                                  )}
                                  {g.reversed_attempts > 0 && (
                                    <p className="text-caption text-warning">
                                      {g.reversed_attempts} reversed
                                      {g.reversal_reason ? ` — ${g.reversal_reason}` : ""}
                                      {g.reversed_at ? ` (${formatDate(g.reversed_at)})` : ""}
                                    </p>
                                  )}
                                  {remaining > 0 && (
                                    <div className="pt-1">
                                      {correctingGrantId === g.id ? (
                                        <div className="space-y-2">
                                          <div className="grid grid-cols-1 tablet:grid-cols-2 gap-2">
                                            <input
                                              type="number"
                                              min={1}
                                              max={remaining}
                                              value={correctCount}
                                              onChange={(e) => setCorrectCount(e.target.value)}
                                              aria-label={`Unused attempts to reverse for ${student.name}`}
                                              className="w-full px-3 py-2 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                                            />
                                            <input
                                              type="text"
                                              value={correctReason}
                                              onChange={(e) => setCorrectReason(e.target.value)}
                                              placeholder="Why is this being reversed?"
                                              aria-label={`Reason for reversing the grant for ${student.name}`}
                                              className="w-full px-3 py-2 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                                            />
                                          </div>
                                          <div className="flex flex-col tablet:flex-row gap-2">
                                            <Button
                                              variant="primary"
                                              loading={savingGrantId === g.id}
                                              onClick={() => void correct(student, g.id)}
                                              className="w-full tablet:w-auto min-h-[44px]"
                                            >
                                              Reverse {correctCount || "0"} attempt(s)
                                            </Button>
                                            <Button
                                              variant="ghost"
                                              onClick={() => {
                                                setCorrectingGrantId(null);
                                                setCorrectCount("1");
                                                setCorrectReason("");
                                              }}
                                              className="w-full tablet:w-auto min-h-[44px]"
                                            >
                                              Cancel
                                            </Button>
                                          </div>
                                        </div>
                                      ) : (
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          onClick={() => {
                                            setCorrectingGrantId(g.id);
                                            setCorrectCount("1");
                                            setCorrectReason("");
                                          }}
                                          className="min-h-[44px]"
                                        >
                                          Correct this grant
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      {/* Grant form */}
                      <div className="space-y-2">
                        <p className="text-caption font-semibold text-text-primary">
                          Grant extra attempts
                        </p>
                        <div className="grid grid-cols-1 tablet:grid-cols-2 gap-2">
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={grantCounts[student.student_id] ?? "1"}
                            onChange={(e) =>
                              setGrantCounts((c) => ({
                                ...c,
                                [student.student_id]: e.target.value,
                              }))
                            }
                            aria-label={`Additional attempts for ${student.name}`}
                            className="w-full px-3 py-2 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                          />
                          <input
                            type="text"
                            value={grantReasons[student.student_id] ?? ""}
                            onChange={(e) =>
                              setGrantReasons((r) => ({
                                ...r,
                                [student.student_id]: e.target.value,
                              }))
                            }
                            placeholder="Reason (optional)"
                            aria-label={`Reason for granting a retake to ${student.name}`}
                            className="w-full px-3 py-2 min-h-[44px] border border-border rounded-lg text-body bg-surface focus:outline-none focus:border-primary transition-colors"
                          />
                        </div>
                        <Button
                          variant="primary"
                          loading={savingStudentId === student.student_id}
                          onClick={() => void grant(student)}
                          className="w-full min-h-[44px]"
                        >
                          Grant {grantCounts[student.student_id] || "1"} more attempt(s)
                        </Button>
                        <p className="text-caption text-text-secondary">
                          {unpublished
                            ? `${student.name} can sit more attempts once this assessment is available to students again.`
                            : `${student.name} can start another attempt as soon as this is saved.`}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
