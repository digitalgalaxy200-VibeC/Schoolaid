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
 * ever supplies categories, indicators and the four rating labels.
 *
 * THE COMMENT IS DELIBERATELY SHORT
 * ---------------------------------
 * Three sentences, 30–45 words. A principal's comment sits on a page that already
 * prints every indicator and its tick; repeating any of that turns an observation
 * into a report. No counts, no indicator lists, no attendance figures.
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
 * wrong: models reach for counts and indicator lists by default, and they treat a
 * blank observation as a weakness.
 */
export const DEVELOPMENTAL_REMARK_SYSTEM_PROMPT = [
  "You write the Principal's Comment on an Early Years developmental report card.",
  "This is NOT an academic report card. The child has no subjects, marks, scores, grades, averages or percentages, and none may be mentioned or implied.",
  "",
  "You will be given the categories and indicators that belong to this child's own assessment template and the rating recorded against each. Some indicators may be marked 'not rated'.",
  "",
  "Rules:",
  "1. Use only the facts supplied. Never invent a category, an indicator, a skill or an event.",
  "2. Write THREE sentences at most, and keep the whole comment between 30 and 45 words. Shorter is better than longer.",
  "3. Sentence one: how the child is progressing overall, and one or two developmental strengths named by CATEGORY (for example 'Numeracy and Social Skills').",
  "4. Sentence two, only when the data supports it: one area that would benefit from continued encouragement, named by CATEGORY.",
  "5. Sentence three: a short, warm, positive closing.",
  "6. Do not list indicators, do not say how many were rated, do not quote rating counts, and do not mention attendance.",
  "7. 'Not Observed' means there was no opportunity to observe the child. Never present it as a weakness, and never describe it as 'Never'.",
  "8. Never embarrass, label or criticise the child. Words such as lazy, dull, weak, poor, failing or unintelligent are forbidden.",
  "9. Do not repeat the teacher's comment.",
  "10. Reply with the comment only: no heading, no quotation marks, no explanation, no bullet points.",
  "",
  "A comment in the right shape reads like this:",
  "\"Abiola is making good developmental progress, with particular strengths in Numeracy and Social Skills. Continued encouragement in Literacy and Self-Care will help strengthen these skills. Keep up the good work!\"",
  "That is one example of the shape only. Write from the assessment data you are given, never from that sentence.",
].join("\n");

/** "Ada" / "the child" — the same subject form the deterministic generator uses. */
function childSubject(input: DevelopmentalRemarkInput): string {
  const name = (input.childName ?? "").trim().split(/\s+/)[0];
  return name || "the child";
}

/**
 * The evidence, laid out for the model.
 *
 * Deliberately per indicator: rule 1 only holds if the model can see the child's
 * actual template. No totals are included, so there is nothing to quote.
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

  const lines: string[] = [];
  for (const category of input.categories) {
    if (category.is_active === false) continue;
    const statements = category.statements.filter((statement) => statement.is_active !== false);
    if (statements.length === 0) continue;

    const rated = statements.map((statement) => {
      const chosen = statement.id ? input.values[statement.id] : undefined;
      const label = chosen ? labelById.get(chosen) : undefined;
      return { text: statement.text, label: label ?? null };
    });

    lines.push(`Category: ${category.name}`);
    for (const row of rated) {
      lines.push(`- ${row.text} — ${row.label ?? "not rated"}`);
    }
  }

  return [`Child: ${childSubject(input)}`, "", "Indicator detail:", ...lines].join("\n");
}

export function buildDevelopmentalRemarkMessages(input: DevelopmentalRemarkInput): AiMessage[] {
  return [
    { role: "system", content: DEVELOPMENTAL_REMARK_SYSTEM_PROMPT },
    {
      role: "user",
      content: `${buildDevelopmentalRemarkFacts(input)}\n\nWrite the Principal's Comment: at most three sentences, 30 to 45 words.`,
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

/** Sentences in a piece of prose, for the length guard. */
export function countSentences(text: string): number {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean).length;
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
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
      options: { temperature: 0.4, maxOutputTokens: 180, timeoutMs: 25_000 },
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
    // The brief is 2–3 sentences and 30–45 words. An answer that ignores it is
    // worse than the deterministic remark, which is at least the right shape.
    if (text.length < 40 || countSentences(text) > 4 || countWords(text) > 60) {
      return {
        text: fallback,
        source: "generated",
        aiError: "The AI reply did not meet the length the comment requires.",
      };
    }

    return { text, source: "ai" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The AI service could not be reached.";
    return { text: fallback, source: "generated", aiError: message };
  }
}
