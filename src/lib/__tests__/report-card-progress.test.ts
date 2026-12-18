import { describe, expect, it } from "vitest";
import { academicProgress, developmentalProgress, displayStatus } from "../report-card-progress";

const score = (student_id: string, subject_id: string, component_id: string, value: unknown = 10) => ({
  student_id, subject_id, component_id, score: value,
});

describe("academicProgress", () => {
  it("counts entered cells against students × subjects × components", () => {
    const p = academicProgress({
      studentIds: ["s1", "s2"],
      subjectIds: ["math", "eng"],
      componentIds: ["ca", "exam"],
      scores: [score("s1", "math", "ca"), score("s1", "math", "exam")],
    });
    expect(p).toEqual({ filled: 2, expected: 8, percent: 25 });
  });

  it("ignores blank scores, duplicates and cells outside the class", () => {
    const p = academicProgress({
      studentIds: ["s1"],
      subjectIds: ["math"],
      componentIds: ["ca", "exam"],
      scores: [
        score("s1", "math", "ca"),
        score("s1", "math", "ca"),
        score("s1", "math", "exam", null),
        score("s1", "removed-subject", "ca"),
        score("other-class-student", "math", "ca"),
      ],
    });
    expect(p.filled).toBe(1);
    expect(p.percent).toBe(50);
  });

  it("counts a score of zero as entered", () => {
    const p = academicProgress({ studentIds: ["s1"], subjectIds: ["m"], componentIds: ["c"], scores: [score("s1", "m", "c", 0)] });
    expect(p.percent).toBe(100);
  });

  it("never shows 0% once started or 100% before finishing", () => {
    const ids = Array.from({ length: 300 }, (_, i) => `c${i}`);
    const one = academicProgress({ studentIds: ["s"], subjectIds: ["m"], componentIds: ids, scores: [score("s", "m", "c0")] });
    expect(one.percent).toBe(1);
    const almost = academicProgress({
      studentIds: ["s"], subjectIds: ["m"], componentIds: ids,
      scores: ids.slice(1).map((c) => score("s", "m", c)),
    });
    expect(almost.percent).toBe(99);
  });

  it("returns null when there is nothing to fill in", () => {
    expect(academicProgress({ studentIds: [], subjectIds: ["m"], componentIds: ["c"], scores: [] }).percent).toBeNull();
  });
});

describe("developmentalProgress", () => {
  it("counts rated indicators on the current template only", () => {
    const p = developmentalProgress({
      studentIds: ["s1", "s2"],
      statementIds: ["a", "b"],
      ratings: [
        { student_id: "s1", statement_id: "a", rating_option_id: "r" },
        { student_id: "s1", statement_id: "old", rating_option_id: "r" },
        { student_id: "s2", statement_id: "b", rating_option_id: null },
      ],
    });
    expect(p).toEqual({ filled: 1, expected: 4, percent: 25 });
  });
});

describe("displayStatus", () => {
  const started = { filled: 1, expected: 4, percent: 25 };
  const empty = { filled: 0, expected: 4, percent: 0 };
  it("splits draft into Not Started / In Progress by progress alone", () => {
    expect(displayStatus("draft", empty)).toBe("not_started");
    expect(displayStatus(undefined, empty)).toBe("not_started");
    expect(displayStatus("draft", started)).toBe("draft");
    expect(displayStatus(null, started)).toBe("draft");
  });
  it("leaves the review states alone", () => {
    expect(displayStatus("pending_approval", empty)).toBe("pending_approval");
    expect(displayStatus("published", started)).toBe("published");
  });
});
