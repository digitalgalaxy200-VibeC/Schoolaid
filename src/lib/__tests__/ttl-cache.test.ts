import { describe, expect, it } from "vitest";
import { createTtlCache } from "@/lib/ttl-cache";

describe("createTtlCache", () => {
  it("returns a value it was given", () => {
    const cache = createTtlCache<string, number>(1_000);
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
  });

  it("misses for an unknown key", () => {
    expect(createTtlCache<string, number>(1_000).get("nope")).toBeUndefined();
  });

  it("expires after the TTL", () => {
    let clock = 0;
    const cache = createTtlCache<string, number>(1_000, () => clock);
    cache.set("a", 1);

    clock = 999;
    expect(cache.get("a")).toBe(1);

    clock = 1_000;
    expect(cache.get("a")).toBeUndefined();
  });

  it("overwrites an existing key", () => {
    const cache = createTtlCache<string, number>(1_000);
    cache.set("a", 1);
    cache.set("a", 2);
    expect(cache.get("a")).toBe(2);
  });

  it("keeps keys apart", () => {
    const cache = createTtlCache<string, number>(1_000);
    cache.set("school-a", 1);
    cache.set("school-b", 2);
    expect(cache.get("school-a")).toBe(1);
    expect(cache.get("school-b")).toBe(2);
  });

  it("clears everything", () => {
    const cache = createTtlCache<string, number>(1_000);
    cache.set("a", 1);
    cache.clear();
    expect(cache.get("a")).toBeUndefined();
  });

  it("caches objects and maps by reference, which is what the dashboard needs", () => {
    const cache = createTtlCache<string, { rows: Map<string, string[]> }>(1_000);
    cache.set("s", { rows: new Map([["t", ["r1"]]]) });
    expect(cache.get("s")?.rows.get("t")).toEqual(["r1"]);
  });
});
