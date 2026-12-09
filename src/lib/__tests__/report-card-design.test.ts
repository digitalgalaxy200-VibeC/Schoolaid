import { describe, it, expect } from "vitest";
import { mergeDesignSections } from "../report-card";

const section = (
  over: Partial<{
    section_key: string;
    label: string | null;
    display_order: number | null;
    is_enabled: boolean | null;
  }> = {},
) => ({
  section_key: "academic",
  label: "Academic Performance",
  display_order: 0,
  is_enabled: true,
  ...over,
});

describe("mergeDesignSections", () => {
  it("keeps the template's order", () => {
    const merged = mergeDesignSections(
      [
        section({ section_key: "footer", label: "Footer", display_order: 2 }),
        section({ section_key: "header", label: "Header", display_order: 0 }),
        section({ section_key: "academic", label: "Academic", display_order: 1 }),
      ],
      [],
    );
    expect(merged.map((s) => s.key)).toEqual(["header", "academic", "footer"]);
  });

  it("uses the template label and enabled flag when the school has no override", () => {
    const merged = mergeDesignSections(
      [section({ section_key: "attendance", label: "Attendance", is_enabled: false })],
      [],
    );
    expect(merged).toEqual([{ key: "attendance", label: "Attendance", enabled: false }]);
  });

  it("lets a school config hide a section the template enabled", () => {
    const merged = mergeDesignSections(
      [section({ section_key: "attendance", label: "Attendance", is_enabled: true })],
      [{ section_key: "attendance", is_enabled: false, custom_label: null }],
    );
    expect(merged[0]).toEqual({ key: "attendance", label: "Attendance", enabled: false });
  });

  it("lets a school config rename a section", () => {
    const merged = mergeDesignSections(
      [section({ section_key: "teacher_comment", label: "Teacher's Comment" })],
      [{ section_key: "teacher_comment", is_enabled: true, custom_label: "Class Teacher's Remark" }],
    );
    expect(merged[0].label).toBe("Class Teacher's Remark");
  });

  it("falls back to the section key when there is no label", () => {
    const merged = mergeDesignSections([section({ section_key: "qr_code", label: null })], []);
    expect(merged[0].label).toBe("qr_code");
  });

  it("returns an empty list for a template with no sections", () => {
    expect(mergeDesignSections([], [])).toEqual([]);
  });
});
