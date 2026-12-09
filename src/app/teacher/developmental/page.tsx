"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, toast } from "@/components/ui";
import { completion, type Category, type RatingOption } from "@/lib/developmental/types";

/**
 * The teacher's tick sheet for one class.
 *
 * One student at a time, every statement on screen, a single column each. A tick
 * saves immediately — there is no "Save" button to forget — and the per-student
 * percentage is counted from the same statements the card prints.
 *
 * Mobile is the target: rows are stacked, the rating control is a four-way radio
 * strip sized for a thumb, and nothing scrolls sideways.
 */

type Student = {
  student_id: string;
  name: string;
  ratings: Record<string, string>;
  completion: { rated: number; total: number; percent: number | null };
};

type Sheet = {
  class: { id: string; name: string };
  term: { id: string; name: string };
  template: { id: string; name: string; categories: Category[]; ratings: RatingOption[] };
  students: Student[];
};

export default function DevelopmentalEntryPage() {
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/teacher/developmental")
      .then((r) => r.json())
      .then((d) => {
        setClasses(d.classes ?? []);
        setClassId(d.classes?.[0]?.id ?? "");
        if (!d.classes?.length) setLoading(false);
      })
      .catch(() => {
        setError("Could not load your classes.");
        setLoading(false);
      });
  }, []);

  const loadSheet = useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/developmental/${id}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || "Could not load this class.");
        setSheet(null);
        return;
      }
      setSheet(body as Sheet);
      setSelectedId((current) =>
        body.students?.some((s: Student) => s.student_id === current)
          ? current
          : (body.students?.[0]?.student_id ?? null),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (classId) void loadSheet(classId);
  }, [classId, loadSheet]);

  const selected = useMemo(
    () => sheet?.students.find((s) => s.student_id === selectedId) ?? null,
    [sheet, selectedId],
  );

  const tick = async (statementId: string, optionId: string) => {
    if (!sheet || !selected) return;

    const nextValues = { ...selected.ratings, [statementId]: optionId };

    // Update locally first: a tick must appear under the thumb, not after a round trip.
    setSheet((current) =>
      current
        ? {
            ...current,
            students: current.students.map((s) =>
              s.student_id === selected.student_id
                ? {
                    ...s,
                    ratings: nextValues,
                    completion: completion(current.template.categories, nextValues),
                  }
                : s,
            ),
          }
        : current,
    );

    setSaving(true);
    try {
      const res = await fetch(`/api/teacher/developmental/${sheet.class.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          student_id: selected.student_id,
          term_id: sheet.term.id,
          values: Object.entries(nextValues).map(([statement_id, rating_option_id]) => ({
            statement_id,
            rating_option_id,
          })),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || "That tick was not saved");
        await loadSheet(sheet.class.id);
      }
    } catch {
      toast.error("Could not reach the server");
      await loadSheet(sheet.class.id);
    } finally {
      setSaving(false);
    }
  };

  if (loading && !sheet) {
    return <div className="p-4 tablet:p-8 text-small text-text-secondary">Loading…</div>;
  }

  if (classes.length === 0) {
    return (
      <div className="p-4 tablet:p-8">
        <Card variant="default" className="space-y-2">
          <h1 className="text-h3 font-bold text-text-primary">Developmental assessment</h1>
          <p className="text-body text-text-secondary">
            No class of yours uses a developmental report card yet. Ask your school administrator to
            assign one.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 tablet:p-8 space-y-4">
      <div>
        <h1 className="text-h1 font-bold text-text-primary">Developmental assessment</h1>
        <p className="text-body text-text-secondary mt-1">
          {sheet ? `${sheet.template.name} · ${sheet.term.name}` : "Choose a class."}
        </p>
      </div>

      {classes.length > 1 && (
        <select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          className="w-full tablet:w-auto px-3 h-11 border border-border rounded-lg bg-surface text-body"
        >
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}

      {error && (
        <div className="rounded-lg border border-error bg-error-bg px-4 py-3 text-small text-error">
          {error}
        </div>
      )}

      {sheet && (
        <div className="grid grid-cols-1 tablet:grid-cols-[260px_minmax(0,1fr)] gap-4">
          <Card variant="default" className="space-y-1 p-2">
            {sheet.students.map((s) => {
              const active = s.student_id === selectedId;
              return (
                <button
                  key={s.student_id}
                  type="button"
                  onClick={() => setSelectedId(s.student_id)}
                  className={`w-full text-left px-3 py-2.5 min-h-[48px] rounded-lg transition-colors ${
                    active ? "bg-primary-light text-primary" : "text-text-secondary hover:bg-bg"
                  }`}
                >
                  <span className="block text-body font-semibold truncate">{s.name}</span>
                  <span className="block text-caption text-text-muted">
                    {s.completion.rated}/{s.completion.total} rated
                    {s.completion.percent === 100 ? " · complete" : ""}
                  </span>
                </button>
              );
            })}
            {sheet.students.length === 0 && (
              <p className="text-small text-text-secondary p-3">No students in this class.</p>
            )}
          </Card>

          <div className="space-y-3">
            {sheet.template.categories.map((category) => (
              <Card key={category.id} variant="default" className="space-y-3">
                <h2 className="text-h3 font-semibold text-text-primary uppercase tracking-wide">
                  {category.name}
                </h2>
                {category.statements.map((statement) => (
                  <div key={statement.id} className="rounded-lg border border-border p-3">
                    <p className="text-body text-text-primary mb-2">{statement.text}</p>
                    <div
                      className="grid grid-cols-2 tablet:grid-cols-4 gap-2"
                      role="radiogroup"
                      aria-label={statement.text}
                    >
                      {sheet.template.ratings.map((option) => {
                        const checked = selected?.ratings[statement.id as string] === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            disabled={saving}
                            onClick={(e) => {
                              e.currentTarget.blur();
                              void tick(statement.id as string, option.id as string);
                            }}
                            className={`min-h-[44px] rounded-lg border px-2 text-small font-semibold transition-colors ${
                              checked
                                ? "border-primary bg-primary text-white"
                                : "border-border bg-surface text-text-secondary hover:bg-bg"
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </Card>
            ))}

            {selected && (
              <p className="text-caption text-text-muted" aria-live="polite">
                {selected.completion.rated} of {selected.completion.total} statements rated
                {selected.completion.percent !== null ? ` — ${selected.completion.percent}%` : ""}
                {saving ? " · saving…" : ""}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
