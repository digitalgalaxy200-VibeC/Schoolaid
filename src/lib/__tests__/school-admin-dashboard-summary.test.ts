import { describe, expect, it } from "vitest";
import {
  computeReadiness,
  type ReadinessEvidence,
  type ReadinessInput,
  type ScoreRow,
} from "@/lib/school-admin/dashboard-summary";

function classInput(overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    classId: "class-a",
    className: "JSS 1A",
    studentIds: ["s1", "s2"],
    subjectIds: ["math", "english"],
    componentIds: ["ca1", "exam"],
    traitIds: [],
    ...overrides,
  };
}

function score(
  studentId: string,
  subjectId: string | null,
  componentId: string | null,
): ScoreRow {
  return { student_id: studentId, subject_id: subjectId, component_id: componentId };
}

/** Evidence with everything except marks already satisfied. */
function evidence(overrides: Partial<ReadinessEvidence> = {}): ReadinessEvidence {
  return {
    scores: [],
    attendanceStudentIds: ["s1", "s2"],
    remarkStudentIds: ["s1", "s2"],
    traitRatings: [],
    ...overrides,
  };
}

describe("computeReadiness — marks", () => {
  it("counts subject entries against students × subjects, not components", () => {
    const rows = computeReadiness(
      [classInput()],
      evidence({
        scores: [
          // Two components for the same subject collapse to one subject entry.
          score("s1", "math", "ca1"),
          score("s1", "math", "exam"),
          score("s2", "english", "ca1"),
          score("s2", "english", "exam"),
        ],
      }),
    );

    expect(rows[0].marks).toEqual({ entered: 2, expected: 4 });
  });

  it("treats a subject as reported when any one component has a mark", () => {
    const rows = computeReadiness(
      [
        classInput({
          studentIds: ["s1"],
          subjectIds: ["math"],
          componentIds: ["ca1", "exam", "project"],
        }),
      ],
      evidence({
        scores: [score("s1", "math", "ca1")],
        attendanceStudentIds: ["s1"],
        remarkStudentIds: ["s1"],
      }),
    );

    expect(rows[0]).toMatchObject({ expected: 3, entered: 3, percent: 100, componentCount: 3 });
    expect(rows[0].marks).toEqual({ entered: 1, expected: 1 });
  });

  it("ignores rows from another class or subject", () => {
    const rows = computeReadiness(
      [classInput()],
      evidence({
        scores: [
          score("outsider", "math", "ca1"),
          score("s1", "science", "ca1"),
          score("s1", "math", "project"),
          score("s1", null, "ca1"),
          score("s1", "math", null),
        ],
      }),
    );

    expect(rows[0].marks.entered).toBe(1);
  });

  it("counts a student/subject pair once even if rows repeat", () => {
    const rows = computeReadiness(
      [classInput()],
      evidence({
        scores: [
          score("s1", "math", "ca1"),
          score("s1", "math", "ca1"),
          score("s1", "english", "ca1"),
        ],
      }),
    );

    expect(rows[0].marks.entered).toBe(2);
  });
});

describe("computeReadiness — the other three obligations", () => {
  it("counts attendance, traits and remarks, as the submit gate does", () => {
    const rows = computeReadiness(
      [
        classInput({
          studentIds: ["s1"],
          subjectIds: ["math"],
          componentIds: ["ca1"],
          traitIds: ["handwriting", "punctuality"],
        }),
      ],
      evidence({
        scores: [score("s1", "math", "ca1")],
        // Attendance and remark are in; only half the traits are rated.
        traitRatings: [{ student_id: "s1", trait_id: "handwriting" }],
      }),
    );

    // 1 mark + 1 attendance + 0 traits-complete + 1 remark
    expect(rows[0].marks).toEqual({ entered: 1, expected: 1 });
    expect(rows[0].attendance).toEqual({ entered: 1, expected: 1 });
    expect(rows[0].traits).toEqual({ entered: 0, expected: 1 });
    expect(rows[0].remarks).toEqual({ entered: 1, expected: 1 });
    expect(rows[0].expected).toBe(4);
    expect(rows[0].entered).toBe(3);
    expect(rows[0].percent).toBe(75);
  });

  it("counts a student's traits only when every trait is rated", () => {
    const rows = computeReadiness(
      [
        classInput({
          studentIds: ["s1"],
          subjectIds: ["math"],
          traitIds: ["handwriting", "punctuality"],
        }),
      ],
      evidence({
        scores: [score("s1", "math", "ca1")],
        traitRatings: [
          { student_id: "s1", trait_id: "handwriting" },
          { student_id: "s1", trait_id: "punctuality" },
        ],
      }),
    );

    expect(rows[0].traits).toEqual({ entered: 1, expected: 1 });
    expect(rows[0].percent).toBe(100);
  });

  it("gives traits no weight for a class that has none", () => {
    const rows = computeReadiness(
      [classInput({ traitIds: [] })],
      evidence({
        scores: [
          score("s1", "math", "ca1"),
          score("s1", "english", "ca1"),
          score("s2", "math", "ca1"),
          score("s2", "english", "ca1"),
        ],
      }),
    );

    expect(rows[0].traits.expected).toBe(0);
    expect(rows[0].percent).toBe(100);
  });

  it("ignores a blank remark", () => {
    const rows = computeReadiness(
      [classInput({ studentIds: ["s1"], subjectIds: ["math"], traitIds: [] })],
      evidence({
        scores: [score("s1", "math", "ca1")],
        attendanceStudentIds: ["s1"],
        remarkStudentIds: [],
      }),
    );

    expect(rows[0].remarks).toEqual({ entered: 0, expected: 1 });
    expect(rows[0].percent).toBe(67);
  });
});

describe("computeReadiness — edges", () => {
  it("reports not-measured when the class is not configured", () => {
    const rows = computeReadiness(
      [
        classInput({ studentIds: [], subjectIds: [], componentIds: [], traitIds: [] }),
        classInput({ classId: "class-b", className: "JSS 2A", subjectIds: [], traitIds: [] }),
      ],
      evidence({ attendanceStudentIds: [], remarkStudentIds: [] }),
    );

    expect(rows[0].percent).toBeNull();
    expect(rows[0].expected).toBe(0);
    expect(rows[1].percent).toBeNull();
  });

  it("never reports more than 100%", () => {
    const rows = computeReadiness(
      [classInput({ studentIds: ["s1"], subjectIds: ["math"], componentIds: ["ca1"] })],
      evidence({
        scores: [
          score("s1", "math", "ca1"),
          score("s1", "math", "ca1"),
          score("s1", "math", "ca1"),
        ],
        attendanceStudentIds: ["s1"],
        remarkStudentIds: ["s1"],
      }),
    );

    expect(rows[0].percent).toBe(100);
  });

  it("sorts classes naturally by name", () => {
    const rows = computeReadiness(
      [
        classInput({ classId: "c10", className: "JSS 10" }),
        classInput({ classId: "c2", className: "JSS 2" }),
        classInput({ classId: "c1", className: "JSS 1" }),
      ],
      evidence(),
    );

    expect(rows.map((row) => row.className)).toEqual(["JSS 1", "JSS 2", "JSS 10"]);
  });
});
