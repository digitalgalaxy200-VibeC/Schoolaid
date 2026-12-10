/**
 * Visual identity for the Early Years developmental categories.
 *
 * The card is deliberately colourful because it is read by children and their
 * families, but the colour must never be hard-coded into a template or a
 * published snapshot: a school may rename, reorder or add categories. This module
 * maps a category NAME to an accent, with a deterministic fallback for anything
 * the school invented. The card renderer therefore stays a presentation layer —
 * the stored rows still hold only the heading text.
 *
 * Matching is keyword-based, not an exact-name table, so "Mathematics",
 * "Number & Reasoning" and "Mathematical Skills" all pick up the same identity.
 */

export type CategoryKey =
  | "maths"
  | "english"
  | "communication"
  | "social"
  | "arts"
  | "selfcare"
  | "physical";

export type CategoryAccent = {
  /** Standard identity, or null when the category is school-specific. */
  key: CategoryKey | null;
  /** Printed before the category name. */
  emoji: string;
  /** Strong colour for the heading text, left rule and row numbers. */
  color: string;
  /** Light background that keeps the heading readable. */
  tint: string;
  /** Slightly stronger tint used for the rule under the heading. */
  border: string;
};

/**
 * `\uFE0F` asks for the emoji presentation where a platform could otherwise draw
 * the base character as text. It is invisible on platforms that already do.
 */
const EMOJI_PRESENTATION = "\uFE0F";

export const STANDARD_CATEGORY_ACCENTS: Record<
  CategoryKey,
  Omit<CategoryAccent, "key">
> = {
  maths: {
    emoji: `🔢${EMOJI_PRESENTATION}`,
    color: "#B45309",
    tint: "#FFF4D6",
    border: "#F0C674",
  },
  english: {
    emoji: `📚${EMOJI_PRESENTATION}`,
    color: "#BE185D",
    tint: "#FDEBF3",
    border: "#F2A9C8",
  },
  communication: {
    emoji: `💬${EMOJI_PRESENTATION}`,
    color: "#4338CA",
    tint: "#ECEBFC",
    border: "#B6B1EC",
  },
  social: {
    emoji: `🤝${EMOJI_PRESENTATION}`,
    color: "#15803D",
    tint: "#EAF7EE",
    border: "#9BCFAC",
  },
  arts: {
    emoji: `🎨${EMOJI_PRESENTATION}`,
    color: "#7E22CE",
    tint: "#F4ECFB",
    border: "#C4A5E8",
  },
  selfcare: {
    emoji: `🧼${EMOJI_PRESENTATION}`,
    color: "#0F766E",
    tint: "#E7F5F2",
    border: "#9AD2C9",
  },
  physical: {
    emoji: `🏃${EMOJI_PRESENTATION}`,
    color: "#B91C1C",
    tint: "#FDECEA",
    border: "#EDA6A0",
  },
};

/** Used when a school adds a category of its own, in a stable order. */
const FALLBACK_ACCENTS: Array<Omit<CategoryAccent, "key" | "emoji">> = [
  { color: "#0E7490", tint: "#E6F6F9", border: "#9FD3DF" },
  { color: "#4338CA", tint: "#ECEBFC", border: "#B6B1EC" },
  { color: "#A16207", tint: "#FBF4DC", border: "#E3CA8C" },
  { color: "#9D174D", tint: "#FBEBF2", border: "#E7A8C3" },
  { color: "#0F766E", tint: "#E7F5F2", border: "#9AD2C9" },
  { color: "#4B5563", tint: "#F1F3F5", border: "#C7CCD2" },
];

const FALLBACK_EMOJI = ["🌟", "🧩", "🌱", "🎵", "🧠", "🪁", "🔎", "🌈"];

function normalise(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The standard identity a category name belongs to, if any.
 *
 * Order matters: "Physical and Health Education" must reach `physical` before a
 * generic "education" rule could swallow it, so only the distinguishing words are
 * tested and no "education" rule exists.
 */
export function categoryKey(name: string): CategoryKey | null {
  const n = normalise(name);
  if (!n) return null;

  if (/\bmath|\bnumeracy|\bnumber|\bcounting|\barithmetic/.test(n)) {
    return "maths";
  }
  if (/\benglish|\blanguage|\bliteracy|\breading|\bwriting|\bphonics/.test(n)) {
    return "english";
  }
  if (/\bcommunication|\bspeaking|\blistening|\bexpressive/.test(n)) {
    return "communication";
  }
  if (/\bsocial|\bemotional|\bemotion|\bbehaviour|\bbehavior|\binterpersonal/.test(n)) {
    return "social";
  }
  if (/\bcreative|\bart|\barts|\bmusic|\bcraft|\bdrama|\bexpression|\bimaginative/.test(n)) {
    return "arts";
  }
  if (/\bself care|\bselfcare|\bpersonal care|\bhygiene|\btoileting|\bwashing/.test(n)) {
    return "selfcare";
  }
  if (/\bphysical|\bhealth|\bmotor|\bmovement|\bsport|\bgross|\bhygiene|\bwellbeing|\bwell being/.test(n)) {
    return "physical";
  }

  return null;
}

/**
 * The accent for a heading. `index` only affects school-specific categories, and
 * only to keep siblings visually distinct and stable for a given card.
 */
export function categoryAccent(name: string, index = 0): CategoryAccent {
  const key = categoryKey(name);
  if (key) return { key, ...STANDARD_CATEGORY_ACCENTS[key] };

  const safeIndex = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  const palette = FALLBACK_ACCENTS[safeIndex % FALLBACK_ACCENTS.length];
  const emoji = FALLBACK_EMOJI[safeIndex % FALLBACK_EMOJI.length];
  return { key: null, emoji, ...palette };
}
