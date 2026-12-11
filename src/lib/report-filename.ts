/**
 * The name a downloaded report card is saved under.
 *
 * WHO, WHICH TERM, WHICH SESSION, WHAT DOCUMENT.
 *
 * The class name used to be in there ("Tade_Nene_HeadStart_First_Term_…"). It
 * made two children's cards look alike in a folder and told the parent nothing
 * they could not see on the page, so it is gone. The session is kept because
 * "First Term" alone does not say which year's First Term.
 *
 * One function for every download path, so a card saved from the student portal
 * and one saved by the school do not arrive with different names.
 */

export type ReportFileKind = "ReportCard" | "DevelopmentalReport";

/** A single path segment that is safe on Windows, macOS and Linux. */
function segment(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .trim()
    // Illegal in a filename on at least one platform. The slash in a session
    // such as 2026/2027 becomes a dash, which is also how it reads on the card.
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "-")
    .replace(/_+/g, "_")
    .replace(/^[-_.]+|[-_.]+$/g, "");
}

export function reportFileName(input: {
  studentName: string;
  term?: string | null;
  session?: string | null;
  kind?: ReportFileKind;
  /** Appended before the extension — "Draft", "Preview". */
  suffix?: string | null;
}): string {
  const parts = [
    segment(input.studentName),
    segment(input.term),
    segment(input.session),
    segment(input.suffix),
    segment(input.kind ?? "ReportCard"),
  ].filter(Boolean);

  return `${parts.join("_")}.pdf`;
}
