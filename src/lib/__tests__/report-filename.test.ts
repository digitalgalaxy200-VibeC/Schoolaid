import { describe, expect, it } from "vitest";
import { reportFileName } from "@/lib/report-filename";

describe("reportFileName", () => {
  it("puts the student, term, session and document in that order", () => {
    expect(
      reportFileName({
        studentName: "Tade Nene",
        term: "First Term",
        session: "2026/2027",
        kind: "DevelopmentalReport",
      }),
    ).toBe("Tade_Nene_First_Term_2026-2027_DevelopmentalReport.pdf");
  });

  it("no longer carries the class name", () => {
    expect(
      reportFileName({ studentName: "Tade Nene", term: "First Term", session: "2026/2027" }),
    ).toBe("Tade_Nene_First_Term_2026-2027_ReportCard.pdf");
  });

  it("turns the session slash into a dash", () => {
    expect(reportFileName({ studentName: "Ada", session: "2025/2026" })).toBe(
      "Ada_2025-2026_ReportCard.pdf",
    );
  });

  it("skips a part the school has not set", () => {
    expect(reportFileName({ studentName: "Ada", term: null, session: "" })).toBe(
      "Ada_ReportCard.pdf",
    );
  });

  it("keeps the name safe for a filesystem", () => {
    expect(reportFileName({ studentName: 'Ada "A" Okafor', term: "First/Term" })).toBe(
      "Ada_-A-_Okafor_First-Term_ReportCard.pdf",
    );
  });

  it("collapses repeated separators and trims them", () => {
    expect(reportFileName({ studentName: "  Ada   Obi  " })).toBe("Ada_Obi_ReportCard.pdf");
  });

  it("accepts a suffix before the document kind", () => {
    expect(reportFileName({ studentName: "Ada", suffix: "Draft" })).toBe(
      "Ada_Draft_ReportCard.pdf",
    );
  });
});
