import { describe, expect, it } from "vitest";
import { generateDevelopmentalRemark } from "@/lib/developmental/remark";
import type { Category, RatingOption } from "@/lib/developmental/types";

const ratings: RatingOption[] = [
  { id: "always", label: "Always", display_order: 0 },
  { id: "sometimes", label: "Sometimes", display_order: 1 },
  { id: "never", label: "Never", display_order: 2 },
  { id: "not-observed", label: "Not Observed", display_order: 3 },
];

type Spec = { name: string; statements: [text: string, rating?: string][] };

/** Builds a template and the matching `values` map from one readable spec. */
function tmpl(spec: Spec[]): { categories: Category[]; values: Record<string, string> } {
  const values: Record<string, string> = {};
  const categories: Category[] = spec.map((category, categoryIndex) => ({
    id: `cat-${categoryIndex}`,
    name: category.name,
    display_order: categoryIndex,
    is_active: true,
    statements: category.statements.map(([text, rating], index) => {
      const id = `cat-${categoryIndex}-s-${index}`;
      if (rating) values[id] = rating;
      return { id, text, display_order: index, is_active: true };
    }),
  }));
  return { categories, values };
}

const sentences = (text: string) =>
  text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** The brief: three sentences at most, and brief with it. */
function expectBrief(remark: string) {
  expect(sentences(remark).length).toBeLessThanOrEqual(3);
  expect(words(remark)).toBeLessThanOrEqual(55);
}

const fullSpec: Spec[] = [
  {
    name: "Numeracy",
    statements: [
      ["Counts objects correctly", "always"],
      ["Recognition of numbers", "always"],
      ["Traces numbers", "sometimes"],
    ],
  },
  {
    name: "Literacy",
    statements: [
      ["Recognition of letters", "sometimes"],
      ["Identifies letter sounds", "never"],
      ["Traces letters", "sometimes"],
    ],
  },
  {
    name: "Communication Skills",
    statements: [
      ["Communicates with others", "always"],
      ["Speaks in full sentences", "always"],
    ],
  },
  {
    name: "Health & Self-Care",
    statements: [
      ["Washes hands properly", "always"],
      ["Eats independently", "always"],
    ],
  },
];

describe("generateDevelopmentalRemark — the brief", () => {
  it("stays inside three sentences and about forty-five words", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      childName: "Abiola Adeyemi",
    });

    expectBrief(remark);
    expect(sentences(remark).length).toBeGreaterThanOrEqual(2);
  });

  it("uses the child's first name", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      childName: "Abiola Adeyemi",
    });
    expect(remark.startsWith("Abiola ")).toBe(true);
  });

  it("says 'the child' when no name is given", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values });
    expect(remark.startsWith("The child ")).toBe(true);
  });

  it("names strengths by category, not by indicator", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      childName: "Abiola",
    });
    expect(remark).toContain("with particular strengths in");
    expect(remark).toMatch(/Numeracy|Communication Skills|Health & Self-Care/);
    // Never the indicator wording.
    expect(remark).not.toContain("Counts objects correctly");
    expect(remark).not.toContain("Communicates with others");
  });

  it("names an area to encourage by category, and says what it is for", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      childName: "Abiola",
    });
    expect(remark).toContain("Continued encouragement in Literacy");
    expect(remark).toContain("will help strengthen these skills");
  });

  it("ends on an encouraging note", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values });
    expect(remark).toMatch(/Keep up the good (work|effort)!$/);
  });

  it("never prints counts, percentages, grades or attendance", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      attendance: { daysOpened: 102, daysPresent: 98 },
    });

    expect(remark).not.toMatch(/\b\d+\b/);
    expect(remark).not.toMatch(/indicator|rated|score|grade|average|percent|present/i);
  });

  it("does not repeat the teacher's comment — it is never given it", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values });
    expect(remark).not.toContain("A cheerful learner");
  });
});

describe("generateDevelopmentalRemark — scenarios", () => {
  it("acknowledges a child rated Always throughout", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "always"],
          ["Traces numbers", "always"],
        ],
      },
      { name: "Literacy", statements: [["Recognition of letters", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    expect(remark).toContain("excellent developmental progress");
    expectBrief(remark);
    expect(remark).not.toContain("Continued encouragement");
  });

  it("encourages a child rated Sometimes throughout, without labelling them", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "sometimes"],
          ["Traces numbers", "sometimes"],
        ],
      },
      { name: "Literacy", statements: [["Recognition of letters", "sometimes"]] },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    expect(remark).toContain("is developing steadily at their own pace");
    expect(remark).toContain("Continued encouragement in");
    expectBrief(remark);
    expect(remark).not.toMatch(/lazy|dull|weak|unintelligent|failing|poor/i);
  });

  it("does not treat Not Observed as a weakness", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "not-observed"],
          ["Recognition of numbers", "not-observed"],
          ["Traces numbers", "always"],
        ],
      },
      { name: "Literacy", statements: [["Recognition of letters", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    // Numeracy's only observed indicator was achieved, so it is a strength rather
    // than a gap. What must never happen is the unobserved ones being counted
    // against the child.
    expect(remark).toContain("strengths in Numeracy");
    expect(remark).not.toContain("encouragement in Numeracy");
    expect(remark).not.toMatch(/never/i);
    expectBrief(remark);
  });

  it("says plainly when nothing at all could be observed", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "not-observed"],
          ["Traces numbers", "not-observed"],
        ],
      },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    expect(remark).toContain("limited observation this term");
    expect(remark).toContain("Continued observation");
    expect(remark).not.toMatch(/lazy|weak|failing|poor/i);
    expectBrief(remark);
  });

  it("separates a communication strength from developing numeracy", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "sometimes"],
          ["Recognition of numbers", "sometimes"],
        ],
      },
      {
        name: "Communication Skills",
        statements: [
          ["Communicates with others", "always"],
          ["Speaks in full sentences", "always"],
        ],
      },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    expect(remark).toContain("strengths in Communication Skills");
    expect(remark).toContain("encouragement in Numeracy");
  });

  it("never names a category that is not in the child's template", () => {
    const { categories, values } = tmpl([
      { name: "Health & Self-Care", statements: [["Washes hands properly", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, childName: "Ada" });

    expect(remark).toContain("Health & Self-Care");
    expect(remark).not.toContain("Numeracy");
    expect(remark).not.toContain("Literacy");
  });

  it("handles a different class with a different template", () => {
    const a = tmpl([{ name: "Creativity", statements: [["Paints freely", "always"]] }]);
    const b = tmpl([{ name: "Physical Development", statements: [["Runs and climbs", "sometimes"]] }]);

    const remarkA = generateDevelopmentalRemark({ ...a, ratings, childName: "Ada" });
    const remarkB = generateDevelopmentalRemark({ ...b, ratings, childName: "Ada" });

    expect(remarkA).toContain("Creativity");
    expect(remarkA).not.toContain("Physical Development");
    expect(remarkB).toContain("Physical Development");
    expect(remarkB).not.toContain("Creativity");
  });
});

describe("generateDevelopmentalRemark — fallbacks", () => {
  it("says so when nothing is rated", () => {
    const { categories } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values: {} });
    expect(remark).toContain("limited observation this term");
    expectBrief(remark);
  });

  it("handles a template with only two rating options", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "always"],
          ["Traces numbers", "sometimes"],
        ],
      },
    ]);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings: ratings.slice(0, 2),
      values,
      childName: "Ada",
    });
    expect(remark).not.toContain("Never");
    expectBrief(remark);
  });

  it("ignores a rating that is not on the template", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { ...values, "cat-0-s-9": "removed-option" },
      childName: "Ada",
    });
    expect(remark).toContain("excellent developmental progress");
  });

  it("ignores inactive categories", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "sometimes"]] },
      { name: "Literacy", statements: [["Recognition of letters", "always"]] },
    ]);
    const withInactive = categories.map((c) =>
      c.name === "Numeracy" ? { ...c, is_active: false } : c,
    );
    const remark = generateDevelopmentalRemark({
      categories: withInactive,
      ratings,
      values,
      childName: "Ada",
    });
    expect(remark).not.toContain("Numeracy");
    expect(remark).toContain("Literacy");
  });
});
