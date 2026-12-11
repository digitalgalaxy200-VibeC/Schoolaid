import { describe, expect, it } from "vitest";
import { bandForScore, gradeForScore, remarkForScore } from "@/lib/grading";
import { studentSummary } from "@/app/teacher/report-card/lib";

const bands = [
  { grade: "A", minimum_score: 70, maximum_score: 100, remark: "Excellent" },
  { grade: "B", minimum_score: 60, maximum_score: 69, remark: "Very Good" },
  { grade: "C", minimum_score: 50, maximum_score: 59, remark: "Good" },
  { grade: "D", minimum_score: 40, maximum_score: 49, remark: "Fair" },
  { grade: "F", minimum_score: 0, maximum_score: 39, remark: "Fail" },
];

describe("bandForScore", () => {
  it("grades a whole number exactly as before", () => {
    expect(gradeForScore(77.4, bands)).toBe("A");
    expect(gradeForScore(63.3, bands)).toBe("B");
    expect(gradeForScore(41, bands)).toBe("D");
  });

  it("grades a decimal average that falls between two bands", () => {
    // 59.5 is between 50–59 and 60–69; the inclusive test found neither and
    // printed N/A. It belongs to the band whose floor it clears.
    expect(gradeForScore(59.5, bands)).toBe("C");
    expect(gradeForScore(69.9, bands)).toBe("B");
    expect(gradeForScore(49.9, bands)).toBe("D");
  });

  it("takes the boundary value", () => {
    expect(gradeForScore(60, bands)).toBe("B");
    expect(gradeForScore(50, bands)).toBe("C");
    expect(gradeForScore(100, bands)).toBe("A");
    expect(gradeForScore(0, bands)).toBe("F");
  });

  it("does not care what order the bands arrive in", () => {
    const shuffled = [...bands].sort(() => 0.5 - Math.random());
    expect(gradeForScore(59.5, shuffled)).toBe("C");
    expect(gradeForScore(85, shuffled)).toBe("A");
  });

  it("closes a gap the school left between bands", () => {
    const withGap = [
      { grade: "A", minimum_score: 70, maximum_score: 100 },
      { grade: "C", minimum_score: 50, maximum_score: 59 },
      { grade: "F", minimum_score: 0, maximum_score: 39 },
    ];
    expect(gradeForScore(65, withGap)).toBe("C");
  });

  it("returns null below every configured minimum", () => {
    const highOnly = [{ grade: "A", minimum_score: 70, maximum_score: 100 }];
    expect(bandForScore(55, highOnly)).toBeNull();
    expect(gradeForScore(55, highOnly)).toBe("N/A");
  });

  it("accepts the numeric strings Supabase returns", () => {
    const asStrings = [
      { grade: "A", minimum_score: "70", maximum_score: "100" },
      { grade: "C", minimum_score: "50", maximum_score: "59" },
    ];
    expect(gradeForScore(59.5, asStrings)).toBe("C");
  });

  it("survives an empty or nonsense score", () => {
    expect(bandForScore(50, [])).toBeNull();
    expect(bandForScore(Number.NaN, bands)).toBeNull();
  });

  it("returns the band's own remark", () => {
    expect(remarkForScore(59.5, bands)).toBe("Good");
    expect(remarkForScore(55, [])).toBe("");
  });
});

describe("studentSummary — a child with no marks", () => {
  const subjects = [
    { id: "s1", name: "Numeracy" },
    { id: "s2", name: "Literacy" },
  ];

  it("gives no grade to a row of dashes, rather than an F", () => {
    const summary = studentSummary([], subjects, "st1", 100, bands);
    expect(summary.offeredCount).toBe(0);
    expect(summary.grade).toBe("");
    expect(summary.totals.every((t) => t.total === null)).toBe(true);
  });

  it("grades on the subjects that were actually sat", () => {
    const scores = [
      { student_id: "st1", subject_id: "s1", component_id: "c1", score: 77 },
    ];
    const summary = studentSummary(scores, subjects, "st1", 100, bands);
    expect(summary.offeredCount).toBe(1);
    expect(summary.grade).toBe("A");
  });

  it("averages only the subjects with marks", () => {
    const scores = [
      { student_id: "st1", subject_id: "s1", component_id: "c1", score: 59.5 },
      { student_id: "st1", subject_id: "s2", component_id: "c1", score: 70 },
    ];
    const summary = studentSummary(scores, subjects, "st1", 100, bands);
    // (59.5 + 70) / 2 = 64.75 → B by lower bound.
    expect(summary.average).toBeCloseTo(64.75, 2);
    expect(summary.grade).toBe("B");
  });
});
