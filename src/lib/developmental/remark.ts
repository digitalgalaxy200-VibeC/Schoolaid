/**
 * The principal's remark for an Early Years card.
 *
 * DEVELOPED, NOT ACADEMIC. An academic card can summarise marks; a developmental
 * card has none. Everything here comes from the ratings the teacher recorded on
 * the indicators that belong to THIS child's template.
 *
 * THE SHAPE IS FIXED ON PURPOSE
 * -----------------------------
 * A principal's comment is read once, on a page already full of detail. So it is
 * capped at three sentences: how the child is progressing, what they are good at,
 * one thing to encourage, and a short closing. No counts, no indicator lists, no
 * attendance figures — the card already prints all of that, and repeating it
 * turns an observation into a report.
 *
 * WHAT IT WILL NOT DO
 * -------------------
 * - Invent a category, an indicator or a skill that is not in the template.
 * - Treat "Not Observed" as "Never": no observation is not a weakness.
 * - Judge the child. Areas for growth are named as encouragement.
 */

import type { Category, RatingOption } from "./types";

export type DevelopmentalRemarkInput = {
  categories: Category[];
  ratings: RatingOption[];
  /** statement id -> rating option id */
  values: Record<string, string>;
  /**
   * Accepted for the callers that already hold it, but deliberately NOT printed:
   * the attendance register is on the card, and a sentence about it would push the
   * comment past three sentences.
   */
  attendance?: { daysOpened: number | null; daysPresent: number | null } | null;
  /** Optional first name. Without one the remark says "the child". */
  childName?: string | null;
};

/** How one rating option reads when summarising. */
type Role = "strong" | "developing" | "never" | "notObserved";

type StatementFact = {
  text: string;
  categoryName: string;
  role: Role;
};

type CategoryFact = {
  name: string;
  rated: number;
  strong: number;
  needsSupport: number;
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function capitalise(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * A rating's role, decided by its label first and its position second.
 *
 * Labels win because a school may rename "Always" to "Consistently" or add a
 * column; position is only the fallback when the label says nothing useful.
 */
function roleFor(option: RatingOption, index: number, total: number): Role {
  const label = option.label.toLowerCase();
  if (/not\s*(yet\s*)?observ/.test(label) || /not\s*assess/.test(label)) return "notObserved";
  if (/\bnever\b/.test(label) || /\bnot\s*yet\b/.test(label)) return "never";
  if (index === 0) return "strong";
  if (index === total - 1 && total > 2) return "never";
  return "developing";
}

function collectFacts(input: DevelopmentalRemarkInput): StatementFact[] {
  const options = input.ratings
    .filter((rating) => rating.is_active !== false)
    .slice()
    .sort((a, b) => a.display_order - b.display_order);
  const roleByIndex = options.map((option, index) => roleFor(option, index, options.length));
  const indexById = new Map<string, number>();
  options.forEach((option, index) => {
    if (option.id) indexById.set(option.id, index);
  });

  const facts: StatementFact[] = [];
  for (const category of input.categories) {
    if (category.is_active === false) continue;
    for (const statement of category.statements) {
      if (statement.is_active === false) continue;
      const chosen = statement.id ? input.values[statement.id] : undefined;
      const index = chosen ? indexById.get(chosen) : undefined;
      if (index === undefined) continue;
      facts.push({
        text: statement.text,
        categoryName: category.name,
        role: roleByIndex[index] ?? "developing",
      });
    }
  }
  return facts;
}

function summariseCategories(facts: StatementFact[]): CategoryFact[] {
  const byCategory = new Map<string, CategoryFact>();
  for (const fact of facts) {
    let row = byCategory.get(fact.categoryName);
    if (!row) {
      row = { name: fact.categoryName, rated: 0, strong: 0, needsSupport: 0 };
      byCategory.set(fact.categoryName, row);
    }
    row.rated += 1;
    if (fact.role === "strong") row.strong += 1;
    if (fact.role === "developing" || fact.role === "never") row.needsSupport += 1;
  }
  return Array.from(byCategory.values());
}

function childSubject(input: DevelopmentalRemarkInput): string {
  const name = (input.childName ?? "").trim().split(/\s+/)[0];
  return name || "the child";
}

/**
 * Two sentences of substance at most, plus the closing.
 *
 * Order of business: progression, strengths, one area to encourage, closing.
 */
export function generateDevelopmentalRemark(input: DevelopmentalRemarkInput): string {
  const facts = collectFacts(input);
  // "Not Observed" says nothing about the child, so it never counts either way.
  const observed = facts.filter((fact) => fact.role !== "notObserved");
  const subject = childSubject(input);

  if (observed.length === 0) {
    return (
      `${capitalise(subject)} has had limited observation this term, so a full picture is not yet available. ` +
      `Continued observation will give a clearer view next term.`
    );
  }

  const strong = observed.filter((fact) => fact.role === "strong").length;
  const ratio = strong / observed.length;

  const progress =
    ratio >= 0.8
      ? "is making excellent developmental progress"
      : ratio >= 0.6
        ? "is making good developmental progress"
        : ratio >= 0.35
          ? "is making steady developmental progress"
          : "is developing steadily at their own pace";

  const categories = summariseCategories(observed);

  const strengths = categories
    .filter((row) => row.rated > 0 && row.strong / row.rated >= 0.6)
    .sort((a, b) => b.strong / b.rated - a.strong / a.rated)
    .slice(0, 2)
    .map((row) => row.name);

  const first = `${capitalise(subject)} ${progress}${
    strengths.length > 0 ? `, with particular strengths in ${joinList(strengths)}` : ""
  }.`;

  const sentences = [first];

  const needsSupport = categories
    .filter((row) => row.needsSupport > 0)
    .sort((a, b) => b.needsSupport / b.rated - a.needsSupport / a.rated)
    .slice(0, 2)
    .map((row) => row.name);

  if (needsSupport.length > 0) {
    sentences.push(
      `Continued encouragement in ${joinList(needsSupport)} will help strengthen ${
        needsSupport.length === 1 ? "this area" : "these skills"
      }.`,
    );
  }

  sentences.push(ratio >= 0.6 ? "Keep up the good work!" : "Keep up the good effort!");

  return sentences.join(" ");
}
