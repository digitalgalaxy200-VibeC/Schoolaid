import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Category, RatingOption } from "@/lib/developmental/types";

vi.mock("@/lib/ai/gateway", () => ({
  runAiCall: vi.fn(),
}));

import { runAiCall } from "@/lib/ai/gateway";
import {
  DEVELOPMENTAL_REMARK_SYSTEM_PROMPT,
  buildDevelopmentalRemarkFacts,
  buildDevelopmentalRemarkMessages,
  generateDevelopmentalRemarkWithAi,
  tidyRemark,
} from "@/lib/developmental/ai-remark";
import type { DevelopmentalRemarkInput } from "@/lib/developmental/remark";

const ratings: RatingOption[] = [
  { id: "always", label: "Always", display_order: 0 },
  { id: "sometimes", label: "Sometimes", display_order: 1 },
  { id: "never", label: "Never", display_order: 2 },
  { id: "not-observed", label: "Not Observed", display_order: 3 },
];

const categories: Category[] = [
  {
    id: "c1",
    name: "Numeracy",
    display_order: 0,
    is_active: true,
    statements: [
      { id: "n1", text: "Counts objects correctly", display_order: 0, is_active: true },
      { id: "n2", text: "Traces numbers", display_order: 1, is_active: true },
    ],
  },
  {
    id: "c2",
    name: "Communication Skills",
    display_order: 1,
    is_active: true,
    statements: [
      { id: "s1", text: "Communicates with others", display_order: 0, is_active: true },
    ],
  },
];

const baseInput: DevelopmentalRemarkInput = {
  categories,
  ratings,
  values: { n1: "sometimes", n2: "not-observed", s1: "always" },
  attendance: { daysOpened: 102, daysPresent: 98 },
  childName: "Adepoju Mikel",
};

describe("developmental remark prompt — separation from academic", () => {
  it("forbids marks, grades and averages outright", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "no subjects, marks, scores, grades, averages or percentages",
    );
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toMatch(/NOT an academic report card/i);
  });

  it("states that Not Observed is not Never", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("'Not Observed' is not 'Never'");
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "Never present it as a weakness, a failure or a missing skill",
    );
  });

  it("forbids inventing progress and forbids shaming language", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "Only describe progress over time when a previous assessment is supplied",
    );
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toMatch(/lazy, dull, weak, poor, failing/);
  });

  it("sends no academic figures in the facts", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).not.toMatch(/\bscore|\bgrade|\baverage|\bpercentage|\bexam\b/i);
  });
});

describe("developmental remark prompt — uses the child's own template", () => {
  it("lists the actual categories and indicators", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).toContain("Category: Numeracy");
    expect(facts).toContain("Category: Communication Skills");
    expect(facts).toContain("- Counts objects correctly — Sometimes");
    expect(facts).toContain("- Traces numbers — Not Observed");
    expect(facts).toContain("- Communicates with others — Always");
  });

  it("reports rating totals for every option on the template", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).toContain("Rating totals — Always: 1, Sometimes: 1, Never: 0, Not Observed: 1");
    expect(facts).toContain("Developmental indicators assessed: 3");
  });

  it("marks unrated indicators without counting them", () => {
    const facts = buildDevelopmentalRemarkFacts({
      ...baseInput,
      values: { s1: "always" },
    });
    expect(facts).toContain("- Counts objects correctly — not rated");
    expect(facts).toContain("Developmental indicators assessed: 1");
  });

  it("carries attendance through", () => {
    expect(buildDevelopmentalRemarkFacts(baseInput)).toContain(
      "Attendance: present 98 of 102 school days.",
    );
  });

  it("omits attendance when it is missing", () => {
    const facts = buildDevelopmentalRemarkFacts({ ...baseInput, attendance: null });
    expect(facts).not.toContain("Attendance:");
  });

  it("produces different facts for a class with a different template", () => {
    const other: Category[] = [
      {
        id: "x1",
        name: "Health & Self-Care",
        display_order: 0,
        is_active: true,
        statements: [
          { id: "h1", text: "Washes hands properly", display_order: 0, is_active: true },
        ],
      },
    ];
    const facts = buildDevelopmentalRemarkFacts({
      ...baseInput,
      categories: other,
      values: { h1: "always" },
    });
    expect(facts).toContain("Health & Self-Care");
    expect(facts).toContain("Washes hands properly");
    expect(facts).not.toContain("Numeracy");
    expect(facts).not.toContain("Communication Skills");
  });
});

describe("developmental remark prompt — previous assessment", () => {
  it("is silent about progress when there is no previous assessment", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).not.toContain("Previous assessment");
    expect(facts).not.toMatch(/previously/i);
  });

  it("compares matching indicators when a previous assessment exists", () => {
    const previous: DevelopmentalRemarkInput = {
      categories,
      ratings,
      values: { n1: "never", n2: "not-observed", s1: "always" },
      attendance: null,
    };
    const facts = buildDevelopmentalRemarkFacts({ ...baseInput, previous });
    expect(facts).toContain("Previous assessment (same indicators):");
    expect(facts).toContain("- Counts objects correctly: previously Never, now Sometimes");
    expect(facts).toContain("- Communicates with others: previously Always, now Always");
  });
});

describe("buildDevelopmentalRemarkMessages", () => {
  it("sends a system instruction and one user turn of facts", () => {
    const messages = buildDevelopmentalRemarkMessages(baseInput);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT);
    expect(messages[1].role).toBe("user");
    expect(String(messages[1].content)).toContain("Write the Principal's Comment");
  });
});

describe("tidyRemark", () => {
  it("strips a label and wrapping quotes", () => {
    expect(tidyRemark('Principal\'s Comment: "Ada is doing well."')).toBe("Ada is doing well.");
    expect(tidyRemark("“Ada is doing well.”")).toBe("Ada is doing well.");
  });

  it("collapses whitespace", () => {
    expect(tidyRemark("Ada   is\ndoing well.")).toBe("Ada is doing well.");
  });
});

describe("generateDevelopmentalRemarkWithAi — fallback", () => {
  beforeEach(() => {
    vi.mocked(runAiCall).mockReset();
  });

  it("returns the deterministic remark when AI is switched off", async () => {
    vi.mocked(runAiCall).mockResolvedValue({
      status: "refused_disabled",
      reason: "AI is not enabled for this school.",
    });

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("generated");
    expect(result.aiError).toContain("not enabled");
    expect(result.text).toContain("Of the 2 developmental indicators assessed");
  });

  it("uses the AI text when the model answers properly", async () => {
    vi.mocked(runAiCall).mockResolvedValue({
      status: "success",
      provider: "deepseek",
      model: "deepseek-chat",
      creditsCharged: 0,
      attempts: [],
      result: {
        kind: "chat",
        text: '"Adepoju communicates confidently and is making steady progress with counting."',
        model: "deepseek-chat",
        provider: "deepseek",
      },
    });

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("ai");
    expect(result.text).toBe(
      "Adepoju communicates confidently and is making steady progress with counting.",
    );
  });

  it("falls back when the model returns a fragment", async () => {
    vi.mocked(runAiCall).mockResolvedValue({
      status: "success",
      provider: "deepseek",
      model: "deepseek-chat",
      creditsCharged: 0,
      attempts: [],
      result: { kind: "chat", text: "Good.", model: "deepseek-chat", provider: "deepseek" },
    });

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("generated");
    expect(result.text).toContain("Of the 2 developmental indicators assessed");
  });

  it("never throws when the gateway itself blows up", async () => {
    vi.mocked(runAiCall).mockRejectedValue(new Error("socket hang up"));

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("generated");
    expect(result.aiError).toContain("socket hang up");
    expect(result.text.length).toBeGreaterThan(20);
  });
});
