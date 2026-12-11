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
  countSentences,
  countWords,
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
  childName: "Abiola Adeyemi",
};

describe("developmental remark prompt — separation from academic", () => {
  it("forbids marks, grades and averages outright", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "no subjects, marks, scores, grades, averages or percentages",
    );
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toMatch(/NOT an academic report card/i);
  });

  it("states that Not Observed is not Never", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("'Not Observed' means there was no opportunity to observe");
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("never describe it as 'Never'");
  });

  it("forbids shaming language", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toMatch(/lazy, dull, weak, poor, failing/);
  });
});

describe("developmental remark prompt — the brief", () => {
  it("demands at most three sentences and 30–45 words", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("THREE sentences at most");
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("between 30 and 45 words");
  });

  it("forbids counts, indicator lists and attendance", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "Do not list indicators, do not say how many were rated, do not quote rating counts, and do not mention attendance",
    );
  });

  it("names strengths and gaps by category", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("one or two developmental strengths named by CATEGORY");
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain(
      "one area that would benefit from continued encouragement, named by CATEGORY",
    );
  });

  it("carries a shape example without inviting a copy", () => {
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("Abiola is making good developmental progress");
    expect(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT).toContain("never from that sentence");
  });
});

describe("developmental remark facts", () => {
  it("lists the actual categories and indicators", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).toContain("Category: Numeracy");
    expect(facts).toContain("Category: Communication Skills");
    expect(facts).toContain("- Counts objects correctly — Sometimes");
    expect(facts).toContain("- Traces numbers — Not Observed");
    expect(facts).toContain("- Communicates with others — Always");
  });

  it("marks unrated indicators plainly", () => {
    const facts = buildDevelopmentalRemarkFacts({ ...baseInput, values: { s1: "always" } });
    expect(facts).toContain("- Counts objects correctly — not rated");
  });

  it("sends no totals, attendance or academic figures", () => {
    const facts = buildDevelopmentalRemarkFacts(baseInput);
    expect(facts).not.toMatch(/Rating totals|Attendance|\bscore|\bgrade|\baverage|\bpercentage/i);
    expect(facts).not.toMatch(/\b\d+\b/);
  });

  it("produces different facts for a different template", () => {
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
    expect(facts).not.toContain("Numeracy");
  });
});

describe("buildDevelopmentalRemarkMessages", () => {
  it("sends a system instruction and one user turn of facts", () => {
    const messages = buildDevelopmentalRemarkMessages(baseInput);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(DEVELOPMENTAL_REMARK_SYSTEM_PROMPT);
    expect(messages[1].role).toBe("user");
    expect(String(messages[1].content)).toContain("at most three sentences");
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

describe("countSentences / countWords", () => {
  it("counts like a reader would", () => {
    const text =
      "Abiola is making good developmental progress, with particular strengths in Numeracy. Continued encouragement in Literacy will help. Keep up the good work!";
    expect(countSentences(text)).toBe(3);
    expect(countWords(text)).toBeGreaterThan(20);
  });
});

describe("generateDevelopmentalRemarkWithAi", () => {
  beforeEach(() => {
    vi.mocked(runAiCall).mockReset();
  });

  const aiSays = (text: string) =>
    vi.mocked(runAiCall).mockResolvedValue({
      status: "success",
      provider: "deepseek",
      model: "deepseek-chat",
      creditsCharged: 0,
      attempts: [],
      result: { kind: "chat", text, model: "deepseek-chat", provider: "deepseek" },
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
    expect(result.text.startsWith("Abiola ")).toBe(true);
  });

  it("uses the AI text when the model keeps to the brief", async () => {
    aiSays(
      "Abiola is making good developmental progress, with particular strengths in Communication Skills. Continued encouragement in Numeracy will help. Keep up the good work!",
    );

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("ai");
    expect(countSentences(result.text)).toBeLessThanOrEqual(3);
  });

  it("falls back when the model rambles past the brief", async () => {
    aiSays(
      "Abiola is making good progress. Of the many indicators assessed, several were always and some were sometimes, and not observed appeared too. " +
        "Particular strengths were seen in Communication Skills. Numeracy needs work. Attendance was strong. Traces numbers should be practised at home. Keep up the good work!",
    );

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("generated");
    expect(result.aiError).toContain("length");
  });

  it("falls back when the model returns a fragment", async () => {
    aiSays("Good.");

    const result = await generateDevelopmentalRemarkWithAi({} as never, {
      schoolId: "school-1",
      input: baseInput,
    });

    expect(result.source).toBe("generated");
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
