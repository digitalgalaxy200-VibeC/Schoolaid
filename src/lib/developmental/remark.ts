/**
 * The principal's remark for an Early Years card.
 *
 * DEVELOPED, NOT ACADEMIC. An academic card can summarise marks; a developmental
 * card has none. Everything here is derived from what the teacher actually
 * recorded — the ratings on the indicators that belong to THIS child's template,
 * the attendance register, and (when one exists) the previous assessment.
 *
 * THE THREE RULES THAT MATTER
 * ---------------------------
 * 1. Never invent. No category, indicator or skill is named unless it exists in
 *    the template passed in. Nothing is averaged into a "score".
 * 2. "Not Observed" is not "Never". A rating that was never applied says nothing
 *    about the child; treating it as a weakness would be a false accusation.
 * 3. Never a judgement of the child. Areas for growth are phrased as practice
 *    and encouragement, never as failure.
 *
 * The AI path (`ai-remark.ts`) is given the same facts through a prompt that
 * repeats these rules; this deterministic generator is what runs when AI is off,
 * over budget or failing, so a school is never left without a remark.
 */

import type { Category, RatingOption } from "./types";

export type DevelopmentalRemarkInput = {
  categories: Category[];
  ratings: RatingOption[];
  /** statement id -> rating option id */
  values: Record<string, string>;
  attendance: { daysOpened: number | null; daysPresent: number | null } | null;
  /** Optional first name. Without one the remark says "the child". */
  childName?: string | null;
  /**
   * The same child's earlier assessment, when one exists. Only statements whose
   * text appears in both assessments are compared, because a template may have
   * been edited between terms and a changed indicator is not a regression.
   */
  previous?: Omit<DevelopmentalRemarkInput, "previous" | "childName"> | null;
};

/** How one rating option reads when summarising. */
type Role = "strong" | "developing" | "never" | "notObserved";

type StatementFact = {
  text: string;
  categoryName: string;
  role: Role;
  /** Index into the ordered rating options; lower is better. */
  index: number;
};

type CategoryFact = {
  name: string;
  rated: number;
  strong: number;
  never: number;
  notObserved: number;
  /** Statements that need encouragement, strongest-need first. */
  needsSupport: string[];
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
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

function readOptions(ratings: RatingOption[]) {
  const options = ratings
    .filter((rating) => rating.is_active !== false)
    .slice()
    .sort((a, b) => a.display_order - b.display_order);
  const roleByIndex = options.map((option, index) => roleFor(option, index, options.length));
  const indexById = new Map<string, number>();
  options.forEach((option, index) => {
    if (option.id) indexById.set(option.id, index);
  });
  return { options, roleByIndex, indexById };
}

function collectFacts(input: DevelopmentalRemarkInput) {
  const { roleByIndex, indexById } = readOptions(input.ratings);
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
        index,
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
      row = {
        name: fact.categoryName,
        rated: 0,
        strong: 0,
        never: 0,
        notObserved: 0,
        needsSupport: [],
      };
      byCategory.set(fact.categoryName, row);
    }
    row.rated += 1;
    if (fact.role === "strong") row.strong += 1;
    if (fact.role === "never") {
      row.never += 1;
      row.needsSupport.push(fact.text);
    }
    if (fact.role === "notObserved") row.notObserved += 1;
    if (fact.role === "developing") row.needsSupport.push(fact.text);
  }

  return Array.from(byCategory.values());
}

/** Lower-case first letter so an indicator reads inside a sentence. */
function inline(text: string): string {
  const trimmed = text.trim().replace(/[.!]+$/, "");
  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
}

function childSubject(input: DevelopmentalRemarkInput): string {
  const name = (input.childName ?? "").trim().split(/\s+/)[0];
  return name || "the child";
}

function progressSentence(input: DevelopmentalRemarkInput): string | null {
  const previous = input.previous;
  if (!previous) return null;

  const now = new Map(collectFacts(input).map((fact) => [fact.text.toLowerCase().trim(), fact.index]));
  const before = new Map(collectFacts(previous).map((fact) => [fact.text.toLowerCase().trim(), fact.index]));

  let improved = 0;
  let same = 0;
  let slipped = 0;
  for (const [text, index] of now) {
    const previousIndex = before.get(text);
    if (previousIndex === undefined) continue;
    if (index < previousIndex) improved += 1;
    else if (index === previousIndex) same += 1;
    else slipped += 1;
  }

  const comparable = improved + same + slipped;
  if (comparable === 0) return null;

  if (improved === 0 && same === comparable) {
    return `Development has remained steady across the ${comparable} ${plural(comparable, "indicator", "indicators")} reviewed since the last assessment.`;
  }

  const parts: string[] = [];
  if (improved > 0)
    parts.push(
      `${improved === 1 ? "one" : improved} ${plural(improved, "indicator has", "indicators have")} improved`,
    );
  if (same > 0)
    parts.push(`${same === 1 ? "one" : same} ${plural(same, "has", "have")} stayed consistent`);
  if (slipped > 0)
    parts.push(`${slipped === 1 ? "one" : slipped} ${plural(slipped, "needs", "need")} continued support`);

  return `Since the last assessment, ${joinList(parts)}.`;
}

export function generateDevelopmentalRemark(input: DevelopmentalRemarkInput): string {
  const facts = collectFacts(input);
  const ratedCount = facts.length;
  const subject = childSubject(input);
  const sentences: string[] = [];

  if (ratedCount === 0) {
    sentences.push(`No developmental indicators have been rated yet for ${subject}.`);
    const previousSentence = progressSentence(input);
    if (previousSentence) sentences.push(previousSentence);
    appendAttendance(sentences, input);
    return sentences.join(" ");
  }

  const strong = facts.filter((fact) => fact.role === "strong").length;
  const notObserved = facts.filter((fact) => fact.role === "notObserved").length;
  const observed = ratedCount - notObserved;
  const needsWork = observed - strong;

  // ── Sentence 1: the shape of the assessment ────────────────────────────────
  if (observed === 0) {
    sentences.push(
      `There is not yet enough recorded observation for ${subject} this term, so a full developmental summary cannot be given.`,
    );
  } else if (needsWork === 0) {
    sentences.push(
      `${capitalise(subject)} demonstrated consistent achievement across all ${observed} ${plural(observed, "developmental indicator", "developmental indicators")} assessed.`,
    );
  } else if (strong === 0) {
    sentences.push(
      `${capitalise(subject)} is still developing across all ${observed} ${plural(observed, "developmental indicator", "developmental indicators")} assessed, with encouraging progress beginning to show.`,
    );
  } else {
    sentences.push(
      `Of the ${observed} developmental ${plural(observed, "indicator", "indicators")} assessed, ${subject} demonstrated consistent achievement in ${strong === 1 ? "one" : strong} ${plural(strong, "area", "areas")} and is developing further in the remaining ${needsWork === 1 ? "one" : needsWork}.`,
    );
  }

  // ── Not Observed is stated plainly, never as a difficulty ──────────────────
  if (notObserved > 0 && observed > 0) {
    sentences.push(
      notObserved === 1
        ? `One further indicator was not observed this term, so it is not counted either way.`
        : `A further ${notObserved} indicators were not observed this term, so they are not counted either way.`,
    );
  }

  // ── Sentence 2: strengths, named only when the ratings support them ────────
  const categories = summariseCategories(facts.filter((fact) => fact.role !== "notObserved"));
  const strengths = categories
    .filter((row) => row.rated > 0 && row.strong > 0 && row.strong / row.rated >= 0.6)
    .sort((a, b) => b.strong / b.rated - a.strong / a.rated)
    .slice(0, 2)
    .map((row) => row.name);

  if (strengths.length > 0) {
    sentences.push(`Particular strengths were observed in ${joinList(strengths)}.`);
  }

  // ── Sentence 3: encouragement, using the indicators themselves ─────────────
  const needingSupport = categories
    .filter((row) => row.rated > 0 && row.needsSupport.length > 0)
    .sort((a, b) => b.needsSupport.length - a.needsSupport.length)
    .slice(0, 2);

  const practiceAreas: string[] = [];
  for (const row of needingSupport) {
    for (const text of row.needsSupport.slice(0, 1)) {
      if (practiceAreas.length < 2) practiceAreas.push(inline(text));
    }
  }

  if (practiceAreas.length > 0) {
    // The indicator text is the school's own wording and may be a verb phrase
    // ("Counts objects correctly"), so it is introduced rather than conjugated
    // into the sentence — that would produce "help strengthen counts objects".
    sentences.push(
      `The following will benefit from continued encouragement and practice: ${joinList(practiceAreas)}.`,
    );
  }

  const previousSentence = progressSentence(input);
  if (previousSentence) sentences.push(previousSentence);

  appendAttendance(sentences, input);

  if (observed === 0) {
    sentences.push("Continued observation will give a fuller picture next term.");
  } else {
    sentences.push("Keep up the good progress!");
  }

  return sentences.join(" ");
}

function appendAttendance(sentences: string[], input: DevelopmentalRemarkInput): void {
  const opened = input.attendance?.daysOpened;
  const present = input.attendance?.daysPresent;
  if (opened == null || present == null) return;
  const name = (input.childName ?? "").trim().split(/\s+/)[0];
  sentences.push(
    `${name || "The child"} was present for ${present} of ${opened} school days.`,
  );
}

function capitalise(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}
