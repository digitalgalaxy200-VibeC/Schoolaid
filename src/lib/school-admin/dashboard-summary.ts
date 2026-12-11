/**
 * What the Home screen is allowed to claim.
 *
 * Every number below is derived from a real table — there is no snapshot table
 * and no "last updated" flag to drift. The readiness arithmetic is pure and
 * lives here so it can be tested without a database.
 */

import type { TermProgress } from "./term";

export type ScoreRow = {
  student_id: string;
  subject_id: string | null;
  /** `student_scores.component_id` — the component row the mark belongs to. */
  component_id: string | null;
};

export type ReadinessInput = {
  classId: string;
  className: string;
  /** Active students currently in this class. */
  studentIds: string[];
  /** Subjects actively assigned to this class. */
  subjectIds: string[];
  /** Assessment components resolved for this class (class → level → school). */
  componentIds: string[];
  /** Every psychomotor and affective trait this class is expected to rate. */
  traitIds: string[];
};

/** Everything the teachers have recorded, in the shape readiness needs. */
export type ReadinessEvidence = {
  scores: ScoreRow[];
  /** Students with a complete attendance record for the term. */
  attendanceStudentIds: string[];
  /** Students with a non-empty teacher remark for the term. */
  remarkStudentIds: string[];
  /** Student/trait pairs that have been rated. */
  traitRatings: { student_id: string; trait_id: string }[];
};

export type ReadinessProgress = { entered: number; expected: number };

export type ReadinessRow = {
  classId: string;
  className: string;
  studentCount: number;
  subjectCount: number;
  /** How many components the class is configured with (informational). */
  componentCount: number;
  /** How many traits the class must rate (psychomotor + affective). */
  traitCount: number;
  /** The four things a teacher owes, each measured out of the class size. */
  marks: ReadinessProgress;
  attendance: ReadinessProgress;
  traits: ReadinessProgress;
  remarks: ReadinessProgress;
  /** All four added together. 0 means the class is not configured. */
  expected: number;
  entered: number;
  /** 0–100, or null when there is nothing to measure yet. */
  percent: number | null;
};

/**
 * What the teachers have recorded, as a share of what the term expects.
 *
 * THIS MATCHES THE TEACHER'S SUBMIT GATE (`report-card/submit`). A class is fully
 * ready when, for every student, there is at least one mark in every class
 * subject, an attendance record, every psychomotor and affective trait rated, and
 * a teacher remark. Counting only marks made the dashboard say 100% for a class
 * the teacher still could not submit.
 *
 * A mark counts once per student/subject however many components it has, and only
 * when the subject belongs to the class, so a stray row from another class's
 * setup cannot inflate the number. A class with no students or no subjects
 * returns `percent: null`: "not measured" is honest, "0%" would blame the teacher
 * for an unconfigured class.
 */
export function computeReadiness(
  classes: ReadinessInput[],
  evidence: ReadinessEvidence,
): ReadinessRow[] {
  type ClassLookup = {
    classId: string;
    subjects: Set<string>;
    components: Set<string>;
    traits: Set<string>;
  };

  const byStudent = new Map<string, ClassLookup>();
  for (const cls of classes) {
    const lookup: ClassLookup = {
      classId: cls.classId,
      subjects: new Set(cls.subjectIds),
      components: new Set(cls.componentIds),
      traits: new Set(cls.traitIds),
    };
    for (const studentId of cls.studentIds) byStudent.set(studentId, lookup);
  }

  const marksByClass = new Map<string, Set<string>>();
  for (const score of evidence.scores) {
    if (!score.subject_id) continue;
    const lookup = byStudent.get(score.student_id);
    if (!lookup) continue;
    if (!lookup.subjects.has(score.subject_id)) continue;

    let entered = marksByClass.get(lookup.classId);
    if (!entered) {
      entered = new Set<string>();
      marksByClass.set(lookup.classId, entered);
    }
    entered.add(`${score.student_id}:${score.subject_id}`);
  }

  // Traits are rated per student; a student counts only when EVERY trait of the
  // class is rated, which is what the submit gate asks before it lets a class go.
  const ratedTraitsByStudent = new Map<string, Set<string>>();
  for (const row of evidence.traitRatings) {
    const set = ratedTraitsByStudent.get(row.student_id);
    if (set) set.add(row.trait_id);
    else ratedTraitsByStudent.set(row.student_id, new Set([row.trait_id]));
  }

  const attendanceSet = new Set(evidence.attendanceStudentIds);
  const remarkSet = new Set(evidence.remarkStudentIds);

  return classes
    .map((cls): ReadinessRow => {
      const studentCount = cls.studentIds.length;
      const subjectCount = cls.subjectIds.length;
      const componentCount = cls.componentIds.length;
      const traitCount = cls.traitIds.length;

      const marksEntered = marksByClass.get(cls.classId)?.size ?? 0;

      const hasAllTraits = (studentId: string) => {
        if (traitCount === 0) return true;
        const rated = ratedTraitsByStudent.get(studentId);
        return Boolean(rated) && cls.traitIds.every((traitId) => rated!.has(traitId));
      };

      let attendanceEntered = 0;
      let remarksEntered = 0;
      let traitsEntered = 0;
      for (const studentId of cls.studentIds) {
        if (attendanceSet.has(studentId)) attendanceEntered += 1;
        if (remarkSet.has(studentId)) remarksEntered += 1;
        // A class with no traits configured owes nothing for them, so it must not
        // earn a credit for them either.
        if (traitCount > 0 && hasAllTraits(studentId)) traitsEntered += 1;
      }

      const marks = { entered: marksEntered, expected: studentCount * subjectCount };
      const attendance = { entered: attendanceEntered, expected: studentCount };
      const traits = { entered: traitsEntered, expected: traitCount > 0 ? studentCount : 0 };
      const remarks = { entered: remarksEntered, expected: studentCount };

      // A class with no students or no subjects is not measured at all: a 0%
      // would blame the teacher for a class the school has not set up yet.
      const measurable = studentCount > 0 && subjectCount > 0;

      const entered = measurable
        ? marks.entered + attendance.entered + traits.entered + remarks.entered
        : 0;
      const expected = measurable
        ? marks.expected + attendance.expected + traits.expected + remarks.expected
        : 0;

      const percent =
        expected > 0
          ? Math.min(100, Math.round((entered / expected) * 100))
          : null;

      return {
        classId: cls.classId,
        className: cls.className,
        studentCount,
        subjectCount,
        componentCount,
        traitCount,
        marks,
        attendance,
        traits,
        remarks,
        expected,
        entered,
        percent,
      };
    })
    .sort((a, b) =>
      a.className.localeCompare(b.className, undefined, { numeric: true, sensitivity: "base" }),
    );
}

export type DashboardTerm = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  sessionName: string;
  progress: TermProgress | null;
};

export type PendingReportCard = {
  classId: string;
  className: string;
  submittedAt: string | null;
  submittedBy: string | null;
};

export type SetupChecklist = {
  percent: number;
  state: string;
  requiredComplete: number;
  requiredTotal: number;
  next: {
    id: string;
    label: string;
    detail: string;
    href: string;
    action: string;
  }[];
};

export type TodayAttendance = {
  date: string;
  marked: number;
  present: number;
  absent: number;
  late: number;
  excused: number;
  /** present + late over marked, 0–100, or null when nothing is marked. */
  rate: number | null;
  unmarkedClasses: { classId: string; className: string; studentCount: number }[];
};

export type DashboardSummary = {
  school: {
    name: string;
    motto: string | null;
    slug: string | null;
  };
  impersonated: boolean;
  term: DashboardTerm | null;
  counts: {
    classes: number;
    teachers: number;
    students: number;
  };
  needsAttention: {
    pendingReportCards: PendingReportCard[];
    studentsWithoutClass: number;
  };
  readiness: ReadinessRow[];
  attendance: TodayAttendance;
  setup: SetupChecklist | null;
  /**
   * Which modules this school is entitled to. Absent means OFF — the dashboard
   * renders nothing for a module it has not been given.
   */
  features?: { finance: boolean };
  generatedAt: string;
};

/** The finance figures Home shows, as returned by the finance dashboard API. */
export type FinanceSummary = {
  totalCharged: string;
  totalCollected: string;
  outstanding: string;
  collectionRate: number;
  expected: number;
  collected: number;
  outstandingAmount: number;
  student_counts: { total: number; paid: number; partial: number; unpaid: number };
};
