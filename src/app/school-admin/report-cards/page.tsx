"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Send, Undo2 } from "lucide-react";
import { ActionsMenu, Badge, Button, Card } from "@/components/ui";
import { ReviewDetail } from "./ReviewDetail";
import { DevelopmentalReviewDetail } from "./DevelopmentalReviewDetail";
import { formatDateTime } from "@/lib/dates";
import { eligibleForBulk, summariseBulkResults, type BulkAction } from "@/lib/report-card-bulk";
import type { Progress } from "@/lib/report-card-progress";
import { ProgressMeter } from "./ProgressMeter";

type ClassRow = {
  id: string; name: string; grade: string; formTeacher: string; studentCount: number;
  status: string; submittedAt: string | null; submittedBy: string | null; reviewedAt: string | null;
  format?: "academic" | "developmental";
  returnReason?: string | null;
  progress?: Progress;
};

const STATUS_BADGE: Record<string, { variant: "draft" | "warning" | "success" | "info" | "error"; label: string }> = {
  not_started: { variant: "draft", label: "Not Started" },
  draft: { variant: "warning", label: "In Progress" },
  pending_approval: { variant: "info", label: "Submitted" },
  approved: { variant: "success", label: "Approved" },
  published: { variant: "success", label: "Published" },
  retracted: { variant: "warning", label: "Retracted" },
  returned: { variant: "error", label: "Returned" },
};

/** Which statuses each action accepts. The server enforces the same rules. */
function eligibleFor(cls: ClassRow, action: BulkAction): boolean {
  return eligibleForBulk(cls, action);
}

/** Present-tense label shown while a bulk action is running. */
const BULK_VERB: Record<BulkAction, string> = {
  approve: "Approving",
  publish: "Publishing",
  return: "Returning",
};

export default function ReportCardReviewPage() {
  const [loading, setLoading] = useState(true);
  const [activeTerm, setActiveTerm] = useState<{ id: string; name: string; session_name: string } | null>(null);
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Bulk selection
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<"return" | null>(null);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAction, setBulkAction] = useState<BulkAction | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const loadList = useCallback(() => {
    setLoading(true);
    fetch("/api/school-admin/report-card-review")
      .then((r) => r.json())
      .then((d) => { setActiveTerm(d.activeTerm || null); setClasses(d.classes || []); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadList(); }, [loadList]);

  const openClass = async (id: string) => {
    setSelected(id);
    setDetailLoading(true);
    const res = await fetch(`/api/school-admin/report-card-review/${id}`);
    const d = await res.json();
    setDetail(res.ok ? d : null);
    setDetailLoading(false);
  };

  const closeDetail = () => { setSelected(null); setDetail(null); loadList(); };

  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chosen = useMemo(() => classes.filter((c) => checked.has(c.id)), [classes, checked]);
  const counts = useMemo(
    () => ({
      approve: chosen.filter((c) => eligibleFor(c, "approve")).length,
      publish: chosen.filter((c) => eligibleFor(c, "publish")).length,
      return: chosen.filter((c) => eligibleFor(c, "return")).length,
    }),
    [chosen],
  );

  /**
   * Run ONE action over the selected classes, one class at a time.
   *
   * Sequential requests, not one big batch, so the bar can count progress by
   * number ("Approving 3 of 9…") and so a single action is visibly in flight.
   * The `bulkBusy` guard makes a second action impossible while the first runs —
   * approve and publish must never race each other.
   */
  const runBulk = async (action: BulkAction) => {
    if (bulkBusy) return;
    const ids = chosen.filter((c) => eligibleFor(c, action)).map((c) => c.id);
    if (ids.length === 0) return;
    if (action === "return" && !bulkReason.trim()) return;

    setBulkBusy(true);
    setBulkAction(action);
    setBulkMessage(null);
    setBulkProgress({ done: 0, total: ids.length });

    type Result = { classId: string; className: string | null; ok: boolean; error?: string };
    const results: Result[] = [];

    try {
      for (let index = 0; index < ids.length; index += 1) {
        const res = await fetch("/api/school-admin/report-card-review/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            class_ids: [ids[index]],
            action,
            ...(action === "return" ? { return_reason: bulkReason.trim() } : {}),
          }),
        });
        const body = await res.json().catch(() => ({}));
        const rows = (body.results ?? []) as Result[];

        if (rows.length > 0) {
          results.push(...rows);
        } else {
          results.push({
            classId: ids[index],
            className: null,
            ok: false,
            error: body.error || "The action could not be completed.",
          });
        }

        setBulkProgress({ done: index + 1, total: ids.length });
      }

      setBulkMessage(summariseBulkResults(action, results));
      setChecked(new Set());
      setBulkMode(null);
      setBulkReason("");
      loadList();
    } catch {
      // If some classes already went through, say so rather than implying
      // nothing happened.
      setBulkMessage(
        results.length > 0
          ? summariseBulkResults(action, results)
          : "The action could not be completed.",
      );
    } finally {
      setBulkBusy(false);
      setBulkAction(null);
      setBulkProgress(null);
    }
  };

  if (loading) return <p className="text-text-muted text-small py-8 text-center">Loading…</p>;

  if (!activeTerm)
    return (
      <Card variant="default" className="text-center py-10">
        <h2 className="text-h3 font-bold mb-2">Report Cards</h2>
        <p className="text-small text-error">No active academic term is configured.</p>
      </Card>
    );

  if (selected) {
    if (detailLoading) return <p className="text-text-muted text-small py-8 text-center">Loading…</p>;
    if (!detail) return <p className="text-error text-small py-8 text-center">Failed to load this class.</p>;
    if (detail.kind === "developmental") {
      return <DevelopmentalReviewDetail detail={detail} onDone={closeDetail} />;
    }
    return <ReviewDetail detail={detail} onDone={closeDetail} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
        <div>
          <h1 className="text-h2 font-bold">Report Cards</h1>
          <p className="text-small text-text-muted">{activeTerm.session_name} — {activeTerm.name} · Review and approve report cards submitted by Class Teachers.</p>
        </div>
        <div className="flex flex-col gap-2 tablet:flex-row">
          <Link
            href="/school-admin/report-cards/developmental"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg border border-border bg-surface text-small font-semibold text-primary hover:bg-bg"
          >
            Developmental report card
          </Link>
          <Link
            href="/school-admin/report-cards/designs"
            className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-lg border border-border bg-surface text-small font-semibold text-primary hover:bg-bg"
          >
            Report card designs
          </Link>
        </div>
      </div>

      {bulkMessage && (
        <div className="rounded-sm border border-border bg-surface px-4 py-2">
          <p className="text-small text-text-primary">{bulkMessage}</p>
        </div>
      )}

      {classes.length === 0 ? (
        <Card variant="default" className="text-center py-10">
          <p className="text-small text-text-muted">No classes with an assigned Class Teacher yet.</p>
        </Card>
      ) : (
        <>
          {/* Bulk bar — appears only once something is selected. */}
          <Card variant="default" className="p-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 mr-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={checked.size > 0 && checked.size === classes.length}
                  onChange={(e) =>
                    setChecked(e.target.checked ? new Set(classes.map((c) => c.id)) : new Set())
                  }
                  aria-label="Select every class"
                />
                <span className="text-small font-semibold">
                  {checked.size === 0 ? "Select all" : `${checked.size} selected`}
                </span>
              </label>

              {/* One control, one action. Approve and publish cannot run
                  together because the menu closes on select and the trigger is
                  disabled while a run is in flight. */}
              <ActionsMenu
                label={
                  bulkBusy && bulkProgress
                    ? `${BULK_VERB[bulkAction ?? "approve"]} ${bulkProgress.done} of ${bulkProgress.total}…`
                    : "Bulk actions"
                }
                ariaLabel="Bulk actions for the selected classes"
                disabled={
                  bulkBusy ||
                  checked.size === 0 ||
                  counts.approve + counts.publish + counts.return === 0
                }
                groups={[
                  {
                    items: [
                      {
                        key: "approve",
                        label: `Approve${counts.approve > 0 ? ` ${counts.approve} ${counts.approve === 1 ? "class" : "classes"}` : ""}`,
                        icon: <CheckCircle2 size={16} />,
                        onSelect: () => void runBulk("approve"),
                        disabled: counts.approve === 0 || bulkBusy,
                      },
                      {
                        key: "publish",
                        label: `Publish${counts.publish > 0 ? ` ${counts.publish} ${counts.publish === 1 ? "class" : "classes"}` : ""}`,
                        icon: <Send size={16} />,
                        onSelect: () => void runBulk("publish"),
                        disabled: counts.publish === 0 || bulkBusy,
                      },
                      {
                        key: "return",
                        label: `Return${counts.return > 0 ? ` ${counts.return} ${counts.return === 1 ? "class" : "classes"}` : ""}`,
                        icon: <Undo2 size={16} />,
                        tone: "danger" as const,
                        onSelect: () =>
                          setBulkMode((mode) => (mode === "return" ? null : "return")),
                        disabled: counts.return === 0 || bulkBusy,
                      },
                    ],
                  },
                ]}
              />

              {checked.size > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={bulkBusy}
                  onClick={() => { setChecked(new Set()); setBulkMode(null); setBulkReason(""); }}
                >
                  Clear
                </Button>
              )}
            </div>

            {/* Numeric progress for the action that is actually running. */}
            {bulkBusy && bulkProgress && (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-caption text-text-secondary" aria-live="polite">
                    {BULK_VERB[bulkAction ?? "approve"]} {bulkProgress.done} of {" "}
                    {bulkProgress.total} — please wait…
                  </p>
                  <p className="text-caption tabular-nums text-text-muted">
                    {bulkProgress.done}/{bulkProgress.total}
                  </p>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-200"
                    style={{
                      width: `${
                        bulkProgress.total > 0
                          ? Math.round((bulkProgress.done / bulkProgress.total) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {bulkMode === "return" && (
              <div className="mt-2 space-y-2">
                <textarea
                  rows={2}
                  value={bulkReason}
                  onChange={(e) => setBulkReason(e.target.value)}
                  placeholder="Explain what the teachers need to fix — the same reason is sent to every selected class."
                  className="w-full rounded-sm border border-border bg-surface px-3 py-2 text-small"
                  disabled={bulkBusy}
                />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setBulkMode(null)} disabled={bulkBusy}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => void runBulk("return")}
                    loading={bulkBusy && bulkAction === "return"}
                    disabled={!bulkReason.trim() || bulkBusy}
                  >
                    Return {counts.return} {counts.return === 1 ? "class" : "classes"}
                  </Button>
                </div>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 tablet:grid-cols-2 gap-3">
            {classes.map((c) => {
              const b = STATUS_BADGE[c.status] || STATUS_BADGE.not_started;
              const isChecked = checked.has(c.id);
              return (
                <div
                  key={c.id}
                  className={`border rounded-sm bg-surface p-4 flex items-start gap-3 transition-colors ${
                    isChecked ? "border-primary" : "border-border"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0"
                    checked={isChecked}
                    onChange={() => toggle(c.id)}
                    aria-label={`Select ${c.name}`}
                  />
                  <button
                    onClick={() => openClass(c.id)}
                    className="flex-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{c.name}</span>
                      <Badge variant={b.variant}>{b.label}</Badge>
                    </div>
                    <p className="text-caption text-text-muted mt-1">
                      {[c.grade, `${c.studentCount} ${c.studentCount === 1 ? "student" : "students"}`, `Form Teacher: ${c.formTeacher}`]
                        .filter(Boolean)
                        .join(" · ")}
                      {c.format === "developmental" ? " · Early Years (developmental)" : ""}
                    </p>
                    {c.submittedAt && (
                      <p className="text-caption text-text-muted mt-1">
                        Submitted by {c.submittedBy || "the class teacher"} on {formatDateTime(c.submittedAt)}
                      </p>
                    )}
                    <ProgressMeter
                      className="mt-2"
                      progress={c.progress}
                      unit={c.format === "developmental" ? "indicators" : "scores"}
                    />
                    {c.returnReason && (
                      <p className="text-caption text-warning mt-1">Returned: {c.returnReason}</p>
                    )}
                    <p className="text-caption text-primary mt-2 font-medium">Click to review →</p>
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
