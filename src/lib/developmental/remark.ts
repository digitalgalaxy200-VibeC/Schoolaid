/**
 * The principal's remark for an Early Years card.
 *
 * There are no marks to summarise, so the remark is built from what the teacher
 * actually recorded: how the indicators were rated, which categories were
 * consistently strong, where more practice is needed, and attendance.
 *
 * Deterministic on purpose. It states what the data says and nothing more —
 * no invented behaviour, no adjectives the teacher did not tick.
 */

import type { Category, RatingOption } from "./types";

export type DevelopmentalRemarkInput = {
  categories: Category[];
  ratings: RatingOption[];
  /** statement id -> rating option id */
  values: Record<string, string>;
  attendance: { daysOpened: number | null; daysPresent: number | null } | null;
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function generateDevelopmentalRemark(input: DevelopmentalRemarkInput): string {
  const options = input.ratings
    .filter((rating) => rating.is_active !== false)
    .sort((a, b) => a.display_order - b.display_order);

  const indexById = new Map(
    options
      .map((option, index) => [option.id, index] as const)
      .filter((entry): entry is readonly [string, number] => typeof entry[0] === "string"),
  );

  const counts = new Array<number>(options.length).fill(0);
  let rated = 0;

  const categories = input.categories.map((category) => {
    let seen = 0;
    let strongest = 0;
    let weakest = 0;
    for (const statement of category.statements) {
      const chosen = statement.id ? input.values[statement.id] : undefined;
      const index = chosen ? indexById.get(chosen) : undefined;
      if (index === undefined) continue;
      seen += 1;
      rated += 1;
      counts[index] = (counts[index] ?? 0) + 1;
      if (index === 0) strongest += 1;
      if (index >= 2) weakest += 1;
    }
    return { name: category.name, seen, strongest, weakest };
  });

  const sentences: string[] = [];

  if (rated === 0) {
    sentences.push("No developmental indicators have been rated yet.");
  } else {
    const parts = [`${counts[0] ?? 0} rated ${options[0]?.label ?? "Always"}`];
    if (options.length > 1 && counts[1]) {
      parts.push(`${counts[1]} ${options[1].label}`);
    }
    if (options.length > 2) {
      const weaker = counts.slice(2).reduce((sum, value) => sum + value, 0);
      if (weaker > 0) {
        parts.push(`${weaker} ${options.slice(2).map((option) => option.label).join(" / ")}`);
      }
    }
    sentences.push(`Of ${rated} indicators, ${parts.join(", ")}.`);

    const strengths = categories
      .filter((category) => category.seen > 0 && category.strongest / category.seen >= 0.6)
      .sort((a, b) => b.strongest / b.seen - a.strongest / a.seen)
      .slice(0, 2)
      .map((category) => category.name);
    if (strengths.length > 0) {
      sentences.push(`Particular strengths were seen in ${joinList(strengths)}.`);
    }

    const needs = categories
      .filter((category) => category.seen > 0 && category.weakest / category.seen >= 0.5)
      .sort((a, b) => b.weakest / b.seen - a.weakest / a.seen)
      .slice(0, 2)
      .map((category) => category.name);
    if (needs.length > 0) {
      sentences.push(`More practice is encouraged in ${joinList(needs)}.`);
    }
  }

  const opened = input.attendance?.daysOpened;
  const present = input.attendance?.daysPresent;
  if (opened != null && present != null) {
    sentences.push(`The child was present for ${present} of ${opened} school days.`);
  }

  return sentences.join(" ");
}
