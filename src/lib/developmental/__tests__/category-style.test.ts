import { describe, expect, it } from "vitest";
import {
  STANDARD_CATEGORY_ACCENTS,
  categoryAccent,
  categoryKey,
} from "@/lib/developmental/category-style";

describe("categoryKey", () => {
  it("recognises the five standard Early Years categories", () => {
    expect(categoryKey("Mathematical Skills")).toBe("maths");
    expect(categoryKey("English Language and Communication")).toBe("english");
    expect(categoryKey("Social and Emotional Development")).toBe("social");
    expect(categoryKey("Creative Arts and Expression")).toBe("arts");
    expect(categoryKey("Physical and Health Education")).toBe("physical");
  });

  it("is case- and punctuation-insensitive", () => {
    expect(categoryKey("  MATHEMATICAL   SKILLS  ")).toBe("maths");
    expect(categoryKey("English Language & Communication")).toBe("english");
  });

  it("recognises the common aliases schools rename categories to", () => {
    expect(categoryKey("Mathematics")).toBe("maths");
    expect(categoryKey("Numeracy")).toBe("maths");
    expect(categoryKey("Number & Reasoning")).toBe("maths");
    expect(categoryKey("Language & Communication")).toBe("english");
    expect(categoryKey("Reading and Writing")).toBe("english");
    expect(categoryKey("Personal, Social and Emotional")).toBe("social");
    expect(categoryKey("Music and Drama")).toBe("arts");
    expect(categoryKey("Motor Skills")).toBe("physical");
    expect(categoryKey("Health and Hygiene")).toBe("selfcare");
    expect(categoryKey("Communication Skills")).toBe("communication");
    expect(categoryKey("Health & Self-Care")).toBe("selfcare");
    expect(categoryKey("Physical Development")).toBe("physical");
    expect(categoryKey("Personal, Social & Emotional Development")).toBe("social");
  });

  it("keeps the original names on their original identities", () => {
    expect(categoryKey("English Language and Communication")).toBe("english");
    expect(categoryKey("Physical and Health Education")).toBe("physical");
  });

  it("returns null for a category it does not know", () => {
    expect(categoryKey("Understanding Our World")).toBeNull();
    expect(categoryKey("")).toBeNull();
  });
});

describe("categoryAccent", () => {
  it("uses the agreed emoji and colour for each standard category", () => {
    const cases = [
      { name: "Mathematical Skills", key: "maths", emoji: "🔢" },
      { name: "English Language and Communication", key: "english", emoji: "📚" },
      { name: "Social and Emotional Development", key: "social", emoji: "🤝" },
      { name: "Creative Arts and Expression", key: "arts", emoji: "🎨" },
      { name: "Physical and Health Education", key: "physical", emoji: "🏃" },
    ] as const;

    for (const { name, key, emoji } of cases) {
      const accent = categoryAccent(name);
      expect(accent.key).toBe(key);
      expect(accent.emoji).toContain(emoji);
      expect(accent).toMatchObject(STANDARD_CATEGORY_ACCENTS[key]);
    }
  });

  it("gives every category a distinct colour", () => {
    const colours = Object.values(STANDARD_CATEGORY_ACCENTS).map((a) => a.color);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it("gives Communication and Health & Self-Care their own icon and colour", () => {
    const communication = categoryAccent("Communication Skills");
    expect(communication.key).toBe("communication");
    expect(communication.emoji).toContain("💬");
    expect(communication.color).toBe("#4338CA");

    const selfcare = categoryAccent("Health & Self-Care");
    expect(selfcare.key).toBe("selfcare");
    expect(selfcare.emoji).toContain("🧼");
    expect(selfcare.color).toBe("#0F766E");
  });

  it("falls back deterministically for a school-specific category", () => {
    expect(categoryAccent("Understanding Our World", 0)).toMatchObject({
      key: null,
      emoji: "🌟",
      color: "#0E7490",
    });
    // Same index is stable; the next sibling is visibly different.
    expect(categoryAccent("Understanding Our World", 0).emoji).toBe("🌟");
    expect(categoryAccent("Understanding Our World", 1).emoji).not.toBe("🌟");
    expect(categoryAccent("Understanding Our World", 0).color).not.toBe(
      categoryAccent("Understanding Our World", 1).color,
    );
  });

  it("never leaves a category without an emoji, even on a bad index", () => {
    const accent = categoryAccent("Something New", -4);
    expect(accent.emoji.length).toBeGreaterThan(0);
    expect(accent.color).toMatch(/^#[0-9A-F]{6}$/i);
  });
});
