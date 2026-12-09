/**
 * The CBT instructions panel — content only, no logic.
 *
 * One file, because the panel is shown on four screens and the wording must be
 * identical on all of them. Nothing here talks to the database: an instruction
 * that can drift from the screen it describes is worse than no instruction.
 *
 * House rules for editing this file:
 *   - Use the words that are ON SCREEN: "assessment", "Marking", "Send to
 *     Marks", "Correct final score", "Manage attempts". Never introduce a term
 *     the interface does not use.
 *   - Keep every entry to three lines or fewer. This is a handbook for a teacher
 *     at the counter, not documentation.
 *   - `keywords` carries the words a teacher would SEARCH for, which are often
 *     not the words the screen uses ("push", "fix", "grey", "who changed it").
 */

export const CBT_HELP_CATEGORIES = [
  "Understanding CBT",
  "Managing Assessments",
  "Marking & Results",
  "Troubleshooting",
] as const;

export type HelpCategory = (typeof CBT_HELP_CATEGORIES)[number];

export type HelpEntry = {
  id: string;
  /** Which part of the Help Centre this entry belongs to. */
  category: HelpCategory;
  title: string;
  body: string[];
  keywords: string[];
};

export const CBT_HELP: HelpEntry[] = [
  {
    id: "which-assessment",
    category: "Understanding CBT",
    title: "Which assessment am I on?",
    body: [
      "CBT assessments → pick the class → open the assessment.",
      "The badge shows draft, review or published. The title names the class and the term.",
    ],
    keywords: ["assessment", "exam", "class", "term", "draft", "published", "find", "open"],
  },
  {
    id: "which-attempt-counts",
    category: "Understanding CBT",
    title: "A student sat twice — which score counts?",
    body: [
      "Set by Official attempt on the assessment: best (highest score wins — the default), latest (most recent wins), first (the first sit), manual (a teacher decides).",
      "Shown on the assessment as “official: best”. Change it by editing the assessment.",
    ],
    keywords: ["attempt", "retake", "sit twice", "official", "best", "latest", "first", "manual", "higher", "better"],
  },
  {
    id: "publish-vs-send",
    category: "Managing Assessments",
    title: "Publish is not the same as Send to Marks",
    body: [
      "Publish releases the questions to students. Nothing goes to Marks.",
      "Send to Marks writes the score into the subject column and the report card. One does not do the other.",
    ],
    keywords: ["publish", "push", "send", "marks", "report card", "release", "students"],
  },
  {
    id: "send-one",
    category: "Marking & Results",
    title: "Send one student's score to Marks",
    body: [
      "Marking → the student's ⋮ Actions → Send to Marks, or Resend to Marks if it was sent before.",
      "Check the box — it states which score is written and which old score it replaces. Nothing is written before you confirm.",
    ],
    keywords: ["send", "push", "marks", "one student", "resend", "confirm"],
  },
  {
    id: "send-class",
    category: "Marking & Results",
    title: "Send the whole class at once",
    body: [
      "Marking → Preview. It shows how many results would be written and any clash with a score already in Marks.",
      "Only after you have read it does Send write anything.",
    ],
    keywords: ["publish all", "whole class", "bulk", "preview", "send", "conflicts"],
  },
  {
    id: "correct-score",
    category: "Marking & Results",
    title: "The score is wrong — how do I change it?",
    body: [
      "Marking → ⋮ Actions → Correct final score.",
      "DELETE the number in the box and type the new one — it arrives pre-filled with the current score. Add a reason, then save.",
      "Then Resend to Marks, or the report card keeps the old score.",
    ],
    keywords: ["correct", "edit", "change", "wrong", "fix", "amend", "reason", "pre-filled", "update"],
  },
  {
    id: "locked-column",
    category: "Troubleshooting",
    title: "Why can't I type the exam mark in Marks?",
    body: [
      "Once the assessment is published, that column belongs to CBT and Marks refuses it.",
      "Change the score on the CBT screen instead — Marking → ⋮ Actions → Correct final score.",
    ],
    keywords: ["locked", "grey", "cannot type", "read only", "marks", "edit"],
  },
  {
    id: "extra-attempt",
    category: "Managing Assessments",
    title: "One student needs another attempt",
    body: [
      "Marking → Manage attempts → grant that student extra attempts. The class limit is untouched.",
      "A grant made by mistake is reversed with a reason, and stays in the history.",
    ],
    keywords: ["extra attempt", "retake", "grant", "allow", "reverse", "again"],
  },
  {
    id: "history",
    category: "Understanding CBT",
    title: "Who changed what, and when?",
    body: [
      "Every attempt is kept forever, with the questions the student actually saw.",
      "Every correction records the old score, the new score, the reason, who made it and when. Sends and assessment edits are logged the same way.",
    ],
    keywords: ["history", "audit", "log", "who", "when", "change", "trace", "record"],
  },
  {
    id: "watch-out",
    category: "Troubleshooting",
    title: "Things that catch people out",
    body: [
      "The correction box arrives pre-filled — replace the number, do not type only a reason.",
      "Under latest, a second sit replaces a good first one even if it scores far worse.",
      "A score can be in CBT and not yet in Marks. Send it.",
      "If the report cards are published, corrections are refused until a school admin retracts them.",
    ],
    keywords: ["mistake", "second attempt", "pre-filled", "retract", "locked", "latest", "wrong"],
  },
];

/** Case-insensitive match across the title, the body and the hidden keywords. */
export function searchCbtHelp(query: string): HelpEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return CBT_HELP;

  return CBT_HELP.filter((entry) => {
    const haystack = [entry.title, ...entry.body, ...entry.keywords].join(" ").toLowerCase();
    return haystack.includes(q);
  });
}

export type HelpGroup = { category: HelpCategory; entries: HelpEntry[] };

/**
 * Groups search results under the four Help Centre headings, in a fixed order.
 * Empty categories are dropped, so a search for "wrong" does not leave three
 * headings with nothing under them.
 */
export function groupCbtHelp(entries: HelpEntry[]): HelpGroup[] {
  return CBT_HELP_CATEGORIES.map((category) => ({
    category,
    entries: entries.filter((entry) => entry.category === category),
  })).filter((group) => group.entries.length > 0);
}
