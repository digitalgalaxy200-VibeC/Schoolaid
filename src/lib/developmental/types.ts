/**
 * Developmental assessment — the shape of a template, and its limits.
 *
 * A developmental card is ONE A4 page, so it holds at most twenty-five statements.
 * That number is the whole reason the card needs no pagination: twenty-five rows fit
 * with compact row heights, a twenty-sixth would not. The cap is repeated in the
 * database trigger, the API validation and the editor, because a limit only one
 * layer knows about is a limit that gets bypassed. The platform's Early Years
 * default uses 17.
 */

export const MAX_STATEMENTS = 25;
export const MAX_CATEGORIES = 12;
export const MAX_RATING_OPTIONS = 6;
export const MIN_RATING_OPTIONS = 2;

/** The four the spec asks for. A school may rename them, and add or remove. */
export const DEFAULT_RATING_LABELS = ["Always", "Sometimes", "Never", "Not Observed"];

export type RatingOption = {
  id?: string;
  label: string;
  display_order: number;
  /** Removed options are deactivated, never deleted — a recorded rating points here. */
  is_active?: boolean;
};

export type Statement = {
  id?: string;
  text: string;
  display_order: number;
  is_active: boolean;
};

export type Category = {
  id?: string;
  name: string;
  description?: string | null;
  display_order: number;
  is_active: boolean;
  statements: Statement[];
};

/**
 * The visual design a developmental card is printed with.
 *
 * `classic` is the original SchoolAid card and the default everywhere, so an old
 * template or a card published before themes existed keeps its exact look.
 * `colourful` is the Early Years treatment with a colour and icon per category.
 */
export type DevelopmentalCardTheme = "classic" | "colourful";

export const DEFAULT_DEVELOPMENTAL_THEME: DevelopmentalCardTheme = "classic";

/** Anything unrecognised (including NULL from an older row) is the classic card. */
export function normalizeDevelopmentalTheme(value: unknown): DevelopmentalCardTheme {
  return value === "colourful" ? "colourful" : DEFAULT_DEVELOPMENTAL_THEME;
}

export type DevelopmentalTemplate = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  /** Bumped on each save; copied onto a published card when it is issued. */
  version?: number;
  /** The card design this template prints with. */
  theme?: DevelopmentalCardTheme;
  categories: Category[];
  ratings: RatingOption[];
};

/** A saved rating, flattened for the teacher screen and the card. */
export type RatingValue = {
  statement_id: string;
  rating_option_id: string;
};

export type CardRow = {
  kind: "category" | "statement";
  /** Category name, for a heading row. */
  heading?: string;
  /** Statement text, for a statement row — numbered 1..12 on the card. */
  text?: string;
  number?: number;
  /** Index of the ticked rating column, or null when nothing is ticked yet. */
  ratingIndex: number | null;
};

/** Only active categories holding at least one active statement reach the card. */
export function visibleCategories(categories: Category[]): Category[] {
  return categories
    .filter((c) => c.is_active)
    .map((c) => ({ ...c, statements: c.statements.filter((s) => s.is_active) }))
    .filter((c) => c.statements.length > 0)
    .sort((a, b) => a.display_order - b.display_order);
}

/** The statements that count against the twelve-row limit. */
export function activeStatementCount(categories: Category[]): number {
  return categories.reduce(
    (total, category) =>
      total + category.statements.filter((statement) => statement.is_active).length,
    0,
  );
}

/**
 * The card's rows, headings included, with the ticked column resolved.
 *
 * Numbering is continuous across categories (1..12), which is what the reference
 * document does and what a teacher reads aloud when describing a child.
 */
export function buildCardRows(
  categories: Category[],
  ratings: RatingOption[],
  values: Record<string, string>,
): CardRow[] {
  const rows: CardRow[] = [];
  let number = 0;

  for (const category of visibleCategories(categories)) {
    rows.push({ kind: "category", heading: category.name, ratingIndex: null });
    for (const statement of category.statements) {
      number += 1;
      const chosen = statement.id ? values[statement.id] : undefined;
      const index = chosen ? ratings.findIndex((r) => r.id === chosen) : -1;
      rows.push({
        kind: "statement",
        text: statement.text,
        number,
        ratingIndex: index >= 0 ? index : null,
      });
    }
  }

  return rows;
}

/** `rated / total`, or null when the template has nothing to rate. */
export function completion(
  categories: Category[],
  values: Record<string, string>,
): { rated: number; total: number; percent: number | null } {
  const statements = visibleCategories(categories).flatMap((c) => c.statements);
  const rated = statements.filter((s) => s.id && values[s.id]).length;
  const total = statements.length;
  return { rated, total, percent: total === 0 ? null : Math.round((rated / total) * 100) };
}
