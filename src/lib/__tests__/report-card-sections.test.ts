import { describe, expect, it } from "vitest";
import { sectionOverrides } from "@/lib/report-card-sections";
import type { DesignSection } from "@/lib/report-card-sections";

const sections: DesignSection[] = [
  { section_key: "academic", label: "ACADEMIC PERFORMANCE", is_enabled: true },
  { section_key: "psychomotor", label: "PSYCHOMOTOR DOMAIN", is_enabled: true },
  { section_key: "teacher_comment", label: "TEACHER REMARK", is_enabled: true },
  { section_key: "grading_key", label: "GRADING KEY", is_enabled: true },
];

describe("sectionOverrides", () => {
  it("stores nothing when the school keeps every default", () => {
    const overrides = sectionOverrides(
      sections,
      sections.map((s) => ({ section_key: s.section_key, is_enabled: true, custom_label: s.label })),
    );
    expect(overrides).toEqual([]);
  });

  it("stores a hidden section", () => {
    const overrides = sectionOverrides(sections, [
      { section_key: "psychomotor", is_enabled: false, custom_label: "PSYCHOMOTOR DOMAIN" },
    ]);
    expect(overrides).toEqual([
      { section_key: "psychomotor", is_enabled: false, custom_label: null },
    ]);
  });

  it("stores a renamed heading", () => {
    const overrides = sectionOverrides(sections, [
      { section_key: "teacher_comment", is_enabled: true, custom_label: "HEAD TEACHER REMARK" },
    ]);
    expect(overrides).toEqual([
      { section_key: "teacher_comment", is_enabled: true, custom_label: "HEAD TEACHER REMARK" },
    ]);
  });

  it("stores both changes on the same section", () => {
    const overrides = sectionOverrides(sections, [
      { section_key: "grading_key", is_enabled: false, custom_label: "Grades" },
    ]);
    expect(overrides).toEqual([
      { section_key: "grading_key", is_enabled: false, custom_label: "Grades" },
    ]);
  });

  it("treats whitespace and a blank label as no rename", () => {
    expect(
      sectionOverrides(sections, [
        { section_key: "academic", is_enabled: true, custom_label: "   " },
      ]),
    ).toEqual([]);
    expect(
      sectionOverrides(sections, [
        { section_key: "academic", is_enabled: true, custom_label: "  ACADEMIC PERFORMANCE  " },
      ]),
    ).toEqual([]);
  });

  it("trims a real rename", () => {
    const overrides = sectionOverrides(sections, [
      { section_key: "academic", is_enabled: true, custom_label: "  Subjects  " },
    ]);
    expect(overrides[0]?.custom_label).toBe("Subjects");
  });

  it("ignores sections the design does not have", () => {
    expect(
      sectionOverrides(sections, [
        { section_key: "attendance", is_enabled: false },
        { section_key: "", is_enabled: false },
        {} as { section_key?: unknown },
      ]),
    ).toEqual([]);
  });

  it("falls back to the design's own on/off when the flag is missing", () => {
    expect(sectionOverrides(sections, [{ section_key: "psychomotor" }])).toEqual([]);
    const disabled: DesignSection[] = [
      { section_key: "psychomotor", label: "PSYCHOMOTOR DOMAIN", is_enabled: false },
    ];
    expect(sectionOverrides(disabled, [{ section_key: "psychomotor" }])).toEqual([]);
    expect(
      sectionOverrides(disabled, [{ section_key: "psychomotor", is_enabled: true }]),
    ).toEqual([{ section_key: "psychomotor", is_enabled: true, custom_label: null }]);
  });
});
