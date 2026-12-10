import { describe, expect, it } from "vitest";
import { generateDevelopmentalRemark } from "@/lib/developmental/remark";
import type { Category, RatingOption } from "@/lib/developmental/types";

const ratings: RatingOption[] = [
  { id: "always", label: "Always", display_order: 0 },
  { id: "sometimes", label: "Sometimes", display_order: 1 },
  { id: "never", label: "Never", display_order: 2 },
  { id: "not-observed", label: "Not Observed", display_order: 3 },
];

const categories: Category[] = [
  {
    id: "maths",
    name: "Mathematical Skills",
    display_order: 0,
    is_active: true,
    statements: [
      { id: "m1", text: "Counts", display_order: 0, is_active: true },
      { id: "m2", text: "Numbers", display_order: 1, is_active: true },
    ],
  },
  {
    id: "arts",
    name: "Creative Arts",
    display_order: 1,
    is_active: true,
    statements: [
      { id: "a1", text: "Paints", display_order: 0, is_active: true },
      { id: "a2", text: "Dances", display_order: 1, is_active: true },
    ],
  },
];

describe("generateDevelopmentalRemark", () => {
  it("summarises the rating counts", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { m1: "always", m2: "always", a1: "sometimes", a2: "never" },
      attendance: null,
    });
    expect(remark).toContain("Of 4 indicators");
    expect(remark).toContain("2 rated Always");
    expect(remark).toContain("1 Sometimes");
    expect(remark).toContain("1 Never / Not Observed");
  });

  it("names a consistently strong category", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { m1: "always", m2: "always", a1: "always", a2: "always" },
      attendance: null,
    });
    expect(remark).toContain("Particular strengths were seen in Mathematical Skills and Creative Arts.");
    expect(remark).not.toContain("More practice");
  });

  it("names a category that needs practice", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { m1: "always", m2: "always", a1: "never", a2: "not-observed" },
      attendance: null,
    });
    expect(remark).toContain("More practice is encouraged in Creative Arts.");
  });

  it("includes attendance when it is recorded", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { m1: "always" },
      attendance: { daysOpened: 60, daysPresent: 55 },
    });
    expect(remark).toContain("present for 55 of 60 school days");
  });

  it("says so when nothing is rated, and still reports attendance", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: {},
      attendance: { daysOpened: 60, daysPresent: 60 },
    });
    expect(remark).toContain("No developmental indicators have been rated yet.");
    expect(remark).toContain("present for 60 of 60 school days");
  });

  it("handles a template with only two rating options", () => {
    const two = ratings.slice(0, 2);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings: two,
      values: { m1: "always", m2: "sometimes", a1: "always", a2: "always" },
      attendance: null,
    });
    expect(remark).toContain("3 rated Always");
    expect(remark).toContain("1 Sometimes");
    expect(remark).not.toContain("Never");
  });

  it("ignores a rating that is not on the template", () => {
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { m1: "always", m2: "removed-option" },
      attendance: null,
    });
    expect(remark).toContain("Of 1 indicators");
  });
});
