import type { ReportCardData } from "@/lib/types/report-card";
import type { DevelopmentalCardData } from "@/components/developmental/DevelopmentalCard";
import type { CardRow, DevelopmentalCardTheme } from "@/lib/developmental/types";
import { DEFAULT_RATING_LABELS } from "@/lib/developmental/types";

/**
 * Illustrative data for design previews.
 *
 * This is deliberately NOT a school's data. It is the same idea as the academic
 * card's "Sample Academy / John Doe" preview: a clearly labelled sample that lets
 * a Super Admin see a layout before any student record is involved.
 */

export const ACADEMIC_PREVIEW: ReportCardData = {
  school: {
    name: "Sample Academy",
    logo_url: null,
    address: "123 Learning Lane, Lagos",
    phone: "+234 800 000 0000",
    email: "info@sample.edu",
    motto: "Excellence in Learning",
  },
  student: {
    name: "John Doe",
    admission_no: "ADM-2026-001",
    photo_url: null,
    gender: "Male",
    dob: "2015-03-12",
  },
  classInfo: { className: "Basic 4", position: 3, totalStudents: 25 },
  termInfo: { session: "2025/2026", term: "Second Term" },
  academic: {
    assessmentComponents: [
      { id: "c1", name: "Test 1", max_score: 20, order: 1 },
      { id: "c2", name: "Test 2", max_score: 20, order: 2 },
      { id: "c3", name: "Exam", max_score: 60, order: 3 },
    ],
    subjects: [
      { id: "1", name: "Mathematics", total_score: 85, grade: "A", remark: "Excellent", component_scores: { c1: 18, c2: 17, c3: 50 } },
      { id: "2", name: "English Language", total_score: 72, grade: "B", remark: "Very Good", component_scores: { c1: 15, c2: 14, c3: 43 } },
      { id: "3", name: "Basic Science", total_score: 68, grade: "B", remark: "Good", component_scores: { c1: 14, c2: 13, c3: 41 } },
      { id: "4", name: "Social Studies", total_score: 90, grade: "A", remark: "Excellent", component_scores: { c1: 19, c2: 18, c3: 53 } },
    ],
    grandTotal: 315,
    average: 78.75,
    overallGrade: "B",
    maxPossibleTotal: 400,
  },
  attendance: { daysOpened: 65, daysPresent: 62, daysAbsent: 3 },
  traits: {
    psychomotor: [
      { name: "Handwriting", score: "4" },
      { name: "Drawing", score: "3" },
      { name: "Sports", score: "5" },
    ],
    affective: [
      { name: "Punctuality", score: "5" },
      { name: "Neatness", score: "4" },
      { name: "Honesty", score: "5" },
    ],
  },
  remarks: {
    teacher: "A dedicated student who shows great enthusiasm for learning.",
    admin: "Keep up the excellent work!",
  },
  gradingScales: [
    { grade: "A", minimum_score: 70, maximum_score: 100, remark: "Excellent" },
    { grade: "B", minimum_score: 60, maximum_score: 69, remark: "Very Good" },
    { grade: "C", minimum_score: 50, maximum_score: 59, remark: "Good" },
    { grade: "D", minimum_score: 40, maximum_score: 49, remark: "Fair" },
    { grade: "F", minimum_score: 0, maximum_score: 39, remark: "Fail" },
  ],
  settings: {
    show_position: true,
    show_average: true,
    show_attendance: true,
    show_psychomotor: true,
    show_affective: true,
    show_teacher_remark: true,
    show_admin_remark: true,
    show_grading_key: true,
    show_photo: true,
    show_gender: true,
    show_dob: true,
    show_component_scores: true,
  },
};

const SAMPLE_ROWS: CardRow[] = [
  { kind: "category", heading: "Language & Communication", ratingIndex: null },
  { kind: "statement", text: "Listens and responds to a story", number: 1, ratingIndex: 0 },
  { kind: "statement", text: "Speaks in short sentences", number: 2, ratingIndex: 0 },
  { kind: "statement", text: "Recognises own name", number: 3, ratingIndex: 1 },
  { kind: "category", heading: "Number & Reasoning", ratingIndex: null },
  { kind: "statement", text: "Counts up to five", number: 4, ratingIndex: 0 },
  { kind: "statement", text: "Sorts objects by colour", number: 5, ratingIndex: 1 },
  { kind: "category", heading: "Motor Skills", ratingIndex: null },
  { kind: "statement", text: "Holds a pencil correctly", number: 6, ratingIndex: 0 },
  { kind: "statement", text: "Skips and hops", number: 7, ratingIndex: 2 },
];

export function developmentalPreviewData(
  templateName: string,
  ratings: string[],
  rows?: CardRow[],
  theme?: DevelopmentalCardTheme,
): DevelopmentalCardData {
  return {
    school: {
      name: "Sample Academy",
      logo_url: null,
      motto: "Excellence in Learning",
      address: "123 Learning Lane, Lagos",
      phone: "+234 800 000 0000",
      email: "info@sample.edu",
    },
    student: {
      name: "John Doe",
      class_name: "Nursery 2",
      term: "Second Term",
      session: "2025/2026",
      photo_url: null,
      admission_no: "ADM-2026-001",
      gender: "Male",
    },
    attendance: { daysOpened: 65, daysPresent: 62, daysAbsent: 3 },
    vacation: "12 Dec 2025",
    resumption: "8 Jan 2026",
    teacherRemark: "A cheerful learner who joins in with confidence.",
    principalRemark: "Keep up the good work.",
    templateName,
    theme,
    ratings: ratings.length ? ratings : DEFAULT_RATING_LABELS,
    rows: rows && rows.length ? rows : SAMPLE_ROWS,
  };
}
