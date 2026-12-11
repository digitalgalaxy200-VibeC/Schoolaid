import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DevelopmentalCard,
  type DevelopmentalCardData,
} from "@/components/developmental/DevelopmentalCard";
import { buildCardRows, type Category, type DevelopmentalCardTheme, type RatingOption } from "@/lib/developmental/types";

const ratings: RatingOption[] = [
  { id: "always", label: "Always", display_order: 0, is_active: true },
  { id: "sometimes", label: "Sometimes", display_order: 1, is_active: true },
  { id: "never", label: "Never", display_order: 2, is_active: true },
  { id: "not-observed", label: "Not Observed", display_order: 3, is_active: true },
];

const categories: Category[] = [
  {
    id: "maths",
    name: "Mathematical Skills",
    display_order: 0,
    is_active: true,
    statements: [{ id: "m1", text: "Counts up to five", display_order: 0, is_active: true }],
  },
  {
    id: "english",
    name: "English Language and Communication",
    display_order: 1,
    is_active: true,
    statements: [{ id: "e1", text: "Speaks in short sentences", display_order: 0, is_active: true }],
  },
  {
    id: "social",
    name: "Social and Emotional Development",
    display_order: 2,
    is_active: true,
    statements: [{ id: "s1", text: "Plays with others", display_order: 0, is_active: true }],
  },
  {
    id: "arts",
    name: "Creative Arts and Expression",
    display_order: 3,
    is_active: true,
    statements: [{ id: "a1", text: "Paints and colours", display_order: 0, is_active: true }],
  },
  {
    id: "physical",
    name: "Physical and Health Education",
    display_order: 4,
    is_active: true,
    statements: [{ id: "p1", text: "Takes part in games", display_order: 0, is_active: true }],
  },
];

const values = { m1: "always", e1: "always", s1: "sometimes", a1: "never", p1: "not-observed" };

function cardData(
  rows = buildCardRows(categories, ratings, values),
  theme: DevelopmentalCardTheme = "colourful",
): DevelopmentalCardData {
  return {
    school: { name: "Sunrise Academy", logo_url: null, motto: "Learn and Grow" },
    student: {
      name: "Ada Example",
      class_name: "Nursery 2",
      term: "First Term",
      session: "2026/2027",
      gender: "Female",
    },
    attendance: { daysOpened: 60, daysPresent: 54, daysAbsent: 6 },
    vacation: "12 Dec 2026",
    resumption: "8 Jan 2027",
    teacherRemark: "A cheerful learner.",
    principalRemark: "Keep growing.",
    templateName: "Early Years",
    theme,
    ratings: ratings.map((r) => r.label),
    rows,
  };
}

function render(data: DevelopmentalCardData): string {
  return renderToStaticMarkup(createElement(DevelopmentalCard, { data }));
}

describe("DevelopmentalCard — v2 category colours", () => {
  const markup = render(cardData());

  it("prints the agreed emoji for all five standard categories", () => {
    for (const emoji of ["🔢", "📚", "🤝", "🎨", "🏃"]) {
      expect(markup).toContain(emoji);
    }
  });

  it("prints each category's colour and tint", () => {
    const lower = markup.toLowerCase();
    for (const hex of [
      "#b45309",
      "#fff4d6",
      "#be185d",
      "#fdebf3",
      "#15803d",
      "#eaf7ee",
      "#7e22ce",
      "#f4ecfb",
      "#b91c1c",
      "#fdecea",
    ]) {
      expect(lower).toContain(hex);
    }
  });

  it("leaves the assessment table and rating columns unchanged", () => {
    expect(markup).toContain("DEVELOPMENTAL ASSESSMENT");
    expect(markup).toContain("ALWAYS");
    expect(markup).toContain("SOMETIMES");
    expect(markup).toContain("NEVER");
    expect(markup).toContain("NOT OBSERVED");
    expect(markup).toContain("Counts up to five");
    expect(markup).toContain("Takes part in games");
    expect((markup.match(/✓/g) ?? []).length).toBe(5);
  });

  it("keeps the identity blocks around the table", () => {
    expect(markup).toContain("Sunrise Academy");
    expect(markup).toContain("Ada Example");
    expect(markup).toContain("ATTENDANCE RECORD");
    expect(markup).toContain("TEACHER&#x27;S REMARK");
    expect(markup).toContain("PRINCIPAL&#x27;S REMARK");
  });

  it("prints the gender the school recorded", () => {
    // The card used to be handed gender: null by every caller, so a child with a
    // gender on file still printed a dash.
    expect(markup).toContain("Female");

    const without = render({
      ...cardData(),
      student: { ...cardData().student, gender: null },
    });
    expect(without).not.toContain("Female");
  });

  it("gives a school-specific category a fallback icon and colour", () => {
    const custom: Category[] = [
      {
        id: "custom",
        name: "Understanding Our World",
        display_order: 0,
        is_active: true,
        statements: [{ id: "u1", text: "Explores nature", display_order: 0, is_active: true }],
      },
    ];
    const customMarkup = render(cardData(buildCardRows(custom, ratings, {})));
    expect(customMarkup).toContain("🌟");
    expect(customMarkup.toLowerCase()).toContain("#0e7490");
  });
});

describe("DevelopmentalCard — classic design is preserved", () => {
  const classic = render(cardData(undefined, "classic"));

  it("does not print category icons or category colours", () => {
    for (const emoji of ["🔢", "📚", "🤝", "🎨", "🏃"]) {
      expect(classic).not.toContain(emoji);
    }
    expect(classic.toLowerCase()).not.toContain("#b45309");
    expect(classic.toLowerCase()).not.toContain("#fff4d6");
  });

  it("keeps the original blue headings and the same table", () => {
    expect(classic).toContain("Mathematical Skills");
    expect(classic).toContain("DEVELOPMENTAL ASSESSMENT");
    expect(classic).toContain("#2748A9");
    expect((classic.match(/✓/g) ?? []).length).toBe(5);
  });

  it("is the default when no theme is supplied", () => {
    const { theme: _theme, ...withoutTheme } = cardData();
    const rendered = render(withoutTheme as DevelopmentalCardData);
    expect(rendered).not.toContain("🔢");
    expect(rendered).toContain("Mathematical Skills");
  });
});

describe("DevelopmentalCard — 25-statement cap", () => {
  const names = [
    "Numeracy",
    "Literacy",
    "Communication Skills",
    "Personal, Social & Emotional Development",
    "Health & Self-Care",
    "Physical Development",
  ];
  const counts = [5, 5, 5, 5, 4, 1]; // 25 indicators

  const bigCategories: Category[] = names.map((name, c) => ({
    id: `big-${c}`,
    name,
    display_order: c,
    is_active: true,
    statements: Array.from({ length: counts[c] }).map((_, i) => ({
      id: `big-${c}-${i}`,
      text: `Indicator ${c + 1}.${i + 1}`,
      display_order: i,
      is_active: true,
    })),
  }));

  const bigValues: Record<string, string> = {};
  for (const c of bigCategories) {
    for (const s of c.statements) bigValues[s.id!] = "always";
  }

  const markup = render(cardData(buildCardRows(bigCategories, ratings, bigValues), "classic"));

  it("renders all 25 indicators and ticks", () => {
    expect((markup.match(/✓/g) ?? []).length).toBe(25);
    expect(markup).toContain("Indicator 6.1");
  });

  it("compacts the rows so 25 fit one page", () => {
    expect(markup).toContain("height:21px");
    expect(markup).toContain("font-size:9.5px");
  });

  it("keeps all six category headings", () => {
    for (const name of names) {
      expect(markup).toContain(name.replace(/&/g, "&amp;"));
    }
  });
});

describe("DevelopmentalCard — emoji in a category name", () => {
  const named: Category[] = [
    {
      id: "n1",
      name: "🔢 Numeracy",
      display_order: 0,
      is_active: true,
      statements: [{ id: "n1s", text: "Counts", display_order: 0, is_active: true }],
    },
    {
      id: "n2",
      name: "💬 Communication Skills",
      display_order: 1,
      is_active: true,
      statements: [{ id: "n2s", text: "Talks", display_order: 0, is_active: true }],
    },
    {
      id: "n3",
      name: "🧼 Health & Self-Care",
      display_order: 2,
      is_active: true,
      statements: [{ id: "n3s", text: "Washes", display_order: 0, is_active: true }],
    },
  ];
  const rows = buildCardRows(named, ratings, { n1s: "always", n2s: "sometimes", n3s: "never" });
  const rendered = render(cardData(rows, "colourful"));

  it("prints the name's own emoji once, not twice", () => {
    expect((rendered.match(/🔢/g) ?? []).length).toBe(1);
    expect((rendered.match(/💬/g) ?? []).length).toBe(1);
    expect((rendered.match(/🧼/g) ?? []).length).toBe(1);
  });

  it("still applies the category colour", () => {
    const lower = rendered.toLowerCase();
    expect(lower).toContain("#b45309"); // Numeracy
    expect(lower).toContain("#4338ca"); // Communication Skills
    expect(lower).toContain("#0f766e"); // Health & Self-Care
  });
});
