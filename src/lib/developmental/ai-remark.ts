/**
 * AI principal's remark for an Early Years developmental card.
 *
 * WHY THIS IS SEPARATE FROM THE ACADEMIC COMMENT
 * ----------------------------------------------
 * An academic remark is built from marks, grades and averages. A developmental
 * card has none of those — it has observations. Feeding it a marks prompt, or
 * letting a mark-shaped sentence through, produces comments about "performance"
 * that mean nothing to the parent of a four-year-old.
 *
 * So the two use different facts and different instructions. This module only
 * ever supplies categories, indicators, the four rating labels, attendance and
 * (when it exists) the previous assessment. `ai-remark.test.ts` asserts that no
 * mark-shaped vocabulary can appear in the request.
 *
 * FAILURE IS NOT AN ERROR
 * -----------------------
 * AI is an enhancement, not a dependency. When it is switched off, out of
 * credits, misconfigured or simply failing, the caller keeps the deterministic
 * comment from `remark.ts`. A school must always be able to publish a card.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { runAiCall } from "@/lib/ai/gateway";
import type { AiMessage } from "@/lib/ai/types";
import { generateDevelopmentalRemark, type DevelopmentalRemarkInput } from "./remark";

export const DEVELOPMENTAL_REMARK_FEATURE = "developmental_principal_remark";

/**
 * The instruction. Every numbered rule exists because the obvious prompt gets it
 * wrong: models reach for "scored", "average", "grade" and "struggling" by
 * default, and they treat a blank observation as a weakness.
 */
export const DEVELOPMENTAL_REMARK_SYSTEM_PROMPT = [
  "You write the Principal's Comment on an Early Years developmental report card.",
  "This is NOT an academic report card. The child has no subjects, marks, scores, grades, averages or percentages, and none may be mentioned or implied.",
  "",
  "You will be given the categories and indicators that belong to this child's own assessment template, the rating recorded against each, the rating totals, the attendance register, and sometimes the previous assessment.",
  "",
  "Rules:",
  "1. Use only the facts supplied. Never invent a category, an indicator, a skill, an event or a comparison that is not in the data.",
  "2. Summarise the overall developmental picture first: how many indicators were assessed and how the ratings fell.",
  "3. Name one or two developmental strengths, and only ones the ratings support.",
  "4. Where an indicator is rated as developing or never achieved, encourage further practice. Never embarrass, label or criticise the child. Words such as lazy, dull, weak, poor, failing or unintelligent are forbidden.",
  "5. 'Not Observed' is not 'Never'. It means there was no opportunity to observe the child. Never present it as a weakness, a failure or a missing skill; if a large number were not observed, say plainly that there is not yet enough observation for a complete picture.",
  "6. Mention attendance only when figures are supplied, and never claim it caused a developmental outcome.",
  "7. Only describe progress over time when a previous assessment is supplied. Never invent improvement.",
  "8. Do not repeat the teacher's comment, and do not list every indicator.",
  "9. Write 2 to 4 sentences of plain, warm, professional prose in the voice of a school leader, and end on an encouraging note.",
  "10. Reply with the comment only: no heading, no quotation marks, no explanation, no bullet points.",
].join("\n");

/** "Ada" / "the child" — the same subject form the deterministic generator uses. */
function childSubject(input: DevelopmentalRemarkInput): string {
  const name = (input.childName ?? "").trim().split(/\s+/)[0];
  return name || "the child";
}

/**
 * The facts, laid out for the model.
 *
 * Deliberately exhaustive per indicator: rule 1 only holds if the model can see
 * the child's actual template. Exporting it keeps the prompt testable without a
 * network call.
 */
export function buildDevelopmentalRemarkFacts(input: DevelopmentalRemarkInput): string {
  const options = input.ratings
    .filter((rating) => rating.is_active !== false)
    .slice()
    .sort((a, b) => a.display_order - b.display_order);
  const labelById = new Map<string, string>();
  options.forEach((option) => {
    if (option.id) labelById.set(option.id, option.label);
  });

  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.label, 0);

  const lines: string[] = [];
  let assessed = 0;

  for (const category of input.categories) {
    if (category.is_active === false) continue;
    const statements = category.statements.filter((statement) => statement.is_active !== false);
    if (statements.length === 0) continue;

    lines.push(`Category: ${category.name}`);
    for (const statement of statements) {
      const chosen = statement.id ? input.values[statement.id] : undefined;
      const label = chosen ? labelById.get(chosen) : undefined;
      if (!label) {
        lines.push(`- ${statement.text} — not rated`);
        continue;
      }
      assessed += 1;
      counts.set(label, (counts.get(label) ?? 0) + 1);
      lines.push(`- ${statement.text} — ${label}`);
    }
  }

  const totals = options
    .map((option) => `${option.label}: ${counts.get(option.label) ?? 0}`)
    .join(", ");

  const out: string[] = [
    `Child: ${childSubject(input)}`,
    `Developmental indicators assessed: ${assessed}`,
    `Rating totals — ${totals}`,
    "",
    "Indicator detail:",
    ...lines,
  ];

  const opened = input.attendance?.daysOpened;
  const present = input.attendance?.daysPresent;
  if (opened != null && present != null) {
    out.push("", `Attendance: present ${present} of ${opened} school days.`);
  }

  if (input.previous) {
    const previousOptions = input.previous.ratings
      .filter((rating) => rating.is_active !== false)
      .slice()
      .sort((a, b) => a.display_order - b.display_order);
    const previousLabelById = new Map<string, string>();
    previousOptions.forEach((option, index) => {
      if (option.id) previousLabelById.set(option.id, option.label);
      void index;
    });

    const previousByText = new Map<string, string>();
    for (const category of input.previous.categories) {
      if (category.is_active === false) continue;
      for (const statement of category.statements) {
        if (statement.is_active === false) continue;
        const chosen = statement.id ? input.previous.values[statement.id] : undefined;
        const label = chosen ? previousLabelById.get(chosen) : undefined;
        if (label) previousByText.set(statement.text.toLowerCase().trim(), label);
      }
    }

    const compared: string[] = [];
    for (const category of input.categories) {
      if (category.is_active === false) continue;
      for (const statement of category.statements) {
        if (statement.is_active === false) continue;
        const chosen = statement.id ? input.values[statement.id] : undefined;
        const now = chosen ? labelById.get(chosen) : undefined;
        const before = previousByText.get(statement.text.toLowerCase().trim());
        if (!now || !before) continue;
        compared.push(`- ${statement.text}: previously ${before}, now ${now}`);
      }
    }

    if (compared.length > 0) {
      out.push("", "Previous assessment (same indicators):", ...compared);
    }
  }

  return out.join("\n");
}

export function buildDevelopmentalRemarkMessages(input: DevelopmentalRemarkInput): AiMessage[] {
  return [
    { role: "system", content: DEVELOPMENTAL_REMARK_SYSTEM_PROMPT },
    {
      role: "user",
      content: `${buildDevelopmentalRemarkFacts(input)}\n\nWrite the Principal's Comment.`,
    },
  ];
}

export type DevelopmentalRemarkResult = {
  text: string;
  /** Which engine produced it, so the UI can say so. */
  source: "ai" | "generated";
  /** Set when AI was tried and did not answer; the text is the fallback. */
  aiError?: string;
};

/** Models like to wrap the answer in quotes or a label; strip the obvious ones. */
export function tidyRemark(text: string): string {
  let out = text.trim();
  out = out.replace(/^(principal'?s? (comment|remark)\s*[:\-]\s*)/i, "");
  if (
    (out.startsWith('"') && out.endsWith('"')) ||
    (out.startsWith("“") && out.endsWith("”")) ||
    (out.startsWith("'") && out.endsWith("'"))
  ) {
    out = out.slice(1, -1).trim();
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Ask the AI for one child's comment, falling back to the deterministic one.
 *
 * Never throws: the caller is publishing a report card, and an AI outage must not
 * stop that.
 */
export async function generateDevelopmentalRemarkWithAi(
  db: SupabaseClient,
  args: {
    schoolId: string;
    actorProfileId?: string | null;
    input: DevelopmentalRemarkInput;
  },
): Promise<DevelopmentalRemarkResult> {
  const fallback = generateDevelopmentalRemark(args.input);

  try {
    const outcome = await runAiCall({
      supabase: db,
      schoolId: args.schoolId,
      actorProfileId: args.actorProfileId ?? null,
      feature: DEVELOPMENTAL_REMARK_FEATURE,
      capability: "text",
      messages: buildDevelopmentalRemarkMessages(args.input),
      options: { temperature: 0.4, maxOutputTokens: 240, timeoutMs: 25_000 },
    });

    if (outcome.status !== "success") {
      const reason =
        outcome.status === "refused_disabled"
          ? outcome.reason
          : outcome.status === "refused_no_credits"
            ? "This school has no AI credits left."
            : outcome.error;
      return { text: fallback, source: "generated", aiError: reason };
    }

    if (outcome.result.kind !== "chat") {
      return { text: fallback, source: "generated", aiError: "The AI returned an unexpected result." };
    }

    const text = tidyRemark(outcome.result.text);
    // A model that answers with a fragment is worse than the deterministic
    // remark, which is at least complete and true.
    if (text.length < 40) {
      return { text: fallback, source: "generated", aiError: "The AI reply was too short to use." };
    }

    return { text, source: "ai" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The AI service could not be reached.";
    return { text: fallback, source: "generated", aiError: message };
  }
}
