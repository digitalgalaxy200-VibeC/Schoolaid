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

/**
 * Builds a template and the matching `values` map from one readable spec, so a
 * test states the child's assessment once instead of twice.
 */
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

const fullSpec: Spec[] = [
  {
    name: "Numeracy",
    statements: [
      ["Counts objects correctly", "always"],
      ["Recognition of numbers", "sometimes"],
      ["Traces numbers", "sometimes"],
      ["Matches numbers to quantities", "always"],
    ],
  },
  {
    name: "Literacy",
    statements: [
      ["Recognition of letters", "always"],
      ["Identifies letter sounds", "sometimes"],
      ["Traces letters", "always"],
    ],
  },
  { name: "Communication Skills", statements: [["Communicates with others", "always"]] },
  {
    name: "Physical Development",
    statements: [
      ["Participates in outdoor play", "always"],
      ["Balances and coordinates movements", "always"],
    ],
  },
];

describe("generateDevelopmentalRemark — overall shape", () => {
  it("summarises how the ratings fell, without inventing a score", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("Of the 10 developmental indicators assessed");
    expect(remark).toContain("demonstrated consistent achievement in 7 areas");
    expect(remark).toContain("developing further in the remaining 3");
    expect(remark).not.toMatch(/\bscore|\bgrade|\baverage|\bpercentage|\bexam\b|\bmarks?\b/i);
  });

  it("never names a category that is not in the child's template", () => {
    const { categories, values } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });
    expect(remark).not.toContain("Health & Self-Care");
    expect(remark).not.toContain("Creative Arts");
  });

  it("keeps a different template's categories out of its own comment", () => {
    const { categories, values } = tmpl([
      {
        name: "Health & Self-Care",
        statements: [
          ["Washes hands properly", "always"],
          ["Eats independently", "always"],
        ],
      },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });
    expect(remark).toContain("Health & Self-Care");
    expect(remark).not.toContain("Numeracy");
    expect(remark).not.toContain("Literacy");
  });
});

describe("generateDevelopmentalRemark — scenario coverage", () => {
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
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("consistent achievement across all 3 developmental indicators");
    expect(remark).toContain("Particular strengths were observed in");
    expect(remark).toContain("Keep up the good progress!");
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
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("still developing across all 3 developmental indicators");
    expect(remark).toContain("The following will benefit from continued encouragement and practice:");
    expect(remark).not.toMatch(/lazy|dull|weak|unintelligent|failing|poor/i);
  });

  it("names indicators for support when a mix is recorded", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "never"],
          ["Recognition of numbers", "sometimes"],
          ["Traces numbers", "sometimes"],
        ],
      },
      { name: "Literacy", statements: [["Recognition of letters", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark.toLowerCase()).toContain("counts objects correctly");
    expect(remark).toContain("benefit from continued encouragement");
    expect(remark).toContain("Literacy");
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
    ]);
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("A further 2 indicators were not observed this term");
    expect(remark).toContain("not counted either way");
    expect(remark).not.toContain("will benefit from continued encouragement");
    expect(remark).not.toMatch(/\bnever\b/i);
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
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("not yet enough recorded observation");
    expect(remark).toContain("Continued observation will give a fuller picture next term.");
    expect(remark).not.toMatch(/lazy|weak|failing|poor/i);
  });

  it("separates a communication strength from developing numeracy", () => {
    const { categories, values } = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "sometimes"],
          ["Recognition of numbers", "sometimes"],
          ["Traces numbers", "sometimes"],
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
    const remark = generateDevelopmentalRemark({ categories, ratings, values, attendance: null });

    expect(remark).toContain("Particular strengths were observed in Communication Skills.");
    expect(remark.toLowerCase()).toContain("counts objects correctly");
    expect(remark).not.toContain("Particular strengths were observed in Numeracy");
  });
});

describe("generateDevelopmentalRemark — progress over time", () => {
  const nowSpec: Spec[] = [
    {
      name: "Numeracy",
      statements: [
        ["Counts objects correctly", "always"],
        ["Recognition of numbers", "sometimes"],
      ],
    },
    { name: "Literacy", statements: [["Recognition of letters", "always"]] },
  ];

  it("compares with the previous assessment when one exists", () => {
    const now = tmpl(nowSpec);
    const before = tmpl([
      {
        name: "Numeracy",
        statements: [
          ["Counts objects correctly", "sometimes"],
          ["Recognition of numbers", "sometimes"],
        ],
      },
      { name: "Literacy", statements: [["Recognition of letters", "sometimes"]] },
    ]);

    const remark = generateDevelopmentalRemark({
      categories: now.categories,
      ratings,
      values: now.values,
      attendance: null,
      previous: { categories: before.categories, ratings, values: before.values, attendance: null },
    });

    expect(remark).toContain("Since the last assessment");
    expect(remark).toContain("2 indicators have improved");
    expect(remark).toContain("one has stayed consistent");
  });

  it("claims no progress when there is no previous assessment", () => {
    const now = tmpl(nowSpec);
    const remark = generateDevelopmentalRemark({
      categories: now.categories,
      ratings,
      values: now.values,
      attendance: null,
    });
    expect(remark).not.toMatch(/since the last assessment|improved|previous/i);
  });

  it("says development has been steady when nothing moved", () => {
    const now = tmpl(nowSpec);
    const remark = generateDevelopmentalRemark({
      categories: now.categories,
      ratings,
      values: now.values,
      attendance: null,
      previous: { categories: now.categories, ratings, values: now.values, attendance: null },
    });
    expect(remark).toContain("remained steady across the 3 indicators");
  });

  it("ignores indicators that are not on both assessments", () => {
    const now = tmpl(nowSpec);
    const before = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "sometimes"]] },
    ]);
    const remark = generateDevelopmentalRemark({
      categories: now.categories,
      ratings,
      values: now.values,
      attendance: null,
      previous: { categories: before.categories, ratings, values: before.values, attendance: null },
    });
    expect(remark).toContain("one indicator has improved");
  });
});

describe("generateDevelopmentalRemark — attendance and fallbacks", () => {
  it("uses the child's name when one is given", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      attendance: { daysOpened: 102, daysPresent: 98 },
      childName: "Adepoju Mikel",
    });
    expect(remark).toContain("Adepoju was present for 98 of 102 school days.");
    expect(remark).toContain("Adepoju demonstrated consistent achievement");
  });

  it("includes attendance when it is recorded", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values,
      attendance: { daysOpened: 60, daysPresent: 55 },
    });
    expect(remark).toContain("present for 55 of 60 school days");
  });

  it("says so when nothing is rated, and still reports attendance", () => {
    const { categories } = tmpl(fullSpec);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: {},
      attendance: { daysOpened: 60, daysPresent: 60 },
    });
    expect(remark).toContain("No developmental indicators have been rated yet");
    expect(remark).toContain("present for 60 of 60 school days");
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
      attendance: null,
    });
    expect(remark).toContain("demonstrated consistent achievement in one area");
    expect(remark).not.toContain("Never");
  });

  it("ignores a rating that is not on the template", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "always"]] },
    ]);
    const remark = generateDevelopmentalRemark({
      categories,
      ratings,
      values: { ...values, "cat-0-s-99": "removed-option" },
      attendance: null,
    });
    expect(remark).toContain("all 1 developmental indicator assessed");
  });

  it("ignores inactive categories and statements", () => {
    const { categories, values } = tmpl([
      { name: "Numeracy", statements: [["Counts objects correctly", "always"]] },
      { name: "Literacy", statements: [["Recognition of letters", "always"]] },
    ]);
    const withInactive = categories.map((c) =>
      c.name === "Numeracy" ? { ...c, is_active: false } : c,
    );
    const remark = generateDevelopmentalRemark({
      categories: withInactive,
      ratings,
      values,
      attendance: null,
    });
    expect(remark).not.toContain("Numeracy");
    expect(remark).toContain("Literacy");
  });
});
