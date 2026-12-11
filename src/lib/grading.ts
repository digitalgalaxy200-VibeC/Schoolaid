/**
 * Turning a score into a grade band.
 *
 * WHY NOT `minimum <= score <= maximum`
 * -------------------------------------
 * Schools configure integer bands (50–59, 60–69, …), but an average is a
 * decimal. A child averaging 59.5 sits between two bands and matched neither,
 * so the whole row printed "N/A" even though the school had a grade for it.
 * Matching on the LOWER bound, highest band first, puts every score in exactly
 * one band and also closes any gap a school leaves between bands.
 *
 * A score below every configured minimum returns null: the school has not said
 * what that score means, and inventing an "F" from an absence of data is how a
 * child with no marks was graded as failing.
 */

export type GradingBand = {
  grade: string;
  minimum_score: number | string;
  maximum_score: number | string;
  remark?: string | null;
  principal_remark?: string | null;
};

/** The band a score belongs to, or null when no band covers it. */
export function bandForScore<T extends GradingBand>(score: number, bands: T[]): T | null {
  if (!Number.isFinite(score) || !bands || bands.length === 0) return null;
  const ordered = [...bands].sort(
    (a, b) => Number(b.minimum_score) - Number(a.minimum_score),
  );
  return ordered.find((band) => score >= Number(band.minimum_score)) ?? null;
}

/** The grade letter for a score. "N/A" when the school has no band for it. */
export function gradeForScore(score: number, bands: GradingBand[]): string {
  return bandForScore(score, bands)?.grade || "N/A";
}

/** The remark attached to a score's band, if the school configured one. */
export function remarkForScore(score: number, bands: GradingBand[]): string {
  return bandForScore(score, bands)?.remark || "";
}
