import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReportCardUI } from "@/components/report-card/ReportCardUI";
import type { ReportCardData } from "@/lib/types/report-card";

function data(gender: string | null): ReportCardData {
  return {
    school: { name: "Sunrise Academy", logo_url: null, address: "Lagos", motto: "Learn" },
    student: {
      name: "Ada Example",
      admission_no: "ADM-1",
      photo_url: null,
      gender,
    },
    classInfo: { className: "Basic 1", position: null, totalStudents: 10 },
    termInfo: { session: "2026/2027", term: "First Term" },
    academic: {
      assessmentComponents: [{ id: "ca1", name: "CA 1", max_score: 20, order: 0 }],
      subjects: [
        {
          id: "s1",
          name: "Numeracy",
          total_score: 80,
          grade: "A",
          remark: "Excellent",
          component_scores: { ca1: 16 },
        },
      ],
      grandTotal: 80,
      average: 80,
      overallGrade: "A",
      maxPossibleTotal: 100,
    },
    attendance: { daysOpened: 60, daysPresent: 55, daysAbsent: 5 },
    traits: { psychomotor: [], affective: [] },
    remarks: { teacher: "A steady term.", admin: "Well done." },
    gradingScales: [
      { grade: "A", minimum_score: 70, maximum_score: 100, remark: "Excellent" },
    ],
  };
}

const render = (gender: string | null) =>
  renderToStaticMarkup(createElement(ReportCardUI, { data: data(gender) }));

describe("ReportCardUI — student identity", () => {
  it("prints the gender the school recorded", () => {
    // Every caller used to pass gender: null, so the card printed a dash even
    // for a child whose gender was on file.
    expect(render("Female")).toContain("Female");
    expect(render("male")).toContain("male");
  });

  it("prints a dash when no gender is on file", () => {
    expect(render(null)).not.toMatch(/Female|male/);
  });
});
