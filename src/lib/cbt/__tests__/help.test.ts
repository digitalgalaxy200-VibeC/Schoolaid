import { describe, it, expect } from "vitest";
import { CBT_HELP, searchCbtHelp } from "../help";

/**
 * The instructions panel is the only in-product explanation of CBT scoring, and
 * the search is how a teacher finds the right entry without reading ten of them.
 * These tests pin the behaviour the panel relies on.
 */
describe("searchCbtHelp", () => {
  it("shows every entry when the query is empty or blank", () => {
    expect(searchCbtHelp("")).toHaveLength(CBT_HELP.length);
    expect(searchCbtHelp("   ")).toHaveLength(CBT_HELP.length);
  });

  it("finds the entries that mention publishing", () => {
    const ids = searchCbtHelp("publish").map((e) => e.id);
    expect(ids).toContain("publish-vs-send");
    // Publishing one student's score is also publishing.
    expect(ids.length).toBeGreaterThanOrEqual(2);
  });

  it("matches a keyword the entry never uses in its text", () => {
    // "push" is a keyword on the two send entries; neither title says it.
    const ids = searchCbtHelp("push").map((e) => e.id);
    expect(ids).toContain("send-one");
    expect(ids).toContain("publish-vs-send");
  });

  it("finds the correction entry for the words a teacher would use", () => {
    for (const word of ["correct", "wrong", "fix", "amend"]) {
      expect(searchCbtHelp(word).map((e) => e.id)).toContain("correct-score");
    }
  });

  it("ignores case and surrounding spaces", () => {
    expect(searchCbtHelp("  PUBLISH ")).toEqual(searchCbtHelp("publish"));
  });

  it("returns nothing for a word that appears nowhere", () => {
    expect(searchCbtHelp("timetable")).toHaveLength(0);
  });

  it("never returns an entry with no matching field", () => {
    for (const entry of searchCbtHelp("attempt")) {
      const haystack = [entry.title, ...entry.body, ...entry.keywords].join(" ").toLowerCase();
      expect(haystack).toContain("attempt");
    }
  });
});

describe("CBT_HELP", () => {
  it("has unique ids, so React keys and search results cannot collide", () => {
    const ids = CBT_HELP.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps every entry short enough to read at a counter", () => {
    for (const entry of CBT_HELP) {
      expect(entry.body.length, entry.id).toBeLessThanOrEqual(4);
      expect(entry.keywords.length, entry.id).toBeGreaterThan(0);
    }
  });

  it("says assessment, never paper — the interface's own word", () => {
    for (const entry of CBT_HELP) {
      const text = [entry.title, ...entry.body].join(" ").toLowerCase();
      expect(text, entry.id).not.toContain("paper");
    }
  });
});
