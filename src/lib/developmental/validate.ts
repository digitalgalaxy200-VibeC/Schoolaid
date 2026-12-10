import {
  DEFAULT_RATING_LABELS,
  MAX_CATEGORIES,
  MAX_RATING_OPTIONS,
  MAX_STATEMENTS,
  MIN_RATING_OPTIONS,
  type Category,
  type RatingOption,
} from "./types";

export type TemplateInput = {
  name: string;
  description: string | null;
  is_active: boolean;
  ratings: RatingOption[];
  categories: Category[];
};

type Result = { ok: true; value: TemplateInput } | { ok: false; errors: string[] };

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * Validates a template as the editor sends it: the whole thing, categories,
 * statements and rating labels together. Saving replaces the template's children
 * in one transaction, so a half-valid payload can never be stored.
 *
 * The rules that matter:
 *   - the MAX_STATEMENTS cap of ACTIVE statements, no more. Deactivated ones are
 *     hidden from the card and do not count, so a school can park an old
 *     statement without deleting it and still add a new one.
 *   - at least two rating columns and at most six, with distinct labels.
 *   - every active category needs at least one statement, because a heading with
 *     no rows under it is a printing artefact, not an assessment.
 */
export function parseTemplateInput(body: unknown): Result {
  const errors: string[] = [];
  const source = (body ?? {}) as Record<string, unknown>;

  const name = text(source.name);
  if (!name) errors.push("Give the template a name.");
  if (name.length > 120) errors.push("The template name is too long (120 characters).");

  const rawRatings = Array.isArray(source.ratings) ? source.ratings : [];
  const providedOptions = rawRatings
    .map((raw) => {
      const option = (raw ?? {}) as Record<string, unknown>;
      return { id: text(option.id) || undefined, label: text(option.label) };
    })
    .filter((option) => option.label);
  const finalOptions =
    providedOptions.length > 0
      ? providedOptions
      : DEFAULT_RATING_LABELS.map((label) => ({ id: undefined, label }));

  if (finalOptions.length < MIN_RATING_OPTIONS) {
    errors.push(`A template needs at least ${MIN_RATING_OPTIONS} rating options.`);
  }
  if (finalOptions.length > MAX_RATING_OPTIONS) {
    errors.push(`A template can have at most ${MAX_RATING_OPTIONS} rating options.`);
  }
  const seen = new Set<string>();
  for (const option of finalOptions) {
    const key = option.label.toLowerCase();
    if (seen.has(key)) errors.push(`The rating “${option.label}” appears twice.`);
    seen.add(key);
  }

  const rawCategories = Array.isArray(source.categories) ? source.categories : [];
  if (rawCategories.length === 0) errors.push("Add at least one assessment category.");
  if (rawCategories.length > MAX_CATEGORIES) {
    errors.push(`A template can have at most ${MAX_CATEGORIES} categories.`);
  }

  const categories: Category[] = rawCategories.map((raw, categoryIndex) => {
    const category = (raw ?? {}) as Record<string, unknown>;
    const categoryName = text(category.name);
    if (!categoryName) errors.push(`Category ${categoryIndex + 1} needs a name.`);

    const rawStatements = Array.isArray(category.statements) ? category.statements : [];
    const statements = rawStatements.map((rawStatement, statementIndex) => {
      const statement = (rawStatement ?? {}) as Record<string, unknown>;
      const statementText = text(statement.text);
      if (!statementText) {
        errors.push(`Category “${categoryName || categoryIndex + 1}” has an empty statement.`);
      }
      return {
        id: text(statement.id) || undefined,
        text: statementText,
        display_order: statementIndex,
        is_active: statement.is_active !== false,
      };
    });

    const activeHere = statements.filter((s) => s.is_active).length;
    if (category.is_active !== false && activeHere === 0) {
      errors.push(`Category “${categoryName || categoryIndex + 1}” has no statements.`);
    }

    return {
      id: text(category.id) || undefined,
      name: categoryName,
      description: text(category.description) || null,
      display_order: categoryIndex,
      is_active: category.is_active !== false,
      statements,
    };
  });

  const activeTotal = categories.reduce(
    (total, category) => total + category.statements.filter((s) => s.is_active).length,
    0,
  );
  if (activeTotal > MAX_STATEMENTS) {
    errors.push(
      `A developmental card holds at most ${MAX_STATEMENTS} statements — you have ${activeTotal}. ` +
        "Deactivate one before adding another.",
    );
  }
  if (activeTotal === 0) errors.push("Add at least one statement.");

  if (errors.length > 0) return { ok: false, errors: errors.slice(0, 8) };

  return {
    ok: true,
    value: {
      name,
      description: text(source.description) || null,
      is_active: source.is_active !== false,
      ratings: finalOptions.map((option, index) => ({
        id: option.id,
        label: option.label,
        display_order: index,
        is_active: true,
      })),
      categories,
    },
  };
}
