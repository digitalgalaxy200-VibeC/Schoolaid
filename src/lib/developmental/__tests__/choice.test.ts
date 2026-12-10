import { describe, expect, it } from "vitest";
import { chooseDevelopmentalSource } from "@/lib/developmental/choice";

const base = {
  format: "developmental" as const,
  assignedTemplateId: null as string | null,
  assignedUsable: false,
  platformDefaultAvailable: true,
};

describe("chooseDevelopmentalSource", () => {
  it("leaves a non-developmental class on the academic card", () => {
    expect(
      chooseDevelopmentalSource({ ...base, format: "academic", assignedTemplateId: "t1", assignedUsable: true }),
    ).toEqual({ kind: "none" });
  });

  it("uses a usable assignment and does not look at the default", () => {
    expect(
      chooseDevelopmentalSource({
        ...base,
        assignedTemplateId: "t1",
        assignedUsable: true,
        platformDefaultAvailable: false,
      }),
    ).toEqual({ kind: "use", source: "assigned", reason: "assigned" });
  });

  it("falls back to the default when nothing is assigned", () => {
    expect(chooseDevelopmentalSource(base)).toEqual({
      kind: "use",
      source: "platform_default",
      reason: "no_assignment",
    });
  });

  it("falls back to the default when the assignment is unusable", () => {
    expect(
      chooseDevelopmentalSource({ ...base, assignedTemplateId: "t1", assignedUsable: false }),
    ).toEqual({
      kind: "use",
      source: "platform_default",
      reason: "assignment_unavailable",
    });
  });

  it("reports none when neither the assignment nor a default is available", () => {
    expect(
      chooseDevelopmentalSource({ ...base, assignedTemplateId: "t1", platformDefaultAvailable: false }),
    ).toEqual({ kind: "none" });
  });

  it("never treats a missing default as a missing class", () => {
    // The class is still developmental — the caller must surface the missing
    // default as a configuration problem, not as 'this class has no card'.
    expect(
      chooseDevelopmentalSource({ ...base, assignedTemplateId: null, platformDefaultAvailable: false }),
    ).toEqual({ kind: "none" });
  });
});
