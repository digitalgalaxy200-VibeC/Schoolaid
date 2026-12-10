import { describe, it, expect } from "vitest";
import { parseTemplateInput } from "../validate";
import { buildCardRows, completion, MAX_STATEMENTS, visibleCategories } from "../types";

function template(statementCount: number, options: { active?: number; categories?: number } = {}) {
  const active = options.active ?? statementCount;
  const categoryCount = options.categories ?? 1;
  const perCategory = Math.ceil(statementCount / categoryCount);

  const categories = Array.from({ length: categoryCount }).map((_, c) => ({
    name: `Category ${c + 1}`,
    statements: Array.from({ length: perCategory }).map((__, s) => ({
      text: `Statement ${c * perCategory + s + 1}`,
      is_active: c * perCategory + s < active,
    })),
  }));

  return {
    name: "Early Years",
    ratings: [{ label: "Always" }, { label: "Sometimes" }, { label: "Never" }, { label: "Not Observed" }],
    categories,
  };
}

describe("parseTemplateInput", () => {
  it("accepts a well-formed template and fills the four default ratings", () => {
    const result = parseTemplateInput({
      name: "Early Years",
      categories: [{ name: "Maths", statements: [{ text: "Counts to five" }] }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ratings.map((r) => r.label)).toEqual([
      "Always",
      "Sometimes",
      "Never",
      "Not Observed",
    ]);
  });

  it("accepts exactly MAX_STATEMENTS active statements — the whole point of the card", () => {
    expect(parseTemplateInput(template(MAX_STATEMENTS)).ok).toBe(true);
  });

  it("rejects one more than the statement cap", () => {
    const result = parseTemplateInput(template(MAX_STATEMENTS + 1));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain(`at most ${MAX_STATEMENTS}`);
  });

  it("does not count deactivated statements against the cap", () => {
    // MAX_STATEMENTS active + 4 parked: the parked rows are stored, not printed.
    expect(
      parseTemplateInput(template(MAX_STATEMENTS + 4, { active: MAX_STATEMENTS })).ok,
    ).toBe(true);
  });

  it("requires a name", () => {
    const result = parseTemplateInput({ ...template(1), name: "   " });
    expect(result.ok).toBe(false);
  });

  it("rejects duplicate rating labels", () => {
    const result = parseTemplateInput({
      ...template(1),
      ratings: [{ label: "Always" }, { label: "always" }, { label: "Never" }],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain("appears twice");
  });

  it("rejects a category with no statements", () => {
    const result = parseTemplateInput({
      name: "Early Years",
      categories: [{ name: "Maths", statements: [] }],
    });
    expect(result.ok).toBe(false);
  });

  it("keeps ids so an edit updates rather than recreates", () => {
    const result = parseTemplateInput({
      name: "Early Years",
      ratings: [{ id: "opt-1", label: "Always" }, { id: "opt-2", label: "Never" }],
      categories: [
        { id: "cat-1", name: "Maths", statements: [{ id: "st-1", text: "Counts" }] },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.categories[0].id).toBe("cat-1");
    expect(result.value.categories[0].statements[0].id).toBe("st-1");
    expect(result.value.ratings[0].id).toBe("opt-1");
  });
});

describe("buildCardRows", () => {
  const categories = [
    {
      name: "Maths",
      display_order: 0,
      is_active: true,
      statements: [
        { id: "s1", text: "Counts", display_order: 0, is_active: true },
        { id: "s2", text: "Sorts", display_order: 1, is_active: true },
        { id: "s3", text: "Parked", display_order: 2, is_active: false },
      ],
    },
    {
      name: "Language",
      display_order: 1,
      is_active: true,
      statements: [{ id: "s4", text: "Speaks", display_order: 0, is_active: true }],
    },
  ];
  const ratings = [
    { id: "r1", label: "Always", display_order: 0 },
    { id: "r2", label: "Sometimes", display_order: 1 },
  ];

  it("numbers continuously and prints a heading per category", () => {
    const rows = buildCardRows(categories, ratings, {});
    expect(rows.map((r) => r.kind)).toEqual([
      "category",
      "statement",
      "statement",
      "category",
      "statement",
    ]);
    expect(rows.filter((r) => r.kind === "statement").map((r) => r.number)).toEqual([1, 2, 3]);
  });

  it("hides deactivated statements and ticks the chosen column", () => {
    const rows = buildCardRows(categories, ratings, { s1: "r1", s4: "r2" });
    expect(rows.some((r) => r.text === "Parked")).toBe(false);
    expect(rows.find((r) => r.text === "Counts")?.ratingIndex).toBe(0);
    expect(rows.find((r) => r.text === "Speaks")?.ratingIndex).toBe(1);
  });

  it("leaves a statement unticked when nothing has been saved", () => {
    const rows = buildCardRows(categories, ratings, {});
    expect(rows.find((r) => r.text === "Counts")?.ratingIndex).toBeNull();
  });

  it("reports completion against the statements that are actually printed", () => {
    expect(completion(categories, {})).toEqual({ rated: 0, total: 3, percent: 0 });
    expect(completion(categories, { s1: "r1", s2: "r2", s4: "r1" })).toEqual({
      rated: 3,
      total: 3,
      percent: 100,
    });
  });

  it("drops a category whose statements are all inactive", () => {
    const hidden = [
      {
        name: "Empty",
        display_order: 0,
        is_active: true,
        statements: [{ id: "x", text: "Parked", display_order: 0, is_active: false }],
      },
    ];
    expect(visibleCategories(hidden)).toHaveLength(0);
  });

  it(`never prints more than ${MAX_STATEMENTS} statements`, () => {
    const many = [
      {
        name: "Long",
        display_order: 0,
        is_active: true,
        statements: Array.from({ length: MAX_STATEMENTS }).map((_, i) => ({
          id: `m${i}`,
          text: `S${i}`,
          display_order: i,
          is_active: true,
        })),
      },
    ];
    const rows = buildCardRows(many, ratings, {}).filter((r) => r.kind === "statement");
    expect(rows).toHaveLength(MAX_STATEMENTS);
  });
});
