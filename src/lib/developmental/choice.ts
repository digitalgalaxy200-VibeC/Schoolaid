/**
 * Which developmental template a class should be assessed against.
 *
 * THE RULE (from the product ticket)
 *   A class the school marks as developmental ALWAYS gets a card. It uses its
 *   assigned template when that template is still usable; otherwise it falls back
 *   to the SchoolAid default template. A school is never left with a class that
 *   has no developmental structure because it did not configure one.
 *
 * "Usable" means the template still exists, belongs to the school and is active.
 * An assignment pointing at a deactivated or removed template is not an error the
 * school should have to notice — it degrades to the default instead.
 *
 * Pure so the decision table can be tested without a database.
 */

export type DevelopmentalTemplateSource = "assigned" | "platform_default";

export type DevelopmentalFallbackReason =
  | "assigned"
  | "no_assignment"
  | "assignment_unavailable";

export type DevelopmentalChoice =
  | { kind: "none" }
  | {
      kind: "use";
      source: DevelopmentalTemplateSource;
      reason: DevelopmentalFallbackReason;
    };

export function chooseDevelopmentalSource(input: {
  format: "academic" | "developmental";
  assignedTemplateId: string | null;
  assignedUsable: boolean;
  platformDefaultAvailable: boolean;
}): DevelopmentalChoice {
  // Not a developmental class: the academic card applies.
  if (input.format !== "developmental") return { kind: "none" };

  if (input.assignedTemplateId && input.assignedUsable) {
    return { kind: "use", source: "assigned", reason: "assigned" };
  }

  // Nothing to fall back to. The caller reports the class as unconfigured.
  if (!input.platformDefaultAvailable) return { kind: "none" };

  return {
    kind: "use",
    source: "platform_default",
    reason: input.assignedTemplateId ? "assignment_unavailable" : "no_assignment",
  };
}
