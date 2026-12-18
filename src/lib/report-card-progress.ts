/**
 * How far a class's report cards have been filled in.
 *
 * One rule, used by the class list and the class review page, so the two can
 * never disagree:
 *
 * - Academic: score cells entered ÷ (students × class subjects × components).
 * - Developmental: indicators rated ÷ (students × indicators on the class's
 *   current template).
 *
 * A cell only counts when it belongs to a current student, subject, component
 * or indicator — leftovers from a removed subject or a switched template would
 * otherwise inflate the figure.
 */

export type Progress = {
  filled: number;
  expected: number;
  /** 0–100, or null when there is nothing to fill in (no students or no subjects). */
  percent: number | null;
};

function toProgress(filled: number, expected: number): Progress {
  if (expected <= 0) return { filled: 0, expected: 0, percent: null };
  if (filled <= 0) return { filled: 0, expected, percent: 0 };
  if (filled >= expected) return { filled: expected, expected, percent: 100 };
  // Never round a started class down to 0% or an unfinished one up to 100%.
  const percent = Math.min(99, Math.max(1, Math.round((filled / expected) * 100)));
  return { filled, expected, percent };
}

function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  return true;
}

export function academicProgress(input: {
  studentIds: Iterable<string>;
  subjectIds: Iterable<string>;
  componentIds: Iterable<string>;
  scores: Iterable<{ student_id: string; subject_id: string; component_id: string; score: unknown }>;
}): Progress {
  const students = new Set(input.studentIds);
  const subjects = new Set(input.subjectIds);
  const components = new Set(input.componentIds);
  const expected = students.size * subjects.size * components.size;

  const seen = new Set<string>();
  for (const row of input.scores) {
    if (!hasValue(row.score)) continue;
    if (!students.has(row.student_id) || !subjects.has(row.subject_id) || !components.has(row.component_id)) continue;
    seen.add(`${row.student_id}|${row.subject_id}|${row.component_id}`);
  }
  return toProgress(seen.size, expected);
}

export function developmentalProgress(input: {
  studentIds: Iterable<string>;
  statementIds: Iterable<string>;
  ratings: Iterable<{ student_id: string; statement_id: string; rating_option_id: unknown }>;
}): Progress {
  const students = new Set(input.studentIds);
  const statements = new Set(input.statementIds);
  const expected = students.size * statements.size;

  const seen = new Set<string>();
  for (const row of input.ratings) {
    if (!hasValue(row.rating_option_id)) continue;
    if (!students.has(row.student_id) || !statements.has(row.statement_id)) continue;
    seen.add(`${row.student_id}|${row.statement_id}`);
  }
  return toProgress(seen.size, expected);
}

/**
 * The status to show. The database only knows "draft" for a class the teacher
 * has not submitted; whether that is "Not Started" or "In Progress" comes from
 * the progress, nothing else.
 */
export function displayStatus(status: string | null | undefined, progress: Progress): string {
  const raw = status || "draft";
  if (raw === "draft" || raw === "not_started") {
    return (progress.percent ?? 0) > 0 ? "draft" : "not_started";
  }
  return raw;
}
